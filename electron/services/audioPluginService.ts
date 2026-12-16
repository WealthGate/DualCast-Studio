import { safeSend } from "./safeSend";
import { sendToWindow } from "./safeSend";
import { app, BrowserWindow, dialog, ipcMain, WebContents } from "electron";
import Store from "electron-store";
import { spawn, ChildProcessWithoutNullStreams } from "child_process";
import { existsSync } from "fs";
import fs from "fs/promises";
import path from "path";
import { createHash, randomUUID } from "crypto";
import { AudioPluginAction, AudioPluginBlock, AudioPluginInfo, AudioPluginRouting, AudioPluginStatus, AUDIO_PLUGIN_BLOCK_FRAMES, AUDIO_PLUGIN_SAMPLE_RATE } from "../../src/shared/audioPlugins";
import { IpcChannels } from "../../src/shared/ipc";
import { AudioPluginPacketReader, AudioPluginStatusReader, pluginPacket } from "./audioPluginProtocol";
import { defaultVstFolders, findVstPlugins, pluginPathKey, resolveVstBinary } from "./audioPluginDiscovery";

type RegisteredPlugin = AudioPluginInfo & { filePath: string };
type HostEvent = Partial<AudioPluginInfo> & { event?: string; error?: string; message?: string; protocol?: number };
type PluginSession = {
  id: string; plugin: RegisteredPlugin; owner: WebContents; child: ChildProcessWithoutNullStreams;
  target: string; pending: Set<number>; lastProgress: number; timer: ReturnType<typeof setInterval>; writable: boolean;
};
let studioOwner: WebContents | null = null;
let ipcRegistered = false;
let registry: Store<{ plugins: RegisteredPlugin[]; folders: string[]; routing: AudioPluginRouting }> | null = null;
const sessions = new Map<string, PluginSession>();
const insertMessages = new Map<string, string>();
let ownerGeneration = 0;
let stoppedHosts: Promise<void> = Promise.resolve();
let busy = false;
let message = "Select a plugin and enable it for Program audio.";
let scan: AudioPluginStatus["scan"];
const getRegistry = () => registry ??= new Store<{ plugins: RegisteredPlugin[]; folders: string[]; routing: AudioPluginRouting }>({ name: "audio-plugins", defaults: { plugins: [], folders: [], routing: "process" } });
const routing = () => getRegistry().get("routing") === "replace" ? "replace" : "process";
const fallback = (target: string) => target !== "master" ? "This channel uses its source audio." : routing() === "replace" ? "Program audio stays silent in Replace mode." : "Program uses source audio.";
const hostPath = () => path.join(app.isPackaged ? process.resourcesPath : app.getAppPath() + "/assets", "audio-host", "openchurch-audio-host.exe");
const supportError = () => process.platform !== "win32" || process.arch !== "x64"
  ? "Native VST2 and VST3 plugins require the Windows x64 desktop app."
  : !existsSync(hostPath()) ? "The VST audio host is missing. Reinstall the latest Windows x64 app (development: run npm run prepare:audio-host), then retry." : null;
const supported = () => !supportError();
const plugins = () => getRegistry().get("plugins").filter(plugin => plugin && typeof plugin.id === "string" && typeof plugin.filePath === "string");
const publicPlugin = ({ filePath, ...info }: RegisteredPlugin): AudioPluginInfo => ({ ...info, available: existsSync(filePath) });
export const getAudioPluginStatus = (): AudioPluginStatus => ({
  supported: supported(), plugins: plugins().map(publicPlugin), activeId: sessions.get("master")?.plugin.id ?? null,
  running: sessions.has("master"), session: sessions.get("master")?.id ?? null,
  inserts: Object.fromEntries(Array.from(sessions, ([target, session]) => [target, { activeId: session.plugin.id, session: session.id }])),
  insertMessages: Object.fromEntries(insertMessages),
  message: supportError() ?? message, routing: routing(), scan
});
const publish = () => BrowserWindow.getAllWindows().forEach(window => {
  if (!window.isDestroyed()) sendToWindow(window, IpcChannels.audioPluginStatus, getAudioPluginStatus());
});

