import { create } from "zustand";
import {
  DisplaySource,
  LowerThirdSlide,
  SaveRecordingResult,
  Scene,
  SceneTransitionType,
  Settings,
  SettingsUpdate,
  Source,
  SourceGroup,
  SourceRect,
  StudioState
} from "../../shared/types";
import { normalizeStudioState } from "../../shared/settings";
import { removePresentationTextSources } from "../utils/presentationText";

const defaultStudioState: StudioState = {
  scenes: [{ id: "scene-1", name: "Scene 1", sourceIds: [] }],
  sources: {},
  groups: [],
  previewSceneId: "scene-1",
  programSceneId: "scene-1"
};

const defaultSettings: Settings = {
  saveDirectory: "",
  qualityPreset: "medium",
  outputResolution: "auto",
  graphicsMode: "auto",
  captureEncoder: "auto",
  displayResolution: "auto",
  streamResolution: "auto",
  frameRate: 30,
  audioMode: "system",
  microphoneDeviceId: null,
  microphoneGain: 1,
  audioEqualizer: { enabled: false, lowGainDb: 0, midGainDb: 0, highGainDb: 0 },
  lastDisplayId: null,
  streamRtmpUrl: "",
  streamPreset: "medium",
  streamFps: 30,
  streamAudioBitrate: 128,
  streamEncoder: "auto",
  streamPassthrough: true,
  streamAutoRecover: true,
  rememberStreamKey: false,
  streamDestinations: [{ id: "primary", name: "Primary Stream", rtmpUrl: "", enabled: true, platform: "custom" }],
  operatorStationName: "Main Director",
  operatorRole: "director",
  masterAudioGain: 1,
  theme: "system",
  lowerThird: {
    enabled: false,
    displayId: null,
    heightPercent: 28,
    position: "bottom",
    backgroundColor: "#101722",
    backgroundOpacity: 1,
    backgroundImageUrl: "",
    backgroundImageOpacity: 0.45,
    textColor: "#ffffff",
    fontSize: 48,
    fontFamily: "Segoe UI",
    bold: true,
    italic: false,
    underline: false,
    textAlign: "center",
    imageUrl: "",
    imagePosition: "left",
    bibleImageUrl: "",
    bibleImagePosition: "left",
    entranceAnimation: "fade",
    exitAnimation: "fade",
    animationDurationMs: 450,
    showOnProgram: true,
    maxLines: 0,
    slides: [],
    activeSlideId: null,
    programSlideId: null,
    allowMultipleTextLayers: false
  },
  networkOutput: {
    enabled: false,
    port: 8787,
    operatorPin: "",
    remoteUrl: ""
  },
  integrations: {
    songProvider: "local",
    songLibraryPath: "",
    songApiUrl: "",
    scriptureProvider: "api-bible",
    scriptureApiUrl: "https://api.scripture.api.bible/v1",
    scriptureApiKeyEnv: "OPENCHURCH_SCRIPTURE_API_KEY",
    scriptureBibleId: "",
    aiProvider: "disabled",
    aiBaseUrl: "https://api.openai.com/v1",
    aiModel: "gpt-5.6-sol",
    aiApiKeyEnv: "OPENAI_API_KEY",
    aiLiveCaptions: false,
    aiSermonSummary: false,
    aiHighlightDetection: false
  },
  studioState: defaultStudioState
};

// Mixer controls update the live graph immediately. Persist a burst as one
// ordered patch so dragging a fader doesn't synchronously rewrite the studio
// project on the Electron main thread for every pointer event.
let mixerBatch: { patch: SettingsUpdate; result: Promise<Settings>; flush: () => void } | undefined;
function saveSettingsPatch(patch: SettingsUpdate, mixer: boolean) {
  if (!mixer) {
    mixerBatch?.flush();
    return window.dualcast.updateSettings(patch);
  }
  if (!mixerBatch) {
    const pending: SettingsUpdate = {};
    let flush!: () => void;
    const result = new Promise<Settings>((resolve, reject) => {
      const timer = setTimeout(() => flush(), 120);
      flush = () => {
        clearTimeout(timer);
        mixerBatch = undefined;
        try { resolve(window.dualcast.updateSettings(pending)); }
        catch (error) { reject(error); }
      };
    });
    mixerBatch = { patch: pending, result, flush };
  }
  Object.assign(mixerBatch.patch, patch);
  return mixerBatch.result;
}
if (typeof window !== "undefined") window.addEventListener?.("pagehide", () => mixerBatch?.flush());

