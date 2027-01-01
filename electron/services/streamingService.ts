import { ChildProcessByStdio, spawn, spawnSync } from "child_process";
import { Readable, Writable } from "stream";
import fs from "fs";
import { constants, freemem, setPriority, totalmem } from "node:os";
import path from "path";
import { app } from "electron";
import bundledFfmpegPath from "ffmpeg-static";
import log from "./logger";
import { resolveFfmpegExecutablePath } from "./ffmpegPathService";
import { supportsStreamResolution } from "./encoderResolution";
import {
  buildEncoderProbeArgs,
  probedStreamingEncoders,
  hasEncodedVideoFrame,
  isHardwareEncoderStartupFailure,
  mapStreamingEncoder,
  resolveStreamingEncoder
} from "./streamingEncoder";
import {
  StreamDestinationInput,
  StreamStartPayload,
  StreamStartResult,
  StreamStatusPayload,
  StreamStopResult,
  StreamingEncoder,
  StreamingStatus
} from "../../src/shared/types";
import { buildRecoverableRtmpOutputArgs } from "../../src/shared/streamingOutputs";
import { isValidRtmpUrl } from "../../src/shared/streamingValidation";
import { createMediaInputQueue, LIVE_INPUT_TIMEOUT_MS } from "./mediaInputQueue";
import { streamingProfile } from "../../src/shared/streamingProfile";

type StatusPublisher = (payload: StreamStatusPayload) => void;

type DestinationRuntime = {
  steadySince: number | null;
  startupTimer?: NodeJS.Timeout;
  inputController?: AbortController;
  inputQueue?: ReturnType<typeof createMediaInputQueue>;
  destination: StreamDestinationInput;
  process: ChildProcessByStdio<Writable, null, Readable> | null;
  status: StreamingStatus;
  reconnectAttempt: number;
  reconnectTimer: NodeJS.Timeout | null;
  needsHeader: boolean;
  encoder: StreamingEncoder;
  encoderFallbackPending: boolean;
  lastError: string | null;
  stats: StreamStatusPayload["stats"];
};

// Allow the six-second muxer queue and the five-second network write deadline
// to drain before forcing a healthy encoder to quit.
const STOP_TIMEOUT_MS = 12000;
const STARTUP_TIMEOUT_MS = 10000;
const MAX_RECONNECT_ATTEMPTS = 5;
const ffmpegPath = resolveFfmpegExecutablePath(bundledFfmpegPath);

const runtimes = new Map<string, DestinationRuntime>();
const availableEncoders = new Set<StreamingEncoder>(["x264"]);
let statusPublisher: StatusPublisher | null = null;
let currentStatus: StreamStatusPayload = { status: "idle", message: null, startedAt: null };
let lastStartPayload: StreamStartPayload | null = null;
let stopRequested = false;
let startedAt: number | null = null;
let sessionLogPath: string | null = null;
let logStream: fs.WriteStream | null = null;
let cachedHeader: Buffer | null = null;
let vaapiDevice: string | null = null;
let restartRequired = false;
let captureStalled = false;
let congested = false;

const resolveVaapiDevice = () => {
  if (process.platform !== "linux") {
    return null;
  }
  try {
    return fs
      .readdirSync("/dev/dri")
      .filter((name) => /^renderD[0-9]+$/.test(name))
      .sort()
      .map((name) => path.join("/dev/dri", name))
      .find((devicePath) => {
        try {
          fs.accessSync(devicePath, fs.constants.R_OK | fs.constants.W_OK);
          return true;
        } catch {
          return false;
        }
      }) ?? null;
  } catch {
    return null;
  }
};

const createSessionLogPath = () => {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(app.getPath("userData"), "logs", `streaming-${stamp}.log`);
};

const ensureLogStream = () => {
  if (logStream) {
    return;
  }
  sessionLogPath = sessionLogPath ?? createSessionLogPath();
  fs.mkdirSync(path.dirname(sessionLogPath), { recursive: true });
  logStream = fs.createWriteStream(sessionLogPath, { flags: "a" });
  logStream.on("error", (error) => log.warn(`Streaming log unavailable: ${error.message}`));
};

const sanitizeLogLine = (line: string) => {
  let sanitized = line;
  runtimes.forEach(({ destination }) => {
    if (destination.streamKey) {
      sanitized = sanitized.split(destination.streamKey).join("***");
    }
    const endpoint = `${destination.rtmpUrl.replace(/\/+$/, "")}/${destination.streamKey}`;
    sanitized = sanitized.split(endpoint).join(`${destination.rtmpUrl.replace(/\/+$/, "")}/***`);
  });
  return sanitized;
};

