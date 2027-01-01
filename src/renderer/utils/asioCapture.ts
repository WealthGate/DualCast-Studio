import type { AsioApi, AsioPacket } from "../../shared/asio";

import { ASIO_WORKLET_URL } from "../../shared/asio";
import processorUrl from "./asioProcessor.js?url";

let bufferMs = 100;
let requestedRate = 0;
export const asioWarmupMs = () => bufferMs + 20;
export function configureAsio(buffer: number, rate: number, selected?: string | null) {
  bufferMs = buffer;
  const restart = requestedRate !== rate;
  requestedRate = rate;
  drivers.forEach((driver, name) => { if (selected === undefined || selected === name) driver.configure(restart); });
}

type Sink = { node?: AudioWorkletNode; channel: number; output: MediaStreamAudioDestinationNode; report: (stream: MediaStream | null, issue?: string) => void; ready: boolean };
const drivers = new Map<string, ReturnType<typeof openDriver>>();

function openDriver(name: string, api: AsioApi) {
  let token = crypto.randomUUID();
  const context = new AudioContext();
  const sinks = new Set<Sink>();
  let stopped = false;
  let loaded = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failure = "";
  let lastPacket = 0;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  const fail = (message: string) => {
    failure = message;
    sinks.forEach(sink => sink.report(null, message));
  };
  const onPacket = (packet: AsioPacket) => {
    if (packet.token !== token) return;
    if ("error" in packet) {
      fail(packet.error);
      clearTimeout(retry);
      retry = setTimeout(restart, 2000);
      return;
    }
    lastPacket = performance.now();
    const { samples, channels, rate } = packet;
    const frames = samples.length / channels;
    if (!loaded) return;
    for (const sink of sinks) {
      if (sink.channel < 1 || sink.channel > channels) {
        if (!sink.ready) { sink.ready = true; sink.report(null, "This input is unavailable on the connected ASIO interface."); }
        continue;
      }
      if (!sink.node) {
        sink.node = new AudioWorkletNode(context, "openchurch-asio-input", {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { rate, bufferMs }
        });
        sink.node.connect(sink.output);
      }
      const mono = new Float32Array(frames);
      for (let i = 0; i < frames; i++) mono[i] = samples[i * channels + sink.channel - 1];
      sink.node.port.postMessage(mono, [mono.buffer]);
      if (!sink.ready) { sink.ready = true; sink.report(sink.output.stream); }
    }

  };
  let unsubscribe = api.subscribe(token, onPacket);
  const start = () => {
    failure = "";
    lastPacket = performance.now();
    clearInterval(watchdog);
    watchdog = setInterval(() => {
      if (!stopped && !failure && performance.now() - lastPacket >= 5000) {
        fail("ASIO stopped sending audio. Reconnecting this interface…");
        restart();
      }
    }, 1000);
    const starting = token;
    void api.start(name, token, requestedRate).catch(e => {
      if (stopped || starting !== token) return;
      fail(String(e));
      clearTimeout(retry);
      retry = setTimeout(restart, 3000);
    });
  };
  const discardNode = (sink: Sink) => {
    sink.node?.port.postMessage("stop");
    sink.node?.disconnect();
    sink.node?.port.close();
    sink.node = undefined;
    sink.ready = false;
  };
  function restart() {
    if (stopped || !loaded) return;
    clearTimeout(retry);
    unsubscribe();
    api.stop(token);
    token = crypto.randomUUID();
    unsubscribe = api.subscribe(token, onPacket);
    sinks.forEach(discardNode);
    start();
  }
  const url = import.meta.env.PROD && location.protocol === "file:" ? ASIO_WORKLET_URL : processorUrl;
  void Promise.all([context.resume(), context.audioWorklet.addModule(url)]).then(() => {
    if (!stopped) { loaded = true; start(); }
  }).catch(() => fail("Could not initialize ASIO audio playback."));
  return {
    configure(reset: boolean) {
      if (reset) restart();
      else sinks.forEach(sink => sink.node?.port.postMessage(bufferMs));
    },
    attach(channel: number, report: Sink["report"]) {
      const output = context.createMediaStreamDestination();
      output.channelCount = 1;
      const sink = { channel, output, report, ready: false };
      sinks.add(sink);
      if (failure) queueMicrotask(() => { if (sinks.has(sink)) report(null, failure); });
      return () => {
        sinks.delete(sink);
        discardNode(sink);
        output.stream.getTracks().forEach(track => track.stop());
        if (sinks.size) return;
        stopped = true;
        clearInterval(watchdog);
        clearTimeout(retry);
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
