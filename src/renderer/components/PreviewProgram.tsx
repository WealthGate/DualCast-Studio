import { useCanvasBackground } from "../hooks/useCanvasBackground";
import { modeForDisplay } from "../../shared/displayBackgroundState";
import { setProgramChannelMode } from "../utils/audioChannels";
import { createProgramAudioBus, ProgramAudioSource } from "../utils/programAudioBus";
import { attachAudioPluginBridge } from "../utils/audioPluginBridge";
import { createVisibilityTransition, emptyLowerThirdCue, updateLowerThirdCue, LowerThirdCue } from "../utils/lowerThirdCue";
import { usePcPlayback, stopPcPlayback } from "../utils/pcPlayback";
import { lowerThirdTitle } from "../../shared/lowerThirdDesign";
import { drawDesignerLowerThird } from "../utils/designerLowerThird";
import { showsPresentationText } from "../../shared/displayText";
import DisplayTextControls from "./DisplayTextControls";
import ProgramDisplayMenu from "./ProgramDisplayMenu";
import { useSourceNotices } from "../store/sourceNotices";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resizeCanvas, useCanvasRenderer } from "../hooks/useCanvasRenderer";
import { streamRenderBudget } from "../utils/streamRenderBudget";
import { outputBacklogCount } from "../utils/canvasFrames";
import { drawSceneTransition } from "../utils/transitions";
import { createFrameCadence } from "../utils/frameCadence";
import { ScrollingTextRenderer } from "../utils/scrollingText";
import { canShareSourceMedia, compositeSceneBlend, registerCapturePreviewProvider, sourceMediaHasFrame, sourceMediaSignature } from "../utils/sourceMedia";
import { ProgramPicture, useAppStore } from "../store/useAppStore";
import { useShallow } from "zustand/react/shallow";
import { createFrameEncoder } from "../utils/frameEncoder";
import { createFrameDecoder, DecodedFrame } from "../utils/frameDecoder";
import { getNativeCaptureCanvas, nativeCaptureVersion } from "../utils/cursorFreeCapture";
import { createFrameInvalidation } from "../utils/frameInvalidation";
import { createSceneWarmup } from "../utils/sceneWarmup";
import { useProjectionVideo } from "../hooks/useProjectionVideo";
import { isPresentationTextSource, visiblePresentationSourceIds } from "../utils/presentationText";
import { getCameraStream, getDisplayStream, stopMediaStream } from "../utils/media";
import { fitToBounds, getOutputProfile } from "../../shared/recording";
import { LowerThirdAnimation, LowerThirdSlide, MultiviewTile, Scene, SceneTransitionType, Source, SourceRect, WorkspaceViewMode } from "../../shared/types";
import { publishAudioMeters } from "../audioMeterBus";
import { updateProgramAudioMonitor } from "../utils/audioMonitoring";
import { configureAsio } from "../utils/asioCapture";
import { createAudioInputCapturePool } from "../utils/microphoneCapture";
import { audioInputMeterId } from "../../shared/programAudio";

type PreviewProgramProps = {
  streaming?: boolean;
  reducePreview?: boolean;
  programCanvasRef: React.RefObject<HTMLCanvasElement>;
  viewMode?: WorkspaceViewMode;
};

