import { defaultSanctuaryDisplay, normalizeSanctuaryDisplay } from "../../src/shared/sanctuaryDisplay";
import { normalizeDisplayBackgrounds } from "../../src/shared/backgrounds";
import { defaultLowerThirdDesign, normalizeLowerThirdDesign } from "../../src/shared/lowerThirdDesign";
import { sanitizeScriptureText } from "../../src/shared/scriptureText";
import { configureHotkeys } from "./hotkeyService";
import { defaultHotkeys } from "../../src/shared/types";
import Store from "electron-store";
import path from "path";
import { randomInt } from "crypto";
import { normalizeRemoteUrl } from "../../src/shared/remoteControl";
import { isThemePreference } from "../../src/shared/interfaceThemes";
import { app } from "electron";
import {
  AudioMode,
  FrameRatePreset,
  QualityPreset,
  Settings,
  SettingsUpdate,
  StreamingAudioBitrate,
  StreamingEncoder,
  StreamingFps,
  StreamingPreset,
  StudioState
} from "../../src/shared/types";
import { STREAMING_ENCODER_OPTIONS } from "../../src/shared/streamingEncoders";
import { normalizeYouTubeBroadcastSettings } from "../../src/shared/streamingPlatforms";
import { normalizeStudioState } from "../../src/shared/settings";
import { normalizeServiceSchedules } from "../../src/shared/serviceSchedules";
import { normalizeVideoResolution } from "../../src/shared/recording";
import {
  defaultProgramEqualizer, normalizeProgramEqualizer, normalizeProgramDynamics, normalizeEffectStrength, normalizeAudioSyncMs,
  normalizeAudioInputChannel, normalizeAudioInputLines, normalizeAudioInputPreset
} from "../../src/shared/programAudio";

let store: Store<Settings> | null = null;

const allowedQuality: QualityPreset[] = ["low", "medium", "high"];
const allowedFrameRates: FrameRatePreset[] = [15, 24, 25, 30, 50, 60];
const allowedAudio: AudioMode[] = ["system", "microphone", "both", "none"];
const allowedStreamingPresets: StreamingPreset[] = ["low", "medium", "high"];
const allowedStreamingFps: StreamingFps[] = [15, 24, 25, 30, 50, 60];
const allowedStreamingAudio: StreamingAudioBitrate[] = [128, 192];
const allowedStreamingEncoders: StreamingEncoder[] = [
  "auto",
  ...STREAMING_ENCODER_OPTIONS.map((option) => option.id)
];
const allowedOperatorRoles = ["director", "graphics", "audio", "stream"];
const allowedLowerThirdAnimations = ["none", "fade", "slide-left", "slide-right", "slide-up", "slide-down", "zoom", "wipe", "reveal", "spring"] as const;

export const getDefaultSaveDirectory = () => path.join(app.getPath("videos"), "OpenChurch Broadcast Studio");

const defaultStudioState: StudioState = {
  scenes: [{ id: "scene-1", name: "Scene 1", sourceIds: [] }],
  sources: {},
  groups: [],
  previewSceneId: "scene-1",
  programSceneId: "scene-1"
};

const defaultLowerThird = {
  mode: "classic" as const,
  design: defaultLowerThirdDesign,
  enabled: false,
  displayId: null,
  heightPercent: 28,
  position: "bottom" as const,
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
  textAlign: "center" as const,
  imageUrl: "",
  imagePosition: "left" as const,
  bibleImageUrl: "",
  bibleImagePosition: "left" as const,
  entranceAnimation: "fade" as const,
  exitAnimation: "fade" as const,
  animationDurationMs: 450,
  showOnProgram: true,
  maxLines: 0,
  slides: [],
  activeSlideId: null,
  programSlideId: null,
  allowMultipleTextLayers: false
};

const defaultNetworkOutput = {
  enabled: false,
  port: 8787,
  operatorPin: randomInt(10_000_000, 100_000_000).toString(),
  remoteUrl: ""
};

