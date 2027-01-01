type Listener = (now: number) => void;
const listeners = new WeakMap<HTMLCanvasElement, Map<Listener, number>>();
// The render timer can be on time while an encoder is dropping most frames.
// Count only full queues, never deliberate frame-rate conversions.
const blocked = new WeakMap<HTMLCanvasElement, number>();
export const noteOutputBacklog = (canvas: HTMLCanvasElement) => blocked.set(canvas, (blocked.get(canvas) ?? 0) + 1);
export const outputBacklogCount = (canvas: HTMLCanvasElement | null) => canvas ? blocked.get(canvas) ?? 0 : 0;
export const onCanvasFrame = (canvas: HTMLCanvasElement, listener: Listener, fps = 0) => {
  const entries = listeners.get(canvas) ?? new Map<Listener, number>();
  entries.set(listener, fps); listeners.set(canvas, entries);
  return () => { entries.delete(listener); if (!entries.size) listeners.delete(canvas); };
};
export const requestedCanvasFrameRate = (canvas: HTMLCanvasElement) => Math.max(0, ...(listeners.get(canvas)?.values() ?? []));
export const publishCanvasFrame = (canvas: HTMLCanvasElement, now: number) => {
  listeners.get(canvas)?.forEach((_fps, listener) => {
    try { listener(now); } catch (error) { console.error("Output frame consumer failed", error); }
  });
};
