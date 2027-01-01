import { asioFrames } from "./asioFrames";
import { safeSend } from "./safeSend";
import { app, ipcMain, type WebContents } from "electron";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import type { AsioDevice, AsioPacket } from "../../src/shared/asio";

export function registerAsio(studio: WebContents) {
  if (process.platform !== "win32") return;
  const helper = path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "assets"), "asio", "OpenChurch.Asio.exe");
  const sessions = new Map<string, { panel(): void; stop(): void; name: string; pending: number }>();
  const known = new Map<string, AsioDevice>();
  const guard = (sender: WebContents) => { if (sender !== studio) throw Error("Open ASIO settings in the studio mixer."); };
  const query = async (args: string[]) => JSON.parse((await promisify(execFile)(helper, args, { windowsHide: true, timeout: 5000 })).stdout);
  ipcMain.handle("asio:list", async (event, selected?: string) => {
    guard(event.sender);
    const names: string[] = await query(["list"]);
    const result: AsioDevice[] = [];
    for (const name of names) {
      if (selected && selected !== name) continue;
      if ([...sessions.values()].some(s => s.name === name)) {
        const active = known.get(name);
        if (active) result.push(active);
        continue;
      }
      try {
        const device: AsioDevice = { name, ...await query(["describe", name]) };
        known.set(name, device);
        if (device.inputs.length) result.push(device);
      } catch { /* An installed driver may have no connected interface. */ }
    }
    return result;
  });
  ipcMain.handle("asio:panel", async (event, name: string) => {
    guard(event.sender);
    const active = [...sessions.values()].find(s => s.name === name);
    if (active) { active.panel(); return; }
    if (typeof name !== "string" || !(await query(["list"])).includes(name)) throw Error("ASIO driver unavailable.");
    await promisify(execFile)(helper, ["panel", name], { windowsHide: true });
  });
  ipcMain.handle("asio:start", async (event, name: string, token: string, rateHint?: number) => {
    guard(event.sender);
    if (typeof name !== "string" || name.length > 512 || !/^[\w-]{1,64}$/.test(token) || sessions.has(token)) throw Error("Invalid ASIO selection.");
    const child = spawn(helper, ["capture", name, String(Number.isInteger(rateHint) ? rateHint : 0)], { windowsHide: true });
    const session = { name, panel: () => { child.stdin.write("panel\n"); }, pending: 0, stop: () => { sessions.delete(token); child.kill(); } };
    sessions.set(token, session);
    let rate = 0, channels = 0, message = "";
    let remainder: Buffer = Buffer.alloc(0);
    let pushFrames: ReturnType<typeof asioFrames> | undefined;
    const send = (packet: AsioPacket) => safeSend(studio, "asio:packet", packet);
    const fail = () => {
      if (sessions.get(token) !== session) return;
      session.stop();
      send({ token, error: message.trim() || "ASIO capture stopped. Reconnect the interface and reselect the input." });
    };
    child.once("error", fail);
    child.once("close", fail);
    child.stdin.on("error", () => {});
    child.stderr.on("data", data => { message = (message + data).slice(-512); });
    child.stdout.on("data", (chunk: Buffer) => {
      // A restarted capture can reuse the token while its old pipe is draining.
      if (sessions.get(token) !== session) return;
      if (pushFrames) { pushFrames(chunk); return; }
      const data = remainder.length ? Buffer.concat([remainder, chunk]) : chunk;
      if (data.length < 4) { remainder = data; return; }
      const length = data.readInt32LE(0);
      if (length < 2 || length > 512000) { fail(); return; }
      if (data.length < length + 12) { remainder = data; return; }
      try { known.set(name, { name, ...JSON.parse(data.toString("utf8", 4, length + 4)) }); }
      catch { fail(); return; }
      rate = data.readInt32LE(length + 4);
      channels = data.readInt32LE(length + 8);
      if (rate < 8000 || rate > 192000 || channels < 1 || channels > 1024) { fail(); return; }
      remainder = Buffer.alloc(0);
      pushFrames = asioFrames(channels * Math.ceil(rate / 50), samples => {
        if (session.pending >= 16) return;
        session.pending++;
        send({ token, rate, channels, samples });
      });
      pushFrames(data.subarray(length + 12));
    });
  });
  const stop = (event: Electron.IpcMainEvent, token: string) => { if (event.sender === studio) sessions.get(token)?.stop(); };
  const ack = (event: Electron.IpcMainEvent, token: string) => {
    const session = sessions.get(token);
    if (event.sender === studio && session) session.pending = Math.max(0, session.pending - 1);
  };
  ipcMain.on("asio:stop", stop);
  ipcMain.on("asio:ack", ack);
  const stopAll = () => sessions.forEach(s => s.stop());
  studio.on("render-process-gone", stopAll);
  studio.on("did-start-loading", stopAll);
  studio.once("destroyed", () => {
    stopAll();
    ipcMain.removeHandler("asio:panel");
    ipcMain.removeHandler("asio:start");
    ipcMain.removeHandler("asio:list");
    ipcMain.off("asio:stop", stop);
    ipcMain.off("asio:ack", ack);
  });
}
