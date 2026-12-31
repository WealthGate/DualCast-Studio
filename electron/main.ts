import { registerVelora } from "./services/velora";
import { studioWindowBounds } from "./services/studioWindow";
import { sendToWindow } from "./services/safeSend";
import { getSettings } from "./services/settingsService";
import { registerAsio } from "./services/asio";
import { registerBackgroundMediaIpc } from "./services/backgroundMediaService";
import { registerVirtualCameraIpc, stopVirtualCamera } from "./services/virtualCameraService";
import { stopAllCursorFreeCaptures } from "./services/cursorFreeCaptureService";
import { configureGraphics } from "./services/hardwareService";
import { app, BrowserWindow, dialog, screen } from "electron";
import path from "path";
import { registerIpcHandlers } from "./services/ipc";
import { registerRemoteControlIpc } from "./services/remoteControlIpc";
import { stopNetworkOutput } from "./services/networkOutputService";
import log, { setupLogging } from "./services/logger";
import { configureHotkeys, registerHotkeys, unregisterHotkeys } from "./services/hotkeyService";
import { initializeUpdater, stopUpdater } from "./services/updateService";
import { cleanupRecordingSessions, cleanupStaleRecordingFiles } from "./services/recordingService";
import { forceStopStreaming } from "./services/streamingService";
import { cleanupEditorCommands } from "./services/editorService";
import { registerAudioPluginIpc, stopAudioPlugins } from "./services/audioPluginService";
import { declareAudioWorkletProtocol, registerAudioWorkletProtocol } from "./services/audioWorkletProtocol";
import { installApplicationMenu } from "./services/menuService";
import { requireTermsAcceptance } from "./services/termsService";
import { IpcChannels } from "../src/shared/ipc";
import { registerDisplayEscape } from "./services/displayEscapeService";
import { closeProjectionWindows, closeLowerThirdWindow, hasProjectionWindows } from "./services/projectionService";
import { closeMultiviewWindow, hasMultiviewWindow } from "./services/multiviewService";


const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL);
declareAudioWorkletProtocol();
if (isDev) {
  const devUserData = path.join(app.getPath("appData"), "OpenChurch Broadcast Studio Dev");
  app.setPath("userData", devUserData);
  app.setPath("cache", path.join(devUserData, "Cache"));
} else {
  app.setPath("userData", path.join(app.getPath("appData"), "DualCast Studio"));
}
configureGraphics(getSettings().graphicsMode);

let mainWindow: BrowserWindow | null = null;
app.on("browser-window-created", (_event, window) => {
  registerDisplayEscape(window, () => {
    if (!hasProjectionWindows() && !hasMultiviewWindow()) return false;
    void closeProjectionWindows();
    void closeLowerThirdWindow();
    closeMultiviewWindow();
    return true;
  }, () => mainWindow);
});
const hasSingleInstanceLock = app.requestSingleInstanceLock();

const createMainWindow = () => {
  mainWindow = new BrowserWindow({
    title: `OpenChurch Broadcast Studio v${app.getVersion()}`,
    ...studioWindowBounds(screen.getPrimaryDisplay().workArea),
    backgroundColor: "#0b0f14",
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.js"),
      backgroundThrottling: false
    }
  });

  const devServerUrl = isDev ? process.env.VITE_DEV_SERVER_URL : null;
  mainWindow.on("unresponsive", () => log.warn("Studio renderer unresponsive"));
  mainWindow.on("responsive", () => log.info("Studio renderer responsive again"));
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    log.error("Studio renderer exited", details.reason, details.exitCode);
    forceStopStreaming();
    stopVirtualCamera();
  });
  registerVelora(mainWindow.webContents);
  registerAsio(mainWindow.webContents);
  registerRemoteControlIpc(mainWindow.webContents);
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/renderer/index.html"));
  }

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
};

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized() || !mainWindow.isVisible()) {
        const area = screen.getDisplayMatching(mainWindow.getNormalBounds()).workArea;
        if (mainWindow.isMinimized()) mainWindow.restore();
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        const { minWidth, minHeight, ...bounds } = studioWindowBounds(area);
        mainWindow.setMinimumSize(minWidth, minHeight);
        mainWindow.setBounds(bounds);
      }
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    setupLogging();
    log.info("Studio started", app.getVersion());
    app.on("child-process-gone", (_event, details) => {
      if (details.reason !== "clean-exit") log.warn("Child process exited", details.type, details.reason, details.exitCode);
    });
    try {
      if (!await requireTermsAcceptance()) {
        app.quit();
        return;
      }
    } catch (error) {
      dialog.showErrorBox("Could not open the Terms and Conditions", error instanceof Error ? error.message : String(error));
      app.quit();
      return;
    }
    registerAudioWorkletProtocol(path.join(__dirname, "../dist/renderer"));
    await cleanupStaleRecordingFiles();
    createMainWindow();
    installApplicationMenu(() => mainWindow);
    registerIpcHandlers();
    if (mainWindow) registerAudioPluginIpc(mainWindow.webContents);
    if (mainWindow) registerVirtualCameraIpc(mainWindow.webContents);
    if (mainWindow) registerBackgroundMediaIpc(mainWindow.webContents);
    const notifyProjectionDisplaysChanged = () => {
      BrowserWindow.getAllWindows().forEach((window) => {
        if (!window.isDestroyed()) sendToWindow(window, IpcChannels.projectionDisplaysChanged);
      });
    };
    screen.on("display-added", notifyProjectionDisplaysChanged);
    screen.on("display-removed", notifyProjectionDisplaysChanged);
    screen.on("display-metrics-changed", notifyProjectionDisplaysChanged);
    try {
      registerHotkeys(() => mainWindow);
      configureHotkeys(getSettings().hotkeys);
    } catch (error) { console.warn(error); }
    initializeUpdater();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
        if (mainWindow) registerAudioPluginIpc(mainWindow.webContents);
        if (mainWindow) registerVirtualCameraIpc(mainWindow.webContents);
        if (mainWindow) registerBackgroundMediaIpc(mainWindow.webContents);
      }
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("will-quit", () => {
  void stopNetworkOutput();
  stopVirtualCamera();
  stopAudioPlugins();
  stopAllCursorFreeCaptures();
  unregisterHotkeys();
  stopUpdater();
  forceStopStreaming();
  cleanupRecordingSessions();
  cleanupEditorCommands();
});