const writeStreamLog = (destinationName: string, line: string) => {
  ensureLogStream();
  logStream?.write(`[${destinationName}] ${sanitizeLogLine(line)}\n`);
};

const parseStats = (line: string) => {
  const fpsMatch = line.match(/fps=\s*([0-9.]+)/);
  const bitrateMatch = line.match(/bitrate=\s*([0-9.]+)kbits\/s/);
  const timeMatch = line.match(/time=([0-9:.]+)/);
  const dropMatch = line.match(/drop=\s*([0-9]+)/);
  const speedMatch = line.match(/speed=\s*([0-9.]+)x/);

  if (!fpsMatch && !bitrateMatch && !timeMatch && !dropMatch) {
    return null;
  }

  return {
    fps: fpsMatch ? Number(fpsMatch[1]) : null,
    bitrateKbps: bitrateMatch ? Number(bitrateMatch[1]) : null,
    time: timeMatch ? timeMatch[1] : null,
    droppedFrames: dropMatch ? Number(dropMatch[1]) : null,
    speed: speedMatch ? Number(speedMatch[1]) : null
  };
};

const detectEncoders = () => {
  if (!ffmpegPath) {
    return;
  }
  try {
    const result = spawnSync(ffmpegPath, ["-hide_banner", "-encoders"], { encoding: "utf8" });
    const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    if (output.includes("libx264")) availableEncoders.add("x264");
    vaapiDevice = resolveVaapiDevice();
    probedStreamingEncoders.forEach((encoder) => {
      const ffmpegEncoder = mapStreamingEncoder(encoder);
      if (!output.includes(ffmpegEncoder)) {
        return;
      }
      if (encoder === "vaapi" && !vaapiDevice) {
        return;
      }
      const probe = spawnSync(ffmpegPath, buildEncoderProbeArgs(encoder, { vaapiDevice }), {
        encoding: "utf8",
        timeout: 3000,
        windowsHide: true
      });
      if (probe.status === 0 && !probe.error) {
        availableEncoders.add(encoder);
      } else {
        log.info(`${ffmpegEncoder} is included in FFmpeg but unavailable on this PC; streaming will use a compatible encoder.`);
      }
    });
  } catch {
    // x264 remains the safe fallback.
  }
};

export const buildFfmpegArgs = (payload: StreamStartPayload, encoder: StreamingEncoder) => {
  const profile = streamingProfile(payload.preset, payload.resolution, payload.fps);
  const preset = { maxWidth: profile.width, videoBitrateKbps: profile.videoBitsPerSecond / 1000 };
  const copyVideo = payload.copyVideo === true && payload.inputVideoCodec === "h264";
  const gop = payload.fps * 2;
  const bitrate = `${preset.videoBitrateKbps}k`;
  const args = [
    "-hide_banner",
    "-loglevel",
    "info",
    "-filter_threads", "1",
    "-filter_complex_threads", "1",
    "-threads", "2",
    "-fflags",
    "genpts",
    "-flags",
    "low_delay",
    "-max_delay",
    "0",
    "-probesize", "262144",
    "-analyzeduration", "500000"
  ];

  if (encoder === "vaapi" && vaapiDevice) {
    args.push("-vaapi_device", vaapiDevice);
  }

  args.push("-i", "pipe:0", "-map", "0:v:0");
  if (copyVideo) args.push("-c:v", "copy", "-copytb", "1");
  else {
    args.push(
      "-vf",
      encoder === "vaapi"
        ? `scale='min(${preset.maxWidth},iw)':-2,format=nv12,hwupload`
        : encoder === "mediafoundation" || encoder === "qsv"
          ? `scale='min(${preset.maxWidth},iw)':-2,format=nv12`
          : `scale='min(${preset.maxWidth},iw)':-2`,
      "-r",
      String(payload.fps),
      "-c:v",
      mapStreamingEncoder(encoder),
      "-flags:v", "+global_header",
      "-threads", "2"
    );

    if (encoder === "x264") {
      args.push("-preset", "superfast", "-tune", "zerolatency");
    } else if (encoder === "nvenc") {
      args.push("-preset", "p4", "-tune", "ll");
    } else if (encoder === "qsv") {
      args.push("-preset", "veryfast", "-async_depth", "1", "-look_ahead", "0");
    } else if (encoder === "videotoolbox") {
      args.push("-realtime", "1");
    } else if (encoder === "mediafoundation") {
      args.push("-hw_encoding", "1", "-scenario", "live_streaming", "-rate_control", "cbr");
    }

    args.push(
      "-b:v",
      bitrate,
      "-maxrate",
      bitrate,
      "-bufsize",
      `${preset.videoBitrateKbps * 2}k`
    );

    if (encoder !== "vaapi" && encoder !== "mediafoundation" && encoder !== "qsv") {
      args.push("-pix_fmt", "yuv420p");
    }

    args.push(
      "-g",
      String(gop),
      "-keyint_min",
      String(gop)
    );

    if (encoder === "x264") {
      args.push("-sc_threshold", "0");
    }
    args.push("-bf", "0");
    if (encoder === "x264") args.push("-minrate", bitrate, "-x264-params", "nal-hrd=cbr:force-cfr=1");
  }

  if (payload.hasAudio) {
    // Recorder timestamps can jump in both directions after a CPU stall.
    // Keep contiguous samples on one clock and reconcile gaps/overlap of
    // at least 50 ms before they reach the AAC encoder and FLV muxer.
    args.push("-map", "0:a:0", "-af", "aresample=48000:async=1:min_hard_comp=0.05",
      "-c:a", "aac", "-b:a", `${payload.audioBitrate}k`, "-ar", "48000");
  } else {
    args.push("-an");
  }

  // Bound audio buffering if a source temporarily stops supplying pictures.
  args.push("-max_interleave_delta", "250000", "-flush_packets", "1");
  return args;
};

