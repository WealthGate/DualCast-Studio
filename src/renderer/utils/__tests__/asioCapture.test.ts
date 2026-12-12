import { afterEach, expect, it, vi } from "vitest";
import type { AsioPacket } from "../../../shared/asio";
import { captureAsioInput } from "../asioCapture";

afterEach(() => vi.unstubAllGlobals());

it("opens one driver and routes independent mono inputs, including inputs above eight", async () => {
  let receive!: (packet: AsioPacket) => void;
  const unsubscribe = vi.fn();
  const api = {
    start: vi.fn().mockResolvedValue(undefined), stop: vi.fn(),
    subscribe: vi.fn((_token, listener) => { receive = listener; return unsubscribe; })
  };
  const outputs: Float32Array[] = [];
  class Context {
    state = "running";
    audioWorklet = { addModule: async () => {} };
    resume = async () => {};
    close = async () => {};
    createMediaStreamDestination() { return { stream: { getTracks: () => [] } }; }
    createBuffer(_channels: number, frames: number) {
      const samples = new Float32Array(frames);
      outputs.push(samples);
      return { getChannelData: () => samples };
    }
    createBufferSource() { return { connect() {}, start() {} }; }
  }
  vi.stubGlobal("AudioWorkletNode", class {
    port = { postMessage: (samples: Float32Array) => outputs.push(samples), close() {} };
    connect() {}
    disconnect() {}
  });
  vi.stubGlobal("window", { dualcast: { asio: api } });
  vi.stubGlobal("AudioContext", Context);
  const lead = vi.fn(), keys = vi.fn();
  const first = captureAsioInput("Interface", 2, lead);
  const second = captureAsioInput("Interface", 10, keys);
  await vi.waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
  receive({ token: api.start.mock.calls[0][1], rate: 48000, channels: 10, samples: Float32Array.from({ length: 20 }, (_, i) => i) });
  expect(Array.from(outputs[0])).toEqual([1, 11]);
  expect(Array.from(outputs[1])).toEqual([9, 19]);
  expect(lead).toHaveBeenCalledTimes(1);
  expect(keys).toHaveBeenCalledTimes(1);
  first.stop();
  expect(api.stop).not.toHaveBeenCalled();
  second.stop();
  expect(api.stop).toHaveBeenCalledTimes(1);
  expect(unsubscribe).toHaveBeenCalledOnce();
});