type SourceMedia = {
  signature: string;
  type: Source["type"];
  videoEl?: HTMLVideoElement;
  retainedFrame?: VideoFrame;
  retainedAt?: number;
  canvas?: HTMLCanvasElement;
  imageEl?: HTMLImageElement;
  audioEl?: HTMLAudioElement;
  stream?: MediaStream;
  lastRestartToken?: number;
  error?: string;
  audioWarning?: string;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const collectActiveSourceIds = (
  isMultiviewOpen: boolean,
  scenes: Scene[],
  programScene: Scene | null,
  previewScene: Scene | null,
  sources?: Record<string, Source>
) => {
  const ids = new Set<string>();
  if (isMultiviewOpen) {
    scenes.forEach((scene) => scene.sourceIds.forEach((id) => ids.add(id)));
  }
  programScene?.sourceIds.forEach((id) => ids.add(id));
  previewScene?.sourceIds.forEach((id) => ids.add(id));
  Object.values(sources ?? {}).forEach((source) => {
    if (source.audioScope === "persistent" && source.audioEnabled && source.enabled) {
      ids.add(source.id);
    }
  });
  if (sources) {
    Array.from(ids).forEach((id) => {
      if (sources[id] && !sources[id].enabled) {
        ids.delete(id);
      }
    });
  }
  return ids;
};

const supportsProgramAudio = (source: Source) =>
  source.type === "display" ||
  source.type === "window" ||
  source.type === "video" ||
  source.type === "audio";

const sourceMeterId = (sourceId: string) => sourceId.replace(/^program:/, "");

const cleanupSourceMedia = (sourceId: string, entry: SourceMedia) => {
  entry.retainedFrame?.close();
  entry.retainedFrame = undefined;
  stopMediaStream(entry.stream ?? null);
  entry.videoEl?.pause();
  entry.audioEl?.pause();
  if (entry.type === "browser") {
    window.dualcast.destroyBrowserSource({ sourceId }).catch(() => undefined);
  }
};

const PreviewProgram: React.FC<PreviewProgramProps> = ({ programCanvasRef, viewMode = "studio", streaming, reducePreview }) => {
  const {
    scenes,
    sources,
    previewSceneId,
    programSceneId,
    programSceneSnapshot,
    programSources,
    programRevision,
    presentedProgram: onAir,
    selectedSourceId,
    isCutToBlack,
    isFrozen,
    isLowerThirdHidden,
    displayTextMode,
    settings,
    isProjecting,
    projectionTargetIds,
    isLowerThirdProjecting,
    updateSourceRect,
    updateSource,
    setSelectedSourceId,
    takeToProgram,
    persistStudioState,
    setProgramAudioStream,
    isProgramAudioMonitoring,
    programAudioMonitorGain,
    setIsProjecting,
    setIsLowerThirdProjecting,
    transitionType,
    transitionDurationMs,
    manualBlend,
    programTransitionMode
  } = useAppStore(useShallow(state => ({
    scenes: state.scenes,
    sources: state.sources,
    previewSceneId: state.previewSceneId,
    programSceneId: state.programSceneId,
    programSceneSnapshot: state.programSceneSnapshot,
    programSources: state.programSources,
    programRevision: state.programRevision,
    presentedProgram: state.presentedProgram,
    selectedSourceId: state.selectedSourceId,
    isCutToBlack: state.isCutToBlack,
    isFrozen: state.isFrozen,
    isLowerThirdHidden: state.isLowerThirdHidden,
    displayTextMode: state.displayTextMode,
    settings: state.settings,
    isProjecting: state.isProjecting,
    projectionTargetIds: state.projectionTargetIds,
    isLowerThirdProjecting: state.isLowerThirdProjecting,
    updateSourceRect: state.updateSourceRect,
    updateSource: state.updateSource,
    setSelectedSourceId: state.setSelectedSourceId,
    takeToProgram: state.takeToProgram,
    persistStudioState: state.persistStudioState,
    setProgramAudioStream: state.setProgramAudioStream,
    isProgramAudioMonitoring: state.isProgramAudioMonitoring,
    programAudioMonitorGain: state.programAudioMonitorGain,
    setIsProjecting: state.setIsProjecting,
    setIsLowerThirdProjecting: state.setIsLowerThirdProjecting,
    transitionType: state.transitionType,
    transitionDurationMs: state.transitionDurationMs,
    manualBlend: state.manualBlend,
    programTransitionMode: state.programTransitionMode,
  })));
  const showPreview = viewMode === "studio";
  const captureFps = Math.max(settings.frameRate, settings.streamFps);
  const getSignature = (source: Source) => sourceMediaSignature(source) + (["display", "window", "camera"].includes(source.type) ? `:${captureFps}:${programSize.width}:${programSize.height}:${settings.captureEncoder ?? "auto"}` : "");

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const programContainerRef = useRef<HTMLDivElement>(null);
  const sourceMediaRef = useRef<Map<string, SourceMedia>>(new Map());
  const browserFramesRef = useRef<Map<string, DecodedFrame>>(new Map());
  const browserSizeRef = useRef<Map<string, { width: number; height: number; url: string; frameRate: number }>>(new Map());
  const browserDecodersRef = useRef<Map<string, ReturnType<typeof createFrameDecoder>>>(new Map());
  const scrollingTextRef = useRef<ScrollingTextRenderer | null>(null);
  const [previewSize, setPreviewSize] = useState({ width: 1, height: 1 });
  const [isMultiviewOpen, setIsMultiviewOpen] = useState(false);
  const dismissedNotices = useRef(new WeakMap<SourceMedia, string>());
  const [noticeRevision, refreshNotices] = useState(0);
  const [mediaRevision, setMediaRevision] = useState(0);
  const [lowerThirdAssetsRevision, setLowerThirdAssetsRevision] = useState(0);
  const blankScreens = useAppStore(state => state.blankScreens);
  const [audioInputRevision, setAudioInputRevision] = useState(0);
  const [guides, setGuides] = useState<{ vertical: number[]; horizontal: number[] }>({ vertical: [], horizontal: [] });
  const transitionRef = useRef<{
    type: SceneTransitionType;
    startAt: number | null;
    duration: number;
    from: ProgramPicture;
    fromCue: LowerThirdCue;
    useLiveOutgoing: boolean;
    hasOutgoingFrame: boolean;
  } | null>(null);
  const renderedManualBlend = useRef(false);
  const blendCanvasesRef = useRef<Partial<Record<"from" | "to", HTMLCanvasElement>>>({});
  const frozenFrameRef = useRef<HTMLCanvasElement | null>(null);
  const blackoutFrameRef = useRef<HTMLCanvasElement | null>(null);
  const publishProgramFrameRef = useRef<(canvas: HTMLCanvasElement, now: number) => void>(() => undefined);
  const previewWarmupRef = useRef(createSceneWarmup());
  const programWarmupRef = useRef(createSceneWarmup());
  const blendWarmupRef = useRef(createSceneWarmup());
  const previewInvalidationRef = useRef(createFrameInvalidation());
  const programInvalidationRef = useRef(createFrameInvalidation());
  useEffect(() => registerCapturePreviewProvider(id => {
    const media = sourceMediaRef.current.get(id);
    return media?.canvas ?? media?.videoEl;
  }), []);
  const lowerThirdImageRef = useRef<HTMLImageElement | null>(null);
  const bibleImageRef = useRef<HTMLImageElement | null>(null);
  const lowerThirdBackgroundImageRef = useRef<HTMLImageElement | null>(null);
  const audioInputPoolRef = useRef<ReturnType<typeof createAudioInputCapturePool> | null>(null);
  const programMixGainRef = useRef<GainNode | null>(null);
  const programAudioMonitorGainRef = useRef<GainNode | null>(null);
  const programAudioBusRef = useRef<ReturnType<typeof createProgramAudioBus> | null>(null);
  const previewLowerThirdCueRef = useRef(emptyLowerThirdCue());
  const programLowerThirdCueRef = useRef(emptyLowerThirdCue());
  const outputLowerThirdCueRef = useRef(emptyLowerThirdCue());
  const lowerThirdVisibility = useRef(createVisibilityTransition());

  const programScene = programSceneSnapshot;
  const requestedProgram = useMemo(() => ({ scene: programScene, sources: programSources, slideId: settings.lowerThird.programSlideId }),
    [programScene, programSources, settings.lowerThird.programSlideId]);
  const previewScene = useMemo(() => scenes.find((scene) => scene.id === previewSceneId) ?? null, [previewSceneId, scenes]);
  const allSources = useMemo(
    () => ({ ...onAir?.sources, ...sources, ...programSources }),
    [onAir, programSources, sources]
  );
  const previewSceneLocked = Boolean(previewScene?.locked);
  const needsPreviewMedia = showPreview || manualBlend > 0;
  const activeSourceIds = useMemo(
    () => {
      const ids = collectActiveSourceIds(isMultiviewOpen, scenes, programScene, needsPreviewMedia ? previewScene : null, allSources);
      onAir?.scene?.sourceIds.forEach(id => { if (allSources[id]?.enabled) ids.add(id); });
      for (const id of ids) {
        if (id.startsWith("program:") && allSources[id]?.type === "audio" && allSources[id].audioScope === "persistent") ids.delete(id);
      }
      return ids;
    },
    [allSources, isMultiviewOpen, needsPreviewMedia, onAir, programScene, previewScene, scenes]
  );

  const programBackground = useCanvasBackground(settings.displayBackgrounds?.program);
  const bandBackground = useCanvasBackground(settings.displayBackgrounds?.lowerThird);

  const profile = getOutputProfile(settings.qualityPreset, settings.outputResolution);
  const programSize = { width: profile.maxWidth, height: profile.maxHeight };
  const hasMirroredScreens = projectionTargetIds.some(id => modeForDisplay(settings.sanctuaryDisplay, settings.displayBackgrounds, id) === "program");
  const projectionVideoConnected = useProjectionVideo(programCanvasRef, settings.frameRate, isProjecting && hasMirroredScreens, settings.displayResolution);
  const previewCanvasSize = fitToBounds(programSize.width, programSize.height, previewSize.width, previewSize.height);
  const conserveMemory = streaming && reducePreview;
  const previewBitmapSize = fitToBounds(programSize.width, programSize.height,
    Math.max(2, Math.min(conserveMemory ? 640 : Infinity, previewCanvasSize.width * window.devicePixelRatio)),
    Math.max(2, Math.min(conserveMemory ? 360 : Infinity, previewCanvasSize.height * window.devicePixelRatio)));

  useLayoutEffect(() => {
    const canvas = programCanvasRef.current;
    if (isFrozen && canvas) {
      const frame = document.createElement("canvas");
      frame.width = canvas.width; frame.height = canvas.height;
      frame.getContext("2d")?.drawImage(canvas, 0, 0);
      frozenFrameRef.current = frame;
    } else frozenFrameRef.current = null;
  }, [isFrozen, programCanvasRef]);

  useLayoutEffect(() => {
    const canvas = programCanvasRef.current;
    if (!isCutToBlack || !canvas || blackoutFrameRef.current || !useAppStore.getState().presentedProgram) return;
    const frame = document.createElement("canvas");
    resizeCanvas(frame, canvas.width, canvas.height);
    frame.getContext("2d")?.drawImage(canvas, 0, 0);
    blackoutFrameRef.current = frame;
  }, [isCutToBlack, programCanvasRef]);

  useLayoutEffect(() => {
    const previous = useAppStore.getState().presentedProgram;
    const interrupted = transitionRef.current?.useLiveOutgoing === false || transitionRef.current?.startAt != null;
    transitionRef.current = previous?.scene && programScene ? {
      type: programTransitionMode === "configured" ? transitionType : "cut",
      startAt: null,
      duration: transitionDurationMs,
      from: previous,
      fromCue: transitionRef.current?.fromCue ?? programLowerThirdCueRef.current,
      useLiveOutgoing: !interrupted && !renderedManualBlend.current,
      hasOutgoingFrame: false
    } : null;
  }, [programRevision]);

  useEffect(() => {
    if (manualBlend > 0) {
      transitionRef.current = null;
    }
  }, [manualBlend]);

  useEffect(() => {
    const now = performance.now(), config = settings.lowerThird;
    const slide = (id: string | null) => isLowerThirdHidden ? null : displayTextMode === "logo"
      ? { id: "output-logo", text: "" } : config.slides.find(item => item.id === id) ?? null;
    previewLowerThirdCueRef.current = updateLowerThirdCue(previewLowerThirdCueRef.current, slide(config.activeSlideId), displayTextMode, now);
    programLowerThirdCueRef.current = updateLowerThirdCue(programLowerThirdCueRef.current, config.showOnProgram ? slide(config.programSlideId) : null, displayTextMode, now);
    outputLowerThirdCueRef.current = updateLowerThirdCue(outputLowerThirdCueRef.current, slide(config.programSlideId), displayTextMode, now);
    lowerThirdVisibility.current.set(!isLowerThirdHidden, now, config.exitAnimation === "none" ? 1 : config.animationDurationMs);
  }, [settings.lowerThird, isLowerThirdHidden, displayTextMode]);

  useEffect(() => {
    if (!settings.lowerThird.imageUrl) {
      lowerThirdImageRef.current = null;
      return;
    }
    const image = new Image();
    lowerThirdImageRef.current = null;
    image.onload = () => { lowerThirdImageRef.current = image; setMediaRevision(value => value + 1); setLowerThirdAssetsRevision(value => value + 1); };
    image.src = settings.lowerThird.imageUrl;
    return () => { image.onload = null; };
  }, [settings.lowerThird.imageUrl]);

  useEffect(() => {
    if (!settings.lowerThird.bibleImageUrl) {
      bibleImageRef.current = null;
      return;
    }
    const image = new Image();
    bibleImageRef.current = null;
    image.onload = () => { bibleImageRef.current = image; setMediaRevision(value => value + 1); setLowerThirdAssetsRevision(value => value + 1); };
    image.src = settings.lowerThird.bibleImageUrl;
    return () => { image.onload = null; };
  }, [settings.lowerThird.bibleImageUrl]);

  useEffect(() => {
    if (!settings.lowerThird.backgroundImageUrl) {
      lowerThirdBackgroundImageRef.current = null;
      return;
    }
    const image = new Image();
    lowerThirdBackgroundImageRef.current = null;
    image.onload = () => { lowerThirdBackgroundImageRef.current = image; setMediaRevision(value => value + 1); setLowerThirdAssetsRevision(value => value + 1); };
    image.src = settings.lowerThird.backgroundImageUrl;
    return () => { image.onload = null; };
  }, [settings.lowerThird.backgroundImageUrl]);

  useEffect(() => configureAsio(settings.asioBufferMs ?? 100, settings.asioSampleRate ?? 0, settings.asioDriver), [settings.asioBufferMs, settings.asioSampleRate, settings.asioDriver]);
  const microphoneEnabled = settings.audioMode === "microphone" || settings.audioMode === "both";
  useEffect(() => {
    const elements = [previewContainerRef.current, programContainerRef.current].filter((element): element is HTMLDivElement => Boolean(element));
    if (elements.length === 0) {
      return;
    }
    const resizeObserver = new ResizeObserver(() => {
      const element = elements
        .filter((candidate) => candidate.clientWidth > 0 && candidate.clientHeight > 0)
        .sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight))[0];
      if (!element) return;
      const style = window.getComputedStyle(element);
      const horizontalPadding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
      const verticalPadding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
      setPreviewSize({
        width: Math.max(1, element.clientWidth - horizontalPadding),
        height: Math.max(1, element.clientHeight - verticalPadding)
      });
    });
    elements.forEach((element) => resizeObserver.observe(element));
    return () => {
      resizeObserver.disconnect();
    };
  }, []);

  useEffect(() => {
    const unsubscribeOpen = window.dualcast.onProjectionOpened(() => setIsProjecting(true));
    const unsubscribeClose = window.dualcast.onProjectionClosed(() => setIsProjecting(false));
    const unsubscribeLowerOpen = window.dualcast.onLowerThirdOpened(() => setIsLowerThirdProjecting(true));
    const unsubscribeLowerClose = window.dualcast.onLowerThirdClosed(() => setIsLowerThirdProjecting(false));
    const unsubscribeMultiviewOpen = window.dualcast.onMultiviewOpened(() => setIsMultiviewOpen(true));
    const unsubscribeMultiviewClose = window.dualcast.onMultiviewClosed(() => setIsMultiviewOpen(false));
    const unsubscribeBrowser = window.dualcast.onBrowserFrame((payload) => {
      if (sourceMediaRef.current.get(payload.sourceId)?.type !== "browser") return;
      let decoder = browserDecodersRef.current.get(payload.sourceId);
      if (!decoder) {
        decoder = createFrameDecoder(img => browserFramesRef.current.set(payload.sourceId, img));
        browserDecodersRef.current.set(payload.sourceId, decoder);
      }
      void decoder.decode(payload.dataUrl);
    });

    return () => {
      unsubscribeOpen();
      unsubscribeClose();
      unsubscribeLowerOpen();
      unsubscribeLowerClose();
      unsubscribeMultiviewOpen();
      unsubscribeMultiviewClose();
      unsubscribeBrowser();
      browserDecodersRef.current.forEach(decoder => decoder.stop());
      browserDecodersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const mediaMap = sourceMediaRef.current;
    scrollingTextRef.current?.prune(Array.from(activeSourceIds).map(id => allSources[id]).filter(Boolean));

    const createMedia = async (source: Source) => {
      const signature = getSignature(source);
      const shared = canShareSourceMedia(source) ? Array.from(mediaMap.values()).find(media =>
        media.signature === signature && !media.error
      ) : undefined;
      if (shared) {
        mediaMap.set(source.id, shared);
        setMediaRevision((revision) => revision + 1);
        return;
      }
      const entry: SourceMedia = { signature, type: source.type };
      const previousVideo = source.type === "video" ? Array.from(mediaMap.entries()).find(([id, media]) => id.replace(/^program:/, "") === source.id.replace(/^program:/, "") && media.type === "video")?.[1] : undefined;
      mediaMap.set(source.id, entry);

      if (source.type === "display" || source.type === "window") {
        const video = document.createElement("video");
        video.playsInline = true;
        video.muted = true;
        video.autoplay = true;
        try {
          let stream: MediaStream;
          try {
            stream = await getDisplayStream(source.data.captureId, source.audioEnabled, captureFps, programSize.width, programSize.height, settings.captureEncoder);
          } catch (error) {
            if (!source.audioEnabled) {
              throw error;
            }
            stream = await getDisplayStream(source.data.captureId, false, captureFps, programSize.width, programSize.height, settings.captureEncoder);
          }
          entry.stream = stream;
          if (source.audioEnabled) {
            const checkAudio = () => {
              if (stream.getAudioTracks().some(track => track.readyState === "live")) return;
              entry.audioWarning = "Desktop audio is unavailable. Check system audio capture permissions or choose a microphone in Audio Mixer.";
              setMediaRevision(revision => revision + 1);
            };
            stream.getAudioTracks().forEach(track => track.addEventListener("ended", checkAudio, { once: true }));
            checkAudio();
          }
          entry.canvas = getNativeCaptureCanvas(stream);
          stream.getVideoTracks().forEach(track => track.addEventListener("ended", () => {
            entry.error = "Capture stopped. Restore the source window or reselect it, then retry capture.";
            setMediaRevision((revision) => revision + 1);
          }, { once: true }));
          // Native frames already live in a canvas. Sending them through a
          // captureStream + hidden video adds another media queue and GPU copy
          // before BOTH compositor views can see a frame.
          if (!entry.canvas) { video.srcObject = stream; await video.play(); }
        } catch (error) {
          entry.error = error instanceof Error ? error.message : "Capture failed. Restore the source window and retry.";
        }
        entry.videoEl = video;
      } else if (source.type === "camera") {
        const video = document.createElement("video");
        video.playsInline = true;
        video.muted = true;
        video.autoplay = true;
        try {
          const stream = await getCameraStream(source.data.deviceId, captureFps, programSize.width, programSize.height);
          entry.stream = stream;
          stream.getVideoTracks().forEach(track => track.addEventListener("ended", () => {
            entry.error = "Camera disconnected. Reconnect the camera and retry capture.";
            setMediaRevision(revision => revision + 1);
          }, { once: true }));
          video.srcObject = stream;
          await video.play();
        } catch (error) {
          entry.error = error instanceof Error ? error.message : "Camera capture failed. Check camera permissions and retry.";
        }
        entry.videoEl = video;
      } else if (source.type === "image") {
        const img = new Image();
        img.onload = () => setMediaRevision((revision) => revision + 1);
        img.onerror = () => { entry.error = "Image could not be loaded. Remote images must allow cross-origin use; choose a local file if needed."; setMediaRevision((revision) => revision + 1); };
        if (/^https?:/i.test(source.data.url)) img.crossOrigin = "anonymous";
        img.src = source.data.url;
        entry.imageEl = img;
      } else if (source.type === "video") {
        const video = document.createElement("video");
        entry.lastRestartToken = source.media?.restartToken;
        const startAt = (previousVideo?.lastRestartToken ?? 0) === (source.media?.restartToken ?? 0) ? previousVideo?.videoEl?.currentTime ?? 0 : 0;
        video.src = source.data.url;
        video.loop = source.data.loop;
        video.muted = true;
        video.playsInline = true;
        video.autoplay = !source.media?.paused;
        video.crossOrigin = "anonymous";
        video.addEventListener("error", () => {
          entry.error = "Video could not be loaded. Check the file or choose another source.";
          setMediaRevision(revision => revision + 1);
        });
        video.addEventListener("loadedmetadata", () => {
          if (startAt > 0) video.currentTime = startAt;
          if (!source.media?.paused && video.paused) {
            video.play().catch(() => undefined);
          }
          setMediaRevision((revision) => revision + 1);
        });
        if (!source.media?.paused) video.play().catch(() => undefined);
        entry.videoEl = video;
      } else if (source.type === "audio") {
        const audio = document.createElement("audio");
        audio.src = source.data.url;
        audio.loop = source.data.loop;
        audio.muted = true;
        audio.autoplay = true;
        audio.crossOrigin = "anonymous";
        audio.addEventListener("error", () => {
          entry.error = "Audio could not be played. Check the file or choose another source.";
          setMediaRevision(revision => revision + 1);
        });
        audio.play().catch(() => undefined);
        entry.audioEl = audio;
      } else if (source.type === "browser") {
        window.dualcast
          .createBrowserSource({
            sourceId: source.id,
            frameRate: captureFps,
            url: source.data.url,
            width: Math.max(1, Math.round(programSize.width * (source.rect.width / 100))),
            height: Math.max(1, Math.round(programSize.height * (source.rect.height / 100)))
          })
          .then(created => { if (!created) throw Error("Browser source could not be opened."); })
          .catch(() => {
            if (mediaMap.get(source.id) !== entry) return;
            entry.error = "Browser source could not be opened. Check the address and retry.";
            setMediaRevision(revision => revision + 1);
          });
      }

      if (mediaMap.get(source.id) !== entry) {
        if (!Array.from(mediaMap.values()).includes(entry)) cleanupSourceMedia(source.id, entry);
        else setMediaRevision((revision) => revision + 1);
        return;
      }
      setMediaRevision((revision) => revision + 1);
    };

    activeSourceIds.forEach((id) => {
      const source = allSources[id];
      if (!source) {
        return;
      }
      const entry = mediaMap.get(id);
      const signature = getSignature(source);
      if (entry && entry.signature === signature) {
        return;
      }
      if (entry && source.type === "video" && entry.videoEl?.getAttribute("src") === source.data.url && Array.from(mediaMap.values()).filter(value => value === entry).length === 1) {
        entry.signature = signature;
        return;
      }
      if (entry) {
        mediaMap.delete(id);
        if (!Array.from(mediaMap.values()).includes(entry)) cleanupSourceMedia(id, entry);
        if (entry.type === "browser") {
          browserFramesRef.current.delete(id);
          browserDecodersRef.current.get(id)?.stop();
          browserDecodersRef.current.delete(id);
          browserSizeRef.current.delete(id);
        }
      }
      createMedia(source).catch(() => undefined);
    });

    Array.from(mediaMap.entries()).forEach(([id, entry]) => {
      if (!activeSourceIds.has(id)) {
        mediaMap.delete(id);
        if (!Array.from(mediaMap.values()).includes(entry)) cleanupSourceMedia(id, entry);
        browserFramesRef.current.delete(id);
        browserDecodersRef.current.get(id)?.stop();
        browserDecodersRef.current.delete(id);
        browserSizeRef.current.delete(id);
      }
    });
  }, [activeSourceIds, allSources, mediaRevision, programSize.height, programSize.width, captureFps, settings.captureEncoder]);

  useEffect(() => () => {
    const released = new Set<SourceMedia>();
    sourceMediaRef.current.forEach((entry, sourceId) => {
      if (!released.has(entry)) { released.add(entry); cleanupSourceMedia(sourceId, entry); }
    });
    sourceMediaRef.current.clear();
  }, []);

  useEffect(() => {
    activeSourceIds.forEach((id) => {
      const source = allSources[id];
      if (!source) {
        return;
      }
      const media = sourceMediaRef.current.get(id);
      if (!media) {
        return;
      }
      const paused = source.media?.paused ?? false;
      if (source.type === "video" && media.videoEl) {
        media.videoEl.loop = source.data.loop;
        if (media.lastRestartToken !== source.media?.restartToken) {
          media.videoEl.currentTime = 0;
          media.lastRestartToken = source.media?.restartToken;
        }
        if (paused) {
          media.videoEl.pause();
        } else {
          media.videoEl.play().catch(() => undefined);
        }
      }
      if (source.type === "audio" && media.audioEl) {
        media.audioEl.loop = source.data.loop;
        if (media.lastRestartToken !== source.media?.restartToken) {
          media.audioEl.currentTime = 0;
          media.lastRestartToken = source.media?.restartToken;
        }
        if (paused) {
          media.audioEl.pause();
        } else {
          media.audioEl.play().catch(() => undefined);
        }
      }
    });
  }, [activeSourceIds, allSources]);

  useEffect(() => {
    const bus = createProgramAudioBus();
    programAudioBusRef.current = bus;
    programMixGainRef.current = bus.masterGain;
    programAudioMonitorGainRef.current = bus.monitor;
    setProgramAudioStream(bus.destination.stream);
    const publishLevels = () => publishAudioMeters(bus.readMeters());
    const meterTimer = window.setInterval(publishLevels, 80);
    const detachPlugins = attachAudioPluginBridge(bus, programPlugin => useAppStore.setState({ programPlugin }));
    publishLevels();
    return () => {
      window.clearInterval(meterTimer);
      detachPlugins();
      useAppStore.setState({ programPlugin: null });
      publishAudioMeters({});
      programAudioBusRef.current = null;
      programMixGainRef.current = null;
      programAudioMonitorGainRef.current = null;
      setProgramAudioStream(null);
      bus.stop();
    };
  }, [setProgramAudioStream]);

  useEffect(() => {
    const pool = createAudioInputCapturePool(() => setAudioInputRevision(revision => revision + 1), navigator.mediaDevices,
      audioInputIssues => useAppStore.setState({ audioInputIssues }), programAudioBusRef.current?.context);
    audioInputPoolRef.current = pool;
    return () => {
      audioInputPoolRef.current = null;
      pool.stop();
    };
  }, []);

  useEffect(() => {
    audioInputPoolRef.current?.setInputs(microphoneEnabled ? [
      { id: "primary", deviceId: settings.microphoneDeviceId, channel: settings.microphoneChannel ?? null },
      ...(settings.audioInputLines ?? []).map(line => ({ ...line, id: audioInputMeterId(line.id) }))
    ] : []);
  }, [microphoneEnabled, settings.microphoneDeviceId, settings.microphoneChannel, settings.audioInputLines]);

  const playback = usePcPlayback(useShallow(({stream, online, gain}) => ({stream, online, gain})));
  useEffect(() => () => stopPcPlayback(), []);
  const audioProgram = isFrozen || isCutToBlack ? requestedProgram : onAir ?? requestedProgram;
  const syncMonitorToDisplay = isProjecting && hasMirroredScreens && projectionVideoConnected &&
    isProgramAudioMonitoring && !isCutToBlack && !isFrozen;
  useEffect(() => {
    if (!syncMonitorToDisplay) return;
    const samples = new Map<number, { at: number; latency: number }>();
    const apply = () => {
      const now = performance.now();
      for (const [id, sample] of samples) if (now - sample.at > 2500) samples.delete(id);
      // The first visible mirror is the earliest picture the audience can see.
      const latencies = Array.from(samples.values(), sample => sample.latency);
      programAudioBusRef.current?.setMonitorPictureLatency(latencies.length ? Math.min(...latencies) : 0);
    };
    const off = window.dualcast.onProjectionSignal(signal => {
      if (signal.peerId === undefined) return;
      if (signal.type === "closed") samples.delete(signal.peerId);
      if (signal.type === "display-latency" && Number.isFinite(signal.latencyMs)) {
        samples.set(signal.peerId, { at: performance.now(), latency: signal.latencyMs! });
      }
    });
    const timer = window.setInterval(apply, 500);
    return () => { off(); window.clearInterval(timer); programAudioBusRef.current?.setMonitorPictureLatency(0); };
  }, [syncMonitorToDisplay]);
  useEffect(() => {
    const bus = programAudioBusRef.current;
    if (!bus) return;
    const audioSources: ProgramAudioSource[] = [];
    const includeSceneAudio = settings.audioMode === "system" || settings.audioMode === "both";
    const includeMicrophone = settings.audioMode === "microphone" || settings.audioMode === "both";
    const sceneAudioSources = includeSceneAudio && audioProgram.scene?.enabled !== false
      ? (audioProgram.scene?.sourceIds ?? [])
          .map((id) => audioProgram.sources[id])
          .filter((source): source is Source => Boolean(
            source &&
            source.audioScope !== "persistent" &&
            source.enabled &&
            source.audioEnabled &&
            supportsProgramAudio(source)
          ))
      : [];
    const persistentAudioSources = includeSceneAudio
      ? Object.values(sources).filter((source) =>
          source.audioScope === "persistent" &&
          source.enabled &&
          source.audioEnabled &&
          supportsProgramAudio(source)
        )
      : [];

    [...sceneAudioSources, ...persistentAudioSources].forEach((source) => {
      const media = sourceMediaRef.current.get(source.id);
      const stream = source.type === "display" || source.type === "window"
        ? media?.stream
        : media?.audioEl ?? media?.videoEl;
      if (stream) audioSources.push({ stream, id: sourceMeterId(source.id), gain: source.volume ?? 1, preset: source.audioPreset, effectStrength: source.audioEffectStrength });
    });

    if (includeMicrophone) {
      const pool = audioInputPoolRef.current;
      const primary = pool?.lineFor("primary");
      if (primary?.stream) audioSources.push({
        id: "microphone",
        stream: primary.stream,
        channel: primary.channel,
        gain: settings.microphoneMuted ? 0 : settings.microphoneGain ?? 1,
        preset: settings.microphoneMuted ? "clean" : settings.microphonePreset ?? "clean",
        effectStrength: settings.microphoneEffectStrength
      });
      for (const line of settings.audioInputLines ?? []) {
        const input = pool?.lineFor(audioInputMeterId(line.id));
        if (input?.stream) audioSources.push({
          id: audioInputMeterId(line.id), stream: input.stream, channel: input.channel,
          gain: line.muted ? 0 : line.gain, preset: line.muted ? "clean" : line.preset, effectStrength: line.effectStrength
        });
      }
    }

    if (playback.stream && playback.online && settings.audioMode !== "none") {
      // A display/window capture already carries the same desktop loopback.
      const duplicates = new Set([...sceneAudioSources, ...persistentAudioSources]
        .filter(source => source.type === "window" || source.type === "display").map(source => sourceMeterId(source.id)));
      for (let i = audioSources.length - 1; i >= 0; i--) {
        if (duplicates.has(audioSources[i].id)) audioSources.splice(i, 1);
      }
      audioSources.push({ id:"pc-playback", stream:playback.stream, gain:playback.gain });
    }
    bus.setSources(audioSources);
  }, [
    mediaRevision,
    audioInputRevision,
    playback,
    audioProgram,
    settings.audioMode,
    settings.microphoneGain,
    settings.microphoneDeviceId,
    settings.microphoneMuted,
    settings.microphoneChannel,
    settings.microphonePreset,
    settings.microphoneEffectStrength,
    settings.audioInputLines,
    setProgramAudioStream,
    sources
  ]);

  useEffect(() => {
    programAudioBusRef.current?.setMasterGain(settings.audioMode === "none" ? 0 : settings.masterAudioGain ?? 1);
  }, [settings.masterAudioGain, settings.audioMode]);

  useEffect(() => {
    programAudioBusRef.current?.equalizer.update(settings.audioEqualizer);
  }, [settings.audioEqualizer]);

  useEffect(() => {
    programAudioBusRef.current?.dynamics.update(settings.audioDynamics, settings.glueStrength, settings.masterStrength);
  }, [settings.audioDynamics, settings.glueStrength, settings.masterStrength]);

  useEffect(() => {
    programAudioBusRef.current?.setAudioSync(settings.audioSyncMs);
  }, [settings.audioSyncMs]);

  useEffect(() => {
    if (programMixGainRef.current) setProgramChannelMode(programMixGainRef.current, settings.audioChannelMode ?? "stereo");
  }, [settings.audioChannelMode]);

  useEffect(() => {
    updateProgramAudioMonitor(
      programAudioMonitorGainRef.current,
      isProgramAudioMonitoring,
      programAudioMonitorGain
    );
  }, [isProgramAudioMonitoring, programAudioMonitorGain]);

  const drawSource = (
    ctx: CanvasRenderingContext2D,
    source: Source,
    canvasWidth: number,
    canvasHeight: number,
    bypassVisibility = false
  ) => {
    if (!source.enabled || source.type === "audio") {
      return;
    }

    const rect = source.rect;
    const x = (rect.x / 100) * canvasWidth;
    const y = (rect.y / 100) * canvasHeight;
    const width = (rect.width / 100) * canvasWidth;
    const height = (rect.height / 100) * canvasHeight;
    const rotation = ((source.rotation ?? 0) * Math.PI) / 180;
    const media = sourceMediaRef.current.get(source.id);

    if (source.type === "text" && source.data.role === "lower-third" && !bypassVisibility) {
      const opacity = lowerThirdVisibility.current.value(performance.now());
      if (opacity <= 0) return;
      ctx.save(); ctx.globalAlpha *= opacity;
      try { drawSource(ctx, source, canvasWidth, canvasHeight, true); } finally { ctx.restore(); }
      return;
    }
    if (useAppStore.getState().displayTextMode === "logo") return;
    if (source.type === "scrolling-text") {
      if (!scrollingTextRef.current) scrollingTextRef.current = new ScrollingTextRenderer();
      scrollingTextRef.current.draw(ctx, source, canvasWidth, canvasHeight, performance.now(), showsPresentationText(useAppStore.getState().displayTextMode));
      return;
    }
    let drawable: CanvasImageSource | null = null;
    if (source.type === "image" && media?.imageEl) {
      drawable = media.imageEl;
    } else if (
      (source.type === "display" || source.type === "window" || source.type === "camera") &&
      (media?.canvas || media?.videoEl)
    ) {
      drawable = media.canvas ?? media.videoEl!;
    } else if (source.type === "video" && media?.videoEl) {
      drawable = media.videoEl;
    } else if (source.type === "browser") {
      const frame = browserFramesRef.current.get(source.id);
      if (frame) {
        drawable = frame;
      }
    }

    if (source.type === "text") {
      const padding = Math.max(12, source.data.fontSize * 0.28);
      const lineHeight = source.data.fontSize * 1.18;
      const maxTextWidth = Math.max(1, width - padding * 2);
      ctx.font = `${source.data.fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const paragraphs = source.data.text.split(/\r?\n/);
      const lines = paragraphs.flatMap((paragraph) => {
        const words = paragraph.split(/\s+/).filter(Boolean);
        if (words.length === 0) {
          return [""];
        }
        return words.reduce<string[]>((wrapped, word) => {
          const current = wrapped[wrapped.length - 1] ?? "";
          const next = current ? `${current} ${word}` : word;
          if (ctx.measureText(next).width <= maxTextWidth || !current) {
            wrapped[wrapped.length - 1] = next;
          } else {
            wrapped.push(word);
          }
          return wrapped;
        }, [""]);
      });

      ctx.save();
      ctx.translate(x + width / 2, y + height / 2);
      if (rotation) {
        ctx.rotate(rotation);
      }
      const textCrop = source.crop ?? { left: 0, right: 0, top: 0, bottom: 0 };
      ctx.beginPath();
      ctx.rect(-width / 2 + width * textCrop.left / 100, -height / 2 + height * textCrop.top / 100, width * (100 - textCrop.left - textCrop.right) / 100, height * (100 - textCrop.top - textCrop.bottom) / 100);
      ctx.clip();
      ctx.fillStyle = source.data.backgroundColor || "transparent";
      ctx.fillRect(-width / 2, -height / 2, width, height);
      ctx.fillStyle = source.data.color || "#ffffff";
      ctx.textBaseline = "top";
      ctx.textAlign = source.data.align;
      const textX =
        source.data.align === "left" ? -width / 2 + padding : source.data.align === "right" ? width / 2 - padding : 0;
      const startY = -Math.min(lines.length * lineHeight, height - padding * 2) / 2;
      if (showsPresentationText(useAppStore.getState().displayTextMode)) lines.forEach((line, index) => {
        const textY = startY + index * lineHeight;
        if (textY + lineHeight <= height / 2) {
          ctx.fillText(line, textX, textY, maxTextWidth);
        }
      });
      ctx.restore();
      return;
    }

    if (!drawable) {
      return;
    }
    if (drawable instanceof HTMLVideoElement && media) {
      if (drawable.readyState < 2 || !drawable.videoWidth || media.error) {
        if (!media.retainedFrame) return;
        drawable = media.retainedFrame;
      } else if (typeof VideoFrame !== "undefined") {
        // Hold one decoded surface per shared source. A buffering camera must
        // not stop the entire compositor clock, including text and transitions.
        const presented = drawable.getVideoPlaybackQuality().totalVideoFrames;
        if (media.retainedAt !== presented) {
          media.retainedAt = presented;
          try {
            const frame = new VideoFrame(drawable);
            media.retainedFrame?.close();
            media.retainedFrame = frame;
          } catch {
            // Cross-origin or temporarily unavailable frames may not be cloned.
          }
        }
      }
    }
    if (drawable instanceof HTMLImageElement && (!drawable.complete || !drawable.naturalWidth)) return;

    ctx.save();
    ctx.translate(x + width / 2, y + height / 2);
    if (rotation) {
      ctx.rotate(rotation);
    }
    const crop = source.crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const intrinsicWidth = drawable instanceof HTMLVideoElement
      ? drawable.videoWidth
      : drawable instanceof HTMLImageElement
        ? drawable.naturalWidth
        : "displayWidth" in drawable ? drawable.displayWidth : "width" in drawable ? drawable.width : 0;
    const intrinsicHeight = drawable instanceof HTMLVideoElement
      ? drawable.videoHeight
      : drawable instanceof HTMLImageElement
        ? drawable.naturalHeight
        : "displayHeight" in drawable ? drawable.displayHeight : "height" in drawable ? drawable.height : 0;
    if (intrinsicWidth > 0 && intrinsicHeight > 0) {
      const left = clamp(crop.left, 0, 95);
      const right = clamp(crop.right, 0, 95 - left);
      const top = clamp(crop.top, 0, 95);
      const bottom = clamp(crop.bottom, 0, 95 - top);
      const sourceX = intrinsicWidth * (left / 100);
      const sourceY = intrinsicHeight * (top / 100);
      const sourceWidth = intrinsicWidth * ((100 - left - right) / 100);
      const sourceHeight = intrinsicHeight * ((100 - top - bottom) / 100);
      try {
        ctx.drawImage(drawable, sourceX, sourceY, sourceWidth, sourceHeight, -width / 2, -height / 2, width, height);
      } catch (error) {
        // A native surface can close between readiness and paint. A lost
        // source must not leave the transform applied to every later frame.
        if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error;
      } finally {
        ctx.restore();
      }
      return;
    }
    ctx.restore();
  };

  const drawScene = (
    ctx: CanvasRenderingContext2D,
    scene: Scene | null,
    sourceMap: Record<string, Source>,
    canvasWidth: number,
    canvasHeight: number,
    configuredSlideId: string | null = null
  ) => {
    programBackground.draw(ctx, 0, 0, canvasWidth, canvasHeight, true);
    if (!scene || scene.enabled === false) {
      return;
    }
    const visiblePresentationIds = visiblePresentationSourceIds(
      scene,
      sourceMap,
      settings.lowerThird.allowMultipleTextLayers,
      Boolean(configuredSlideId)
    );
    scene.sourceIds.forEach((id) => {
      const source = sourceMap[id];
      if (!source) {
        return;
      }
      if (isPresentationTextSource(source) && visiblePresentationIds && !visiblePresentationIds.has(id)) return;
      drawSource(ctx, source, canvasWidth, canvasHeight);
    });
  };

  const drawConfiguredLowerThird = (
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    now: number,
    cue: LowerThirdCue
  ) => {
    const config = settings.lowerThird;
    if (!cue.current && !cue.previous) return;
    const duration = Math.max(100, config.animationDurationMs);
    const progress = Math.min(1, Math.max(0, (now - cue.changedAt) / duration));
    const areaHeight = canvasHeight * (config.heightPercent / 100);
    const areaY = config.position === "top" ? 0 : canvasHeight - areaHeight;

    const drawSlide = (slide: LowerThirdSlide, animation: LowerThirdAnimation, phase: "enter" | "exit", amount: number, mode: LowerThirdCue["mode"]) => {
      const visible = phase === "enter" ? amount : 1 - amount;
      ctx.save();
      if (config.mode === "designer" && mode !== "logo") {
        drawDesignerLowerThird(ctx, canvasWidth, canvasHeight, config, slide, mode === "theme" || mode === "text-only" ? null : lowerThirdImageRef.current ?? bibleImageRef.current,
          animation, phase, amount, showsPresentationText(mode), settings.displayBackgrounds?.lowerThird ? (context, x, y, w, h) => bandBackground.draw(context, x, y, w, h) : undefined);
        ctx.restore(); return;
      }
      if (animation === "fade") ctx.globalAlpha = visible;
      if (animation === "slide-left") ctx.translate((phase === "enter" ? 1 - amount : -amount) * canvasWidth, 0);
      if (animation === "slide-right") ctx.translate((phase === "enter" ? amount - 1 : amount) * canvasWidth, 0);
      if (animation === "slide-up") ctx.translate(0, (phase === "enter" ? 1 - amount : -amount) * areaHeight);
      if (animation === "slide-down") ctx.translate(0, (phase === "enter" ? amount - 1 : amount) * areaHeight);
      if (animation === "spring") { ctx.globalAlpha = visible; ctx.translate(0, (1 - visible) * areaHeight * .2); }
      if (animation === "zoom") {
        const scale = phase === "enter" ? 0.72 + amount * 0.28 : 1 - amount * 0.28;
        ctx.translate(canvasWidth / 2, areaY + areaHeight / 2);
        ctx.scale(scale, scale);
        ctx.translate(-canvasWidth / 2, -(areaY + areaHeight / 2));
        ctx.globalAlpha = visible;
      }
      if (animation === "wipe" || animation === "reveal") {
        const width = canvasWidth * visible;
        ctx.beginPath();
        ctx.rect(phase === "enter" ? 0 : canvasWidth - width, areaY, width, areaHeight);
        ctx.clip();
      }

      if (mode === "logo") {
        const image = lowerThirdImageRef.current ?? bibleImageRef.current;
        if (image) {
          const ratio = Math.min(canvasWidth, canvasHeight) * 0.4 / Math.max(image.naturalWidth, image.naturalHeight);
          const w = image.naturalWidth * ratio, h = image.naturalHeight * ratio;
          ctx.drawImage(image, (canvasWidth - w) / 2, (canvasHeight - h) / 2, w, h);
        }
        ctx.restore(); return;
      }

      ctx.save();
      ctx.globalAlpha *= clamp(config.backgroundOpacity, 0, 1);
      ctx.fillStyle = settings.displayBackgrounds?.lowerThird?.color ?? config.backgroundColor;
      ctx.fillRect(0, areaY, canvasWidth, areaHeight);
      ctx.restore();
      const backgroundImage = lowerThirdBackgroundImageRef.current;
      if (backgroundImage && !settings.displayBackgrounds?.lowerThird) {
        ctx.save();
        ctx.globalAlpha *= clamp(config.backgroundImageOpacity, 0, 1);
        ctx.drawImage(backgroundImage, 0, areaY, canvasWidth, areaHeight);
        ctx.restore();
      }
      bandBackground.draw(ctx, 0, areaY, canvasWidth, areaHeight);
      const useBibleBranding = slide.kind === "scripture" && Boolean(config.bibleImageUrl);
      const image = useBibleBranding ? bibleImageRef.current : lowerThirdImageRef.current;
      const imagePosition = useBibleBranding ? config.bibleImagePosition : config.imagePosition;
      let textLeft = canvasWidth * 0.055;
      let textRight = canvasWidth * 0.945;
      if (image && mode !== "theme" && mode !== "text-only" && !(imagePosition === "background" && settings.displayBackgrounds?.lowerThird?.kind === "none")) {
        if (imagePosition === "background") {
          ctx.save();
          ctx.globalAlpha *= 0.25;
          ctx.drawImage(image, 0, areaY, canvasWidth, areaHeight);
          ctx.restore();
        } else {
          const imageSize = Math.min(areaHeight * 0.72, canvasWidth * 0.16);
          const imageX = imagePosition === "left" ? canvasWidth * 0.035 : canvasWidth * 0.965 - imageSize;
          ctx.drawImage(image, imageX, areaY + (areaHeight - imageSize) / 2, imageSize, imageSize);
          if (imagePosition === "left") textLeft = imageX + imageSize + canvasWidth * 0.025;
          else textRight = imageX - canvasWidth * 0.025;
        }
      }

      if (!showsPresentationText(mode)) { ctx.restore(); return; }
      const availableWidth = Math.max(100, textRight - textLeft);
      const wordsToLines = (fontSize: number) => {
        const fontStyle = `${config.italic ? "italic " : ""}${config.bold ? "700 " : "400 "}${fontSize}px ${config.fontFamily}`;
        ctx.font = fontStyle;
        const lines: string[] = [];
        slide.text.split(/\r?\n/).forEach((paragraph) => {
          let current = "";
          paragraph.split(/\s+/).filter(Boolean).forEach((word) => {
            const candidate = current ? `${current} ${word}` : word;
            if (current && ctx.measureText(candidate).width > availableWidth) {
              lines.push(current);
              current = word;
            } else current = candidate;
          });
          if (current) lines.push(current);
        });
        return lines;
      };
      let fontSize = config.fontSize;
      let lines = wordsToLines(fontSize);
      const reference = slide.kind === "scripture" ? lowerThirdTitle(slide) : slide.reference;
      const referenceLines = reference ? 1 : 0;
      while (config.maxLines === 0 && fontSize > 16 && (lines.length + referenceLines) * fontSize * 1.18 > areaHeight * 0.78) {
        fontSize -= 2;
        lines = wordsToLines(fontSize);
      }
      if (config.maxLines > 0 && lines.length > config.maxLines) {
        lines = lines.slice(0, config.maxLines);
        lines[lines.length - 1] = `${lines[lines.length - 1].replace(/[.…]+$/, "")}...`;
      }
      // Even a fixed line count must leave space for the Scripture citation.
      if (reference) fontSize = Math.min(fontSize, areaHeight / (lines.length * 1.18 + 1.25));
      const lineHeight = fontSize * 1.18;
      const referenceHeight = reference ? fontSize * 0.85 : 0;
      const totalHeight = lines.length * lineHeight + referenceHeight;
      const startY = areaY + Math.max(fontSize * 0.22, (areaHeight - totalHeight) / 2);
      ctx.fillStyle = config.textColor;
      ctx.textBaseline = "top";
      ctx.textAlign = config.textAlign;
      const textX = config.textAlign === "left" ? textLeft : config.textAlign === "right" ? textRight : (textLeft + textRight) / 2;
      ctx.font = `${config.italic ? "italic " : ""}${config.bold ? "700 " : "400 "}${fontSize}px ${config.fontFamily}`;
      lines.forEach((line, index) => {
        ctx.fillText(line, textX, startY + index * lineHeight, availableWidth);
        if (config.underline) {
          const metrics = ctx.measureText(line);
          const underlineX = config.textAlign === "center" ? textX - metrics.width / 2 : config.textAlign === "right" ? textX - metrics.width : textX;
          ctx.fillRect(underlineX, startY + index * lineHeight + fontSize * 1.04, metrics.width, Math.max(2, fontSize / 24));
        }
      });
      if (reference) {
        ctx.font = `600 ${fontSize * 0.68}px ${config.fontFamily}`;
        ctx.fillText(reference, textX, startY + lines.length * lineHeight + fontSize * 0.08, availableWidth);
      }
      ctx.restore();
    };

    if (cue.previous && progress < 1 && config.exitAnimation !== "none") drawSlide(cue.previous, config.exitAnimation, "exit", progress, cue.previousMode);
    if (cue.current) drawSlide(cue.current, config.entranceAnimation, "enter", progress, cue.mode);
    if (progress >= 1) cue.previous = null;
  };

  const syncBrowserSources = (
    scene: Scene | null,
    sourceMap: Record<string, Source>,
    canvasWidth: number,
    canvasHeight: number
  ) => {
    if (!scene) {
      return;
    }
    scene.sourceIds.forEach((id) => {
      const source = sourceMap[id];
      if (!source || source.type !== "browser") {
        return;
      }
      const rect = source.rect;
      const width = (rect.width / 100) * canvasWidth;
      const height = (rect.height / 100) * canvasHeight;
      const current = browserSizeRef.current.get(id);
      const next = {
        width: Math.max(1, Math.round(width)),
        height: Math.max(1, Math.round(height)),
        url: source.data.url,
        frameRate: captureFps
      };
      if (!current || current.width !== next.width || current.height !== next.height || current.url !== next.url || current.frameRate !== next.frameRate) {
        browserSizeRef.current.set(id, next);
        window.dualcast
          .updateBrowserSource({
            sourceId: id,
            url: source.data.url,
            width: next.width,
            height: next.height,
            frameRate: next.frameRate
          })
          .catch(() => undefined);
      }
    });
  };

  useEffect(() => {
    if (!isMultiviewOpen) {
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    let stopped = false;
    let busy = false;
    const encodeCanvas = () => new Promise<string>(resolve => {
      try { canvas.toBlob(blob => {
        if (!blob || stopped) { resolve(""); return; }
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => resolve("");
        reader.readAsDataURL(blob);
      }, "image/jpeg", 0.68); } catch { resolve(""); }
    });

    const sendMultiview = async () => {
      if (stopped || busy) return;
      busy = true;
      try {
      const sceneTiles: MultiviewTile[] = [];
      for (const scene of scenes) {
        if (stopped) return;
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        drawScene(ctx, scene, sources, canvas.width, canvas.height);
        sceneTiles.push({
          id: `scene:${scene.id}`,
          kind: "scene" as const,
          name: scene.name,
          sceneId: scene.id,
          subtitle: `${scene.sourceIds.length} source${scene.sourceIds.length === 1 ? "" : "s"}`,
          dataUrl: await encodeCanvas()
        });
      }

      const cameraTiles: MultiviewTile[] = [];
      for (const source of Object.values(sources)) {
        if (stopped) return;
        if (source.type !== "camera") {
          continue;
        }
        const scene = scenes.find((candidate) => candidate.sourceIds.includes(source.id));
        if (!scene) {
          continue;
        }
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const video = sourceMediaRef.current.get(source.id)?.videoEl;
        if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        }
        cameraTiles.push({
          id: `camera:${source.id}`,
          kind: "camera" as const,
          name: source.name,
          sceneId: scene.id,
          subtitle: `Routes ${scene.name}`,
          dataUrl: await encodeCanvas()
        });
      }

      if (!stopped) {
      window.dualcast.sendMultiviewData({
        previewSceneId,
        programSceneId: onAir ? onAir.scene?.id ?? null : programSceneId,
        tiles: [...sceneTiles, ...cameraTiles]
      });
      }
      } finally { busy = false; }
    };

    sendMultiview();
    const interval = window.setInterval(sendMultiview, 500);
    return () => { stopped = true; window.clearInterval(interval); };
  }, [isMultiviewOpen, onAir, previewSceneId, programSceneId, scenes, sources]);

  const sceneReadiness = ({ scene, sources: sourceMap }: ProgramPicture) => {
    if (!scene || scene.enabled === false || displayTextMode === "logo") return { ready: true, hasPicture: true, matchingMedia: true };
    let ready = true;
    let matchingMedia = true;
    let hasMediaSources = false;
    let hasMediaFrame = false;
    for (const id of scene.sourceIds) {
      const source = sourceMap[id];
      if (!source?.enabled || source.type === "audio" || source.type === "text" || source.type === "scrolling-text") continue;
      hasMediaSources = true;
      const media = sourceMediaRef.current.get(id);
      const matches = !media || media.signature === getSignature(source);
      const drawable = matches && (source.type === "browser" ? browserFramesRef.current.has(id) : sourceMediaHasFrame(source, media));
      if (drawable || (matches && media?.retainedFrame)) hasMediaFrame = true;
      if (!drawable && !(matches && media?.error)) ready = false;
      if (!matches) matchingMedia = false;
    }
    return { ready, hasPicture: !hasMediaSources || hasMediaFrame, matchingMedia };
  };
  const previewPicture = { scene: previewScene, sources, slideId: settings.lowerThird.activeSlideId };

  const getBlendCanvas = (side: "from" | "to", canvas: HTMLCanvasElement) => {
    const buffer = blendCanvasesRef.current[side] ??= document.createElement("canvas");
    resizeCanvas(buffer, canvas.width, canvas.height);
    return buffer;
  };

  const paintPicture = (ctx: CanvasRenderingContext2D, picture: ProgramPicture) => {
    const { width, height } = ctx.canvas;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    drawScene(ctx, picture.scene, picture.sources, width, height, picture.slideId);
    syncBrowserSources(picture.scene, picture.sources, width, height);
  };
  const paintWithLowerThird = (ctx: CanvasRenderingContext2D, picture: ProgramPicture, now: number, cue = programLowerThirdCueRef.current) => {
    paintPicture(ctx, picture);
    drawConfiguredLowerThird(ctx, ctx.canvas.width, ctx.canvas.height, now, cue);
  };

  const scenePixels = (scene: Scene | null, sourceMap: Record<string, Source>): unknown[] => (scene?.sourceIds ?? []).flatMap<unknown>(id => {
    const source = sourceMap[id], media = sourceMediaRef.current.get(id);
    if (!source?.enabled) return [];
    if (media?.canvas) return [media.canvas, nativeCaptureVersion(media.canvas)];
    if (media?.videoEl) {
      const video = media.videoEl;
      // File playback follows the media clock. Decoded-frame counters can advance
      // in batches independently of the frame the element is presenting.
      return [video, video.readyState, video.currentTime, video.getVideoPlaybackQuality?.().totalVideoFrames];
    }
    if (media?.imageEl) return [media.imageEl, media.imageEl.complete];
    return [browserFramesRef.current.get(id)];
  });
  const animatedScene = (scene: Scene | null, sourceMap: Record<string, Source>) => (scene?.sourceIds ?? []).some(id => sourceMap[id]?.enabled && sourceMap[id].type === "scrolling-text" && !sourceMap[id].media?.paused);

  // Leave more of the compositor budget for Program. Blends still sample
  // source media directly at full Program cadence, never this preview bitmap.
  const previewFps = streaming ? Math.min(settings.frameRate, conserveMemory ? 5 : 15) : settings.frameRate;
  const recording = useAppStore(state => state.isRecording);
  // A projector and the stream share Program. Protect both when the two
  // encoders compete, while respecting a separately timed recording/output.
  const adapt = streaming && settings.streamAutoRecover !== false && !recording && !settings.networkOutput.enabled;
  const budget = useMemo(() => adapt ? streamRenderBudget(() => outputBacklogCount(programCanvasRef.current)) : undefined, [adapt, programCanvasRef]);
  useCanvasRenderer(previewCanvasRef, previewBitmapSize.width, previewBitmapSize.height, previewFps, (ctx, now) => {
    const preview = sceneReadiness(previewPicture);
    if (!previewWarmupRef.current(previewScene, preview.ready, now, preview.hasPicture)) return false;
    const state = useAppStore.getState();
    if (!previewInvalidationRef.current([previewScene, sources, mediaRevision, settings.lowerThird, settings.displayBackgrounds?.program, settings.displayBackgrounds?.lowerThird, programBackground.revision, bandBackground.revision, state.displayTextMode, state.isLowerThirdHidden, previewBitmapSize.width, previewBitmapSize.height, ...scenePixels(previewScene, sources)], now,
      programBackground.animated || bandBackground.animated || animatedScene(previewScene, sources) || lowerThirdVisibility.current.active(now, 100) || now - previewLowerThirdCueRef.current.changedAt < settings.lowerThird.animationDurationMs + 100)) return false;
    ctx.save();
    ctx.scale(previewBitmapSize.width / programSize.width, previewBitmapSize.height / programSize.height);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, programSize.width, programSize.height);
    drawScene(ctx, previewScene, sources, programSize.width, programSize.height, settings.lowerThird.activeSlideId);
    drawConfiguredLowerThird(ctx, programSize.width, programSize.height, now, previewLowerThirdCueRef.current);
    ctx.restore();
  }, showPreview, false, budget?.preview);

  useCanvasRenderer(programCanvasRef, programSize.width, programSize.height, settings.frameRate, (ctx, now) => {
    const canvas = ctx.canvas;
    const state = useAppStore.getState();
    const visible = !isFrozen && !isCutToBlack;
    const transition = transitionRef.current;
    const incoming = visible ? sceneReadiness(requestedProgram) : null;
    const waiting = incoming !== null && !programWarmupRef.current(programScene, incoming.ready, now, incoming.hasPicture);
    const outgoing = state.presentedProgram;
    const outgoingReadiness = outgoing && (waiting || transition?.useLiveOutgoing) ? sceneReadiness(outgoing) : null;
    const canDrawOutgoing = Boolean(outgoingReadiness?.hasPicture && outgoingReadiness.matchingMedia);
    if (waiting && transition?.startAt != null) {
      // If the new source stalls mid-dissolve, resume from the last visible mix.
      transition.startAt = null;
      transition.useLiveOutgoing = false;
      transition.hasOutgoingFrame = false;
    }
    if (waiting && (!outgoing || outgoing === requestedProgram || !canDrawOutgoing || transition?.useLiveOutgoing === false)) {
      const frame = blackoutFrameRef.current;
      if (!frame) return false;
      ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
      blackoutFrameRef.current = null;
      publishProgramFrameRef.current(canvas, now);
      return;
    }
    if (visible && !waiting && manualBlend > 0) {
      const preview = sceneReadiness(previewPicture);
      if (!blendWarmupRef.current(previewScene, preview.ready, now, preview.hasPicture)) return false;
    }
    const picture = waiting ? outgoing! : requestedProgram;
    const animation = visible && !waiting && !manualBlend && transition && transition.type !== "cut" ? transition : null;
    if (!programInvalidationRef.current([picture, waiting, animation, mediaRevision, settings.lowerThird, settings.displayBackgrounds?.program, settings.displayBackgrounds?.lowerThird, programBackground.revision, bandBackground.revision, state.displayTextMode, state.isLowerThirdHidden, isFrozen, isCutToBlack, manualBlend, programSize.width, programSize.height, ...(visible ? scenePixels(picture.scene, picture.sources) : []), ...(visible && manualBlend > 0 ? scenePixels(previewScene, sources) : [])], now,
      visible && (programBackground.animated || bandBackground.animated || Boolean(animation) || manualBlend > 0 || lowerThirdVisibility.current.active(now, 100) || animatedScene(picture.scene, picture.sources) || now - programLowerThirdCueRef.current.changedAt < settings.lowerThird.animationDurationMs + 100))) return false;
    if (isFrozen && !isCutToBlack && frozenFrameRef.current) {
      ctx.drawImage(frozenFrameRef.current, 0, 0, canvas.width, canvas.height);
      publishProgramFrameRef.current(canvas, now);
      return;
    }
    let progress = 1;
    if (animation) {
      animation.startAt ??= now;
      progress = Math.min(1, (now - animation.startAt) / animation.duration);
    }
    if (isCutToBlack) {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else if (!waiting && manualBlend > 0 && previewScene) {
      const from = getBlendCanvas("from", canvas);
      const to = getBlendCanvas("to", canvas);
      paintPicture(from.getContext("2d")!, requestedProgram);
      paintPicture(to.getContext("2d")!, previewPicture);
      compositeSceneBlend(ctx, from, to, manualBlend, canvas.width, canvas.height);
      drawConfiguredLowerThird(ctx, canvas.width, canvas.height, now, programLowerThirdCueRef.current);
      renderedManualBlend.current = true;
    } else if (animation && progress < 1) {
      const from = getBlendCanvas("from", canvas);
      const to = getBlendCanvas("to", canvas);
      const fromContext = from.getContext("2d")!;
      if (animation.useLiveOutgoing && canDrawOutgoing) {
        paintWithLowerThird(fromContext, animation.from, now, animation.fromCue);
      } else if (!animation.hasOutgoingFrame) {
        fromContext.drawImage(blackoutFrameRef.current ?? canvas, 0, 0, from.width, from.height);
      }
      animation.hasOutgoingFrame = true;
      paintWithLowerThird(to.getContext("2d")!, requestedProgram, now);
      drawSceneTransition(ctx, from, to, animation.type, progress, canvas.width, canvas.height);
      renderedManualBlend.current = false;
    } else {
      if (!waiting && transition) {
        const to = getBlendCanvas("to", canvas);
        paintWithLowerThird(to.getContext("2d")!, picture, now);
        ctx.drawImage(to, 0, 0);
      } else {
        paintWithLowerThird(ctx, picture, now, waiting ? transition?.fromCue : undefined);
      }
      if (!waiting) transitionRef.current = null;
      renderedManualBlend.current = false;
    }
    if (visible && !waiting && !transitionRef.current && outgoing !== requestedProgram) {
      useAppStore.setState({ presentedProgram: requestedProgram });
    }
    if (!isCutToBlack) blackoutFrameRef.current = null;
    publishProgramFrameRef.current(canvas, now);
  }, true, false, budget?.program);

  useEffect(() => {
    const mirror = isProjecting && hasMirroredScreens && !projectionVideoConnected;
    if (!mirror && !settings.networkOutput.enabled) {
      return;
    }

    let networkDemandUntil = -Infinity;
    const unsubscribe = settings.networkOutput.enabled && window.dualcast.onNetworkPictureRequested
      ? window.dualcast.onNetworkPictureRequested(() => { networkDemandUntil = performance.now() + 2500; })
      : undefined;
    const encoder = createFrameEncoder(frame => {
      if (mirror) window.dualcast.sendProgramFrame(frame);
      else window.dualcast.sendNetworkPicture(frame);
    });
    const highRate = settings.frameRate > 30;
    const shouldSend = createFrameCadence(isFrozen && !isCutToBlack ? 1 : Math.min(mirror ? 30 : highRate ? 10 : 15, settings.frameRate));
    const deliveryCanvas = document.createElement("canvas");
    const deliveryContext = deliveryCanvas.getContext("2d", { alpha: false });
    publishProgramFrameRef.current = (canvas, now) => {
      if (!mirror && now > networkDemandUntil) return;
      if (!shouldSend(now) || encoder.isBusy()) return;
      const size = fitToBounds(canvas.width, canvas.height, mirror ? 1920 : highRate ? 640 : 1280, mirror ? 1080 : highRate ? 360 : 720);
      if (!deliveryContext) return;
      resizeCanvas(deliveryCanvas, size.width, size.height);
      deliveryContext.drawImage(canvas, 0, 0, size.width, size.height);
      encoder.encode(deliveryCanvas);
    };

    return () => {
      unsubscribe?.();
      publishProgramFrameRef.current = () => undefined;
      encoder.stop();
    };
  }, [isCutToBlack, isFrozen, isProjecting, settings.frameRate, settings.networkOutput.enabled, hasMirroredScreens, projectionVideoConnected]);

  useEffect(() => {
    if (!isLowerThirdProjecting) {
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = programSize.width;
    canvas.height = programSize.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const encoder = createFrameEncoder((frame) => window.dualcast.sendLowerThirdFrame(frame), "image/webp", 0.9);
    const sendLowerThirdFrame = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!isCutToBlack && programScene && programScene.enabled !== false) {
        const visiblePresentationIds = visiblePresentationSourceIds(
          programScene,
          programSources,
          settings.lowerThird.allowMultipleTextLayers,
          Boolean(settings.lowerThird.programSlideId)
        );
        programScene.sourceIds.forEach((id) => {
          const source = programSources[id];
          if (
            source?.type === "text"
            && source.data.role === "lower-third"
            && (!visiblePresentationIds || visiblePresentationIds.has(id))
          ) {
            drawSource(ctx, source, canvas.width, canvas.height);
          }
        });
      }
      if (!isCutToBlack) {
        drawConfiguredLowerThird(ctx, canvas.width, canvas.height, performance.now(), outputLowerThirdCueRef.current);
      }
      encoder.encode(canvas);
    };

    sendLowerThirdFrame();
    const interval = window.setInterval(sendLowerThirdFrame, 1000 / 15);
    const stopAnimation = settings.displayBackgrounds?.lowerThird?.kind === "video" ? undefined : window.setTimeout(
      () => window.clearInterval(interval),
      Math.max(100, settings.lowerThird.animationDurationMs) + 100
    );
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(stopAnimation);
      encoder.stop();
    };
  }, [
    isCutToBlack,
    isLowerThirdProjecting,
    programScene,
    programSize.height,
    programSize.width,
    settings.lowerThird,
    settings.displayBackgrounds?.lowerThird,
    bandBackground.revision,
    lowerThirdAssetsRevision,
    programSources,
    isLowerThirdHidden,
    displayTextMode
  ]);

  const hasPreviewScene = Boolean(previewScene && previewScene.sourceIds.length > 0);

  const handlePointerDrag = (
    event: React.PointerEvent<HTMLElement>,
    sourceId: string,
    mode: "move" | "resize",
    handle?: "nw" | "ne" | "sw" | "se"
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const stage = event.currentTarget.closest(".canvas-stage") as HTMLDivElement | null;
    if (!stage) {
      return;
    }
    if (previewSceneLocked) {
      return;
    }
    const rect = stage.getBoundingClientRect();
    const source = sources[sourceId];
    if (!source || source.locked) {
      return;
    }
    setSelectedSourceId(sourceId);

    const startX = event.clientX;
    const startY = event.clientY;
    const startRect = { ...source.rect };
    const trimming = event.getModifierState(settings.trimModifier ?? "Alt");
    const cropStart = source.crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const localX = (event.clientX - rect.left) / rect.width * 100;
    const localY = (event.clientY - rect.top) / rect.height * 100;
    const cropHandle = handle ?? `${localY < startRect.y + startRect.height / 2 ? 'n' : 's'}${localX < startRect.x + startRect.width / 2 ? 'w' : 'e'}`;

    const snapRect = (nextRect: SourceRect) => {
      const threshold = 1.2;
      const guides: { vertical: number[]; horizontal: number[] } = { vertical: [], horizontal: [] };

      const snapAxis = (
        start: number,
        size: number,
        targets: number[]
      ): { start: number; guide?: number } => {
        const left = start;
        const right = start + size;
        const center = start + size / 2;

        for (const target of targets) {
          if (Math.abs(left - target) <= threshold) {
            return { start: target, guide: target };
          }
          if (Math.abs(right - target) <= threshold) {
            return { start: target - size, guide: target };
          }
          if (Math.abs(center - target) <= threshold) {
            return { start: target - size / 2, guide: target };
          }
        }
        return { start };
      };

      const horizontal = snapAxis(nextRect.x, nextRect.width, [0, 50, 100]);
      const vertical = snapAxis(nextRect.y, nextRect.height, [0, 50, 100]);

      const snapped = {
        ...nextRect,
        x: clamp(horizontal.start, 0, 100 - nextRect.width),
        y: clamp(vertical.start, 0, 100 - nextRect.height)
      };

      if (horizontal.guide !== undefined) {
        guides.vertical.push(horizontal.guide);
      }
      if (vertical.guide !== undefined) {
        guides.horizontal.push(vertical.guide);
      }

      return { rect: snapped, guides };
    };

    const onMove = (moveEvent: PointerEvent) => {
      const deltaX = ((moveEvent.clientX - startX) / rect.width) * 100;
      const deltaY = ((moveEvent.clientY - startY) / rect.height) * 100;
      if (trimming) {
        const angle = (source.rotation ?? 0) * Math.PI / 180;
        const px = moveEvent.clientX - startX;
        const py = moveEvent.clientY - startY;
        const dx = (px * Math.cos(angle) + py * Math.sin(angle)) / (rect.width * startRect.width / 100) * (100 - cropStart.left - cropStart.right);
        const dy = (-px * Math.sin(angle) + py * Math.cos(angle)) / (rect.height * startRect.height / 100) * (100 - cropStart.top - cropStart.bottom);
        const crop = { ...cropStart };
        if (cropHandle.includes('w')) crop.left = clamp(cropStart.left + dx, 0, 95 - cropStart.right);
        if (cropHandle.includes('e')) crop.right = clamp(cropStart.right - dx, 0, 95 - cropStart.left);
        if (cropHandle.includes('n')) crop.top = clamp(cropStart.top + dy, 0, 95 - cropStart.bottom);
        if (cropHandle.includes('s')) crop.bottom = clamp(cropStart.bottom - dy, 0, 95 - cropStart.top);
        updateSource(sourceId, { crop });
        return;
      }
      let next: SourceRect = { ...startRect };

      if (mode === "move") {
        next = {
          ...startRect,
          x: clamp(startRect.x + deltaX, 0, 100 - startRect.width),
          y: clamp(startRect.y + deltaY, 0, 100 - startRect.height)
        };
      } else if (mode === "resize" && handle) {
        let x = startRect.x;
        let y = startRect.y;
        let width = startRect.width;
        let height = startRect.height;

        if (handle.includes("e")) {
          width = clamp(startRect.width + deltaX, 2, 100 - startRect.x);
        }
        if (handle.includes("s")) {
          height = clamp(startRect.height + deltaY, 2, 100 - startRect.y);
        }
        if (handle.includes("w")) {
          const nextWidth = clamp(startRect.width - deltaX, 2, 100);
          x = clamp(startRect.x + deltaX, 0, startRect.x + startRect.width - 2);
          width = clamp(nextWidth, 2, 100 - x);
        }
        if (handle.includes("n")) {
          const nextHeight = clamp(startRect.height - deltaY, 2, 100);
          y = clamp(startRect.y + deltaY, 0, startRect.y + startRect.height - 2);
          height = clamp(nextHeight, 2, 100 - y);
        }

        next = { x, y, width, height };
      }

      const snapped = snapRect(next);
      updateSourceRect(sourceId, snapped.rect);
      setGuides(snapped.guides);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      persistStudioState().catch(() => undefined);
      setGuides({ vertical: [], horizontal: [] });
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const incomingReadiness = sceneReadiness(requestedProgram);
  let preparationMessage: string | undefined;
  if (!incomingReadiness.hasPicture) preparationMessage = "Waiting for a picture from the selected scene. Program is holding the last picture.";
  else if (!incomingReadiness.ready) preparationMessage = "A source is preparing or buffering. Other live sources continue playing.";

  useEffect(() => {
    const seen = new Set<SourceMedia>();
    const notices = Array.from(sourceMediaRef.current).flatMap(([id, media]) => {
      const message = media.error || media.audioWarning;
      if (!message || seen.has(media) || dismissedNotices.current.get(media) === message) return [];
      seen.add(media);
      return [{
        id, name: allSources[id]?.name ?? "Source", message,
        retry: () => {
          if (sourceMediaRef.current.get(id) !== media) return;
          for (const [key, entry] of sourceMediaRef.current) if (entry === media) sourceMediaRef.current.delete(key);
          cleanupSourceMedia(id, media);
          setMediaRevision(revision => revision + 1);
        },
        dismiss: () => {
          dismissedNotices.current.set(media, message);
          refreshNotices(revision => revision + 1);
        }
      }];
    });
    useSourceNotices.setState({ notices, preparation: preparationMessage });
  }, [mediaRevision, noticeRevision, allSources, activeSourceIds, preparationMessage]);
  useEffect(() => () => useSourceNotices.setState({ notices: [], preparation: undefined }), []);

  return (
    <section className="display-workspace" aria-label="Preview and Program displays">
      <div className="display-controls-row"><DisplayTextControls /></div>
      <div className="preview-program">
        <div className="pane preview-pane">
          <div className="pane-header">
            <h2 title={`Hold ${settings.trimModifier ?? "Alt"} and drag a source corner to trim. TAKE applies Preview edits to Program.`}>Preview</h2>
            <span className="tag">{hasPreviewScene ? "Staged" : "No Scene"}</span>
          </div>
          <div className="pane-body preview-body" ref={previewContainerRef}>
            <div className="canvas-stage" style={{ width: previewCanvasSize.width, height: previewCanvasSize.height }}>
              <canvas ref={previewCanvasRef} className="video-surface" />
              <div className="source-overlay">
                {previewScene
                  ? previewScene.sourceIds
                      .map((id) => sources[id])
                      .filter(Boolean)
                      .filter((source) => source.type !== "audio")
                      .map((source) => {
                        const rect = source.rect;
                        const style = {
                          left: `${rect.x}%`,
                          top: `${rect.y}%`,
                          width: `${rect.width}%`,
                          height: `${rect.height}%`
                        };
                        return (
                          <div
                            key={source.id}
                            className={`source-box ${selectedSourceId === source.id ? "selected" : ""} ${
                              source.enabled ? "" : "disabled"
                            } ${source.locked ? "locked" : ""}`}
                            style={style}
                            onPointerDown={(event) => handlePointerDrag(event, source.id, "move")}
                            onDoubleClick={(event) => {
                              if (source.type === "text") {
                                event.stopPropagation();
                                takeToProgram();
                              }
                            }}
                            title={source.type === "text" ? "Double-click to send this text and scene to Program" : undefined}
                          >
                            <span className="source-title">{source.name}</span>
                            {!source.locked ? (
                              <>
                                <span className="resize-handle nw" onPointerDown={(event) => handlePointerDrag(event, source.id, "resize", "nw")} />
                                <span className="resize-handle ne" onPointerDown={(event) => handlePointerDrag(event, source.id, "resize", "ne")} />
                                <span className="resize-handle sw" onPointerDown={(event) => handlePointerDrag(event, source.id, "resize", "sw")} />
                                <span className="resize-handle se" onPointerDown={(event) => handlePointerDrag(event, source.id, "resize", "se")} />
                              </>
                            ) : null}
                          </div>
                        );
                      })
                  : null}
                {guides.vertical.map((value) => (
                  <div key={`v-${value}`} className="guide guide-vertical" style={{ left: `${value}%` }} />
                ))}
                {guides.horizontal.map((value) => (
                  <div key={`h-${value}`} className="guide guide-horizontal" style={{ top: `${value}%` }} />
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="pane program-pane">
          <div className="pane-header program-header">
            <h2>Program</h2>
            {blankScreens.length > 0 && <button className="btn" onClick={() => useAppStore.setState({blankScreens:[]})}>
              Restore blank screens ({blankScreens.length})
            </button>}
            <span className={isCutToBlack ? "tag alert" : "tag"}>{isCutToBlack ? "BLACK" : "LIVE"}</span>
          </div>
          <ProgramDisplayArea containerRef={programContainerRef}>
            <div className="canvas-stage" style={{ width: previewCanvasSize.width, height: previewCanvasSize.height }}>
              <canvas ref={programCanvasRef} className="video-surface" />
            </div>
          </ProgramDisplayArea>
        </div>
      </div>
    </section>
  );
};

export default React.memo(PreviewProgram);

const ProgramDisplayArea = ({ containerRef, children }: { containerRef: React.RefObject<HTMLDivElement>; children: React.ReactNode }) => {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return <div className="pane-body program-body" ref={containerRef} tabIndex={0} aria-label="Program output"
    onContextMenu={event => {
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      setMenu({ x: event.clientX || bounds.left, y: event.clientY || bounds.top });
    }}>
    {children}
    {menu && <ProgramDisplayMenu {...menu} onClose={() => setMenu(null)} />}
  </div>;
};
