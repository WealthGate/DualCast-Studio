import { getSanctuaryDisplayState } from "./utils/sanctuaryContent";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import Header from "./components/Header";
import BackgroundsPanel from "./components/BackgroundsPanel";
import SettingsPanel from "./components/SettingsPanel";
import StreamingPanel from "./components/StreamingPanel";
import ServiceSchedulePanel from "./components/ServiceSchedulePanel";
import PreviewProgram from "./components/PreviewProgram";
import VenuePanel from "./components/VenuePanel";
import EditorPanel from "./components/EditorPanel";
import SceneSourcesPanel from "./components/SceneSourcesPanel";
import ScenesPanel from "./components/ScenesPanel";
import SanctuaryDisplaysPanel from "./components/SanctuaryDisplaysPanel";
import AudioMixerPanel from "./components/AudioMixerPanel";
import TransitionsPanel from "./components/TransitionsPanel";
import ProductionControlsPanel from "./components/ProductionControlsPanel";
import DockWorkspace, { DockPanelDefinition } from "./components/DockWorkspace";
import UpdateBanner from "./components/UpdateBanner";
import LowerThirdPanel from "./components/LowerThirdPanel";
import ScripturePanel from "./components/ScripturePanel";
import ProfileManager, { ProfileManagerIntent } from "./components/ProfileManager";
import AutoConfigurationWizard from "./components/AutoConfigurationWizard";
import ServiceFinder from "./components/ServiceFinder";
import { useAppStore } from "./store/useAppStore";
import { useConnectedDisplays } from "./store/useConnectedDisplays";
import { useProgramRecorder } from "./hooks/useProgramRecorder";
import { useProgramStreamer } from "./hooks/useProgramStreamer";
import { useVirtualCamera } from "./hooks/useVirtualCamera";
import { useRemoteControl } from "./hooks/useRemoteControl";
import { UpdateStatusPayload, WorkspaceViewMode } from "../shared/types";
import { resolveInterfaceTheme } from "../shared/interfaceThemes";

