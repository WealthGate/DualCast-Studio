import { captureVelora } from "./velora";
import { parseAsioInput } from "../../shared/asio";
import { asioWarmupMs, captureAsioInput } from "./asioCapture";
import { unprocessedAudioConstraints } from "../../shared/programAudio";

type MicrophoneCaptureOptions = {
  deviceId?: string | null;
  channelCount?: number;
  onStream: (stream: MediaStream | null, issue?: string) => void;
  devices?: Pick<MediaDevices, "getUserMedia" | "addEventListener" | "removeEventListener">;
};

// A disconnected interface may return later. Recover the selected input without
// replacing a healthy capture when an unrelated camera or output device changes.
export const createMicrophoneCapture = ({ deviceId, channelCount = 2, onStream, devices = navigator.mediaDevices }: MicrophoneCaptureOptions) => {
  let stopped = false;
  let opening = false;
  let stream: MediaStream | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const stopStream = (value: MediaStream | null) => value?.getTracks().forEach(track => track.stop());
  const liveTrack = () => stream?.getAudioTracks().find(track => track.readyState === "live");
  const detach = () => stream?.getAudioTracks().forEach(track => track.removeEventListener("ended", recover));
  const open = async () => {
    if (stopped || opening) return;
    opening = true;
    clearTimeout(retry);
    const requestedChannels = channelCount;
    const warning = setTimeout(() => {
      if (!stopped && !liveTrack()) onStream(null, "Waiting for the audio device. Check permissions or select another input.");
    }, 5000);
    try {
      const next = await devices.getUserMedia({ audio: unprocessedAudioConstraints(deviceId, requestedChannels), video: false });
      if (stopped) { stopStream(next); return; }
      const current = liveTrack();
      if (current && (next.getAudioTracks()[0]?.getSettings().channelCount ?? 1) <= (current.getSettings().channelCount ?? 1)) {
        // Keep the live input if the driver cannot offer additional channels.
        stopStream(next);
        return;
      }
      detach();
      stopStream(stream);
      stream = next;
      stream.getAudioTracks().forEach(track => track.addEventListener("ended", recover, { once: true }));
      onStream(stream);
    } catch (error) {
      if (stopped) return;
      if (liveTrack()) return;
      const name = error instanceof DOMException ? error.name : "";
      const denied = name === "NotAllowedError" || name === "SecurityError";
      const issue = denied ? "Allow microphone access in system privacy settings, then reselect the input or turn input lines off and on."
        : name === "NotFoundError" || name === "OverconstrainedError" ? "Reconnect this input or select another device in Input settings."
        : "The device could not be opened. Check its connection and close other apps using it.";
      onStream(null, issue);
      // Permission denial needs an operator change; repeatedly requesting it
      // would interrupt a broadcast. Missing/busy devices can recover in place.
      if (!denied) {
        retry = setTimeout(() => { void open(); }, 2000);
      }
    } finally {
      clearTimeout(warning);
      opening = false;
      if (!stopped && channelCount > requestedChannels && (liveTrack()?.getSettings().channelCount ?? 0) < channelCount) void open();
    }
  };
  function recover() {
    if (stopped || liveTrack()) return;
    clearTimeout(retry);
    retry = setTimeout(() => { void open(); }, 200);
  }
  devices.addEventListener("devicechange", recover);
  void open();
  return {
    requestChannels: (count: number) => {
      if (count <= channelCount) return;
      channelCount = count;
      if ((liveTrack()?.getSettings().channelCount ?? 0) < count) void open();
    },
    stop: () => {
      stopped = true;
      clearTimeout(retry);
      devices.removeEventListener("devicechange", recover);
      detach();
      stopStream(stream);
      stream = null;
    }
  };
};

type CaptureInput = { id?: string; deviceId: string | null; channel: number | null };
const deviceKey = (deviceId: string | null) => deviceId || "default";