const defaultIntegrations = {
  songProvider: "local" as const,
  songLibraryPath: "",
  songApiUrl: "",
  scriptureProvider: "api-bible" as const,
  scriptureApiUrl: "https://api.scripture.api.bible/v1",
  scriptureApiKeyEnv: "OPENCHURCH_SCRIPTURE_API_KEY",
  scriptureBibleId: "",
  aiProvider: "disabled" as const,
  aiBaseUrl: "https://api.openai.com/v1",
  aiModel: "gpt-5.6-sol",
  aiApiKeyEnv: "OPENAI_API_KEY",
  aiLiveCaptions: false,
  aiSermonSummary: false,
  aiHighlightDetection: false
};

const createStore = () => {
  return new Store<Settings>({
    defaults: {
      saveDirectory: getDefaultSaveDirectory(),
      qualityPreset: "medium",
      outputResolution: "auto",
      graphicsMode: "auto",
      captureEncoder: "auto",
      displayResolution: "auto",
      streamResolution: "auto",
      frameRate: 30,
      audioMode: "system",
      asioDriver: null, asioBufferMs: 100, asioSampleRate: 0,
      microphoneDeviceId: null,
      microphoneGain: 1,
      microphoneMuted: false,
      microphoneChannel: null,
      microphonePreset: "clean",
      microphoneEffectStrength: 100,
      audioInputLines: [],
      audioEqualizer: defaultProgramEqualizer,
      audioDynamics: "off",
      glueStrength: 100,
      masterStrength: 100,
      audioSyncMs: 0,
      lastDisplayId: null,
      streamRtmpUrl: "",
      streamPreset: "medium",
      streamFps: 30,
      streamAudioBitrate: 128,
      streamEncoder: "auto",
      streamPassthrough: true,
      streamAutoRecover: true,
      awakeStreaming: true, awakeDisplays: true,
      rememberStreamKey: false,
      streamDestinations: [{ id: "primary", name: "Primary Stream", rtmpUrl: "", enabled: true, platform: "custom" }],
      operatorStationName: "Main Director",
      operatorRole: "director",
      masterAudioGain: 1,
      sanctuaryDisplay: defaultSanctuaryDisplay,
      displayBackgrounds: { displays: {} },
      audioChannelMode: "stereo",
      swapPreviewProgram: true,
      hideOutputCursor: true,
      theme: "system",
      lowerThird: defaultLowerThird,
      networkOutput: defaultNetworkOutput,
      integrations: defaultIntegrations,
      studioState: defaultStudioState,
      serviceSchedules: []
    },
    schema: {
      saveDirectory: { type: "string" },
      qualityPreset: { type: "string" },
      outputResolution: { type: "string" },
      graphicsMode: { type: "string" },
      captureEncoder: { type: "string" },
      displayResolution: { type: "string" },
      streamResolution: { type: "string" },
      frameRate: { type: "number" },
      audioMode: { type: "string" },
      asioDriver: { type: ["string", "null"] }, asioBufferMs: { type: "number" }, asioSampleRate: { type: "number" },
      microphoneDeviceId: { type: ["string", "null"] },
      microphoneGain: { type: "number" },
      microphoneMuted: { type: "boolean" },
      microphoneChannel: { type: ["number", "null"] },
      microphonePreset: { type: "string" },
      microphoneEffectStrength: { type: "number" },
      audioInputLines: { type: "array" },
      audioEqualizer: { type: "object" },
      audioDynamics: { type: "string" },
      glueStrength: { type: "number" },
      masterStrength: { type: "number" },
      audioSyncMs: { type: "number" },
      lastDisplayId: { type: ["string", "null"] },
      streamRtmpUrl: { type: "string" },
      streamPreset: { type: "string" },
      streamFps: { type: "number" },
      streamAudioBitrate: { type: "number" },
      streamEncoder: { type: "string" },
      streamPassthrough: { type: "boolean" },
      streamAutoRecover: { type: "boolean" },
      awakeStreaming: { type: "boolean" }, awakeDisplays: { type: "boolean" },
      rememberStreamKey: { type: "boolean" },
      streamDestinations: { type: "array" },
      operatorStationName: { type: "string" },
      operatorRole: { type: "string" },
      masterAudioGain: { type: "number" },
      sanctuaryDisplay: { type: "object" },
      displayBackgrounds: { type: "object" },
      audioChannelMode: { type: "string", enum: ["mono", "stereo"] },
      swapPreviewProgram: { type: "boolean" },
      hideOutputCursor: { type: "boolean" },
      theme: { type: "string" },
      lowerThird: { type: "object" },
      networkOutput: { type: "object" },
      integrations: { type: "object" },
      studioState: { type: "object" },
      serviceSchedules: { type: "array" }
    }
  });
};

