import { EventEmitter } from "events";
import { PassThrough, Writable } from "stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), createWriteStream: vi.fn(), metrics: vi.fn(() => [] as unknown[]) }));
vi.mock("child_process", () => ({ spawn: mocks.spawn, spawnSync: () => ({ stdout: "", stderr: "" }) }));
vi.mock("electron", () => ({ app: { getPath: () => "test-data", getAppMetrics: mocks.metrics } }));
vi.mock("ffmpeg-static", () => ({ default: "ffmpeg" }));
vi.mock("../ffmpegPathService", () => ({ resolveFfmpegExecutablePath: () => "ffmpeg" }));
vi.mock("../logger", () => ({ default: { info: vi.fn(), warn: vi.fn() } }));
vi.mock("fs", () => ({ default: { mkdirSync: vi.fn(), createWriteStream: mocks.createWriteStream } }));
import { buildFfmpegArgs, forceStopStreaming, sendStreamChunk, setStreamStatusPublisher, startStreaming, stopStreaming } from "../streamingService";

const payload = { rtmpUrl: "rtmp://example.com/live", streamKey: "key", hasAudio: false, preset: "medium" as const, fps: 30 as const, audioBitrate: 128 as const, encoder: "x264" as const };

const encoder = () => {
  let writeCallback: ((error?: Error | null) => void) | undefined;
  const process = Object.assign(new EventEmitter(), {
    stdin: new Writable({ write(_chunk, _encoding, callback) { writeCallback = callback; } }),
    stderr: new PassThrough(), exitCode: null as number | null, signalCode: null,
    kill: vi.fn()
  });
  return { process, failWrite: () => writeCallback?.(new Error("write EOF")) };
};

