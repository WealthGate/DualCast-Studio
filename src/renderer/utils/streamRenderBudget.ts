// Use actual Program deadlines, not upload speed, to detect local pressure.
// Short stalls reduce preview cost first. Sustained overload needs fewer
// canvas reads and encoder submissions without ever discarding a WebM chunk.
export function streamRenderBudget(backlog = () => 0) {
  let previousDrops = 0;
  let start: number | undefined;
  let count = 0, level = 0, goodWindows = 0, lastFps = 0;
  const limit = (fps: number) => level < 2 ? fps : Math.min(fps, level === 2
    ? Math.max(15, Math.round(fps * 0.8)) : Math.max(15, Math.floor(fps / 2)));
  return {
    preview: (fps: number) => level ? Math.min(fps, level === 1 ? 8 : 4) : fps,
    program(fps: number, now: number) {
      if (start === undefined || lastFps !== fps) {
        start = now;
        lastFps = fps;
        count = level = goodWindows = 0;
        previousDrops = backlog();
        return fps;
      }
      count++;
      const elapsed = now - start;
      if (elapsed >= 2000) {
        const drops = backlog();
        const missed = Math.max(0, drops - previousDrops);
        previousDrops = drops;
        const ratio = (count - missed) * 1000 / (elapsed * limit(fps));
        // A single late draw per two seconds at 15 fps already falls below
        // 97%. Don't let that pin a recovered machine to half rate forever.
        if (level > 0 && ratio >= (level === 3 ? 0.85 : level === 2 ? 0.92 : 0.97)) {
          if (++goodWindows >= 6) { level--; goodWindows = 0; }
        } else if (ratio < 0.94) {
          level = ratio < 0.72 ? 3 : ratio < 0.85 ? Math.min(3, Math.max(2, level + 1)) : Math.max(1, level);
          goodWindows = 0;
        } else goodWindows = 0;
        start = now;
        count = 0;
      }
      return limit(fps);
    }
  };
}