const getStore = () => {
  if (!store) {
    store = createStore();
    const network = store.get("networkOutput");
    // Migrate the former four-digit PIN once when opening the settings store.
    if (!/^\d{6,16}$/.test(network?.operatorPin ?? "")) {
      store.set("networkOutput", { ...network, operatorPin: defaultNetworkOutput.operatorPin });
    }
  }
  return store;
};

const finiteNumber = (value: unknown, fallback: number, min: number, max: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};

const normalizeDestinations = (value: unknown): Settings["streamDestinations"] => {
  const seen = new Set<string>();
  const destinations = (Array.isArray(value) ? value : []).flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const destination = entry as Partial<Settings["streamDestinations"][number]>;
    const id = typeof destination.id === "string" ? destination.id.slice(0, 120) : "";
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [{
      id,
      name: typeof destination.name === "string" ? destination.name.slice(0, 160) || "Stream" : "Stream",
      rtmpUrl: typeof destination.rtmpUrl === "string" ? destination.rtmpUrl.slice(0, 2_048) : "",
      enabled: destination.enabled !== false,
      platform: destination.platform === "youtube" || destination.platform === "facebook" ? destination.platform : "custom" as const,
      authorizedAccount: typeof destination.authorizedAccount === "string" ? destination.authorizedAccount.slice(0, 160) : null,
      broadcast: normalizeYouTubeBroadcastSettings(destination.broadcast),
      providerBroadcastId: typeof destination.providerBroadcastId === "string"
        ? destination.providerBroadcastId.slice(0, 200)
        : null
    }];
  }).slice(0, 12);
  return destinations.length ? destinations : [{ id: "primary", name: "Primary Stream", rtmpUrl: "", enabled: true, platform: "custom" }];
};

