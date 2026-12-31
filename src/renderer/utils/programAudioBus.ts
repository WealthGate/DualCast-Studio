import { createStereoProgramOutput, setProgramChannelMode } from "./audioChannels";
import { createProgramAudioMonitor } from "./audioMonitoring";
import { createProgramEqualizer } from "./programEqualizer";
import { AudioMeterSnapshot } from "../audioMeterBus";
import { AudioInputPreset, maxAudioInputChannels, normalizeAudioSyncMs } from "../../shared/programAudio";
import { createAudioInputEffect } from "./audioInputEffects";
import { createProgramDynamics } from "./programDynamics";
import { veloraInput } from "./velora";

export type ProgramAudioSource = {
  id: string;
  stream: MediaStream | HTMLMediaElement;
  gain: number;
  channel?: number | null;
  preset?: AudioInputPreset;
  effectStrength?: number;
};

const gainValue = (value: number) => Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 1;
const setGain = (node: GainNode, value: number, time: number) => {
  const next = gainValue(value);
  node.gain.cancelAndHoldAtTime(time);
  node.gain.setTargetAtTime(next, time, 0.008);
};

const createMeter = (context: BaseAudioContext, input: AudioNode, channels: 1 | 2) => {
  const splitter = context.createChannelSplitter(channels);
  input.connect(splitter);
  const analysers = Array.from({ length: channels }, (_, channel) => {
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    splitter.connect(analyser, channel);
    return { analyser, buffer: new Float32Array(analyser.fftSize) };
  });
  return {
    read: (meterChannels: 1 | 2 = channels) => {
      const peaks = analysers.slice(0, meterChannels).map(({ analyser, buffer }) => {
        analyser.getFloatTimeDomainData(buffer);
        let peak = 0;
        for (let index = 0; index < buffer.length; index += 1) peak = Math.max(peak, Math.abs(buffer[index]));
        return peak;
      });
      const level = (peak: number) => Math.min(1, Math.max(0, ((peak > 0 ? 20 * Math.log10(peak) : -60) + 60) / 60));
      return { left: level(peaks[0]), right: level(peaks[1] ?? peaks[0]), channels: meterChannels, clipping: peaks.some(peak => peak >= 0.985) };
    },
    stop: () => {
      input.disconnect(splitter);
      splitter.disconnect();
      analysers.forEach(({ analyser }) => analyser.disconnect());
    }
  };
};