// Sample only while publishing stream progress. Hysteresis avoids resizing
// Preview repeatedly when Windows is paging graphics resources in and out.
let sampleAfter = 0, reducePreview = false;
const underMemoryPressure = () => {
  const now = performance.now();
  if (now >= sampleAfter) {
    sampleAfter = now + 10000;
    const available = freemem();
    const ramLimit = Math.min(2 * 1024 ** 3, totalmem() / 5);
    let gpuKiB = 0;
    try {
      gpuKiB = app.getAppMetrics().find(entry => entry.type === "GPU")?.memory.workingSetSize ?? 0;
    } catch { /* Process metrics can disappear during graphics recovery. */ }
    reducePreview = available < ramLimit * (reducePreview ? 1.25 : 1)
      || gpuKiB > (reducePreview ? 1024 : 1536) * 1024;
  }
  return reducePreview;
};

const publishAggregateStatus = () => {
  const entries = Array.from(runtimes.values());
  if (entries.length === 0) {
    currentStatus = {
      status: "idle",
      message: null,
      startedAt: null,
      logPath: sessionLogPath,
      destinationStatuses: []
    };
    statusPublisher?.(currentStatus);
    return;
  }

  const liveCount = entries.filter((entry) => entry.status === "live").length;
  const connectingCount = entries.filter((entry) => entry.status === "connecting").length;
  const reconnectingCount = entries.filter((entry) => entry.status === "reconnecting").length;
  const errorCount = entries.filter((entry) => entry.status === "error").length;

  let status: StreamingStatus = "connecting";
  if (liveCount > 0) status = "live";
  else if (reconnectingCount > 0) status = "reconnecting";
  else if (connectingCount > 0) status = "connecting";
  else if (errorCount === entries.length) status = "error";

  const message =
    entries.length > 1
      ? `${liveCount}/${entries.length} destinations live${errorCount ? `, ${errorCount} failed` : ""}`
      : reconnectingCount && !restartRequired && /\[fifo\b/i.test(entries[0].lastError ?? "")
        ? "Stream connection interrupted. Reconnecting automatically…"
        : entries[0].lastError;
  const stats = entries.find((entry) => entry.status === "live")?.stats ?? entries[0].stats ?? null;

  currentStatus = {
    congested,
    reducePreview: underMemoryPressure(),
    restartRequired,
    captureStalled: restartRequired && captureStalled,
    status,
    message,
    startedAt: status === "live" ? startedAt : null,
    logPath: sessionLogPath,
    stats,
    reconnectAttempt: Math.max(...entries.map((entry) => entry.reconnectAttempt)),
    reconnectMax: MAX_RECONNECT_ATTEMPTS,
    lastError: entries.find((entry) => entry.lastError)?.lastError ?? null,
    destinationStatuses: entries.map((entry) => ({
      id: entry.destination.id,
      name: entry.destination.name,
      status: entry.status,
      message: entry.lastError,
      reconnectAttempt: entry.reconnectAttempt
    }))
  };
  statusPublisher?.(currentStatus);
};

const requestFreshInput = (failed: DestinationRuntime, reason: string, deliveryBlocked = false, stalled = false) => {
  if (stopRequested || restartRequired || lastStartPayload?.autoRecover !== true) return false;
  // FFmpeg's FIFO already retries socket failures in place. Once it gives up,
  // a replacement demuxer needs a new WebM stream. Never tear down a working
  // broadcast to regenerate the shared header for just one destination.
  if (Array.from(runtimes.values()).some(other =>
    other !== failed && other.process && other.status !== "error"
  )) {
    const child = failed.process;
    failed.process = null;
    clearTimeout(failed.startupTimer);
    failed.inputQueue?.stop();
    failed.inputController?.abort();
    child?.kill("SIGKILL");
    failed.status = "error";
    failed.lastError = `${reason} This destination stopped. Other destinations continue.`;
    writeStreamLog(failed.destination.name, failed.lastError);
    publishAggregateStatus();
    return true;
  }
  restartRequired = true;
  captureStalled = stalled;
  congested = deliveryBlocked;
  runtimes.forEach(runtime => {
    const child = runtime.process; runtime.process = null;
    clearTimeout(runtime.startupTimer); runtime.inputQueue?.stop(); runtime.inputController?.abort();
    child?.kill("SIGKILL");
    runtime.status = "reconnecting";
    runtime.lastError = `${reason} Reconnecting with fresh video input.`;
    writeStreamLog(runtime.destination.name, runtime.lastError);
  });
  publishAggregateStatus();
  return true;
};

const startDestination = (runtime: DestinationRuntime, isReconnect: boolean) => {
  if (!ffmpegPath || !lastStartPayload) {
    runtime.status = "error";
    runtime.lastError = "FFmpeg is unavailable.";
    publishAggregateStatus();
    return;
  }

  const encoder = runtime.encoder;
  const endpoint = `${runtime.destination.rtmpUrl.replace(/\/+$/, "")}/${runtime.destination.streamKey}`;
  const args = buildFfmpegArgs(lastStartPayload, encoder);
  args.push(...buildRecoverableRtmpOutputArgs(endpoint, lastStartPayload.fps));

  runtime.status = isReconnect ? "reconnecting" : "connecting";
  runtime.needsHeader = true;
  runtime.encoderFallbackPending = false;
  runtime.lastError = null;
  runtime.steadySince = null;
  publishAggregateStatus();

  const process = spawn(ffmpegPath, args, {
    stdio: ["pipe", "ignore", "pipe"],
    windowsHide: true
  });
  runtime.process = process;
  if (process.pid && globalThis.process.platform === "win32" && lastStartPayload.copyVideo &&
      lastStartPayload.inputVideoCodec === "h264") {
    // The small copy/mux process must drain the recorder even when Chromium
    // is CPU-bound. Never raise the priority of a full software encode.
    try { setPriority(process.pid, constants.priority.PRIORITY_ABOVE_NORMAL); }
    catch { /* The OS may restrict scheduling changes. */ }
  }
  const controller = new AbortController();
  runtime.inputController?.abort();
  runtime.inputController = controller;
  clearTimeout(runtime.startupTimer);
  let lastStartupProgress = -Infinity;
  let startupExtended = false;
  const startupDeadline = () => {
    if (stopRequested || runtime.process !== process || runtime.steadySince !== null) return;
    // Cold starts can deliver their first picture just before the deadline.
    // Give recent progress one more keyframe interval without declaring live.
    if (!startupExtended && runtime.status === "connecting" && performance.now() - lastStartupProgress <= 1500) {
      startupExtended = true;
      runtime.startupTimer = setTimeout(startupDeadline, 2000);
      return;
    }
    if (requestFreshInput(runtime, "Streaming startup did not sustain video.", false,
      runtime.status === "connecting" && lastStartupProgress === -Infinity)) return;
    runtime.lastError = "Streaming startup timed out before video delivery became sustained. Try Software x264 or another detected encoder, and check the stream connection.";
    runtime.status = "error";
    runtime.inputQueue?.stop(); controller.abort(); process.kill("SIGINT");
    writeStreamLog(runtime.destination.name, runtime.lastError); publishAggregateStatus();
  };
  runtime.startupTimer = setTimeout(startupDeadline, STARTUP_TIMEOUT_MS);
  runtime.inputQueue?.stop();
  const write = (data: Buffer) => writeToInput(process.stdin, data, () => runtime.steadySince, controller.signal);
  const profile = streamingProfile(lastStartPayload.preset, lastStartPayload.resolution, lastStartPayload.fps);
  // Allow a high-motion passthrough burst without exceeding a per-output memory cap.
  const inputByteLimit = Math.min(96 * 1024 * 1024, Math.max(24 * 1024 * 1024,
    Math.ceil(profile.videoBitsPerSecond / 8 * (LIVE_INPUT_TIMEOUT_MS / 1000 + 2))));
  writeStreamLog(runtime.destination.name, "Requested " + profile.width + "x" + profile.height + " at " + lastStartPayload.fps + " fps, " + profile.videoBitsPerSecond / 1000 + " kbps video.");
  runtime.inputQueue = createMediaInputQueue(async chunk => {
    if (runtime.process !== process) return;
    if (runtime.needsHeader && cachedHeader) {
      await write(cachedHeader);
      runtime.needsHeader = false;
      if (chunk.equals(cachedHeader)) return;
    }
    if (runtime.process === process) await write(chunk);
  }, error => {
    if (stopRequested || runtime.process !== process) return;
    if (requestFreshInput(runtime, error.message, true)) return;
    runtime.lastError = error.message;
    runtime.status = "error";
    process.stdin.destroy();
    process.kill("SIGINT");
    writeStreamLog(runtime.destination.name, error.message);
    publishAggregateStatus();
  }, inputByteLimit, { timeoutMs: STARTUP_TIMEOUT_MS, liveSince: () => runtime.steadySince });
  // A failed write also emits an asynchronous stream error, even when the
  // write callback handles it. Keep this listener through process shutdown.
  process.stdin.on("error", (error: Error) => {
    if (stopRequested || runtime.process !== process) return;
    runtime.lastError = sanitizeLogLine(error.message);
    writeStreamLog(runtime.destination.name, `Stream input closed: ${runtime.lastError}`);
    publishAggregateStatus();
  });
  writeStreamLog(runtime.destination.name, `Starting FFmpeg with ${lastStartPayload.copyVideo && lastStartPayload.inputVideoCodec === "h264" ? "H.264 video passthrough" : mapStreamingEncoder(encoder)}.`);

  process.stderr.setEncoding("utf8");
  let stderrRemainder = "";
  let progressSample: { clock: number; media: number } | undefined;
  let slowWindows = 0;
  let slowSeconds = 0;
  let transportOffline = false;
  process.stderr.on("data", (chunk: string) => {
    if (stopRequested || runtime.process !== process) return;
    const lines = `${stderrRemainder}${chunk}`.split(/[\r\n]+/);
    stderrRemainder = lines.pop() ?? "";
    lines
      .filter(Boolean)
      .forEach((line) => {
        if (runtime.process !== process || stopRequested) return;
        writeStreamLog(runtime.destination.name, line);
        const stats = parseStats(line);
        if (stats) {
          runtime.stats = stats;
        }
        if (line.toLowerCase().includes("error") || line.toLowerCase().includes("failed")) {
          runtime.lastError = sanitizeLogLine(line.trim());
        }
        if (/FIFO queue full|queue overflow/i.test(line)) {
          // Treat any dropped-output report as actionable, even if isolated
          // by minutes. Requiring two within 30 seconds missed the real uplink
          // failures and left operators streaming at the same excessive rate.
          runtime.lastError = "The upload connection cannot sustain the current video bitrate.";
          if (requestFreshInput(runtime, runtime.lastError, true)) return;
        }
        if (isHardwareEncoderStartupFailure(runtime.encoder, line)) {
          runtime.encoderFallbackPending = true;
        }
        // The FIFO continues accepting local frames while the RTMP socket is down.
        if (/\[fifo\b.*(?:Recovery failed|Error opening rtmps?:\/\/|recovery attempts reached)/i.test(line)) {
          transportOffline = true;
          progressSample = undefined;
          slowWindows = 0;
          slowSeconds = 0;
          if (runtime.status !== "error") runtime.status = "reconnecting";
        } else if (/\[fifo\b.*Recovery successful/i.test(line)) {
          transportOffline = false;
        }
        if (transportOffline) {
          publishAggregateStatus();
          return;
        }
        const encodedFrames = Number(/frame=\s*(\d+)/.exec(line)?.[1] ?? 0);
        // Stream copy reports output time without an encoded-frame counter.
        const outputTime = stats?.time?.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0) ?? 0;
        if (runtime.steadySince === null && outputTime > 0) lastStartupProgress = performance.now();
        if (runtime.status === "live" && stats?.time && Number.isFinite(outputTime)) {
          // FFmpeg reports lifetime-average speed. After a long service that
          // can still read 1.0x while the current output falls behind.
          const clock = performance.now();
          if (!progressSample || outputTime < progressSample.media) {
            progressSample = { clock, media: outputTime };
            slowWindows = 0;
            slowSeconds = 0;
          } else if (clock - progressSample.clock >= 6000) {
            const elapsed = (clock - progressSample.clock) / 1000;
            const speed = (outputTime - progressSample.media) / elapsed;
            slowWindows = speed < 0.8 ? slowWindows + 1 : 0;
            slowSeconds = slowWindows ? slowSeconds + elapsed * (1 - speed) : 0;
            progressSample = { clock, media: outputTime };
            // A copy output has no video encoder to reset. Give Program time
            // to shed load, within the same delay bound as the pipe watchdog.
            const copy = lastStartPayload?.copyVideo && lastStartPayload.inputVideoCodec === "h264";
            if (slowWindows >= 2 && (!copy || slowSeconds * 1000 >= LIVE_INPUT_TIMEOUT_MS) &&
                requestFreshInput(runtime, "Stream delivery has stayed below real time.", true)) return;
          }
        }
        const copiedVideoProgress = lastStartPayload?.copyVideo === true && lastStartPayload.inputVideoCodec === "h264" && outputTime >= 1;
        if (runtime.steadySince === null && (encodedFrames >= (lastStartPayload?.fps ?? 30) || copiedVideoProgress)) {
          runtime.steadySince = Date.now();
          clearTimeout(runtime.startupTimer);
        }
        if (
          (runtime.status === "connecting" || runtime.status === "reconnecting") &&
          (hasEncodedVideoFrame(line) || copiedVideoProgress) && runtime.steadySince !== null
        ) {
          runtime.status = "live";
          runtime.reconnectAttempt = 0;
          runtime.lastError = null;
          startedAt = startedAt ?? Date.now();
        }
        publishAggregateStatus();
      });
  });

  process.on("error", (error: NodeJS.ErrnoException) => {
    if (stopRequested || runtime.process !== process) return;
    runtime.lastError = error.message;
    runtime.status = "error";
    if (error.code === "ENOENT" || error.code === "EACCES") {
      runtime.reconnectAttempt = MAX_RECONNECT_ATTEMPTS;
    }
    writeStreamLog(runtime.destination.name, `ffmpeg spawn error: ${error.message}`);
    publishAggregateStatus();
  });

  process.on("close", (code, signal) => {
    if (runtime.process !== process) return;
    clearTimeout(runtime.startupTimer);
    runtime.inputQueue?.stop(); controller.abort();
    runtime.process = null;
    if (stopRequested) {
      return;
    }
    runtime.lastError =
      runtime.lastError ?? `FFmpeg exited (code ${code ?? "?"}, signal ${signal ?? "?"}).`;
    log.warn(`${runtime.destination.name} stopped unexpectedly.`);
    if (runtime.encoderFallbackPending && runtime.encoder !== "x264" && lastStartPayload?.resolution !== "8k") {
      const failedEncoder = runtime.encoder;
      availableEncoders.delete(failedEncoder);
      runtime.encoder = resolveStreamingEncoder("auto", availableEncoders);
      runtime.encoderFallbackPending = false;
      runtime.reconnectAttempt = 0;
      runtime.status = "reconnecting";
      runtime.lastError = `${mapStreamingEncoder(failedEncoder)} is unavailable on this PC. Retrying with ${mapStreamingEncoder(runtime.encoder)}.`;
      writeStreamLog(runtime.destination.name, runtime.lastError);
      if (requestFreshInput(runtime, runtime.lastError)) return;
      // A new decoder cannot join dependent WebM chunks using only the first
      // cached batch. A manual restart must also create a fresh capture.
      runtime.status = "error";
      runtime.lastError += " Stop and start streaming to use a fresh video input.";
      publishAggregateStatus();
      return;
    }
    // A saturated RTMP socket can close before the queued write timeout
    // fires. Once delivery was established, use the same recovery path
    // as the backpressure path, regardless of which callback arrives first.
    const lostLiveOutput = runtime.steadySince !== null;
    if (!/unauthorized|forbidden|invalid.*(?:key|token)|authentication|permission denied/i.test(runtime.lastError)
      && requestFreshInput(runtime, "The stream encoder disconnected.", lostLiveOutput)) return;
    runtime.status = "error";
    runtime.reconnectAttempt = MAX_RECONNECT_ATTEMPTS;
    runtime.lastError = `${runtime.lastError ?? "The stream output stopped."} Automatic network recovery ended; stop and start streaming to create a fresh media input.`;
    writeStreamLog(runtime.destination.name, runtime.lastError);
    publishAggregateStatus();
  });
};

const normalizeDestinations = (payload: StreamStartPayload): StreamDestinationInput[] => {
  if (payload.destinations?.length) {
    return payload.destinations.filter((destination) => destination.enabled);
  }
  if (payload.rtmpUrl && payload.streamKey) {
    return [
      {
        id: "primary",
        name: "Primary Stream",
        rtmpUrl: payload.rtmpUrl,
        streamKey: payload.streamKey,
        enabled: true
      }
    ];
  }
  return [];
};

export const setStreamStatusPublisher = (publisher: StatusPublisher) => {
  statusPublisher = publisher;
  publisher(currentStatus);
};

export const getStreamLogPath = () => sessionLogPath;

export const getStreamLogContent = async (payload?: { maxLines?: number }) => {
  if (!sessionLogPath) {
    return "";
  }
  try {
    const maxLines = Math.max(50, Math.min(2000, payload?.maxLines ?? 400));
    const content = await fs.promises.readFile(sessionLogPath, "utf8");
    return content.split(/\r?\n/).filter(Boolean).slice(-maxLines).join("\n");
  } catch {
    return "";
  }
};

export const getStreamingCapabilities = () => ({
  encoders: Array.from(availableEncoders)
});

export const hasActiveStream = () => ["connecting", "live", "reconnecting", "stopping"].includes(currentStatus.status);

export const startStreaming = async (payload: StreamStartPayload): Promise<StreamStartResult> => {
  if (runtimes.size > 0) {
    return { ok: false, message: "Streaming is already active." };
  }
  if (!ffmpegPath) {
    return { ok: false, message: "FFmpeg is missing from the application resources. Reinstall or update OpenChurch Broadcast Studio." };
  }

  const destinations = normalizeDestinations(payload);
  if (destinations.length === 0) {
    return { ok: false, message: "Enable at least one stream destination." };
  }
  if (destinations.length > 12) {
    return { ok: false, message: "A maximum of 12 simultaneous stream destinations is supported." };
  }
  if (new Set(destinations.map((destination) => destination.id)).size !== destinations.length) {
    return { ok: false, message: "Each stream destination must have a unique ID." };
  }
  if (!["low", "medium", "high"].includes(payload.preset) || ![15, 24, 25, 30, 50, 60].includes(payload.fps) || ![128, 192].includes(payload.audioBitrate)) {
    return { ok: false, message: "The selected streaming quality settings are invalid." };
  }
  const invalid = destinations.find(
    (destination) => !destination.streamKey || !isValidRtmpUrl(destination.rtmpUrl)
  );
  if (invalid) {
    return { ok: false, message: `Check the RTMP URL and stream key for ${invalid.name}.` };
  }

  if (payload.resolution === "8k") {
    const encoder = resolveStreamingEncoder(payload.encoder, availableEncoders);
    if (encoder === "x264" && payload.encoder !== "x264") {
      return { ok: false, message: "8K streaming has no usable hardware encoder on this device. Choose a lower resolution or explicitly select Software x264 if the CPU can sustain it." };
    }
    if (!await supportsStreamResolution(ffmpegPath, encoder, payload.fps, vaapiDevice)) {
      return { ok: false, message: `${mapStreamingEncoder(encoder)} cannot encode 8K with this driver/runtime. Choose another detected encoder or a lower stream resolution.` };
    }
    if (runtimes.size > 0) return { ok: false, message: "Streaming is already active." };
  }

  stopRequested = false;
  restartRequired = false;
  congested = false;
  startedAt = null;
  cachedHeader = null;
  sessionLogPath = createSessionLogPath();
  logStream = null;
  lastStartPayload = payload;

  destinations.forEach((destination) => {
    const encoder = resolveStreamingEncoder(payload.encoder, availableEncoders);
    const runtime: DestinationRuntime = {
      steadySince: null,
      destination,
      process: null,
      status: "connecting",
      reconnectAttempt: 0,
      reconnectTimer: null,
      needsHeader: true,
      encoder,
      encoderFallbackPending: false,
      lastError: null,
      stats: null
    };
    runtimes.set(destination.id, runtime);
    startDestination(runtime, false);
  });

  log.info(`Streaming started for ${destinations.length} destination(s).`);
  return { ok: true };
};

const writeToInput = (input: Writable, data: Buffer, liveSince: () => number | null, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const began = Date.now();
  let settled = false;
  const finish = (error?: Error | null) => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout); signal.removeEventListener("abort", cancel);
    if (error) reject(error); else resolve();
  };
  const cancel = () => { const error = new Error("Streaming stopped."); input.destroy(); finish(error); };
  const monitor = () => {
    const steady = liveSince();
    const remaining = (steady === null ? STARTUP_TIMEOUT_MS : LIVE_INPUT_TIMEOUT_MS) - (Date.now() - Math.max(began, steady ?? 0));
    if (remaining > 0) { timeout = setTimeout(monitor, Math.min(250, remaining)); timeout.unref(); return; }
    const error = new Error(steady === null ? "Stream encoder startup stalled. Try another encoder or check the stream connection." : "Stream encoder input stalled for six seconds. Check the upload connection and encoder load.");
    input.destroy(error);
    finish(error);
  };
  let timeout = setTimeout(monitor, 250);
  timeout.unref();
  if (signal.aborted) { cancel(); return; }
  signal.addEventListener("abort", cancel, { once: true });
  try {
    input.write(data, finish);
  } catch (error) {
    finish(error instanceof Error ? error : new Error(String(error)));
  }
});

