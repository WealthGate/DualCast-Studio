import { expect, it } from "vitest";
import { asioFrames } from "../asioFrames";

it("keeps every multichannel sample in order across unaligned pipe reads", () => {
  const input = Float32Array.from({length: 3 * 960 * 32}, (_, i) => i / 100000);
  const data = Buffer.from(input.buffer);
  const packets: Float32Array[] = [];
  const push = asioFrames(960 * 32, frame => packets.push(frame));
  for (let i = 0; i < data.length; i += 8191) push(data.subarray(i, i + 8191));
  expect(packets).toHaveLength(3);
  expect(Buffer.concat(packets.map(p => Buffer.from(p.buffer))).equals(data)).toBe(true);
});