export const createAudioInputCapturePool = (onChange: () => void, devices?: MicrophoneCaptureOptions["devices"], onIssues?: (issues: Record<string, string>) => void, program?: AudioContext) => {
  const issues = new Map<string, string>();
  const setIssue = (key: string, issue?: string) => {
    if (issues.get(key) === issue) return;
    if (issue) issues.set(key, issue);
    else issues.delete(key);
    onIssues?.(Object.fromEntries(issues));
  };
  const captures = new Map<string, { capture: ReturnType<typeof createMicrophoneCapture>; stream: MediaStream | null }>();
  // Retain only the previous input for the same mixer line while a newly
  // selected device opens. Never substitute another operator's microphone.
  let required = new Map<string, number>();
  const live = new Map<string, CaptureInput>();
  const deadlines = new Map<string, ReturnType<typeof setTimeout>>();
  let desired = new Map<string, CaptureInput>();
  const retiring = new Map<string, ReturnType<typeof setTimeout>>();
  const remove = (key: string) => {
    clearTimeout(retiring.get(key));
    retiring.delete(key);
    captures.get(key)?.capture.stop();
    captures.delete(key);
    setIssue(key);
  };
  const reconcile = () => {
    const used = new Set<string>();
    for (const [id, previous] of live) {
      if (!desired.has(id)) {
        live.delete(id);
        clearTimeout(deadlines.get(id));
        deadlines.delete(id);
      } else used.add(deviceKey(previous.deviceId));
    }
    for (const [id, input] of desired) {
      const key = deviceKey(input.deviceId);
      used.add(key);
      const previous = live.get(id);
      if (captures.get(key)?.stream || !previous || deviceKey(previous.deviceId) === key) {
        live.set(id, input);
        clearTimeout(deadlines.get(id));
        deadlines.delete(id);
      } else if (!deadlines.has(id)) {
        // Exclusive drivers may need the previous device released before
        // they can open. Bound the handoff and let normal retries take over.
        deadlines.set(id, setTimeout(() => {
          deadlines.delete(id);
          live.delete(id);
          reconcile();
          onChange();
        }, 2500));
      }
    }
    const retained = new Set(Array.from(live.values(), input => deviceKey(input.deviceId)));
    for (const key of captures.keys()) {
      if (retained.has(key) || required.has(key)) {
        clearTimeout(retiring.get(key));
        retiring.delete(key);
      } else if (used.has(key) && !retiring.has(key)) {
        retiring.set(key, setTimeout(() => remove(key), 100));
      } else if (!retiring.has(key)) remove(key);
    }
  };
  return {
    setInputs: (inputs: CaptureInput[]) => {
      desired = new Map(inputs.filter(input => input.id).map(input => [input.id!, input]));
      required = new Map<string, number>();
      for (const input of inputs) {
        const key = deviceKey(input.deviceId);
        required.set(key, Math.max(required.get(key) ?? 2, input.channel ?? 2));
      }
      required.forEach((channelCount, key) => {
        const existing = captures.get(key);
        if (existing) {
          existing.capture.requestChannels(channelCount);
          return;
        }
        let warmup: ReturnType<typeof setTimeout> | undefined;
        const onStream = (stream: MediaStream | null, issue?: string) => queueMicrotask(() => {
          const entry = captures.get(key);
          if (!entry || entry.capture !== capture) return;
          clearTimeout(warmup);
          const publish = () => {
            if (captures.get(key) !== entry) return;
            entry.stream = stream;
            setIssue(key, issue);
            reconcile();
            onChange();
          };
          if (stream && asio) warmup = setTimeout(publish, asioWarmupMs());
          else publish();
        });
        const asio = parseAsioInput(key);
        const capture = /^velora:b[123]$/.test(key) ? captureVelora(onStream,Number(key.slice(-1)),program) : asio ? captureAsioInput(asio.name, asio.channel, onStream)
          : createMicrophoneCapture({ deviceId: key === "default" ? null : key, channelCount, devices, onStream });
        captures.set(key, { capture, stream: null });
      });
      reconcile();
    },
    lineFor: (id: string) => {
      const input = live.get(id);
      return input && { stream: captures.get(deviceKey(input.deviceId))?.stream, channel: input.channel };
    },
    streamFor: (deviceId: string | null) => captures.get(deviceKey(deviceId))?.stream,
    stop: () => {
      deadlines.forEach(timer => clearTimeout(timer));
      deadlines.clear();
      live.clear();
      captures.forEach((_entry, key) => remove(key));
    }
  };
};