export const sendStreamChunk = async (payload: Uint8Array) => {
  if (stopRequested || restartRequired || !payload?.length) {
    return;
  }
  const chunk = Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  cachedHeader = cachedHeader ?? chunk;

  runtimes.forEach(runtime => {
    const input = runtime.process?.stdin;
    if (input?.writable && !input.destroyed && !input.writableEnded) runtime.inputQueue?.enqueue(chunk);
  });
};

export const stopStreaming = async (): Promise<StreamStopResult> => {
  if (runtimes.size === 0) {
    return { ok: false, message: "No active stream to stop." };
  }

  const failure = currentStatus.status === "error" ? currentStatus : null;
  stopRequested = true;
  runtimes.forEach(runtime => {
    clearTimeout(runtime.startupTimer);
    if (runtime.steadySince === null || failure) { runtime.inputQueue?.stop(); runtime.inputController?.abort(); }
  });
  await Promise.all(Array.from(runtimes.values()).map(runtime => runtime.inputQueue?.drain()));
  runtimes.forEach((runtime) => {
    runtime.inputQueue?.stop();
    if (runtime.reconnectTimer) {
      clearTimeout(runtime.reconnectTimer);
      runtime.reconnectTimer = null;
    }
    const process = runtime.process;
    runtime.process = null;
    if (!process) {
      return;
    }
    try {
      process.stdin.end();
    } catch {
      // Process may already be closing.
    }
    // Let EOF drain buffered media and finalize the output before forcing exit.
    const timeout = setTimeout(() => {
      if (process.exitCode === null && process.signalCode === null) {
        process.kill("SIGKILL");
      }
    }, runtime.steadySince === null || failure ? 4000 : STOP_TIMEOUT_MS);
    timeout.unref();
    process.once("close", () => clearTimeout(timeout));
  });

  runtimes.clear();
  restartRequired = false;
  cachedHeader = null;
  startedAt = null;
  lastStartPayload = null;
  logStream?.end();
  logStream = null;
  if (failure) { currentStatus = { ...failure, startedAt: null }; statusPublisher?.(currentStatus); }
  else publishAggregateStatus();
  log.info("Streaming stop requested for all destinations.");
  return { ok: true };
};

export const forceStopStreaming = () => {
  restartRequired = false;
  stopRequested = true;
  runtimes.forEach((runtime) => {
    clearTimeout(runtime.startupTimer);
    runtime.inputController?.abort();
    runtime.inputQueue?.stop();
    if (runtime.reconnectTimer) clearTimeout(runtime.reconnectTimer);
    runtime.reconnectTimer = null;
    const process = runtime.process;
    runtime.process = null;
    try {
      process?.kill("SIGKILL");
    } catch {
      // The process may already have exited.
    }
  });
  runtimes.clear();
  cachedHeader = null;
  startedAt = null;
  lastStartPayload = null;
  logStream?.end();
  logStream = null;
};

detectEncoders();