const launch = (pluginPath: string, statePath?: string) => spawn(hostPath(), [
  "--plugin", pluginPath, "--sample-rate", String(AUDIO_PLUGIN_SAMPLE_RATE), "--block-size", String(AUDIO_PLUGIN_BLOCK_FRAMES),
  ...(statePath ? ["--state", statePath] : ["--probe"])
], { windowsHide: true, cwd: path.dirname(pluginPath), stdio: ["pipe", "pipe", "pipe"] });

const waitForReady = (child: ChildProcessWithoutNullStreams, onEvent: (event: HostEvent) => void) => new Promise<HostEvent>((resolve, reject) => {
  const reader = new AudioPluginStatusReader();
  let done = false;
  let restoring = false;
  const restoreError = "The plugin failed while restoring its saved settings. Remove its entry and add the plugin again to start with fresh settings. The previous preset is retained on disk.";
  const timer = setTimeout(() => finish(new Error(restoring ? restoreError : "The plugin did not respond within 10 seconds. Check for a plugin license/activation dialog or repair its installation, then retry.")), 10_000);
  const finish = (error?: Error, ready?: HostEvent) => {
    if (done) return;
    done = true; clearTimeout(timer);
    error ? reject(error) : resolve(ready!);
  };
  child.once("error", error => finish(error));
  // A short-lived probe can exit before its final stderr data is delivered.
  child.once("close", code => finish(new Error(restoring ? restoreError : `The plugin host exited (${code ?? "unknown"}). Check the plugin installation and license activation.`)));
  child.stderr.on("data", (data: Buffer) => {
    reader.push(data, value => {
      const event = value as HostEvent;
      if (event.event === "restoring") restoring = true;
      if (event.event === "ready" && event.protocol === 1) finish(undefined, event);
      else if (event.event === "error") finish(new Error(event.message ?? event.error ?? "Plugin failed to load."));
      onEvent(event);
    });
  });
});

const stopSession = (target: string, reason?: string) => {
  const session = sessions.get(target);
  sessions.delete(target);
  if (session) {
    clearInterval(session.timer);
    session.pending.clear();
    // Give the editor/state a chance to save. A stuck/crashed third-party plugin
    // is killed independently; Program's worklet falls back to delayed dry audio.
    const stopping = new Promise<void>(resolve => {
      if (session.child.exitCode !== null || session.child.signalCode !== null) { resolve(); return; }
      const killTimer = setTimeout(() => session.child.kill(), 1500);
      killTimer.unref();
      session.child.once("exit", () => { clearTimeout(killTimer); resolve(); });
      if (!session.child.killed && session.child.stdin.writable) session.child.stdin.end(pluginPacket(4));
      else session.child.kill();
    });
    stoppedHosts = Promise.all([stoppedHosts, stopping]).then(() => undefined);
  }
  if (reason && target === "master") message = reason;
  if (reason && target !== "master") {
    if (insertMessages.size >= 32) insertMessages.delete(insertMessages.keys().next().value!);
    insertMessages.set(target, reason);
  }
  publish();
};
export const stopAudioPlugins = () => {
  ownerGeneration++;
  for (const target of sessions.keys()) stopSession(target);
  insertMessages.clear();
};

const inspectPlugin = async (filePath: string): Promise<RegisteredPlugin> => {
  const { binary, format } = await resolveVstBinary(filePath);
  const child = launch(binary);
  child.stdout.resume();
  try {
    const ready = await waitForReady(child, () => undefined);
    if (ready.format !== format) throw Error("The installed audio host does not support this plugin format. Reinstall the latest app and retry.");
    const info: RegisteredPlugin = {
      id: randomUUID(), filePath, name: String(ready.name || path.parse(filePath).name).slice(0, 200),
      vendor: String(ready.vendor ?? "").slice(0, 200), format, hasEditor: ready.hasEditor === true,
      inputs: Number(ready.inputs) || 0, outputs: Number(ready.outputs) || 0, latencyFrames: Math.max(0, Number(ready.latencyFrames) || 0)
    };
    if (info.outputs < 1 || info.outputs > 64 || info.inputs < 0 || info.inputs > 64) throw new Error("This plugin does not expose a supported audio output.");
    return info;
  } finally {
    // Wait for probes to release the DLL/network resources before enabling it.
    await new Promise<void>(resolve => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
      child.once("exit", () => resolve()); child.kill();
    });
  }
};