const normalizeLowerThird = (value: unknown): Settings["lowerThird"] => {
  const raw = value && typeof value === "object" && !Array.isArray(value)
    ? value as Partial<Settings["lowerThird"]>
    : {};
  const slides = (Array.isArray(raw.slides) ? raw.slides : []).flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const slide = entry as Settings["lowerThird"]["slides"][number];
    if (typeof slide.id !== "string" || !slide.id || typeof slide.text !== "string") return [];
    return [{
      id: slide.id.slice(0, 200),
      text: slide.kind === "scripture" ? sanitizeScriptureText(slide.text.slice(0, 100_000)) : slide.text.slice(0, 100_000),
      title: typeof slide.title === "string" ? (slide.kind === "scripture" ? sanitizeScriptureText(slide.title) : slide.title).slice(0, 500) : undefined,
      reference: typeof slide.reference === "string" ? (slide.kind === "scripture" ? sanitizeScriptureText(slide.reference) : slide.reference).slice(0, 500) : undefined,
      kind: slide.kind === "song" || slide.kind === "scripture" ? slide.kind : "text" as const,
      deckId: typeof slide.deckId === "string" ? slide.deckId.slice(0, 200) : undefined,
      deckTitle: typeof slide.deckTitle === "string" ? slide.deckTitle.slice(0, 300) : undefined
    }];
  }).slice(0, 500);
  const activeSlideId = typeof raw.activeSlideId === "string" && slides.some((slide) => slide.id === raw.activeSlideId)
    ? raw.activeSlideId
    : null;
  const programSlideId = typeof raw.programSlideId === "string" && slides.some((slide) => slide.id === raw.programSlideId)
    ? raw.programSlideId
    : raw.programSlideId === undefined
      ? activeSlideId
      : null;
  return {
    ...defaultLowerThird,
    mode: raw.mode === "designer" ? "designer" : "classic",
    design: normalizeLowerThirdDesign(raw.design),
    enabled: raw.enabled === true,
    displayId: typeof raw.displayId === "string" ? raw.displayId : null,
    heightPercent: finiteNumber(raw.heightPercent, defaultLowerThird.heightPercent, 10, 50),
    position: raw.position === "top" ? "top" : "bottom",
    backgroundColor: typeof raw.backgroundColor === "string" ? raw.backgroundColor.slice(0, 64) : defaultLowerThird.backgroundColor,
    backgroundOpacity: finiteNumber(raw.backgroundOpacity, defaultLowerThird.backgroundOpacity, 0, 1),
    backgroundImageUrl: typeof raw.backgroundImageUrl === "string" ? raw.backgroundImageUrl.slice(0, 4_096) : "",
    backgroundImageOpacity: finiteNumber(raw.backgroundImageOpacity, defaultLowerThird.backgroundImageOpacity, 0, 1),
    textColor: typeof raw.textColor === "string" ? raw.textColor.slice(0, 64) : defaultLowerThird.textColor,
    fontSize: finiteNumber(raw.fontSize, defaultLowerThird.fontSize, 16, 160),
    fontFamily: typeof raw.fontFamily === "string" ? raw.fontFamily.slice(0, 120) : defaultLowerThird.fontFamily,
    bold: raw.bold !== false,
    italic: raw.italic === true,
    underline: raw.underline === true,
    textAlign: raw.textAlign === "left" || raw.textAlign === "right" ? raw.textAlign : "center",
    imageUrl: typeof raw.imageUrl === "string" ? raw.imageUrl.slice(0, 4_096) : "",
    imagePosition: raw.imagePosition === "right" || raw.imagePosition === "background" ? raw.imagePosition : "left",
    bibleImageUrl: typeof raw.bibleImageUrl === "string" ? raw.bibleImageUrl.slice(0, 4_096) : "",
    bibleImagePosition: raw.bibleImagePosition === "right" || raw.bibleImagePosition === "background" ? raw.bibleImagePosition : "left",
    entranceAnimation: allowedLowerThirdAnimations.includes(raw.entranceAnimation as typeof allowedLowerThirdAnimations[number])
      ? raw.entranceAnimation as typeof allowedLowerThirdAnimations[number]
      : defaultLowerThird.entranceAnimation,
    exitAnimation: allowedLowerThirdAnimations.includes(raw.exitAnimation as typeof allowedLowerThirdAnimations[number])
      ? raw.exitAnimation as typeof allowedLowerThirdAnimations[number]
      : defaultLowerThird.exitAnimation,
    animationDurationMs: finiteNumber(raw.animationDurationMs, defaultLowerThird.animationDurationMs, 100, 3_000),
    showOnProgram: raw.showOnProgram !== false,
    maxLines: finiteNumber(raw.maxLines, defaultLowerThird.maxLines, 0, 20),
    slides,
    activeSlideId,
    programSlideId,
    allowMultipleTextLayers: raw.allowMultipleTextLayers === true
  };
};

