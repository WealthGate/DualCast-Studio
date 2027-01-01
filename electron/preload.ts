import { contextBridge, ipcRenderer } from "electron";
import type { ProjectionSignal, NativeCaptureFrame, NativeCaptureOptions, HardwareCapabilities } from "../src/shared/types";
import { IpcChannels } from "../src/shared/ipc";
import {
  SaveRecordingPayload,
  RecordingChunkPayload,
  RecordingSessionPayload,
  DisplaySource,
  ProjectionDisplay,
  Settings,
  SaveRecordingResult,
  SettingsUpdate,
  HotkeyAction,
  ProgramState,
  StreamStartPayload,
  StreamStartResult,
  StreamStopResult,
  StreamStatusPayload,
  StreamingEncoder,
  MediaFileResult,
  MultiviewAction,
  MultiviewPayload,
  UpdateStatusPayload,
  BrowserFramePayload,
  BrowserSourcePayload,
  ExportClipPayload,
  ExportClipResult,
  NetworkOutputStatus,
  RemoteOperatorAction,
  ScriptureFetchPayload,
  ScriptureFetchResult,
  ScriptureLibraryDownloadPayload,
  ScriptureLibraryLookupPayload,
  ScriptureLibraryRemovePayload,
  ScriptureLibraryCatalog,
  ScriptureLibrarySummary,
  SongDownloadPayload,
  SongLibraryEntry,
  SongRemovePayload,
  StreamingAuthorizationPayload,
  StreamingAuthorizationResult,
  StreamingCredentialInput,
  StreamingCredentialProvider,
  StreamingCredentialStatus,
  AppCommand
} from "../src/shared/types";

