import type { AsioApi, AsioPacket } from "../../shared/asio";

type Sink = { channel: number; output: MediaStreamAudioDestinationNode; report: (stream: MediaStream | null, issue?: string) => void; ready: boolean };
const drivers = new Map<string, ReturnType<typeof openDriver>>();

function openDriver(name: string, api: AsioApi) {
  const token = crypto.randomUUID();
  const context = new AudioContext();
  const sinks = new Set<Sink>();
  let nextTime = 0;
  let failure = "";
  const fail = (message: string) => {
    failure = message;
    sinks.forEach(sink => sink.report(null, message));
  };
  const onPacket = (packet: AsioPacket) => {
    if (packet.token !== token) return;
    if ("error" in packet) { fail(packet.error); return; }
    const { samples, channels, rate } = packet;
    const frames = samples.length / channels;
    if (context.state !== "running") return;
    const now = context.currentTime;
    if (nextTime < now + 0.005) nextTime = now + 0.04;
    if (nextTime > now + 0.2) return;
    for (const sink of sinks) {
      if (sink.channel < 1 || sink.channel > channels) {
        if (!sink.ready) { sink.ready = true; sink.report(null, "This input is unavailable on the connected ASIO interface."); }
        continue;
      }
      const audio = context.createBuffer(1, frames, rate);
      const mono = audio.getChannelData(0);
      for (let i = 0; i < frames; i++) mono[i] = samples[i * channels + sink.channel - 1];
      const node = context.createBufferSource();
      node.buffer = audio;
      node.connect(sink.output);
      node.start(nextTime);
      if (!sink.ready) { sink.ready = true; sink.report(sink.output.stream); }
    }
    nextTime += frames / rate;
  };
  const unsubscribe = api.subscribe(token, onPacket);
  void context.resume().catch(() => fail("ASIO audio could not start. Reselect the input."));
  void api.start(name, token).catch(e => fail(String(e)));
  return {
    attach(channel: number, report: Sink["report"]) {
      const output = context.createMediaStreamDestination();
      output.channelCount = 1;
      const sink = { channel, output, report, ready: false };
      sinks.add(sink);
      if (failure) queueMicrotask(() => { if (sinks.has(sink)) report(null, failure); });
      return () => {
        sinks.delete(sink);
        output.stream.getTracks().forEach(track => track.stop());
        if (sinks.size) return;
        unsubscribe();
        api.stop(token);
        void context.close();
        drivers.delete(name);
      };
    }
  };
}

export function captureAsioInput(name: string, channel: number, report: Sink["report"]) {
  const api = window.dualcast?.asio;
  if (!api) {
    queueMicrotask(() => report(null, "ASIO inputs require the Windows desktop app."));
    return { stop() {}, requestChannels() {} };
  }
  const driver = drivers.get(name) ?? openDriver(name, api);
  drivers.set(name, driver);
  return { stop: driver.attach(channel, report), requestChannels() {} };
}