let settingsWriteRevision = 0;
const settingsKeyRevisions = new Map<keyof Settings, number>();
const pendingSettingsWrites = new Map<number, { previous: Settings; previousRevisions: Map<keyof Settings, number | undefined> }>();

const getId = () => (crypto?.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);

type ProgramSnapshot = {
  scene: Scene | null;
  sources: Record<string, Source>;
};

export type ProgramPicture = ProgramSnapshot & { slideId: string | null };

const createProgramSnapshot = (scene: Scene | null, sources: Record<string, Source>): ProgramSnapshot => {
  if (!scene) {
    return { scene: null, sources: {} };
  }
  const snapshotSources: Record<string, Source> = {};
  const sourceIds = scene.sourceIds.flatMap((sourceId) => {
    const source = sources[sourceId];
    if (!source) {
      return [];
    }
    const snapshotId = `program:${sourceId}`;
    snapshotSources[snapshotId] = {
      ...source,
      id: snapshotId,
      rect: { ...source.rect },
      crop: source.crop ? { ...source.crop } : undefined,
      data: { ...source.data },
      media: source.media ? { ...source.media } : undefined
    } as Source;
    return [snapshotId];
  });
  return {
    scene: { ...scene, sourceIds },
    sources: snapshotSources
  };
};

const defaultProgramSnapshot = createProgramSnapshot(defaultStudioState.scenes[0], defaultStudioState.sources);

type AppState = {
  displays: DisplaySource[];
  scenes: Scene[];
  sources: Record<string, Source>;
  groups: SourceGroup[];
  previewSceneId: string | null;
  programSceneId: string | null;
  programSceneSnapshot: Scene | null;
  programSources: Record<string, Source>;
  presentedProgram: ProgramPicture | null;
  programRevision: number;
  selectedSourceId: string | null;
  programAudioStream: MediaStream | null;
  audioInputIssues: Record<string, string>;
  programPlugin: import("../../shared/audioPlugins").AudioPluginStatus | null;
  isProgramAudioMonitoring: boolean;
  programAudioMonitorGain: number;
  isProjecting: boolean;
  isLowerThirdProjecting: boolean;
  projectionTargetIds: string[];
  blankScreens: string[];
  isLowerThirdHidden: boolean;
  toggleLowerThirdHidden: () => void;
  displayTextMode: import("../../shared/displayText").DisplayTextMode;
  setDisplayTextMode: (mode: import("../../shared/displayText").DisplayTextMode) => void;
  scriptureCueRequest: (import("../../shared/types").ScriptureFetchResult & { requestId: string; live: boolean }) | null;
  presentationGeneration: number;
  activeScheduleId: string;
  liveScheduleCue: { scheduleId: string; itemId: string; slide: number } | null;
  isCutToBlack: boolean;
  isFrozen: boolean;
  transitionType: SceneTransitionType;
  transitionDurationMs: number;
  manualBlend: number;
  programTransitionMode: "configured" | "none";
  isRecording: boolean;
  recordingSeconds: number;
  recordingResult: SaveRecordingResult | null;
  recordingError: string | null;
  settings: Settings;
  setDisplays: (displays: DisplaySource[]) => void;
  refreshDisplays: () => Promise<void>;
  setStudioState: (studioState: StudioState) => void;
  persistStudioState: () => Promise<void>;
  addScene: () => void;
  renameScene: (sceneId: string, name: string) => void;
  removeScene: (sceneId: string) => void;
  toggleSceneLocked: (sceneId: string) => void;
  toggleSceneEnabled: (sceneId: string) => void;
  selectPreviewScene: (sceneId: string) => void;
  setProgramScene: (sceneId: string, options?: { preserveProgramText: boolean }) => void;
  takeToProgram: () => void;
  stageLowerThird: (slides: LowerThirdSlide[], activeSlideId: string | null, live?: boolean) => Promise<void>;
  takeLowerThirdToProgram: () => Promise<void>;
  clearProgramText: () => Promise<void>;
  clearLowerThirdSlides: () => Promise<void>;
  hideScripture: () => Promise<void>;
  addPresentationSourceToScene: (sceneId: string, source: Omit<Source, "id">) => Promise<void>;
  addSourceToScene: (sceneId: string, source: Omit<Source, "id">) => void;
  removeSourceFromScene: (sceneId: string, sourceId: string) => void;
  deleteRemovedSource: (sourceId: string) => Promise<void>;
  moveSourceInScene: (sceneId: string, sourceId: string, direction: -1 | 1) => void;
  updateSourceRect: (sourceId: string, rect: SourceRect) => void;
  updateSource: (sourceId: string, update: Partial<Source>) => void;
  mixSource: (sourceId: string, update: Partial<Pick<Source, "volume" | "removedFromMixer" | "audioEnabled" | "audioScope" | "audioPreset" | "audioEffectStrength">>) => void;
  toggleSourceEnabled: (sourceId: string) => void;
  toggleSourceAudio: (sourceId: string) => void;
  toggleSourceLocked: (sourceId: string) => void;
  setSourceGroup: (sourceId: string, groupId: string | null) => void;
  addGroup: (name?: string) => string;
  renameGroup: (groupId: string, name: string) => void;
  removeGroup: (groupId: string) => void;
  setTransitionType: (value: SceneTransitionType) => void;
  applyTransition: (value: SceneTransitionType) => void;
  setTransitionDuration: (value: number) => void;
  setManualBlend: (value: number) => void;
  completeManualBlend: () => void;
  setSourceMediaPaused: (sourceId: string, paused: boolean) => void;
  restartSourceMedia: (sourceId: string) => void;
  setSelectedSourceId: (sourceId: string | null) => void;
  setProgramAudioStream: (stream: MediaStream | null) => void;
  setProgramAudioMonitoring: (enabled: boolean) => void;
  setProgramAudioMonitorGain: (gain: number) => void;
  setIsProjecting: (value: boolean) => void;
  setIsLowerThirdProjecting: (value: boolean) => void;
  setProjectionTargetIds: (displayIds: string[]) => void;
  cutToBlack: () => void;
  clearCutToBlack: () => void;
  toggleFreeze: () => void;
  setRecordingState: (isRecording: boolean) => void;
  setRecordingSeconds: (seconds: number | ((prev: number) => number)) => void;
  setRecordingResult: (result: SaveRecordingResult | null) => void;
  setRecordingError: (message: string | null) => void;
  setSettings: (settings: Settings) => void;
  updateSettings: (update: SettingsUpdate, origin?: "mixer") => Promise<void>;
};