const App: React.FC = () => {
  const programCanvasRef = useRef<HTMLCanvasElement>(null);
  const [viewMode, setViewMode] = useState<WorkspaceViewMode>(() => {
    const saved = localStorage.getItem("openchurch:view-mode");
    if (saved === "program" || saved === "program-only") return "program-only";
    if (saved === "program-focus") return "program-focus";
    return "studio";
  });
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusPayload | null>(null);
  const [showUpdateStatus, setShowUpdateStatus] = useState(false);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [dockFocus, setDockFocus] = useState<{ panelId: string; token: number } | null>(null);
  const [profileManagerIntent, setProfileManagerIntent] = useState<ProfileManagerIntent | null>(null);
  const [showAutoConfiguration, setShowAutoConfiguration] = useState(false);
  const [showServiceFinder, setShowServiceFinder] = useState(false);
  const [streamStartRequest, setStreamStartRequest] = useState(0);

  const {
    setSettings,
    setStudioState,
    refreshDisplays,
    selectPreviewScene,
    setProgramScene,
    takeToProgram,
    cutToBlack,
    clearCutToBlack,
    toggleFreeze,
    setManualBlend,
    isRecording,
    programSceneId,
    programSceneSnapshot,
    programSources,
    presentedProgram,
    displayTextMode,
    isLowerThirdHidden,
    isCutToBlack,
    blankScreens,
    isFrozen,
    settings
  } = useAppStore();

  const recorder = useProgramRecorder(programCanvasRef);
  const streamer = useProgramStreamer(programCanvasRef);
  const virtualCamera = useVirtualCamera(programCanvasRef);
  useRemoteControl(recorder, streamer.status);

  const focusDock = (panelId: string) => setDockFocus({ panelId, token: Date.now() + Math.random() });

  useEffect(() => {
    const openFinder = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey ||
          (!event.metaKey && !event.ctrlKey) || event.key.toLowerCase() !== "k" || profileManagerIntent || showAutoConfiguration) return;
      event.preventDefault();
      setShowServiceFinder(true);
    };
    window.addEventListener("keydown", openFinder);
    return () => window.removeEventListener("keydown", openFinder);
  }, [profileManagerIntent, showAutoConfiguration]);

  useEffect(() => {
    const refresh = () => void useConnectedDisplays.getState().refresh();
    refresh();
    const off = window.dualcast.onProjectionDisplaysChanged(refresh);
    window.addEventListener("focus", refresh);
    return () => { off(); window.removeEventListener("focus", refresh); };
  }, []);

  useEffect(() => window.dualcast.onAppCommand((command) => {
    if (command === "open-settings") focusDock("system");
    else if (command === "open-backgrounds") focusDock("backgrounds");
    else if (command === "open-displays") focusDock("displays");
    else if (command === "open-stream-setup") focusDock("streaming");
    else if (command === "open-auto-config") setShowAutoConfiguration(true);
    else if (command === "profile-new") setProfileManagerIntent("new");
    else if (command === "profile-duplicate") setProfileManagerIntent("duplicate");
    else if (command === "profile-manage") setProfileManagerIntent("manage");
    else if (command === "toggle-studio") setViewMode((current) => current === "studio" ? "program-focus" : "studio");
  }), []);

  useLayoutEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: light)");
    const applyTheme = () => {
      document.documentElement.dataset.theme = resolveInterfaceTheme(settings.theme, mediaQuery.matches);
    };
    applyTheme();
    mediaQuery.addEventListener("change", applyTheme);
    return () => mediaQuery.removeEventListener("change", applyTheme);
  }, [settings.theme]);

  useEffect(() => {
    localStorage.setItem("openchurch:view-mode", viewMode);
    if (viewMode !== "studio") setManualBlend(0);
  }, [setManualBlend, viewMode]);

  useEffect(() => {
    const init = async () => {
      try {
        const settings = await window.dualcast.getSettings();
        setSettings(settings);
        setStudioState(settings.studioState);
        try {
          await refreshDisplays();
        } catch {
          setStartupError("Display and window sources could not be listed. Check screen-recording permission, then restart the studio.");
        }
        if (settings.networkOutput.enabled) {
          await window.dualcast.startNetworkOutput({
            port: settings.networkOutput.port,
            operatorPin: settings.networkOutput.operatorPin,
            remoteUrl: settings.networkOutput.remoteUrl
          });
        }
      } catch (error) {
        setStartupError(error instanceof Error ? error.message : "The studio settings could not be loaded.");
        try {
          const settings = await window.dualcast.getSettings();
          if (settings.networkOutput.enabled) {
            const updated = await window.dualcast.updateSettings({
              networkOutput: { ...settings.networkOutput, enabled: false }
            });
            setSettings(updated);
          }
        } catch {
          // The visible startup error provides the recovery path.
        }
      }
    };
    init();
  }, [refreshDisplays, setSettings, setStudioState]);

  useEffect(() => {
    const state = useAppStore.getState();
    const output = presentedProgram ? {
      ...state,
      programSceneSnapshot: presentedProgram.scene,
      programSources: presentedProgram.sources,
      settings: { ...settings, lowerThird: { ...settings.lowerThird, programSlideId: presentedProgram.slideId } }
    } : state;
    window.dualcast.updateProgramState({
      outputExitDurationMs: settings.lowerThird.animationDurationMs,
      frameRate: settings.frameRate,
      programSceneId: presentedProgram ? presentedProgram.scene?.id ?? null : programSceneId,
      isCutToBlack,
      blankScreens,
      isFrozen,
      qualityPreset: settings.qualityPreset,
      sanctuary: getSanctuaryDisplayState(output),
      backgrounds: settings.displayBackgrounds
    });
  }, [presentedProgram, programSceneId, programSceneSnapshot, programSources, displayTextMode, isLowerThirdHidden, isCutToBlack, blankScreens, isFrozen, settings.qualityPreset, settings.frameRate, settings.sanctuaryDisplay, settings.lowerThird, settings.displayBackgrounds]);

  useEffect(() => {
    const unsubscribe = window.dualcast.onHotkey((action) => {
      if (action === "toggle-record") {
        if (isRecording) {
          recorder.stopRecording();
        } else {
          recorder.startRecording();
        }
      }
      if (action === "take") {
        takeToProgram();
      }
      if (action === "cut-black") {
        if (isCutToBlack) {
          clearCutToBlack();
        } else {
          cutToBlack();
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, [clearCutToBlack, cutToBlack, isCutToBlack, isRecording, recorder, takeToProgram]);

  useEffect(() => {
    const unsubscribe = window.dualcast.onRemoteOperatorAction((action) => {
      if (action === "toggle-record") {
        if (isRecording) {
          recorder.stopRecording();
        } else {
          recorder.startRecording();
        }
      } else if (action === "take") {
        takeToProgram();
      } else if (action === "cut-black") {
        if (isCutToBlack) {
          clearCutToBlack();
        } else {
          cutToBlack();
        }
      } else if (action === "toggle-freeze") {
        toggleFreeze();
      }
    });
    return () => unsubscribe();
  }, [
    clearCutToBlack,
    cutToBlack,
    isCutToBlack,
    isRecording,
    recorder,
    takeToProgram,
    toggleFreeze
  ]);

  useEffect(() => {
    const unsubscribe = window.dualcast.onMultiviewAction((action) => {
      if (action.action === "preview") {
        selectPreviewScene(action.sceneId);
      } else {
        setProgramScene(action.sceneId);
      }
    });
    return () => unsubscribe();
  }, [selectPreviewScene, setProgramScene]);

  useEffect(() => {
    let active = true;
    const unsubscribe = window.dualcast.onUpdateStatus((status) => {
      if (!active) {
        return;
      }
      setUpdateStatus(status);
      if (status.state === "available" || status.state === "downloading" || status.state === "downloaded") {
        setShowUpdateStatus(true);
      }
    });
    window.dualcast.getUpdateStatus().then((status) => {
      if (active) {
        setUpdateStatus(status);
        if (status.state === "available" || status.state === "downloading" || status.state === "downloaded") {
          setShowUpdateStatus(true);
        }
      }
    }).catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const handleCheckForUpdates = () => {
    setShowUpdateStatus(true);
    window.dualcast.checkForUpdates().then(setUpdateStatus).catch(() => undefined);
  };

  const handleDownloadUpdate = () => {
    setShowUpdateStatus(true);
    window.dualcast.downloadUpdate().catch(() => undefined);
  };

  const handleInstallUpdate = () => {
    window.dualcast.installUpdate().catch(() => undefined);
  };

  const dockPanels: DockPanelDefinition[] = [
    { id: "schedule", title: "Schedule", content: <ServiceSchedulePanel onOpenItem={item => {
      if (item.kind === "slides") focusDock(item.slides[0]?.kind === "scripture" ? "scripture" : "lower-third");
      else if (item.kind === "scene") focusDock("sources");
    }} /> },
    { id: "scenes", title: "Scenes", content: <ScenesPanel directToProgram={viewMode === "program-focus"} /> },
    { id: "sources", title: "Sources", content: <SceneSourcesPanel followProgram={viewMode === "program-focus"} /> },
    { id: "audio", title: "Audio Mixer", content: <AudioMixerPanel /> },
    { id: "transitions", title: "Scene Transitions", content: <TransitionsPanel canBlend={viewMode === "studio"} /> },
    {
      id: "controls",
      title: "Controls",
      content: (
        <ProductionControlsPanel
          virtualCamera={virtualCamera}
          onStartRecording={recorder.startRecording}
          onStopRecording={recorder.stopRecording}
          onOpenFolder={recorder.openRecordingFolder}
          streamer={streamer}
          studioModeActive={viewMode === "studio"}
          onStartStreaming={() => { focusDock("streaming"); setStreamStartRequest((value) => value + 1); }}
          onOpenStreamSetup={() => focusDock("streaming")}
          onToggleStudioMode={() => setViewMode((current) => current === "studio" ? "program-focus" : "studio")}
          onOpenSettings={() => focusDock("system")}
          onOpenBackgrounds={() => focusDock("backgrounds")}
          onOpenDisplays={() => focusDock("displays")}
          onOpenAutoConfiguration={() => setShowAutoConfiguration(true)}
        />
      )
    },
    {
      id: "streaming",
      title: "Live Streaming",
      content: <StreamingPanel streamer={streamer} startRequest={streamStartRequest} onOpenMixer={() => focusDock("audio")} />
    },
    { id: "venue", title: "Venue & Outputs", content: <VenuePanel /> },
    { id: "lower-third", title: "Lower Third Studio", content: <LowerThirdPanel onOpenBackgrounds={() => focusDock("backgrounds")} /> },
    { id: "scripture", title: "Scripture", content: <ScripturePanel /> },
    { id: "displays", title: "Sanctuary Displays", content: <SanctuaryDisplaysPanel onOpenBackgrounds={() => focusDock("backgrounds")} /> },
    { id: "backgrounds", title: "Backgrounds", content: <BackgroundsPanel onOpenDisplays={() => focusDock("displays")} /> },
    { id: "system", title: "System Settings", content: <SettingsPanel /> },
    { id: "editor", title: "Post Editor", content: <EditorPanel /> }
  ];

  return (
    <div className={`app-shell ${viewMode}-mode`}>
      <Header
        onOpenServiceFinder={() => setShowServiceFinder(true)}
        onOpenMultiview={() => window.dualcast.openMultiview()}
        onCheckForUpdates={handleCheckForUpdates}
        onDownloadUpdate={handleDownloadUpdate}
        onInstallUpdate={handleInstallUpdate}
        onDownloadUserGuide={() => window.dualcast.downloadUserGuide().catch(() => undefined)}
        updateStatus={updateStatus}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
      />
      {showUpdateStatus && updateStatus && updateStatus.state !== "idle" ? (
        <UpdateBanner
          status={updateStatus}
          onCheck={handleCheckForUpdates}
          onDownload={handleDownloadUpdate}
          onInstall={handleInstallUpdate}
          onOpenRelease={() => window.dualcast.openReleasePage()}
          onDismiss={() => setShowUpdateStatus(false)}
        />
      ) : null}
      {startupError ? (
        <section className="update-banner state-error" role="alert">
          <div className="update-copy"><strong>Studio startup warning</strong><span>{startupError}</span></div>
          <div className="update-actions"><button className="btn btn-outline" onClick={() => setStartupError(null)}>Dismiss</button></div>
        </section>
      ) : null}
      <DockWorkspace
        panels={dockPanels}
        center={<PreviewProgram programCanvasRef={programCanvasRef} viewMode={viewMode}
          reducePreview={streamer.reducePreview}
          streaming={["connecting", "live", "reconnecting"].includes(streamer.status)} />}
        focusRequest={dockFocus}
      />
      {profileManagerIntent ? <ProfileManager intent={profileManagerIntent} onClose={() => setProfileManagerIntent(null)} /> : null}
      {showAutoConfiguration ? <AutoConfigurationWizard onClose={() => setShowAutoConfiguration(false)} /> : null}
      {showServiceFinder ? <ServiceFinder onClose={() => setShowServiceFinder(false)} onOpenDock={(panel, showPreview) => {
        if (showPreview) setViewMode("studio");
        else if (viewMode === "program-only") setViewMode("program-focus");
        focusDock(panel);
      }} /> : null}
    </div>
  );
};

export default App;
