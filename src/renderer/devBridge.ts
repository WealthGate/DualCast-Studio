import { useAppStore } from "./store/useAppStore";
import packageJson from "../../package.json";

const noopUnsubscribe = () => undefined;
const unavailableVirtualCamera = async () => ({ supported: false, installed: false, state: "stopped" as const, name: "OpenChurch Virtual Camera", message: "Virtual Camera requires the Windows x64 desktop app." });
const emptyNetworkStatus = {
  running: false,
  port: 8787,
  programUrls: [],
  operatorUrls: []
};

const getDemoFrame = (label: string, color: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="${color}"/><circle cx="160" cy="74" r="32" fill="#ffffff" opacity=".16"/><text x="160" y="135" fill="#ffffff" font-family="Segoe UI, sans-serif" font-size="18" text-anchor="middle">${label}</text></svg>`)}`;

export const installDevelopmentBridge = () => {
  if (window.dualcast) {
    return;
  }

  window.dualcast = {
    listBackgroundMedia: async () => [],
    importBackgroundMedia: async () => { throw Error("Upload backgrounds in the desktop app."); },
    deleteBackgroundMedia: async () => { throw Error("Delete uploaded backgrounds in the desktop app."); },
    getVirtualCameraStatus: unavailableVirtualCamera,
    configureVirtualCamera: unavailableVirtualCamera,
    sendVirtualCameraFrame: async () => false,
    onVirtualCameraStatus: () => noopUnsubscribe,
    getAudioPluginStatus: async () => ({ supported: false, plugins: [], activeId: null, running: false, session: null, message: "Native VST plugins require the Windows x64 desktop app." }),
    configureAudioPlugin: async () => { throw new Error("Native plugins require the Windows x64 desktop app."); },
    sendAudioPluginBlock: () => undefined,
    onAudioPluginBlock: () => noopUnsubscribe,
    onAudioPluginStatus: () => noopUnsubscribe,
    readYouTubeChat: async () => ({ ok: false, message: "YouTube chat requires the desktop app." }),
    sendYouTubeChat: async () => ({ ok: false, message: "YouTube chat requires the desktop app." }),
    getYouTubeBroadcastStatus: async () => ({ ok: false, message: "YouTube status requires the desktop app." }),
    openYouTubeBroadcast: async () => undefined,
    sendProgramVideoFrame: () => undefined,
    onProgramVideoFrame: () => () => undefined,
    getHardwareCapabilities: async () => ({ platform: "browser", graphicsMode: "auto", accelerated: false, devices: [], streamEncoders: ["x264"], captureEncoders: [] }),
    startCursorFreeCapture: async () => null,
    stopCursorFreeCapture: async () => undefined,
    onCursorFreeFrame: () => () => undefined,
    getProgramState: async () => null,
    listDisplays: async () => [],
    listProjectionDisplays: async () => [
      { id: "demo-primary", name: "Primary display", isPrimary: true, size: { width: 1920, height: 1080 } },
      { id: "demo-sanctuary", name: "Sanctuary projector", isPrimary: false, size: { width: 1920, height: 1080 } }
    ],
    identifyProjectionDisplays: async () => { throw Error("Identify screens in the desktop app."); },
    getSettings: async () => useAppStore.getState().settings,
    updateSettings: async (update) => ({ ...useAppStore.getState().settings, ...update }),
    selectSaveDirectory: async () => null,
    saveRecording: async () => {
      throw new Error("Recording is available in the Electron desktop app.");
    },
    beginRecording: async () => { throw new Error("Recording is available in the Electron desktop app."); },
    appendRecordingChunk: async () => false,
    finishRecording: async () => { throw new Error("Recording is available in the Electron desktop app."); },
    cancelRecording: async () => false,
    openFolder: async () => false,
    openProjection: async () => false,
    closeProjection: async () => false,
    openLowerThird: async () => false,
    closeLowerThird: async () => false,
    openMultiview: async () => false,
    closeMultiview: async () => false,
    getUpdateStatus: async () => ({ state: "idle", currentVersion: packageJson.version }),
    checkForUpdates: async () => ({ state: "idle", currentVersion: packageJson.version, message: "Update checks run in the installed desktop app." }),
    downloadUpdate: async () => false,
    installUpdate: async () => false,
    openReleasePage: async () => false,
    startStream: async () => ({ ok: false, message: "Streaming is available in the Electron desktop app." }),
    stopStream: async () => ({ ok: true }),
    sendStreamChunk: async () => false,
    getStreamLogPath: async () => null,
    getStreamLogContent: async () => "",
    getStreamingCapabilities: async () => ({ encoders: ["x264"], secureStorageAvailable: false }),
    getStoredStreamKey: async () => null,
    setStoredStreamKey: async () => false,
    clearStoredStreamKey: async () => true,
    startNetworkOutput: async () => emptyNetworkStatus,
    stopNetworkOutput: async () => emptyNetworkStatus,
    getNetworkOutputStatus: async () => emptyNetworkStatus,
    publishRemoteState: () => undefined,
    replyRemoteCommand: () => undefined,
    onRemoteCommand: () => noopUnsubscribe,
    exportClip: async () => {
      throw new Error("Clip export is available in the Electron desktop app.");
    },
    selectMediaFile: async () => null,
    createBrowserSource: async () => false,
    updateBrowserSource: async () => false,
    destroyBrowserSource: async () => true,
    fetchScripture: async ({ reference }) => ({ reference, text: "Development preview: Scripture lookup runs in the Electron desktop app." }),
    listScriptureLibraries: async () => [],
    lookupScriptureLibrary: async ({ reference }) => ({ reference, text: "Development preview: offline Scripture libraries run in the Electron desktop app." }),
    importScriptureLibrary: async () => null,
    downloadScriptureLibrary: async () => { throw new Error("Scripture library downloads run in the Electron desktop app."); },
    saveScripturePassage: async () => ({ id: "saved-passages", name: "Saved Passages", passageCount: 1, savedPassages: true }),
    removeScriptureLibrary: async () => false,
    getScriptureLibraryCatalog: async (libraryId) => ({ libraryId, books: [] }),
    listSongs: async () => [],
    importSong: async () => null,
    downloadSong: async () => { throw new Error("Song downloads run in the Electron desktop app."); },
    removeSong: async () => false,
    authorizeStreaming: async () => ({ ok: false, message: "Account authorization runs in the Electron desktop app." }),
    getStreamingCredentialStatus: async (provider) => ({ provider, configured: false, source: "none", account: null }),
    setStreamingCredentials: async ({ provider }) => ({ provider, configured: true, source: "secure", account: null }),
    clearStreamingCredentials: async (provider) => ({ provider, configured: false, source: "none", account: null }),
    disconnectStreamingAccount: async (provider) => ({ provider, configured: false, source: "none", account: null }),
    downloadUserGuide: async () => null,
    onStreamStatus: () => noopUnsubscribe,
    updateProgramState: () => undefined,
    sendProgramFrame: () => undefined,
    sendNetworkPicture: () => undefined,
    onNetworkPictureRequested: () => () => undefined,
    sendProjectionSignal: () => undefined,
    onProjectionSignal: () => noopUnsubscribe,
    sendLowerThirdFrame: () => undefined,
    sendMultiviewData: () => undefined,
    sendMultiviewAction: () => undefined,
    onBrowserFrame: () => noopUnsubscribe,
    onProgramFrame: () => noopUnsubscribe,
    onLowerThirdFrame: () => noopUnsubscribe,
    onProgramState: () => noopUnsubscribe,
    onProjectionOpened: () => noopUnsubscribe,
    onProjectionDisplaysChanged: () => noopUnsubscribe,
    onProjectionClosed: () => noopUnsubscribe,
    onLowerThirdOpened: () => noopUnsubscribe,
    onLowerThirdClosed: () => noopUnsubscribe,
    onMultiviewOpened: () => noopUnsubscribe,
    onMultiviewClosed: () => noopUnsubscribe,
    onMultiviewData: (handler) => {
      const timeout = window.setTimeout(() => handler({
        previewSceneId: "scene-2",
        programSceneId: "scene-1",
        tiles: [
          { id: "scene:1", kind: "scene", name: "Main Sanctuary", sceneId: "scene-1", subtitle: "4 sources", dataUrl: getDemoFrame("Main Sanctuary", "#27324f") },
          { id: "scene:2", kind: "scene", name: "Worship Wide", sceneId: "scene-2", subtitle: "3 sources", dataUrl: getDemoFrame("Worship Wide", "#253f42") },
          { id: "scene:3", kind: "scene", name: "Sermon + Scripture", sceneId: "scene-3", subtitle: "5 sources", dataUrl: getDemoFrame("Sermon + Scripture", "#432d46") },
          { id: "camera:1", kind: "camera", name: "Pulpit Camera", sceneId: "scene-1", subtitle: "Routes Main Sanctuary", dataUrl: getDemoFrame("Pulpit Camera", "#453331") },
          { id: "camera:2", kind: "camera", name: "Choir Camera", sceneId: "scene-2", subtitle: "Routes Worship Wide", dataUrl: getDemoFrame("Choir Camera", "#293b54") }
        ]
      }), 50);
      return () => window.clearTimeout(timeout);
    },
    onMultiviewAction: () => noopUnsubscribe,
    onUpdateStatus: () => noopUnsubscribe,
    onHotkey: () => noopUnsubscribe,
    onRemoteOperatorAction: () => noopUnsubscribe,
    onAppCommand: () => noopUnsubscribe
  };
};