// Keep one output track for the entire studio session. Replacing/closing this
// destination on TAKE or a gain edit permanently silences existing recorders.
export const createProgramAudioBus = () => {
  const context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
  const destination = context.createMediaStreamDestination();
  const masterGain = context.createGain();
  setProgramChannelMode(masterGain, "stereo");
  const equalizer = createProgramEqualizer(context);
  // Generators and network receiver plugins may produce signal with silent
  // input. Keep the EQ, final master and Mute all downstream of the insert.
  const pluginInput = context.createGain();
  const sourceFallback = context.createGain();
  sourceFallback.connect(equalizer.input);
  pluginInput.connect(sourceFallback);
  equalizer.output.connect(masterGain);
  const dynamics = createProgramDynamics(context, masterGain);
  const output = createStereoProgramOutput(context, dynamics.output);
  let pluginNode: AudioNode | null = null;
  const audioSyncDelay = context.createDelay(0.25);
  output.connect(audioSyncDelay);
  audioSyncDelay.connect(destination);
  const monitorDelay = context.createDelay(0.25);
  audioSyncDelay.connect(monitorDelay);
  const monitor = createProgramAudioMonitor(context, monitorDelay, false, 0);
  const masterMeter = createMeter(context, output, 2);
  const mediaNodes = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  const sourceInserts = new Map<string, AudioNode>();
  const inputs = new Map<ProgramAudioSource["stream"], { source: AudioNode; splitter?: ChannelSplitterNode; users: number }>();
  const routes = new Map<string, {
    stream: ProgramAudioSource["stream"];
    channel: number | null;
    input: AudioNode;
    insertInput: GainNode;
    gain: GainNode;
    targetGain: number;
    effect?: ReturnType<typeof createAudioInputEffect>;
    meter: ReturnType<typeof createMeter>;
    meterChannels: 1 | 2;
  }>();
  const retiring = new Set<() => void>();
  const removeRoute = (id: string, fade = false) => {
    const route = routes.get(id);
    if (!route) return;
    routes.delete(id);
    route.meter.stop();
    const insert = sourceInserts.get(id);
    const finish = () => {
      retiring.delete(finish);
      route.input.disconnect(route.effect?.input ?? route.insertInput, (route.channel ?? 1) - 1);
      route.effect?.stop();
      route.insertInput.disconnect();
      insert?.disconnect(route.gain);
      route.gain.disconnect();
      const input = inputs.get(route.stream)!;
      if (--input.users === 0) {
        if (input.splitter) input.source.disconnect(input.splitter);
        input.splitter?.disconnect();
        inputs.delete(route.stream);
      }
    };
    if (!fade || insert) { finish(); return; }
    const now = context.currentTime;
    route.gain.gain.cancelAndHoldAtTime(now);
    route.gain.gain.linearRampToValueAtTime(0, now + 0.008);
    retiring.add(finish);
    setTimeout(() => { if (retiring.has(finish)) finish(); }, 35);
  };
  const silence = context.createConstantSource();
  silence.offset.value = 0;
  silence.connect(pluginInput);
  silence.start();
  const resume = () => {
    if (context.state === "suspended" || (context.state as string) === "interrupted") {
      void context.resume().catch(() => undefined);
    }
  };
  context.addEventListener("statechange", resume);
  resume();
  return {
    context, destination, masterGain, output, monitor, equalizer, dynamics, pluginInput,
    setAudioSync: (milliseconds: number | undefined) => {
      audioSyncDelay.delayTime.setTargetAtTime(normalizeAudioSyncMs(milliseconds) / 1000, context.currentTime, 0.02);
    },
    setMonitorPictureLatency: (milliseconds: number) => {
      const audioLatency = (context.baseLatency || 0) + (context.outputLatency || 0);
      const seconds = Math.max(0, Math.min(0.25, milliseconds / 1000 - audioLatency - audioSyncDelay.delayTime.value));
      monitorDelay.delayTime.setTargetAtTime(seconds, context.currentTime, 0.25);
    },
    setMasterGain: (value: number) => setGain(masterGain, value, context.currentTime),
    setPluginReplacement: (replace: boolean) => { sourceFallback.gain.value = replace ? 0 : 1; },
    setPluginNode: (node: AudioNode | null) => {
      if (node === pluginNode) return;
      // Connect the replacement before removing the previous edge, within one
      // JS task, so the audio thread never sees a disconnected destination.
      if (node) node.connect(equalizer.input);
      pluginInput.connect(node ?? sourceFallback);
      pluginInput.disconnect(pluginNode ?? sourceFallback);
      pluginNode?.disconnect(equalizer.input);
      pluginNode = node;
    },
    setSourcePlugin: (id: string, node: AudioNode | null) => {
      const previous = sourceInserts.get(id);
      if (previous === node) return;
      const route = routes.get(id);
      if (route) {
        route.insertInput.connect(node ?? route.gain);
        route.insertInput.disconnect(previous ?? route.gain);
        previous?.disconnect(route.gain);
        node?.connect(route.gain);
      }
      if (node) sourceInserts.set(id, node);
      else sourceInserts.delete(id);
    },
    setSources: (sources: ProgramAudioSource[]) => {
      const active = new Set<string>();
      for (const entry of sources) {
        if (active.has(entry.id)) continue;
        const media = entry.stream;
        const track = "getAudioTracks" in media ? media.getAudioTracks().find(track => track.readyState !== "ended") : undefined;
        if ("getAudioTracks" in media && !track) continue;
        const channel = entry.channel ?? null;
        const availableChannels = track?.getSettings().channelCount;
        if (channel && channel > (availableChannels ?? 1)) continue;
        const channels = channel || availableChannels === 1 ? 1 : 2;
        const targetGain = gainValue(entry.gain);
        const preset = targetGain && entry.effectStrength !== 0 ? entry.preset : "clean";
        const meterChannels = preset === "choir" || preset === "plate" ? 2 : channels;
        active.add(entry.id);
        let route = routes.get(entry.id);
        if (route?.stream !== entry.stream || route.channel !== channel || Boolean(route.effect) !== Boolean(entry.preset)) {
          removeRoute(entry.id, true);
          let input = inputs.get(entry.stream);
          if (!input) {
            try {
              if ("getAudioTracks" in media) {
                input = { source: veloraInput(media, context) ?? context.createMediaStreamSource(media), users: 0 };
              } else {
                // Chromium permits one source node per element. Reuse it across
                // mute and TAKE, with local playback routed only via the monitor.
                const source = mediaNodes.get(media) ?? context.createMediaElementSource(media);
                mediaNodes.set(media, source);
                media.muted = false;
                input = { source, users: 0 };
              }
            } catch {
              // A restricted or stopped source cannot silence the rest of Program.
              continue;
            }
            inputs.set(entry.stream, input);
          }
          if (channel && !input.splitter) {
            input.splitter = context.createChannelSplitter(maxAudioInputChannels);
            input.source.connect(input.splitter);
          }
          const routeInput = channel ? input.splitter! : input.source;
          const gain = context.createGain();
          const insertInput = context.createGain();
          const insert = sourceInserts.get(entry.id);
          const effect = entry.preset && createAudioInputEffect(context, preset ?? "clean", entry.effectStrength);
          // A newly selected channel may already be mid-wave.
          gain.gain.value = 0;
          gain.gain.linearRampToValueAtTime(targetGain, context.currentTime + 0.008);
          routeInput.connect(effect?.input ?? insertInput, (channel ?? 1) - 1);
          effect?.output.connect(insertInput);
          insertInput.connect(insert ?? gain);
          insert?.connect(gain);
          gain.connect(pluginInput);
          input.users += 1;
          const meter = createMeter(context, gain, effect ? 2 : channels);
          route = { stream: entry.stream, channel, input: routeInput, insertInput, gain, targetGain, effect, meter, meterChannels };
          routes.set(entry.id, route);
        }
        if (route.targetGain !== targetGain) setGain(route.gain, targetGain, context.currentTime);
        route.targetGain = targetGain;
        route.meterChannels = meterChannels;
        if (preset) route.effect?.setPreset(preset, entry.effectStrength);
      }
      Array.from(routes.keys()).filter(id => !active.has(id)).forEach(id => removeRoute(id, true));
      resume();
    },
    readMeters: (): AudioMeterSnapshot => {
      const meters: AudioMeterSnapshot = { master: masterMeter.read() };
      routes.forEach((route, id) => { meters[id] = route.meter.read(route.meterChannels); });
      return meters;
    },
    stop: () => {
      context.removeEventListener("statechange", resume);
      Array.from(routes.keys()).forEach(id => removeRoute(id));
      retiring.forEach(finish => finish());
      masterMeter.stop();
      equalizer.stop();
      dynamics.stop();
      pluginInput.disconnect();
      sourceFallback.disconnect();
      pluginNode?.disconnect(equalizer.input);
      silence.stop();
      destination.stream.getTracks().forEach(track => track.stop());
      void context.close().catch(() => undefined);
    }
  };
};