export const getSettings = (): Settings => {
  const stored = getStore().store;
  const destinations = normalizeDestinations(stored.streamDestinations?.length
    ? stored.streamDestinations
    : [{ id: "primary", name: "Primary Stream", rtmpUrl: stored.streamRtmpUrl ?? "", enabled: true }]);
  return {
    ...stored,
    saveDirectory: typeof stored.saveDirectory === "string" && stored.saveDirectory ? stored.saveDirectory : getDefaultSaveDirectory(),
    qualityPreset: allowedQuality.includes(stored.qualityPreset) ? stored.qualityPreset : "medium",
    outputResolution: normalizeVideoResolution(stored.outputResolution),
    graphicsMode: ["high-performance", "power-saving", "software"].includes(stored.graphicsMode ?? "") ? stored.graphicsMode : "auto",
    captureEncoder: ["nvenc", "qsv", "amf", "x264"].includes(stored.captureEncoder ?? "") ? stored.captureEncoder : "auto",
    displayResolution: normalizeVideoResolution(stored.displayResolution),
    streamResolution: normalizeVideoResolution(stored.streamResolution),
    frameRate: allowedFrameRates.includes(stored.frameRate) ? stored.frameRate : 30,
    audioMode: allowedAudio.includes(stored.audioMode) ? stored.audioMode : "system",
    streamPreset: allowedStreamingPresets.includes(stored.streamPreset) ? stored.streamPreset : "medium",
    streamFps: allowedStreamingFps.includes(stored.streamFps) ? stored.streamFps : 30,
    streamAudioBitrate: allowedStreamingAudio.includes(stored.streamAudioBitrate) ? stored.streamAudioBitrate : 128,
    streamEncoder: allowedStreamingEncoders.includes(stored.streamEncoder) ? stored.streamEncoder : "auto",
    streamPassthrough: stored.streamPassthrough !== false,
    streamAutoRecover: stored.streamAutoRecover !== false,
    awakeStreaming: stored.awakeStreaming !== false, awakeDisplays: stored.awakeDisplays !== false,
    streamDestinations: destinations,
    operatorStationName: stored.operatorStationName || "Main Director",
    operatorRole: stored.operatorRole || "director",
    masterAudioGain: Number.isFinite(stored.masterAudioGain) ? stored.masterAudioGain : 1,
    scriptureSourceId: typeof stored.scriptureSourceId === "string" ? stored.scriptureSourceId : "online",
    hotkeys: stored.hotkeys ?? defaultHotkeys,
    trimModifier: stored.trimModifier ?? "Alt",
    asioDriver: stored.asioDriver ?? null, asioBufferMs: stored.asioBufferMs ?? 100, asioSampleRate: stored.asioSampleRate ?? 0,
    microphoneDeviceId: typeof stored.microphoneDeviceId === "string" ? stored.microphoneDeviceId : null,
    microphoneGain: Number.isFinite(stored.microphoneGain) ? stored.microphoneGain : 1,
    microphoneMuted: stored.microphoneMuted === true,
    microphoneChannel: normalizeAudioInputChannel(stored.microphoneChannel),
    microphonePreset: normalizeAudioInputPreset(stored.microphonePreset),
    microphoneEffectStrength: normalizeEffectStrength(stored.microphoneEffectStrength),
    audioInputLines: normalizeAudioInputLines(stored.audioInputLines),
    audioEqualizer: normalizeProgramEqualizer(stored.audioEqualizer),
    audioDynamics: normalizeProgramDynamics(stored.audioDynamics),
    glueStrength: normalizeEffectStrength(stored.glueStrength),
    masterStrength: normalizeEffectStrength(stored.masterStrength),
    audioSyncMs: normalizeAudioSyncMs(stored.audioSyncMs),
    sanctuaryDisplay: normalizeSanctuaryDisplay(stored.sanctuaryDisplay),
    displayBackgrounds: normalizeDisplayBackgrounds(stored.displayBackgrounds),
    audioChannelMode: stored.audioChannelMode === "mono" ? "mono" : "stereo",
    swapPreviewProgram: stored.swapPreviewProgram !== false,
    hideOutputCursor: stored.hideOutputCursor !== false,
    theme: isThemePreference(stored.theme) ? stored.theme : "system",
    lowerThird: normalizeLowerThird(stored.lowerThird),
    networkOutput: {
      enabled: stored.networkOutput?.enabled === true,
      port: finiteNumber(stored.networkOutput?.port, defaultNetworkOutput.port, 1024, 65535),
      operatorPin: String(stored.networkOutput?.operatorPin ?? defaultNetworkOutput.operatorPin).slice(0, 16),
      remoteUrl: normalizeRemoteUrl(stored.networkOutput?.remoteUrl)
    },
    integrations: { ...defaultIntegrations, ...(stored.integrations ?? {}) },
    studioState: normalizeStudioState(stored.studioState),
    serviceSchedules: normalizeServiceSchedules(stored.serviceSchedules)
  };
};

