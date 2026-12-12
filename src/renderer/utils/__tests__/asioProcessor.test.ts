import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

it.each([44100, 48000, 96000])("keeps a continuous tone through burst delivery at %i Hz", rate => {
  let create!: () => { port: { onmessage(e: { data: Float32Array }): void }; process(inputs: unknown[], outputs: Float32Array[][]): boolean };
  runInNewContext(readFileSync("src/renderer/utils/asioProcessor.js", "utf8"), {
    AudioWorkletProcessor: class { port = {}; }, sampleRate: 48000,
    registerProcessor: (_name: string, Processor: new (o: unknown) => ReturnType<typeof create>) => {
      create = () => new Processor({ processorOptions: { rate, bufferMs: 100 } });
    }
  });
  const processor = create(), output = new Float32Array(128);
  let written = 0, previous = 0, maxJump = 0, minEnergy = Infinity;
  for (let block = 0; block < 1800; block++) {
    // Deliver about 60 ms of audio at once, with a small hardware clock mismatch.
    if (block % 23 === 0) {
      const end = Math.round((block + 23) * 128 * rate / 48000 * 1.0003);
      const samples = Float32Array.from({ length: end - written }, (_, i) => Math.sin(2 * Math.PI * 440 * (written + i) / rate));
      written = end;
      processor.port.onmessage({ data: samples });
    }
    processor.process([], [[output]]);
    let energy = 0;
    for (const sample of output) {
      if (block > 50) maxJump = Math.max(maxJump, Math.abs(sample - previous));
      energy += sample * sample;
      previous = sample;
    }
    if (block > 50) minEnergy = Math.min(minEnergy, energy / output.length);
  }
  expect(maxJump).toBeLessThan(0.065);
  expect(minEnergy).toBeGreaterThan(0.35);
});