const subscribeOutputFrame = (channel: string, handler: (dataUrl: string) => void | Promise<void>) => {
  const listener = (_event: Electron.IpcRendererEvent, payload: string | { dataUrl: string; sequence: number }) => {
    void Promise.resolve().then(() => handler(typeof payload === "string" ? payload : payload.dataUrl)).finally(() => {
      if (typeof payload !== "string") ipcRenderer.send(IpcChannels.projectionFramePresented, payload.sequence);
    }).catch(() => undefined);
  };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

const asio: import("../src/shared/asio").AsioApi = {
  list: name => ipcRenderer.invoke("asio:list", name),
  panel: name => ipcRenderer.invoke("asio:panel", name),
  start: (name, token, rate) => ipcRenderer.invoke("asio:start", name, token, rate),
  stop: token => ipcRenderer.send("asio:stop", token),
  subscribe: (token, listener) => {
    const receive = (_event: Electron.IpcRendererEvent, packet: import("../src/shared/asio").AsioPacket) => {
      if (packet.token !== token) return;
      try { listener(packet); } finally { if ("samples" in packet) ipcRenderer.send("asio:ack", packet.token); }
    };
    ipcRenderer.on("asio:packet", receive);
    return () => ipcRenderer.off("asio:packet", receive);
  }
};
const api = {
  asio: process.platform === "win32" ? asio : undefined,
  listBackgroundMedia: (): Promise<import("../src/shared/backgrounds").BackgroundMedia[]> => ipcRenderer.invoke(IpcChannels.listBackgroundMedia),
  importBackgroundMedia: (kind: "image" | "video"): Promise<import("../src/shared/backgrounds").BackgroundImportResult> => ipcRenderer.invoke(IpcChannels.importBackgroundMedia, kind),
  deleteBackgroundMedia: (id: string): Promise<import("../src/shared/backgrounds").BackgroundDeleteResult> => ipcRenderer.invoke(IpcChannels.deleteBackgroundMedia, id),
  getVirtualCameraStatus: (): Promise<import("../src/shared/virtualCamera").VirtualCameraStatus> => ipcRenderer.invoke(IpcChannels.getVirtualCameraStatus),
  configureVirtualCamera: (action: "install" | "uninstall" | "start" | "stop"): Promise<import("../src/shared/virtualCamera").VirtualCameraStatus> => ipcRenderer.invoke(IpcChannels.configureVirtualCamera, action),
  sendVirtualCameraFrame: (frame: import("../src/shared/virtualCamera").VirtualCameraFrame): Promise<boolean> => ipcRenderer.invoke(IpcChannels.virtualCameraFrame, frame),
  onVirtualCameraStatus: (callback: (status: import("../src/shared/virtualCamera").VirtualCameraStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: import("../src/shared/virtualCamera").VirtualCameraStatus) => callback(status);
    ipcRenderer.on(IpcChannels.virtualCameraStatus, listener);
    return () => ipcRenderer.removeListener(IpcChannels.virtualCameraStatus, listener);
  },
  getAudioPluginStatus: (): Promise<import("../src/shared/audioPlugins").AudioPluginStatus> => ipcRenderer.invoke(IpcChannels.getAudioPluginStatus),
  configureAudioPlugin: (action: import("../src/shared/audioPlugins").AudioPluginAction): Promise<import("../src/shared/audioPlugins").AudioPluginStatus> => ipcRenderer.invoke(IpcChannels.configureAudioPlugin, action),
  sendAudioPluginBlock: (block: import("../src/shared/audioPlugins").AudioPluginBlock) => ipcRenderer.send(IpcChannels.audioPluginBlock, block),
  onAudioPluginBlock: (callback: (block: import("../src/shared/audioPlugins").AudioPluginBlock) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, block: import("../src/shared/audioPlugins").AudioPluginBlock) => callback(block);
    ipcRenderer.on(IpcChannels.audioPluginBlock, listener);
    return () => ipcRenderer.removeListener(IpcChannels.audioPluginBlock, listener);
  },
  onAudioPluginStatus: (callback: (status: import("../src/shared/audioPlugins").AudioPluginStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: import("../src/shared/audioPlugins").AudioPluginStatus) => callback(status);
    ipcRenderer.on(IpcChannels.audioPluginStatus, listener);
    return () => ipcRenderer.removeListener(IpcChannels.audioPluginStatus, listener);
  },
  readYouTubeChat: (id: string, pageToken?: string): Promise<import("../src/shared/types").YouTubeChatResult> => ipcRenderer.invoke(IpcChannels.readYouTubeChat, id, pageToken),
  sendYouTubeChat: (id: string, text: string): Promise<import("../src/shared/types").YouTubeChatResult> => ipcRenderer.invoke(IpcChannels.sendYouTubeChat, id, text),
  getYouTubeBroadcastStatus: (id: string): Promise<import("../src/shared/types").YouTubeBroadcastStatus> => ipcRenderer.invoke(IpcChannels.getYouTubeBroadcastStatus, id),
  openYouTubeBroadcast: (id: string): Promise<void> => ipcRenderer.invoke(IpcChannels.openYouTubeBroadcast, id),
  sendProgramVideoFrame: (frame: NativeCaptureFrame) => ipcRenderer.send(IpcChannels.programVideoFrame,frame),
  onProgramVideoFrame: (callback:(frame:NativeCaptureFrame)=>void) => {
    const listener=(_event:Electron.IpcRendererEvent,frame:NativeCaptureFrame&{sequence:number})=>{
      try{callback(frame);}finally{ipcRenderer.send(IpcChannels.programVideoPresented,frame.sequence);}
    };
    ipcRenderer.on(IpcChannels.programVideoFrame,listener);return()=>ipcRenderer.removeListener(IpcChannels.programVideoFrame,listener);
  },
  getHardwareCapabilities: (): Promise<HardwareCapabilities> => ipcRenderer.invoke(IpcChannels.getHardwareCapabilities),
  startCursorFreeCapture: (sourceId: string, fps?: number, options?: NativeCaptureOptions): Promise<string | null> => ipcRenderer.invoke(IpcChannels.startCursorFreeCapture, sourceId, fps, options),
  stopCursorFreeCapture: (id: string): Promise<void> => ipcRenderer.invoke(IpcChannels.stopCursorFreeCapture, id),
  onCursorFreeFrame: (callback: (frame: NativeCaptureFrame) => void | Promise<void>) => {
    const listener = (_event: Electron.IpcRendererEvent, frame: NativeCaptureFrame & { sequence?: number }) => {
      void Promise.resolve().then(() => callback(frame)).finally(() => {
        if (frame.sequence !== undefined) ipcRenderer.send(IpcChannels.cursorFreeFramePresented, frame.id, frame.sequence);
      }).catch(() => undefined);
    };
    ipcRenderer.on(IpcChannels.cursorFreeFrame, listener);
    return () => ipcRenderer.removeListener(IpcChannels.cursorFreeFrame, listener);
  },
  getProgramState: (): Promise<ProgramState | null> => ipcRenderer.invoke(IpcChannels.getProgramState),
  listDisplays: (): Promise<DisplaySource[]> => ipcRenderer.invoke(IpcChannels.listDisplays),
  listProjectionDisplays: (): Promise<ProjectionDisplay[]> => ipcRenderer.invoke(IpcChannels.listProjectionDisplays),
  identifyProjectionDisplays: (): Promise<void> => ipcRenderer.invoke(IpcChannels.identifyProjectionDisplays),
  getSettings: (): Promise<Settings> => ipcRenderer.invoke(IpcChannels.getSettings),
  updateSettings: (update: SettingsUpdate): Promise<Settings> => ipcRenderer.invoke(IpcChannels.updateSettings, update),
  selectSaveDirectory: (): Promise<string | null> => ipcRenderer.invoke(IpcChannels.selectSaveDirectory),
  saveRecording: (payload: SaveRecordingPayload): Promise<SaveRecordingResult> => ipcRenderer.invoke(IpcChannels.saveRecording, payload),
  beginRecording: (): Promise<{ sessionId: string }> => ipcRenderer.invoke(IpcChannels.beginRecording),
  appendRecordingChunk: (payload: RecordingChunkPayload): Promise<boolean> => ipcRenderer.invoke(IpcChannels.appendRecordingChunk, payload),
  finishRecording: (payload: RecordingSessionPayload): Promise<SaveRecordingResult> => ipcRenderer.invoke(IpcChannels.finishRecording, payload),
  cancelRecording: (payload: RecordingSessionPayload): Promise<boolean> => ipcRenderer.invoke(IpcChannels.cancelRecording, payload),
  openFolder: (filePath: string): Promise<boolean> => ipcRenderer.invoke(IpcChannels.openFolder, filePath),
  openProjection: (displayIds: string[]): Promise<boolean> => ipcRenderer.invoke(IpcChannels.openProjection, displayIds),
  closeProjection: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.closeProjection),
  openLowerThird: (displayId: string): Promise<boolean> => ipcRenderer.invoke(IpcChannels.openLowerThird, displayId),
  closeLowerThird: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.closeLowerThird),
  openMultiview: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.openMultiview),
  closeMultiview: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.closeMultiview),
  getUpdateStatus: (): Promise<UpdateStatusPayload> => ipcRenderer.invoke(IpcChannels.getUpdateStatus),
  checkForUpdates: (): Promise<UpdateStatusPayload> => ipcRenderer.invoke(IpcChannels.checkForUpdates),
  downloadUpdate: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.downloadUpdate),
  installUpdate: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.installUpdate),
  openReleasePage: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.openReleasePage),
  startStream: (payload: StreamStartPayload): Promise<StreamStartResult> =>
    ipcRenderer.invoke(IpcChannels.startStream, payload),
  stopStream: (): Promise<StreamStopResult> => ipcRenderer.invoke(IpcChannels.stopStream),
  sendStreamChunk: (payload: Uint8Array): Promise<boolean> => ipcRenderer.invoke(IpcChannels.streamChunk, payload),
  getStreamLogPath: (): Promise<string | null> => ipcRenderer.invoke(IpcChannels.getStreamLogPath),
  getStreamLogContent: (payload: { maxLines?: number }): Promise<string> =>
    ipcRenderer.invoke(IpcChannels.getStreamLogContent, payload),
  getStreamingCapabilities: (): Promise<{ encoders: StreamingEncoder[]; secureStorageAvailable: boolean }> =>
    ipcRenderer.invoke(IpcChannels.getStreamingCapabilities),
  getStoredStreamKey: (payload?: { destinationId?: string }): Promise<string | null> =>
    ipcRenderer.invoke(IpcChannels.getStoredStreamKey, payload),
  setStoredStreamKey: (payload: { destinationId?: string; streamKey: string }): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.setStoredStreamKey, payload),
  clearStoredStreamKey: (payload?: { destinationId?: string }): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.clearStoredStreamKey, payload),
  startNetworkOutput: (payload: { port: number; operatorPin: string; remoteUrl?: string }): Promise<NetworkOutputStatus> =>
    ipcRenderer.invoke(IpcChannels.startNetworkOutput, payload),
  stopNetworkOutput: (): Promise<NetworkOutputStatus> => ipcRenderer.invoke(IpcChannels.stopNetworkOutput),
  getNetworkOutputStatus: (): Promise<NetworkOutputStatus> => ipcRenderer.invoke(IpcChannels.getNetworkOutputStatus),
  publishRemoteState: (state: import("../src/shared/remoteControl").RemoteControlState) => ipcRenderer.send(IpcChannels.remoteControlState, state),
  replyRemoteCommand: (reply: import("../src/shared/remoteControl").RemoteCommandReply) => ipcRenderer.send(IpcChannels.remoteCommandReply, reply),
  onRemoteCommand: (handler: (request: import("../src/shared/remoteControl").RemoteCommandRequest & { expiresAt: number }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, request: import("../src/shared/remoteControl").RemoteCommandRequest & { expiresAt: number }) => handler(request);
    ipcRenderer.on(IpcChannels.remoteCommand, listener);
    return () => ipcRenderer.removeListener(IpcChannels.remoteCommand, listener);
  },
  exportClip: (payload: ExportClipPayload): Promise<ExportClipResult> =>
    ipcRenderer.invoke(IpcChannels.exportClip, payload),
  selectMediaFile: (payload: { kind: "image" | "video" | "audio" }): Promise<MediaFileResult | null> =>
    ipcRenderer.invoke(IpcChannels.selectMediaFile, payload),
  createBrowserSource: (payload: BrowserSourcePayload): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.createBrowserSource, payload),
  updateBrowserSource: (payload: BrowserSourcePayload): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.updateBrowserSource, payload),
  destroyBrowserSource: (payload: { sourceId: string }): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.destroyBrowserSource, payload),
  fetchScripture: (payload: ScriptureFetchPayload): Promise<ScriptureFetchResult> =>
    ipcRenderer.invoke(IpcChannels.fetchScripture, payload),
  listScriptureLibraries: (): Promise<ScriptureLibrarySummary[]> =>
    ipcRenderer.invoke(IpcChannels.listScriptureLibraries),
  lookupScriptureLibrary: (payload: ScriptureLibraryLookupPayload): Promise<ScriptureFetchResult> =>
    ipcRenderer.invoke(IpcChannels.lookupScriptureLibrary, payload),
  importScriptureLibrary: (): Promise<ScriptureLibrarySummary | null> =>
    ipcRenderer.invoke(IpcChannels.importScriptureLibrary),
  downloadScriptureLibrary: (payload: ScriptureLibraryDownloadPayload): Promise<ScriptureLibrarySummary> =>
    ipcRenderer.invoke(IpcChannels.downloadScriptureLibrary, payload),
  saveScripturePassage: (payload: ScriptureFetchResult): Promise<ScriptureLibrarySummary> =>
    ipcRenderer.invoke(IpcChannels.saveScripturePassage, payload),
  removeScriptureLibrary: (payload: ScriptureLibraryRemovePayload): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.removeScriptureLibrary, payload),
  getScriptureLibraryCatalog: (libraryId: string): Promise<ScriptureLibraryCatalog> =>
    ipcRenderer.invoke(IpcChannels.getScriptureLibraryCatalog, libraryId),
  saveRemoteSong: (title: string, lyrics: string) => ipcRenderer.invoke(IpcChannels.saveRemoteSong, title, lyrics),
  listSongs: (): Promise<SongLibraryEntry[]> => ipcRenderer.invoke(IpcChannels.listSongs),
  importSong: (): Promise<SongLibraryEntry | null> => ipcRenderer.invoke(IpcChannels.importSong),
  downloadSong: (payload: SongDownloadPayload): Promise<SongLibraryEntry> =>
    ipcRenderer.invoke(IpcChannels.downloadSong, payload),
  removeSong: (payload: SongRemovePayload): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.removeSong, payload),
  authorizeStreaming: (payload: StreamingAuthorizationPayload): Promise<StreamingAuthorizationResult> =>
    ipcRenderer.invoke(IpcChannels.authorizeStreaming, payload),
  getStreamingCredentialStatus: (provider: StreamingCredentialProvider): Promise<StreamingCredentialStatus> =>
    ipcRenderer.invoke(IpcChannels.getStreamingCredentialStatus, provider),
  setStreamingCredentials: (payload: StreamingCredentialInput): Promise<StreamingCredentialStatus> =>
    ipcRenderer.invoke(IpcChannels.setStreamingCredentials, payload),
  clearStreamingCredentials: (provider: StreamingCredentialProvider): Promise<StreamingCredentialStatus> =>
    ipcRenderer.invoke(IpcChannels.clearStreamingCredentials, provider),
  disconnectStreamingAccount: (provider: StreamingCredentialProvider): Promise<StreamingCredentialStatus> =>
    ipcRenderer.invoke(IpcChannels.disconnectStreamingAccount, provider),
  downloadUserGuide: (): Promise<string | null> => ipcRenderer.invoke(IpcChannels.downloadUserGuide),
  updateProgramState: (state: ProgramState) => ipcRenderer.send(IpcChannels.updateProgramState, state),
  sendProjectionSignal: (signal: ProjectionSignal) => ipcRenderer.send(IpcChannels.projectionSignal, signal),
  onProjectionSignal: (handler: (signal: ProjectionSignal) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, signal: ProjectionSignal) => handler(signal);
    ipcRenderer.on(IpcChannels.projectionSignal, listener);
    return () => ipcRenderer.removeListener(IpcChannels.projectionSignal, listener);
  },
  sendProgramFrame: (dataUrl: string) => ipcRenderer.send(IpcChannels.programFrame, dataUrl),
  sendNetworkPicture: (dataUrl: string) => ipcRenderer.send(IpcChannels.networkPicture, dataUrl),
  onNetworkPictureRequested: (callback: () => void) => {
    ipcRenderer.on(IpcChannels.networkPictureRequested, callback);
    return () => { ipcRenderer.removeListener(IpcChannels.networkPictureRequested, callback); };
  },
  sendLowerThirdFrame: (dataUrl: string) => ipcRenderer.send(IpcChannels.lowerThirdFrame, dataUrl),
  sendMultiviewData: (payload: MultiviewPayload) => ipcRenderer.send(IpcChannels.multiviewData, payload),
  sendMultiviewAction: (action: MultiviewAction) => ipcRenderer.send(IpcChannels.multiviewAction, action),
  onStreamStatus: (handler: (payload: StreamStatusPayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: StreamStatusPayload) => handler(payload);
    ipcRenderer.on(IpcChannels.streamStatus, listener);
    return () => ipcRenderer.removeListener(IpcChannels.streamStatus, listener);
  },
  onProgramFrame: (handler: (dataUrl: string) => void | Promise<void>) => subscribeOutputFrame(IpcChannels.programFrame, handler),
  onLowerThirdFrame: (handler: (dataUrl: string) => void | Promise<void>) => subscribeOutputFrame(IpcChannels.lowerThirdFrame, handler),
  onBrowserFrame: (handler: (payload: BrowserFramePayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: BrowserFramePayload) => handler(payload);
    ipcRenderer.on(IpcChannels.browserFrame, listener);
    return () => ipcRenderer.removeListener(IpcChannels.browserFrame, listener);
  },
  onProgramState: (handler: (state: ProgramState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ProgramState) => handler(payload);
    ipcRenderer.on(IpcChannels.programState, listener);
    return () => ipcRenderer.removeListener(IpcChannels.programState, listener);
  },
  onProjectionOpened: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(IpcChannels.projectionOpened, listener);
    return () => ipcRenderer.removeListener(IpcChannels.projectionOpened, listener);
  },
  onHotkey: (handler: (action: HotkeyAction) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { action: HotkeyAction }) => handler(payload.action);
    ipcRenderer.on(IpcChannels.hotkey, listener);
    return () => ipcRenderer.removeListener(IpcChannels.hotkey, listener);
  },
  onProjectionClosed: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(IpcChannels.projectionClosed, listener);
    return () => ipcRenderer.removeListener(IpcChannels.projectionClosed, listener);
  },
  onLowerThirdOpened: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(IpcChannels.lowerThirdOpened, listener);
    return () => ipcRenderer.removeListener(IpcChannels.lowerThirdOpened, listener);
  },
  onLowerThirdClosed: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(IpcChannels.lowerThirdClosed, listener);
    return () => ipcRenderer.removeListener(IpcChannels.lowerThirdClosed, listener);
  },
  onMultiviewOpened: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(IpcChannels.multiviewOpened, listener);
    return () => ipcRenderer.removeListener(IpcChannels.multiviewOpened, listener);
  },
  onMultiviewClosed: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(IpcChannels.multiviewClosed, listener);
    return () => ipcRenderer.removeListener(IpcChannels.multiviewClosed, listener);
  },
  onMultiviewData: (handler: (payload: MultiviewPayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: MultiviewPayload) => handler(payload);
    ipcRenderer.on(IpcChannels.multiviewData, listener);
    return () => ipcRenderer.removeListener(IpcChannels.multiviewData, listener);
  },
  onMultiviewAction: (handler: (action: MultiviewAction) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, action: MultiviewAction) => handler(action);
    ipcRenderer.on(IpcChannels.multiviewAction, listener);
    return () => ipcRenderer.removeListener(IpcChannels.multiviewAction, listener);
  },
  onUpdateStatus: (handler: (status: UpdateStatusPayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: UpdateStatusPayload) => handler(status);
    ipcRenderer.on(IpcChannels.updateStatus, listener);
    return () => ipcRenderer.removeListener(IpcChannels.updateStatus, listener);
  },
  onRemoteOperatorAction: (handler: (action: RemoteOperatorAction) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, action: RemoteOperatorAction) => handler(action);
    ipcRenderer.on(IpcChannels.remoteOperatorAction, listener);
    return () => ipcRenderer.removeListener(IpcChannels.remoteOperatorAction, listener);
  },
  onProjectionDisplaysChanged: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(IpcChannels.projectionDisplaysChanged, listener);
    return () => ipcRenderer.removeListener(IpcChannels.projectionDisplaysChanged, listener);
  },
  onAppCommand: (handler: (command: AppCommand) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, command: AppCommand) => handler(command);
    ipcRenderer.on(IpcChannels.appCommand, listener);
    return () => ipcRenderer.removeListener(IpcChannels.appCommand, listener);
  }
};

contextBridge.exposeInMainWorld("dualcast", api);

contextBridge.exposeInMainWorld("veloraB1", (callback:(rate:number,data?:Uint8Array)=>void,bus=1)=>{
 if(![1,2,3].includes(bus)) throw Error('Invalid Velora feed');
 const channel=bus===1?'velora:audio':'velora:audio'+bus;
 const listener=(_:Electron.IpcRendererEvent,rate:number,data?:Uint8Array)=>callback(rate,data);
 ipcRenderer.on(channel,listener);
 ipcRenderer.send("velora:toggle",true,bus);
 return ()=>{ipcRenderer.off(channel,listener);ipcRenderer.send("velora:toggle",false,bus)};
});
