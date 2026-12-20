declare global {
  interface Window {
    veloraB1?: (
      callback: (rate: number, data?: Uint8Array) => void,
      bus?: number,
    ) => () => void;
  }
}
export function captureVelora(
  onStream: (stream: MediaStream | null, issue?: string) => void,
  bus = 1,
) {
  const context = new AudioContext(),
    out = context.createMediaStreamDestination();
  let next = 0,
    live = false;
  const queued = new Set<AudioBufferSourceNode>();
  function flush() {
    for (const node of queued) {
      node.disconnect();
      node.stop();
    }
    queued.clear();
    next = 0;
  }
  const waiting = () =>
    onStream(null, "Start Velora audio and choose Routing → Sharing → Share B" + bus + " in Velora.");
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
    const now = context.currentTime;
    if (next > now + 0.25) return;
    const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const audio = context.createBuffer(2, bytes.byteLength / 4, rate);
    for (let i = 0; i < 2; i++) {
      const channel = audio.getChannelData(i);
      for (let j = 0; j < channel.length; j++)
        channel[j] = pcm.getInt16(j * 4 + 2 * i, true) / 32768;
    }
    const node = context.createBufferSource();
    node.buffer = audio;
    node.connect(out);
    if (next < now + 0.005) next = now + 0.075;
    queued.add(node);
    node.onended = () => { queued.delete(node); };
    node.start(next);
    next += audio.duration;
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
      out.stream.getTracks().forEach((t) => t.stop());
      void context.close();
    },
  };
}
