import type { FrameRatePreset, StreamingPreset, VideoResolution } from "./types";
import { resolutionSize } from "./recording";

// Quality scales within the selected raster; choosing 720p must actually
// reduce work and bandwidth even when High quality was previously selected.
export const streamingProfile = (preset: StreamingPreset, resolution?: VideoResolution, fps = 30) => {
  const size = resolutionSize(resolution, preset === "low" ? { width: 1280, height: 720 } : { width: 1920, height: 1080 });
  const base = { low: 2_500_000, medium: 4_500_000, high: 6_500_000 }[preset];
  const pixels = size.width * size.height / (1920 * 1080);
  const rate = fps < 30 ? Math.max(0.65, fps / 30) : 1;
  return { ...size, videoBitsPerSecond: Math.round(base * pixels * rate / 1000) * 1000 };
};

// Try reducing compression bitrate first, which preserves motion cadence.
// After repeated stalls, reduce the raster and then the capture workload.
export const streamingRecoverySettings = <T extends {
  streamPreset: StreamingPreset; streamResolution?: VideoResolution; streamFps: FrameRatePreset;
}>(settings: T, level: number): T => {
  if (level <= 0) return settings;
  const originalResolution = !settings.streamResolution || settings.streamResolution === "auto"
    ? settings.streamPreset === "low" ? "720p" : "1080p" : settings.streamResolution;
  return {
    ...settings,
    streamPreset: "low",
    streamResolution: level === 1 ? originalResolution : "720p",
    streamFps: level === 1 ? settings.streamFps : Math.min(level === 2 ? 30 : 15, settings.streamFps) as FrameRatePreset
  };
};