const scanPlugins = async (owner: WebContents, chooseFolder: boolean) => {
  if (!supported()) throw new Error(getAudioPluginStatus().message);
  let folders = getRegistry().get("folders").filter(folder => typeof folder === "string");
  if (chooseFolder) {
    const window = BrowserWindow.fromWebContents(owner);
    const options: Electron.OpenDialogOptions = { title: "Scan a VST plugin folder or choose a .vst3 bundle", properties: ["openDirectory"] };
    const selected = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (selected.canceled || !selected.filePaths[0]) return getAudioPluginStatus();
    const folder = path.resolve(selected.filePaths[0]);
    folders = [...new Map([...folders, folder].map(item => [pluginPathKey(item), item])).values()];
    getRegistry().set("folders", folders);
    folders = [folder];
  } else folders = [...await defaultVstFolders(), ...folders];
  const found = await findVstPlugins(folders);
  scan = { checked: 0, added: 0, existing: 0, issues: found.issues.slice(0, 20), limited: found.limited };
  const known = new Set(plugins().map(plugin => pluginPathKey(plugin.filePath)));
  const deadline = Date.now() + 120_000;
  for (const filePath of found.files) {
    if (owner.isDestroyed() || owner !== studioOwner || Date.now() > deadline || plugins().length >= 64) { scan.limited = true; break; }
    scan.checked++;
    if (known.has(pluginPathKey(filePath))) { scan.existing++; continue; }
    message = `Scanning ${path.basename(filePath)} (${scan.checked}/${found.files.length})…`; publish();
    try {
      const info = await inspectPlugin(filePath);
      getRegistry().set("plugins", [...plugins(), info]);
      known.add(pluginPathKey(filePath)); scan.added++;
    } catch (error) {
      if (scan.issues.length < 20) scan.issues.push(`${path.basename(filePath)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  message = `Scan complete: ${scan.added} added, ${scan.existing} already registered, ${scan.checked} checked.${scan.limited ? " Scan limit reached. Scan a smaller folder to continue." : ""}`;
  publish(); return getAudioPluginStatus();
};

const addPlugin = async (owner: WebContents) => {
  if (!supported()) throw new Error(getAudioPluginStatus().message);
  const window = BrowserWindow.fromWebContents(owner);
  const options: Electron.OpenDialogOptions = { title: "Add a Windows x64 VST plugin file", properties: ["openFile"], filters: [{ name: "VST2 or VST3 plugin (64-bit)", extensions: ["dll", "vst3"] }] };
  const selected = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  if (selected.canceled || !selected.filePaths[0]) return getAudioPluginStatus();
  const filePath = path.resolve(selected.filePaths[0]);
  const existing = plugins();
  if (existing.some(plugin => pluginPathKey(plugin.filePath) === pluginPathKey(filePath))) {
    message = "This plugin is already registered. Select it and choose Enable plugin."; publish(); return getAudioPluginStatus();
  }
  if (existing.length >= 64) throw new Error("Remove an unused plugin before adding more.");
  const info = await inspectPlugin(filePath);
  getRegistry().set("plugins", [...existing, info]);
  message = `${info.name} added. Select Enable plugin, then Open plugin controls to configure it.`;
  publish(); return getAudioPluginStatus();
};

const startPlugin = async (owner: WebContents, id: string, target: string) => {
  const generation = ownerGeneration;
  if (!supported()) throw new Error(getAudioPluginStatus().message);
  const plugin = plugins().find(item => item.id === id);
  if (!plugin || !existsSync(plugin.filePath)) throw new Error("The plugin file is missing. Add it again from this device.");
  if (target !== "master" && !sessions.has(target) && Array.from(sessions.keys()).filter(key => key !== "master").length >= 8)
    throw Error("Eight source inserts are already active. Bypass an insert before enabling another.");
  stopSession(target);
  await stoppedHosts;
  const { binary } = await resolveVstBinary(plugin.filePath);
  const stateDirectory = path.join(app.getPath("userData"), "audio-plugin-state");
  await fs.mkdir(stateDirectory, { recursive: true });
  const stateSuffix = target === "master" ? "" : `-${createHash("sha256").update(target).digest("hex")}`;
  const child = launch(binary, path.join(stateDirectory, `${plugin.id}${stateSuffix}.bin`));
  // Attach immediately: no third-party stderr/stdout pipe may fill unconsumed.
  const reader = new AudioPluginPacketReader();
  child.stdout.on("data", (data: Buffer) => {
    if (sessions.get(target)?.child !== child) return;
    try {
      reader.push(data, (sequence, samples) => {
        const session = sessions.get(target);
        if (!session || session.child !== child || !session.pending.delete(sequence) || owner.isDestroyed()) return;
        session.lastProgress = Date.now();
        safeSend(owner, IpcChannels.audioPluginBlock, { session: session.id, sequence, samples } satisfies AudioPluginBlock);
      });
    } catch { if (sessions.get(target)?.child === child) stopSession(target, `The plugin returned invalid audio. ${fallback(target)}`); }
  });
  child.stdin.on("error", () => { if (sessions.get(target)?.child === child) stopSession(target, `The plugin stopped accepting audio. ${fallback(target)}`); });
  child.once("close", () => { if (sessions.get(target)?.child === child) stopSession(target, `The plugin host stopped. ${fallback(target)}`); });
  try {
    const ready = await waitForReady(child, event => {
      if (event.event === "error" && sessions.get(target)?.child === child) stopSession(target, `${event.message ?? "The plugin failed."} ${fallback(target)}`);
      if (event.event === "warning" && event.message && sessions.get(target)?.child === child) { if (target === "master") message = event.message; else insertMessages.set(target, event.message); publish(); }
    });
    const latencyFrames = Math.max(0, Math.ceil(Number(ready.latencyFrames) || 0));
    if (latencyFrames > 8192) throw new Error("This plugin needs more than 171 ms lookahead. Use a low-latency setting before enabling it for live audio.");
    plugin.latencyFrames = latencyFrames;
    getRegistry().set("plugins", plugins().map(item => item.id === plugin.id ? plugin : item));
    if (owner.isDestroyed() || owner !== studioOwner || generation !== ownerGeneration || child.exitCode !== null || child.signalCode !== null) throw new Error("The plugin host stopped before activation.");
    const session: PluginSession = {
      id: randomUUID(), plugin, owner, child, target, pending: new Set(), lastProgress: Date.now(), writable: true,
      timer: setInterval(() => {
        if (sessions.get(target)?.child !== child) return;
        // Judge sustained lack of output. A slow editor or a single late
        // block already falls back to dry audio in the worklet.
        if (session.pending.size && Date.now() - session.lastProgress > 4000)
          stopSession(target, `The plugin stopped returning audio. ${fallback(target)}`);
      }, 100)
    };
    sessions.set(target, session);
    insertMessages.delete(target);
    child.stdin.on("drain", () => { session.writable = true; });
    if (target === "master") message = routing() === "replace" ? `${plugin.name} is the only Program audio source.` : `${plugin.name} is processing Program audio.`;
    publish(); return getAudioPluginStatus();
  } catch (error) { child.kill(); throw error; }
};

// Register only for the studio's WebContents: projection and remote browser
// sources cannot select native code or send audio into another user's session.
export const registerAudioPluginIpc = (studio: WebContents) => {
  studioOwner = studio;
  const stopIfOwned = () => { if (studioOwner === studio) stopAudioPlugins(); };
  studio.on("render-process-gone", stopIfOwned);
  studio.on("did-start-loading", stopIfOwned);
  studio.once("destroyed", () => { if (studioOwner === studio) { studioOwner = null; stopAudioPlugins(); } });
  if (ipcRegistered) return;
  ipcRegistered = true;
  const guard = (sender: WebContents) => { if (sender !== studioOwner || sender.isDestroyed()) throw new Error("Audio plugins are controlled from the studio."); };
  ipcMain.handle(IpcChannels.getAudioPluginStatus, event => { guard(event.sender); return getAudioPluginStatus(); });
  ipcMain.handle(IpcChannels.configureAudioPlugin, async (event, action: AudioPluginAction) => {
    guard(event.sender);
    const target = action?.target ?? "master";
    if (typeof target !== "string" || !/^[\w:-]{1,80}$/.test(target)) throw Error("Invalid audio channel.");
    const current = sessions.get(target);
    if (action?.action === "bridge-error") {
      if (current && (!action.session || action.session === current.id) || !action.session && target === "master")
        stopSession(target, `The audio bridge could not start. ${fallback(target)}`);
      return getAudioPluginStatus();
    }
    if (busy) throw new Error("Wait for the current plugin operation to finish.");
    busy = true;
    try {
      if (target === "master" && action?.action === "routing" && (action.routing === "process" || action.routing === "replace")) {
        if (current) throw Error("Stop the plugin before changing audio routing.");
        getRegistry().set("routing", action.routing);
        message = action.routing === "replace" ? "Source audio is muted. Enable a plugin to supply Program audio." : "Program uses source audio. Enable a plugin to process it.";
        publish(); return getAudioPluginStatus();
      }
      if (action?.action === "add") return await addPlugin(event.sender);
      if (action?.action === "scan" || action?.action === "scan-folder") return await scanPlugins(event.sender, action.action === "scan-folder");
      if (action?.action === "start" && typeof action.id === "string") return await startPlugin(event.sender, action.id, target);
      if (action?.action === "stop") { stopSession(target, `Plugin stopped. ${fallback(target)}`); return getAudioPluginStatus(); }
      if (action?.action === "editor") {
        if (current?.owner === event.sender && current.child.stdin.writable) current.child.stdin.write(pluginPacket(2));
        return getAudioPluginStatus();
      }
      if (action?.action === "remove" && typeof action.id === "string") {
        for (const [key, session] of sessions) if (session.plugin.id === action.id) stopSession(key);
        getRegistry().set("plugins", plugins().filter(plugin => plugin.id !== action.id));
        message = "Plugin removed from the app. Its installed files are unchanged.";
        publish(); return getAudioPluginStatus();
      }
      throw new Error("Invalid audio plugin action.");
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (target === "master") message = detail;
      publish(); throw error;
    } finally { busy = false; }
  });
  ipcMain.on(IpcChannels.audioPluginBlock, (event, block: AudioPluginBlock) => {
    const session = Array.from(sessions.values()).find(item => item.id === block?.session);
    if (!session || event.sender !== studioOwner || session.owner !== studioOwner || block?.session !== session.id ||
      !Number.isSafeInteger(block.sequence) || block.sequence < 1 || block.sequence > 0xffffffff ||
      !(block.samples instanceof Float32Array) || block.samples.length !== AUDIO_PLUGIN_BLOCK_FRAMES * 2) return;
    if (!session.writable || session.pending.size >= 8 || session.pending.has(block.sequence)) return;
    const packet = pluginPacket(1, block.sequence, new Uint8Array(block.samples.buffer, block.samples.byteOffset, block.samples.byteLength));
    if (!session.pending.size) session.lastProgress = Date.now();
    session.pending.add(block.sequence);
    session.writable = session.child.stdin.write(packet);
  });
};