describe("stream shutdown", () => {
  it("reduces preview work during graphics memory pressure without restarting the stream", async () => {
    const child = encoder();
    mocks.spawn.mockReturnValueOnce(child.process);
    mocks.metrics.mockReturnValueOnce([{ type: "GPU", memory: { workingSetSize: 1800 * 1024 } }]);
    const publish = vi.fn();
    setStreamStatusPublisher(publish);
    await startStreaming(payload);
    child.process.stderr.emit("data", "frame= 60 fps=30 time=00:00:02.00\r");
    expect(publish.mock.lastCall?.[0]).toMatchObject({ status: "live", reducePreview: true, restartRequired: false });
    expect(mocks.metrics).toHaveBeenCalledOnce();
  });
  it("stays reconnecting while local frames advance on an offline FIFO", async () => {
    const child = encoder();
    mocks.spawn.mockReturnValueOnce(child.process);
    const publish = vi.fn();
    setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, autoRecover: true });
    const report = (line: string) => child.process.stderr.emit("data", line);
    report("frame= 30 fps=30 time=00:00:01.00\r");
    expect(publish.mock.lastCall?.[0].status).toBe("live");
    report("[fifo @ 00] Recovery fai");
    report("led: Connection reset\rframe= 90 fps=30 time=00:00:03.00\r");
    expect(publish.mock.lastCall?.[0].status).toBe("reconnecting");
    report("[fifo @ 00] Recovery successful\rframe= 150 fps=30 time=00:00:05.00\r");
    expect(publish.mock.lastCall?.[0].status).toBe("live");
  });
  it("isolates an exhausted destination and recovers only when the last output fails", async () => {
    const first = encoder(), second = encoder();
    mocks.spawn.mockReturnValueOnce(first.process).mockReturnValueOnce(second.process);
    const publish = vi.fn();
    setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, autoRecover: true, destinations: ["one", "two"].map(id => ({
      id, name: id, enabled: true, rtmpUrl: payload.rtmpUrl, streamKey: id
    })) });
    for (const child of [first, second]) child.process.stderr.emit("data", "frame= 30 fps=30 time=00:00:01.00\r");
    first.process.stderr.emit("data", "FIFO queue full\r");
    first.process.emit("close", 1, null);
    expect(first.process.kill).toHaveBeenCalledOnce();
    expect(second.process.kill).not.toHaveBeenCalled();
    expect(publish.mock.lastCall?.[0]).toMatchObject({ status: "live", restartRequired: false,
      destinationStatuses: [{ status: "error" }, { status: "live" }] });
    second.process.emit("close", 1, null);
    expect(publish.mock.lastCall?.[0]).toMatchObject({ status: "reconnecting", restartRequired: true });
  });
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.createWriteStream.mockImplementation(() => new PassThrough());
  });
  afterEach(() => { forceStopStreaming(); vi.clearAllTimers(); vi.useRealTimers(); vi.clearAllMocks(); });

  it("handles asynchronous EOF on an in-flight write while stopping", async () => {
    const child = encoder();
    mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn();
    setStreamStatusPublisher(publish);
    expect(await startStreaming(payload)).toEqual({ ok: true });
    const pending = sendStreamChunk(new Uint8Array([1, 2, 3]));
    await Promise.resolve();
    const stopping = stopStreaming();
    child.failWrite();
    await pending;
    expect(await stopping).toEqual({ ok: true });
    // Let Writable emit its error event after invoking the failed write callback.
    await vi.runAllTicks();
    expect(publish.mock.lastCall?.[0].status).toBe("idle");
    expect(child.process.kill).not.toHaveBeenCalled();
    await sendStreamChunk(new Uint8Array([4]));
    vi.advanceTimersByTime(4000);
    expect(child.process.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("ignores old process events after a fresh stream has started", async () => {
    const old = encoder();
    const next = encoder();
    mocks.spawn.mockReturnValueOnce(old.process).mockReturnValueOnce(next.process);
    await startStreaming(payload);
    await stopStreaming();
    await startStreaming(payload);
    const publish = vi.fn();
    setStreamStatusPublisher(publish);
    publish.mockClear();
    old.process.stdin.emit("error", new Error("write EOF"));
    old.process.stderr.emit("data", "frame= 100 fps=30\r");
    old.process.emit("error", new Error("old process"));
    old.process.emit("close", 1, null);
    expect(publish).not.toHaveBeenCalled();
  });

  it("cancels the force-exit timeout when the encoder closes cleanly", async () => {
    const child = encoder();
    mocks.spawn.mockReturnValue(child.process);
    await startStreaming(payload);
    await stopStreaming();
    child.process.emit("close", 0, null);
    vi.advanceTimersByTime(4000);
    expect(child.process.kill).not.toHaveBeenCalled();
  });

  it("bounds a stalled encoder write rather than blocking every destination indefinitely", async () => {
    const child = encoder();
    mocks.spawn.mockReturnValue(child.process);
    await startStreaming(payload);
    child.process.stderr.emit("data", "frame= 30 fps=30 time=00:00:01.00\r");
    const pending = sendStreamChunk(new Uint8Array([1, 2, 3]));
    await vi.advanceTimersByTimeAsync(2000);
    expect(child.process.stdin.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(4000);
    await pending;
    expect(child.process.stdin.destroyed).toBe(true);
    expect(child.process.kill).toHaveBeenCalledWith("SIGINT");
  });

  it.each([true, false])("allows one bounded interval for a late first picture (continues %s)", async continues => {
    const child = encoder(); mocks.spawn.mockReturnValueOnce(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, copyVideo: true, inputVideoCodec: "h264" });
    await vi.advanceTimersByTimeAsync(9500);
    child.process.stderr.emit("data", "size=N/A time=00:00:00.57 speed=1.03x\r");
    await vi.advanceTimersByTimeAsync(1000);
    expect(publish.mock.lastCall?.[0].status).toBe("connecting");
    if (continues) child.process.stderr.emit("data", "size=N/A time=00:00:01.55 speed=1.01x\r");
    await vi.advanceTimersByTimeAsync(1500);
    expect(publish.mock.lastCall?.[0].status).toBe(continues ? "live" : "error");
  });

  it("signals capture fallback for a startup with no output progress", async () => {
    const child = encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, autoRecover: true });
    await vi.advanceTimersByTimeAsync(10000);
    expect(publish.mock.lastCall?.[0]).toMatchObject({ restartRequired: true, captureStalled: true });
  });

  it("allows bounded cold startup and retains its failure after recorder cleanup", async () => {
    const child = encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming(payload); await sendStreamChunk(new Uint8Array([1]));
    child.process.stderr.emit("data", "frame= 1 fps=0.0 time=00:00:00.00\r");
    await vi.advanceTimersByTimeAsync(1500);
    expect(child.process.stdin.destroyed).toBe(false);
    expect(publish.mock.lastCall?.[0].status).toBe("connecting");
    await vi.advanceTimersByTimeAsync(8500);
    expect(child.process.stdin.destroyed).toBe(true);
    expect(publish.mock.lastCall?.[0].status).toBe("error");
    expect(publish.mock.lastCall?.[0].lastError).toContain("startup timed out");
    await stopStreaming();
    expect(publish.mock.lastCall?.[0].status).toBe("error");
    const next = encoder(); mocks.spawn.mockReturnValue(next.process);
    await startStreaming(payload);
    expect(publish.mock.lastCall?.[0].status).toBe("connecting");
    expect(publish.mock.lastCall?.[0].lastError).toBeNull();
  });

  it("uses NV12, no lookahead/B-frames and shallow Quick Sync queues for live output", () => {
    const args = buildFfmpegArgs(payload, "qsv");
    expect(args[args.indexOf("-vf") + 1]).toContain("format=nv12");
    expect(args).not.toContain("yuv420p");
    expect(args[args.indexOf("-async_depth") + 1]).toBe("1");
    expect(args[args.indexOf("-look_ahead") + 1]).toBe("0");
    expect(args[args.indexOf("-bf") + 1]).toBe("0");
    expect(args[args.indexOf("-filter_threads") + 1]).toBe("1");
    expect(args.filter(value => value === "-threads")).toHaveLength(2);
    expect(args[args.indexOf("-flags:v") + 1]).toBe("+global_header");
  });

  it("recognizes sustained progress when FFmpeg batches carriage-return status lines", async () => {
    const child=encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish=vi.fn();setStreamStatusPublisher(publish);await startStreaming(payload);
    child.process.stderr.emit("data","frame= 0 fps=0.0\rframe= 1 fps=0.0\rframe= 30 fps=30 time=00:00:01.00\r\r");
    expect(publish.mock.lastCall?.[0].status).toBe("live");
    expect(publish.mock.lastCall?.[0].stats.fps).toBe(30);
    await vi.advanceTimersByTimeAsync(10000);
    expect(child.process.kill).not.toHaveBeenCalled();
  });

  it("retains initial input packets and uses two-second keyframes with CBR output", async () => {
    const child = encoder();
    mocks.spawn.mockReturnValue(child.process);
    await startStreaming(payload);
    const args: string[] = mocks.spawn.mock.lastCall?.[1];
    expect(args).not.toContain("nobuffer");
    expect(args[args.indexOf("-g") + 1]).toBe("60");
    expect(args).toContain("nal-hrd=cbr:force-cfr=1");
    expect(args[args.indexOf("-fifo_options") + 1]).toContain("drop_pkts_on_overflow=0");
  });

  it("reports sub-real-time delivery and actionable output congestion to the studio", async () => {
    const child = encoder();
    mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn();
    setStreamStatusPublisher(publish);
    await startStreaming(payload);
    child.process.stderr.emit("data", "frame= 100 fps=24 time=00:00:03.30 speed=0.81x\r");
    expect(publish.mock.lastCall?.[0].stats.speed).toBe(0.81);
    child.process.stderr.emit("data", "FIFO queue full\r");
    expect(publish.mock.lastCall?.[0].lastError).toContain("cannot sustain the current video bitrate");
  });

  it("repairs discontinuous recorder timestamps only on active audio tracks", () => {
    const args = buildFfmpegArgs({ ...payload, hasAudio: true }, "x264");
    expect(args[args.indexOf("-af") + 1]).toBe("aresample=48000:async=1:min_hard_comp=0.05");
    expect(buildFfmpegArgs(payload, "x264")).not.toContain("-af");
  });

  it("reuses compatible H.264 without scaling, duplicating or encoding video a second time", () => {
    const args=buildFfmpegArgs({...payload,copyVideo:true,inputVideoCodec:"h264"},"x264");
    expect(args[args.indexOf("-c:v")+1]).toBe("copy");
    expect(args[args.indexOf("-copytb")+1]).toBe("1");
    expect(args).not.toContain("-vf");expect(args).not.toContain("-r");expect(args).not.toContain("-preset");
    expect(buildFfmpegArgs({...payload,copyVideo:true,inputVideoCodec:"other"},"x264")).toContain("libx264");
  });

  it("detects sustained recent slowdown even when the lifetime speed still reads real time", async () => {
    const child = encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, autoRecover: true });
    const report = (seconds: number) => child.process.stderr.emit("data", `frame=1000 time=01:00:${String(seconds).padStart(2, "0")}.00 speed=1.00x\r`);
    report(1);
    report(2);
    await vi.advanceTimersByTimeAsync(6000); report(5);
    expect(publish.mock.lastCall?.[0].restartRequired).toBe(false);
    await vi.advanceTimersByTimeAsync(6000); report(8);
    expect(publish.mock.lastCall?.[0]).toMatchObject({ restartRequired: true, congested: true });
  });

  it("keeps a progressing passthrough connection until actual lag exceeds the live queue budget", async () => {
    const child = encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, autoRecover: true, copyVideo: true, inputVideoCodec: "h264" });
    const report = (seconds: string) => child.process.stderr.emit("data", "size=N/A time=00:00:" + seconds + ".00\r");
    report("01");
    report("02");
    await vi.advanceTimersByTimeAsync(6000); report("06");
    await vi.advanceTimersByTimeAsync(6000); report("10");
    expect(publish.mock.lastCall?.[0]).toMatchObject({ status: "live", restartRequired: false });
    await vi.advanceTimersByTimeAsync(6000); report("13");
    expect(publish.mock.lastCall?.[0]).toMatchObject({ restartRequired: true, congested: true });
  });

  it("recognizes stream-copy delivery without an encoded-frame counter", async () => {
    const child = encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, copyVideo: true, inputVideoCodec: "h264" });
    child.process.stderr.emit("data", "size=0kB time=N/A bitrate=N/A speed=N/A\r");
    expect(publish.mock.lastCall?.[0].status).toBe("connecting");
    child.process.stderr.emit("data", "size=N/A time=00:00:01.00 bitrate=N/A speed=1.02x\r");
    expect(publish.mock.lastCall?.[0].status).toBe("live");
    await vi.advanceTimersByTimeAsync(10000);
    expect(child.process.kill).not.toHaveBeenCalled();
  });

  it("requests fresh input after a live stall instead of stopping automatic-recovery clients", async () => {
    const child=encoder();mocks.spawn.mockReturnValue(child.process);
    const publish=vi.fn();setStreamStatusPublisher(publish);await startStreaming({...payload,autoRecover:true});
    child.process.stderr.emit("data","frame= 30 fps=30 time=00:00:01.00\r");
    await sendStreamChunk(new Uint8Array([1]));await vi.advanceTimersByTimeAsync(6000);
    expect(publish.mock.lastCall?.[0].status).toBe("reconnecting");
    expect(publish.mock.lastCall?.[0].restartRequired).toBe(true);
    expect(child.process.kill).toHaveBeenCalledWith("SIGKILL");
    child.process.emit("close",1,null);
    expect(publish.mock.lastCall?.[0].status).toBe("reconnecting");
    await stopStreaming();
    const next=encoder();mocks.spawn.mockReturnValue(next.process);await startStreaming({...payload,autoRecover:true});
    expect(publish.mock.lastCall?.[0].restartRequired).toBe(false);
  });

  it("flags congestion when a live output closes before its blocked write times out", async () => {
    const child = encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, autoRecover: true });
    child.process.stderr.emit("data", "frame= 30 fps=30 time=00:00:01.00\r");
    await sendStreamChunk(new Uint8Array([1]));
    child.process.emit("close", 1, null);
    expect(publish.mock.lastCall?.[0]).toMatchObject({ status: "reconnecting", restartRequired: true, congested: true });
  });

  it("flags congestion on the first output overflow instead of waiting for closely spaced failures", async () => {
    const child = encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, autoRecover: true });
    child.process.stderr.emit("data", "frame= 30 fps=30 time=00:00:01.00\r");
    child.process.stderr.emit("data", "FIFO queue full\r");
    expect(publish.mock.lastCall?.[0]).toMatchObject({ status: "reconnecting", restartRequired: true, congested: true });
    expect(child.process.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("parses FFmpeg error lines split across operating-system pipe chunks", async () => {
    const child = encoder(); mocks.spawn.mockReturnValue(child.process);
    const publish = vi.fn(); setStreamStatusPublisher(publish);
    await startStreaming({ ...payload, autoRecover: true });
    child.process.stderr.emit("data", "[fifo] FIFO que");
    expect(publish.mock.lastCall?.[0].restartRequired).toBe(false);
    child.process.stderr.emit("data", "ue full\r\r");
    expect(publish.mock.lastCall?.[0]).toMatchObject({ restartRequired: true, congested: true });
  });

  it("requires promised audio and bounds interleaving when video pauses", () => {
    const args = buildFfmpegArgs({ ...payload, hasAudio: true }, "x264");
    expect(args).toContain("0:a:0");
    expect(args).not.toContain("0:a:0?");
    expect(args[args.indexOf("-max_interleave_delta") + 1]).toBe("250000");
  });
});
