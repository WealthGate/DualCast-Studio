import { describe, expect, it } from "vitest";
import { veloraPlayout } from "../velora";

describe("Velora playout", () => {
  it.each([0.9995, 1.0005])("keeps audio contiguous for two simulated hours at clock ratio %s", ratio => {
    const queue = veloraPlayout();
    let end = 0, breaks = 0, min = Infinity, max = -Infinity;
    for (let n = 0; n < 360000; n++) {
      const now = n * 0.02 * ratio + (n % 5) * 0.002;
      const block = queue.block(now, 0.02);
      if (!block) throw Error("Lost audio");
      if (n && block.start !== end) breaks++;
      end = block.start + 0.02 / block.speed;
      min = Math.min(min, end - now);
      max = Math.max(max, end - now);
    }
    expect(breaks).toBe(0);
    expect(min).toBeGreaterThan(0.06);
    expect(max).toBeLessThan(0.1);
  });
  it("does not add a fresh startup delay to a short IPC underrun", () => {
    const queue = veloraPlayout();
    queue.block(1, 0.02);
    const first = queue.block(1.09, 0.02)!;
    expect(first.start).toBeCloseTo(1.095, 5);
    expect(queue.block(1.09, 0.02)?.start).toBeCloseTo(first.start + 0.02 / first.speed, 5);
  });
  it("bounds stale packets and starts fresh after a gap or a bus change", () => {
    const queue = veloraPlayout();
    for (let i = 0; i < 10; i++) queue.block(1, 0.02);
    expect(queue.block(1, 0.02)).toBeNull();
    expect(queue.block(2, 0.08)?.start).toBeCloseTo(2.005);
    queue.reset();
    expect(queue.block(2, 0.02)?.start).toBeCloseTo(2.065);
  });
});