export const sanitizeSettingsUpdate = (update: SettingsUpdate): SettingsUpdate => {
  const sanitized: SettingsUpdate = {};
  if (update.audioEqualizer !== undefined) sanitized.audioEqualizer = normalizeProgramEqualizer(update.audioEqualizer);
  if (update.audioDynamics !== undefined) sanitized.audioDynamics = normalizeProgramDynamics(update.audioDynamics);
  if (update.glueStrength !== undefined) sanitized.glueStrength = normalizeEffectStrength(update.glueStrength);
  if (update.masterStrength !== undefined) sanitized.masterStrength = normalizeEffectStrength(update.masterStrength);
  if (update.audioSyncMs !== undefined) sanitized.audioSyncMs = normalizeAudioSyncMs(update.audioSyncMs);
  if (typeof update.microphoneMuted === "boolean") sanitized.microphoneMuted = update.microphoneMuted;
  if (update.microphoneChannel !== undefined) sanitized.microphoneChannel = normalizeAudioInputChannel(update.microphoneChannel);
  if (update.microphonePreset !== undefined) sanitized.microphonePreset = normalizeAudioInputPreset(update.microphonePreset);
  if (update.microphoneEffectStrength !== undefined) sanitized.microphoneEffectStrength = normalizeEffectStrength(update.microphoneEffectStrength);
  if (update.audioInputLines !== undefined) sanitized.audioInputLines = normalizeAudioInputLines(update.audioInputLines);
  if (Array.isArray(update.serviceSchedules)) sanitized.serviceSchedules = normalizeServiceSchedules(update.serviceSchedules);
  if (typeof update.streamPassthrough === "boolean") sanitized.streamPassthrough = update.streamPassthrough;
  if (typeof update.awakeStreaming === "boolean") sanitized.awakeStreaming = update.awakeStreaming;
  if (typeof update.awakeDisplays === "boolean") sanitized.awakeDisplays = update.awakeDisplays;
  if (typeof update.streamAutoRecover === "boolean") sanitized.streamAutoRecover = update.streamAutoRecover;
  if (["auto", "high-performance", "power-saving", "software"].includes(update.graphicsMode ?? "")) sanitized.graphicsMode = update.graphicsMode;
  if (["auto", "nvenc", "qsv", "amf", "x264"].includes(update.captureEncoder ?? "")) sanitized.captureEncoder = update.captureEncoder;
  for (const key of ["outputResolution", "displayResolution", "streamResolution"] as const) {
    if (update[key] !== undefined) sanitized[key] = normalizeVideoResolution(update[key]);
  }
  if (update.sanctuaryDisplay) sanitized.sanctuaryDisplay = normalizeSanctuaryDisplay(update.sanctuaryDisplay);
  if (update.displayBackgrounds !== undefined) sanitized.displayBackgrounds = normalizeDisplayBackgrounds(update.displayBackgrounds);
  if (update.audioChannelMode === "mono" || update.audioChannelMode === "stereo") sanitized.audioChannelMode = update.audioChannelMode;
  if (typeof update.swapPreviewProgram === "boolean") sanitized.swapPreviewProgram = update.swapPreviewProgram;
  if (typeof update.hideOutputCursor === "boolean") sanitized.hideOutputCursor = update.hideOutputCursor;
  if (typeof update.scriptureSourceId === "string" && update.scriptureSourceId.trim()) sanitized.scriptureSourceId = update.scriptureSourceId.trim();
  if (update.trimModifier && ["Alt", "Control", "Shift", "Meta"].includes(update.trimModifier)) sanitized.trimModifier = update.trimModifier;
  if (update.hotkeys && Object.keys(defaultHotkeys).every(key => typeof update.hotkeys?.[key as keyof typeof defaultHotkeys] === "string")) sanitized.hotkeys = update.hotkeys;

  if (typeof update.saveDirectory === "string" && update.saveDirectory.trim().length > 0) {
    sanitized.saveDirectory = update.saveDirectory;
  }

  if (allowedQuality.includes(update.qualityPreset as QualityPreset)) {
    sanitized.qualityPreset = update.qualityPreset;
  }

  if (allowedFrameRates.includes(update.frameRate as FrameRatePreset)) {
    sanitized.frameRate = update.frameRate;
  }

  if (allowedAudio.includes(update.audioMode as AudioMode)) {
    sanitized.audioMode = update.audioMode;
  }

  if (update.asioDriver === null || typeof update.asioDriver === "string" && update.asioDriver.length <= 512) sanitized.asioDriver = update.asioDriver;
  if ([60, 100, 160].includes(update.asioBufferMs ?? -1)) sanitized.asioBufferMs = update.asioBufferMs;
  if ([0, 32000, 44100, 48000, 88200, 96000, 176400, 192000].includes(update.asioSampleRate ?? -1)) sanitized.asioSampleRate = update.asioSampleRate;

  if (typeof update.microphoneDeviceId === "string" || update.microphoneDeviceId === null) {
    sanitized.microphoneDeviceId = update.microphoneDeviceId;
  }

  if (typeof update.microphoneGain === "number" && Number.isFinite(update.microphoneGain)) {
    sanitized.microphoneGain = Math.max(0, Math.min(2, update.microphoneGain));
  }

  if (typeof update.lastDisplayId === "string" || update.lastDisplayId === null) {
    sanitized.lastDisplayId = update.lastDisplayId;
  }

  if (typeof update.streamRtmpUrl === "string") {
    sanitized.streamRtmpUrl = update.streamRtmpUrl;
  }

  if (allowedStreamingPresets.includes(update.streamPreset as StreamingPreset)) {
    sanitized.streamPreset = update.streamPreset;
  }

  if (allowedStreamingFps.includes(update.streamFps as StreamingFps)) {
    sanitized.streamFps = update.streamFps;
  }

  if (allowedStreamingAudio.includes(update.streamAudioBitrate as StreamingAudioBitrate)) {
    sanitized.streamAudioBitrate = update.streamAudioBitrate;
  }

  if (allowedStreamingEncoders.includes(update.streamEncoder as StreamingEncoder)) {
    sanitized.streamEncoder = update.streamEncoder;
  }

  if (typeof update.rememberStreamKey === "boolean") {
    sanitized.rememberStreamKey = update.rememberStreamKey;
  }

  if (Array.isArray(update.streamDestinations)) {
    sanitized.streamDestinations = normalizeDestinations(update.streamDestinations);
  }

  if (typeof update.operatorStationName === "string") {
    sanitized.operatorStationName = update.operatorStationName.slice(0, 80);
  }

  if (allowedOperatorRoles.includes(update.operatorRole as string)) {
    sanitized.operatorRole = update.operatorRole;
  }

  if (typeof update.masterAudioGain === "number" && Number.isFinite(update.masterAudioGain)) {
    sanitized.masterAudioGain = Math.max(0, Math.min(2, update.masterAudioGain));
  }

  if (isThemePreference(update.theme)) {
    sanitized.theme = update.theme;
  }

  if (update.lowerThird && typeof update.lowerThird === "object") {
    sanitized.lowerThird = normalizeLowerThird(update.lowerThird);
  }

  if (update.networkOutput && typeof update.networkOutput === "object") {
    sanitized.networkOutput = {
      ...defaultNetworkOutput,
      ...update.networkOutput,
      port: Math.max(1024, Math.min(65535, update.networkOutput.port ?? defaultNetworkOutput.port)),
      operatorPin: String(update.networkOutput.operatorPin ?? defaultNetworkOutput.operatorPin).slice(0, 16),
      remoteUrl: normalizeRemoteUrl(update.networkOutput.remoteUrl)
    };
  }

  if (update.integrations && typeof update.integrations === "object") {
    sanitized.integrations = {
      ...defaultIntegrations,
      ...update.integrations
    };
  }

  if (typeof update.studioState === "object" && update.studioState) {
    sanitized.studioState = normalizeStudioState(update.studioState);
  }

  return sanitized;
};

export const updateSettings = (update: SettingsUpdate): Settings => {
  const sanitized = sanitizeSettingsUpdate(update);
  const storeInstance = getStore();
  if (sanitized.hotkeys) configureHotkeys(sanitized.hotkeys);
  storeInstance.set(sanitized);
  return getSettings();
};