export const useAppStore = create<AppState>((set, get) => ({
  displays: [],
  scenes: defaultStudioState.scenes,
  sources: defaultStudioState.sources,
  groups: defaultStudioState.groups,
  previewSceneId: defaultStudioState.previewSceneId,
  programSceneId: defaultStudioState.programSceneId,
  programSceneSnapshot: defaultProgramSnapshot.scene,
  programSources: defaultProgramSnapshot.sources,
  programRevision: 0,
  presentedProgram: null,
  selectedSourceId: null,
  programAudioStream: null,
  audioInputIssues: {},
  programPlugin: null,
  isProgramAudioMonitoring: false,
  programAudioMonitorGain: 0.8,
  isProjecting: false,
  isLowerThirdProjecting: false,
  projectionTargetIds: [],
  blankScreens: [],
  isLowerThirdHidden: false,
  toggleLowerThirdHidden: () => set((state) => ({ isLowerThirdHidden: !state.isLowerThirdHidden })),
  displayTextMode: "show",
  setDisplayTextMode: (displayTextMode) => set({ displayTextMode, ...(displayTextMode === "text-only" ? { isLowerThirdHidden: false } : {}) }),
  scriptureCueRequest: null,
  presentationGeneration: 0,
  activeScheduleId: "",
  liveScheduleCue: null,
  isCutToBlack: false,
  isFrozen: false,
  transitionType: "fade",
  transitionDurationMs: 400,
  manualBlend: 0,
  programTransitionMode: "configured",
  isRecording: false,
  recordingSeconds: 0,
  recordingResult: null,
  recordingError: null,
  settings: defaultSettings,
  setDisplays: (displays) => set({ displays }),
  refreshDisplays: async () => {
    const displays = await window.dualcast.listDisplays();
    set({ displays });
  },
  setStudioState: (studioState) => {
    const normalized = normalizeStudioState(studioState);
    const programScene = normalized.scenes.find((scene) => scene.id === normalized.programSceneId) ?? null;
    const snapshot = createProgramSnapshot(programScene, normalized.sources);
    set(state => ({ ...normalized, programSceneSnapshot: snapshot.scene, programSources: snapshot.sources,
      programRevision: state.programRevision + 1, programTransitionMode: "none", manualBlend: 0 }));
  },
  persistStudioState: async () => {
    const { scenes, sources, groups, previewSceneId, programSceneId } = get();
    await get().updateSettings({
      studioState: { scenes, sources, groups, previewSceneId, programSceneId }
    });
  },
  addScene: () => {
    const id = getId();
    const scene: Scene = { id, name: `Scene ${get().scenes.length + 1}`, sourceIds: [] };
    set((state) => ({
      scenes: [...state.scenes, scene],
      previewSceneId: state.previewSceneId ?? id,
      programSceneId: state.programSceneId ?? id
    }));
  },
  renameScene: (sceneId, name) =>
    set((state) => ({
      scenes: state.scenes.map((scene) => (scene.id === sceneId ? { ...scene, name } : scene))
    })),
  removeScene: (sceneId) => {
    set((state) => {
      if (sceneId === state.programSceneId || sceneId === state.presentedProgram?.scene?.id) {
        return state;
      }
      const scenes = state.scenes.filter((scene) => scene.id !== sceneId);
      const previewSceneId = state.previewSceneId === sceneId ? scenes[0]?.id ?? null : state.previewSceneId;
      return { scenes, previewSceneId };
    });
  },
  toggleSceneEnabled: (sceneId) => set((state) => ({
    scenes: state.scenes.map((scene) => scene.id === sceneId && !scene.locked ? { ...scene, enabled: scene.enabled === false } : scene)
  })),
  toggleSceneLocked: (sceneId) =>
    set((state) => ({
      scenes: state.scenes.map((scene) =>
        scene.id === sceneId ? { ...scene, locked: !scene.locked } : scene
      )
    })),
  selectPreviewScene: (sceneId) => {
    if (get().scenes.some((scene) => scene.id === sceneId)) {
      set({ previewSceneId: sceneId });
    }
  },
  setProgramScene: (sceneId, options) => {
    const state = get();
    const scene = state.scenes.find((candidate) => candidate.id === sceneId);
    if (scene) {
      const snapshot = createProgramSnapshot(scene, state.sources);
      const lowerThird = { ...state.settings.lowerThird, programSlideId: options?.preserveProgramText
        ? state.settings.lowerThird.programSlideId : state.settings.lowerThird.activeSlideId };
      const isCurrentScene = state.manualBlend === 0 && sceneId === state.programSceneId &&
        (!state.presentedProgram || state.presentedProgram.scene?.id === sceneId);
      set({
        programSceneId: sceneId,
        programSceneSnapshot: snapshot.scene,
        programSources: snapshot.sources,
        programRevision: state.programRevision + 1,
        programTransitionMode: isCurrentScene ? "none" : "configured",
        manualBlend: 0,
        settings: { ...state.settings, lowerThird }
      });
      if (typeof window !== "undefined" && window.dualcast) {
        const studioState = {
          scenes: state.scenes,
          sources: state.sources,
          groups: state.groups,
          previewSceneId: state.previewSceneId,
          programSceneId: sceneId
        };
        void get().updateSettings({ lowerThird, studioState }).catch(() => undefined);
      }
    }
  },
  takeToProgram: () => {
    const state = get();
    const scene = state.scenes.find((candidate) => candidate.id === state.previewSceneId) ?? null;
    if (!scene) return;
    const snapshot = createProgramSnapshot(scene, state.sources);
    const swap = state.settings.swapPreviewProgram !== false;
    const previewSceneId = swap && state.scenes.some(candidate => candidate.id === state.programSceneId)
      ? state.programSceneId : state.previewSceneId;
    const lowerThird = { ...state.settings.lowerThird,
      programSlideId: state.settings.lowerThird.activeSlideId,
      activeSlideId: swap ? state.settings.lowerThird.programSlideId : state.settings.lowerThird.activeSlideId };

    set({
      programSceneId: scene.id,
      previewSceneId,
      programSceneSnapshot: snapshot.scene,
      programSources: snapshot.sources,
      programRevision: state.programRevision + 1,
      programTransitionMode: "configured",
      manualBlend: 0,
      settings: { ...state.settings, lowerThird }
    });
    if (typeof window !== "undefined" && window.dualcast) {
      const studioState = {
        scenes: state.scenes,
        sources: state.sources,
        groups: state.groups,
        previewSceneId,
        programSceneId: scene.id
      };
      void get().updateSettings({ lowerThird, studioState }).catch(() => undefined);
    }
  },
  stageLowerThird: async (slides, activeSlideId, live = false) => {
    const state = get();
    const lowerThird = { ...state.settings.lowerThird, slides, activeSlideId,
      ...(live ? { programSlideId: activeSlideId, showOnProgram: true } : {}) };
    let scenes = state.scenes;
    let sources = state.sources;
    if (activeSlideId && !lowerThird.allowMultipleTextLayers && state.previewSceneId) {
      const previewScene = state.scenes.find((scene) => scene.id === state.previewSceneId);
      if (previewScene) {
        const cleaned = removePresentationTextSources(previewScene, sources);
        sources = cleaned.sources;
        scenes = state.scenes.map((scene) => scene.id === previewScene.id ? cleaned.scene : scene);
      }
    }
    const studioState = {
      scenes,
      sources,
      groups: state.groups,
      previewSceneId: state.previewSceneId,
      programSceneId: state.programSceneId
    };
    set({ settings: { ...state.settings, lowerThird }, scenes, sources });
    if (typeof window === "undefined" || !window.dualcast) return;
    await get().updateSettings({ lowerThird, studioState });
  },
  takeLowerThirdToProgram: async () => {
    const state = get();
    const lowerThird = { ...state.settings.lowerThird, programSlideId: state.settings.lowerThird.activeSlideId };
    set({ settings: { ...state.settings, lowerThird } });
    if (typeof window === "undefined" || !window.dualcast) return;
    await get().updateSettings({ lowerThird });
  },
  hideScripture: async () => {
    const state = get();
    const current = state.settings.lowerThird;
    const isScripture = (id: string | null) => current.slides.some(slide => slide.id === id && slide.kind === "scripture");
    const lowerThird = {
      ...current,
      activeSlideId: isScripture(current.activeSlideId) ? null : current.activeSlideId,
      programSlideId: isScripture(current.programSlideId) ? null : current.programSlideId
    };
    set({ settings: { ...state.settings, lowerThird } });
    if (typeof window === "undefined" || !window.dualcast) return;
    await get().updateSettings({ lowerThird });
  },
  clearProgramText: async () => {
    const state = get();
    const lowerThird = { ...state.settings.lowerThird, programSlideId: null };
    set({ settings: { ...state.settings, lowerThird } });
    if (typeof window === "undefined" || !window.dualcast) return;
    await get().updateSettings({ lowerThird });
  },
  clearLowerThirdSlides: async () => {
    const state = get();
    const lowerThird = { ...state.settings.lowerThird, slides: [], activeSlideId: null, programSlideId: null };
    // Clear both buses together, keeping schedules and offline content libraries.
    set({ scriptureCueRequest: null, presentationGeneration: state.presentationGeneration + 1 });
    await get().updateSettings({ lowerThird });
  },
  addPresentationSourceToScene: async (sceneId, source) => {
    const state = get();
    const scene = state.scenes.find((candidate) => candidate.id === sceneId);
    if (!scene) return;
    let scenes = state.scenes;
    let sources = state.sources;
    let targetScene = scene;
    let lowerThird = state.settings.lowerThird;
    if (!lowerThird.allowMultipleTextLayers) {
      const cleaned = removePresentationTextSources(scene, sources);
      targetScene = cleaned.scene;
      sources = cleaned.sources;
      lowerThird = { ...lowerThird, activeSlideId: null };
    }
    const id = getId();
    const nextSource = {
      rotation: 0,
      locked: false,
      groupId: null,
      volume: 1,
      audioScope: "scene",
      captureCursor: "never",
      crop: { top: 0, right: 0, bottom: 0, left: 0 },
      media: { paused: false, restartToken: 0 },
      ...source,
      id
    } as Source;
    sources = { ...sources, [id]: nextSource };
    targetScene = { ...targetScene, sourceIds: [...targetScene.sourceIds, id] };
    scenes = scenes.map((candidate) => candidate.id === sceneId ? targetScene : candidate);
    const studioState = {
      scenes,
      sources,
      groups: state.groups,
      previewSceneId: state.previewSceneId,
      programSceneId: state.programSceneId
    };
    set({ scenes, sources, settings: { ...state.settings, lowerThird } });
    if (typeof window === "undefined" || !window.dualcast) return;
    await get().updateSettings({ lowerThird, studioState });
  },
  addSourceToScene: (sceneId, source) => {
    const id = getId();
    const nextSource = {
      rotation: 0,
      locked: false,
      groupId: null,
      volume: 1,
      audioScope: "scene",
      captureCursor: "never",
      crop: { top: 0, right: 0, bottom: 0, left: 0 },
      media: { paused: false, restartToken: 0 },
      ...source,
      id
    } as Source;
    set((state) => ({
      sources: {
        ...state.sources,
        [id]: nextSource
      },
      scenes: state.scenes.map((scene) =>
        scene.id === sceneId ? { ...scene, sourceIds: [...scene.sourceIds, id] } : scene
      )
    }));
  },
  deleteRemovedSource: async sourceId => {
    const state = get();
    const source = state.sources[sourceId];
    if (!source?.removedFromMixer) throw Error("This source has already been restored or deleted.");
    if (source.locked || state.groups.some(group => group.id === source.groupId && group.locked))
      throw Error("Unlock this source and its group before deleting it.");
    if (state.scenes.some(scene => scene.locked && scene.sourceIds.includes(sourceId)))
      throw Error("Unlock the affected scenes before deleting this source.");
    const without = (scene: Scene, id: string) => scene.sourceIds.includes(id)
      ? { ...scene, sourceIds: scene.sourceIds.filter(key => key !== id) } : scene;
    const omit = (sources: Record<string, Source>, id: string) => {
      if (!Object.prototype.hasOwnProperty.call(sources, id)) return sources;
      const result = { ...sources };
      delete result[id];
      return result;
    };
    const scenes = state.scenes.map(scene => without(scene, sourceId));
    const sources = omit(state.sources, sourceId);
    const { groups, previewSceneId, programSceneId } = state;
    // Leave the source available for retry if saving the project fails.
    await state.updateSettings({studioState:{scenes, sources, groups, previewSceneId, programSceneId}});
    set(current => {
      const id = "program:" + sourceId;
      const picture = current.presentedProgram;
      return {
        sources: omit(current.sources, sourceId),
        scenes: current.scenes.map(scene => without(scene, sourceId)),
        selectedSourceId: current.selectedSourceId === sourceId ? null : current.selectedSourceId,
        programSources: omit(current.programSources, id),
        programSceneSnapshot: current.programSceneSnapshot && without(current.programSceneSnapshot, id),
        presentedProgram: picture?.sources[id] ? { ...picture, sources:omit(picture.sources, id),
          scene:picture.scene && without(picture.scene, id) } : picture
      };
    });
  },
  removeSourceFromScene: (sceneId, sourceId) => {
    set((state) => {
      const { [sourceId]: _, ...rest } = state.sources;
      return {
        sources: rest,
        scenes: state.scenes.map((scene) =>
          scene.id === sceneId ? { ...scene, sourceIds: scene.sourceIds.filter((id) => id !== sourceId) } : scene
        ),
        selectedSourceId: state.selectedSourceId === sourceId ? null : state.selectedSourceId
      };
    });
  },
  moveSourceInScene: (sceneId, sourceId, direction) => {
    set((state) => ({
      scenes: state.scenes.map((scene) => {
        if (scene.id !== sceneId) {
          return scene;
        }
        const index = scene.sourceIds.indexOf(sourceId);
        if (index < 0) {
          return scene;
        }
        const nextIndex = index + direction;
        if (nextIndex < 0 || nextIndex >= scene.sourceIds.length) {
          return scene;
        }
        const next = [...scene.sourceIds];
        next.splice(index, 1);
        next.splice(nextIndex, 0, sourceId);
        return { ...scene, sourceIds: next };
      })
    }));
  },
  updateSourceRect: (sourceId, rect) =>
    set((state) => {
      const current = state.sources[sourceId];
      if (!current) {
        return state;
      }
      return {
        sources: {
          ...state.sources,
          [sourceId]: { ...current, rect }
        }
      };
    }),
  updateSource: (sourceId, update) =>
    set((state) => {
      const current = state.sources[sourceId];
      if (!current) {
        return state;
      }
      return {
        programSources: update.captureCursor !== undefined && state.programSources[`program:${sourceId}`]
          ? { ...state.programSources, [`program:${sourceId}`]: { ...state.programSources[`program:${sourceId}`], captureCursor: update.captureCursor } as Source }
          : state.programSources,
        sources: {
          ...state.sources,
          [sourceId]: { ...current, ...update } as Source
        }
      };
    }),
  mixSource: (sourceId, update) => set(state => {
    const source = state.sources[sourceId];
    if (!source) return state;
    if (update.removedFromMixer) update = { ...update, audioEnabled:false };
    else if (update.audioEnabled) update = { ...update, removedFromMixer:false };
    const programId = `program:${sourceId}`;
    const live = state.programSources[programId];
    return {
      sources: { ...state.sources, [sourceId]: { ...source, ...update } },
      programSources: live ? { ...state.programSources, [programId]: { ...live, ...update } } : state.programSources
    };
  }),
  toggleSourceEnabled: (sourceId) =>
    set((state) => {
      const current = state.sources[sourceId];
      if (!current) {
        return state;
      }
      return {
        sources: {
          ...state.sources,
          [sourceId]: { ...current, enabled: !current.enabled }
        }
      };
    }),
  toggleSourceAudio: (sourceId) =>
    set((state) => {
      const current = state.sources[sourceId];
      if (!current) {
        return state;
      }
      return {
        sources: {
          ...state.sources,
          [sourceId]: { ...current, removedFromMixer:false, audioEnabled: !current.audioEnabled }
        }
      };
    }),
  toggleSourceLocked: (sourceId) =>
    set((state) => {
      const current = state.sources[sourceId];
      if (!current) {
        return state;
      }
      return {
        sources: {
          ...state.sources,
          [sourceId]: { ...current, locked: !current.locked }
        }
      };
    }),
  setSourceGroup: (sourceId, groupId) =>
    set((state) => {
      const current = state.sources[sourceId];
      if (!current) {
        return state;
      }
      return {
        sources: {
          ...state.sources,
          [sourceId]: { ...current, groupId }
        }
      };
    }),
  addGroup: (name) => {
    const id = getId();
    const group: SourceGroup = { id, name: name?.trim() || `Group ${get().groups.length + 1}` };
    set((state) => ({ groups: [...state.groups, group] }));
    return id;
  },
  renameGroup: (groupId, name) =>
    set((state) => ({
      groups: state.groups.map((group) => (group.id === groupId ? { ...group, name } : group))
    })),
  removeGroup: (groupId) =>
    set((state) => {
      const groups = state.groups.filter((group) => group.id !== groupId);
      const sources = Object.fromEntries(
        Object.entries(state.sources).map(([id, source]) => [
          id,
          source.groupId === groupId ? { ...source, groupId: null } : source
        ])
      ) as Record<string, Source>;
      return { groups, sources };
    }),
  setTransitionType: (value) => set({ transitionType: value }),
  applyTransition: (value) => {
    set({ transitionType: value });
    get().takeToProgram();
  },
  setTransitionDuration: (value) => set({ transitionDurationMs: Math.max(100, Math.min(15000, value)) }),
  setManualBlend: (value) => set({ manualBlend: Math.max(0, Math.min(1, value)) }),
  completeManualBlend: () => {
    const state = get();
    const scene = state.scenes.find((candidate) => candidate.id === state.previewSceneId) ?? null;
    if (!scene || state.manualBlend <= 0) {
      set({ manualBlend: 0 });
      return;
    }
    const snapshot = createProgramSnapshot(scene, state.sources);
    const swap = state.settings.swapPreviewProgram !== false;
    const previewSceneId = swap && state.scenes.some(candidate => candidate.id === state.programSceneId)
      ? state.programSceneId : state.previewSceneId;
    const lowerThird = { ...state.settings.lowerThird,
      programSlideId: state.settings.lowerThird.activeSlideId,
      activeSlideId: swap ? state.settings.lowerThird.programSlideId : state.settings.lowerThird.activeSlideId };

    set({
      programSceneId: state.previewSceneId,
      previewSceneId,
      programSceneSnapshot: snapshot.scene,
      programSources: snapshot.sources,
      programRevision: state.programRevision + 1,
      programTransitionMode: "none",
      manualBlend: 0,
      settings: { ...state.settings, lowerThird }
    });
    if (typeof window !== "undefined" && window.dualcast) {
      const studioState = {
        scenes: state.scenes,
        sources: state.sources,
        groups: state.groups,
        previewSceneId,
        programSceneId: scene.id
      };
      void get().updateSettings({ lowerThird, studioState }).catch(() => undefined);
    }
  },
  setSourceMediaPaused: (sourceId, paused) =>
    set((state) => {
      const current = state.sources[sourceId];
      if (!current) {
        return state;
      }
      return {
        sources: {
          ...state.sources,
          [sourceId]: {
            ...current,
            media: { ...(current.media ?? {}), paused }
          }
        }
      };
    }),
  restartSourceMedia: (sourceId) =>
    set((state) => {
      const current = state.sources[sourceId];
      if (!current) {
        return state;
      }
      const nextToken = (current.media?.restartToken ?? 0) + 1;
      return {
        sources: {
          ...state.sources,
          [sourceId]: {
            ...current,
            media: { ...(current.media ?? {}), restartToken: nextToken }
          }
        }
      };
    }),
  setSelectedSourceId: (sourceId) => set({ selectedSourceId: sourceId }),
  setProgramAudioStream: (stream) => set({ programAudioStream: stream }),
  setProgramAudioMonitoring: (isProgramAudioMonitoring) => set({ isProgramAudioMonitoring }),
  setProgramAudioMonitorGain: (gain) => set({
    programAudioMonitorGain: Math.min(1, Math.max(0, Number.isFinite(gain) ? gain : 0.8))
  }),
  setIsProjecting: (isProjecting) => set({ isProjecting, ...(!isProjecting && { blankScreens: [] }) }),
  setIsLowerThirdProjecting: (isLowerThirdProjecting) => set({ isLowerThirdProjecting }),
  setProjectionTargetIds: (projectionTargetIds) => set(state => ({ projectionTargetIds, blankScreens: state.blankScreens.filter(id => projectionTargetIds.includes(id)) })),
  cutToBlack: () => set({ isCutToBlack: true }),
  clearCutToBlack: () => set({ isCutToBlack: false }),
  toggleFreeze: () => set((state) => ({ isFrozen: !state.isFrozen })),
  setRecordingState: (isRecording) => set({ isRecording }),
  setRecordingSeconds: (seconds) =>
    set((state) => ({
      recordingSeconds: typeof seconds === "function" ? seconds(state.recordingSeconds) : seconds
    })),
  setRecordingResult: (result) => set({ recordingResult: result }),
  setRecordingError: (message) => set({ recordingError: message }),
  setSettings: (settings) => set({ settings }),
  updateSettings: async (update, origin) => {
    const revision = ++settingsWriteRevision;
    const previous = { ...get().settings };
    const keys = Object.keys(update) as (keyof Settings)[];
    const previousRevisions = new Map(keys.map(key => [key, settingsKeyRevisions.get(key)]));
    pendingSettingsWrites.set(revision, { previous, previousRevisions });
    for (const key of keys) settingsKeyRevisions.set(key, revision);
    set((state) => ({ settings: { ...state.settings, ...update } }));
    try {
      const updated = await saveSettingsPatch(update, origin === "mixer");
      if (origin === "mixer") {
        // IPC clones the full project. Keep unrelated references stable and
        // only reconcile values actually normalized by the desktop.
        const corrections: SettingsUpdate = {};
        const current = get().settings;
        for (const key of keys) {
          if (settingsKeyRevisions.get(key) !== revision || current[key] !== update[key]) continue;
          if (current[key] !== updated[key] && JSON.stringify(current[key]) !== JSON.stringify(updated[key]))
            Object.assign(corrections, { [key]: updated[key] });
        }
        if (Object.keys(corrections).length) set({ settings: { ...current, ...corrections } });
      } else if (revision === settingsWriteRevision) set({ settings: updated });
    } catch (error) {
      // Later pending edits must not roll back to another failed optimistic value.
      for (const [newerRevision, pending] of pendingSettingsWrites) if (newerRevision > revision) {
        for (const key of keys) if (pending.previousRevisions.get(key) === revision) {
          Object.assign(pending.previous, { [key]: previous[key] });
          pending.previousRevisions.set(key, previousRevisions.get(key));
        }
      }
      // Roll back only this failed patch's values. Preserve newer fader/cue edits.
      set(state => {
        const settings = { ...state.settings };
        for (const key of keys) {
          if (settingsKeyRevisions.get(key) === revision && settings[key] === update[key]) {
            Object.assign(settings, { [key]: previous[key] });
            const previousRevision = previousRevisions.get(key);
            if (previousRevision === undefined) settingsKeyRevisions.delete(key); else settingsKeyRevisions.set(key, previousRevision);
          }
        }
        return { settings };
      });
      throw error;
    } finally { pendingSettingsWrites.delete(revision); }
  }
}));
