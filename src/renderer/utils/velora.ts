declare global {
  interface Window {
    veloraB1?: (
      callback: (rate: number, data?: Uint8Array) => void,
      bus?: number,
    ) => () => void;
  }
}
// The mixer and Web Audio have independent clocks. Steer the end of the
// queue toward 85 ms, including the variable duration of the latest block.
export function veloraPlayout() {
  let next = 0, drift = 0;
  return {
    reset() { next = drift = 0; },
    block(now: number, duration: number) {
      if (next > now + 0.125) return null;
      if (!next || now - next > 0.25) {
        next = now + Math.max(0.005, 0.085 - duration);
        drift = 0;
      } else if (next < now) {
        // Delayed IPC packets usually arrive in a burst. Start the first
        // one promptly instead of inserting a second startup buffer.
        next = now + 0.005;
        drift = 0;
      }
      const start = next;
      drift += (start + duration - now - 0.085 - drift) * Math.min(1, duration * 2);
      const speed = 1 + Math.min(0.005, Math.max(-0.005, drift * 0.18));
      next += duration / speed;
      return { start, speed };
    }
  };
}

// Let Program tap the signal on its own audio clock. Passing PCM through
// a second context's MediaStream adds another variable buffering stage.
const directInputs = new WeakMap<MediaStream, GainNode>();
export function veloraInput(stream: MediaStream, context: AudioContext) {
  const input = directInputs.get(stream);
  return input?.context === context ? input : undefined;
}

export function captureVelora(
  onStream: (stream: MediaStream | null, issue?: string) => void,
  bus = 1,
  program?: AudioContext,
) {
  const context = program ?? new AudioContext({ latencyHint: "interactive", sampleRate: 48000 }),
    out = context.createMediaStreamDestination();
  const input = context.createGain();
  input.connect(out);
  directInputs.set(out.stream, input);
  const playout = veloraPlayout();
  let live = false;
  const queued = new Set<AudioBufferSourceNode>();
  function flush() {
    for (const node of queued) {
      node.disconnect();
      node.stop();
    }
    queued.clear();
    playout.reset();
  }
  const waiting = () =>
    onStream(null, "Start Velora audio and choose Mixer → Sharing → Share B" + bus + " in Velora.");
  waiting();
  void context.resume().catch(waiting);
  const detach = window.veloraB1?.((rate, bytes) => {
    if (!rate || !bytes) {
      flush();
      if (live) waiting();
      live = false;
      return;
    }
    if (context.state !== "running") {
      void context.resume().catch(waiting);
      return;
    }
    const timing = playout.block(context.currentTime, bytes.byteLength / 4 / rate);
    if (!timing) return;
    const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const audio = context.createBuffer(2, bytes.byteLength / 4, rate);
    for (let i = 0; i < 2; i++) {
      const channel = audio.getChannelData(i);
      for (let j = 0; j < channel.length; j++)
        channel[j] = pcm.getInt16(j * 4 + 2 * i, true) / 32768;
    }
    const node = context.createBufferSource();
    node.buffer = audio;
    node.connect(input);
    node.playbackRate.value = timing.speed;
    queued.add(node);
    node.onended = () => { queued.delete(node); };
    node.start(timing.start);
    if (!live) {
      live = true;
      onStream(out.stream);
    }
  },bus);
  return {
    requestChannels: (_count: number) => {},
    stop() {
      detach?.();
      flush();
      directInputs.delete(out.stream);
      input.disconnect(out);
      out.stream.getTracks().forEach((t) => t.stop());
      if (!program) void context.close();
    },
  };
}
