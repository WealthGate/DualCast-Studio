import { describe, expect, it } from "vitest";
import { streamRenderBudget } from "../streamRenderBudget";

describe("stream render budget", () => {
  it("reacts to a full projection encoder even if all Program timers ran", () => {
    let drops = 700;
    const budget = streamRenderBudget(() => drops);
    budget.program(50, 0);
    for (let i = 1; i <= 99; i++) budget.program(50, i * 20);
    drops += 40;
    expect(budget.program(50, 2000)).toBe(25);
    expect(budget.preview(15)).toBe(4);
  });
  it("protects Program during mild overload and recovers gradually", () => {
    const budget = streamRenderBudget();
    let time = 0;
    const sample = (frames: number) => {
      let rate = 0;
      for (let frame = 1; frame <= frames; frame++) rate = budget.program(30, time + 2000 * frame / frames);
      time += 2000;
      return rate;
    };
    expect(budget.program(30, 0)).toBe(30);
    expect(sample(60)).toBe(30);
    expect(sample(54)).toBe(30);
    expect(budget.preview(15)).toBe(8);
    expect(sample(40)).toBe(15);
    expect(budget.preview(15)).toBe(4);
    for (let i = 0; i < 5; i++) expect(sample(27)).toBe(15);
    expect(sample(27)).toBe(24);
    for (let i = 0; i < 5; i++) expect(sample(46)).toBe(24);
    expect(sample(46)).toBe(30);
    for (let i = 0; i < 6; i++) expect(sample(60)).toBe(30);
    expect(budget.preview(15)).toBe(15);
  });

  it("never raises a low frame rate and resets when output demand changes", () => {
    const budget = streamRenderBudget();
    budget.program(15, 0);
    expect(budget.program(15, 2100)).toBe(15);
    expect(budget.preview(15)).toBe(4);
    expect(budget.program(60, 2200)).toBe(60);
    expect(budget.preview(15)).toBe(15);
  });
});
