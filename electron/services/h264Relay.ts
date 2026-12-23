import type { NativeCaptureFrame } from "../../src/shared/types";

// Preserve inter-frame dependencies while bounding live IPC history. If the
// consumer falls behind, resume at a keyframe instead of replaying old video.
export const createH264Relay = (send: (frame: NativeCaptureFrame & { sequence: number }) => void, maxBytes = 2 * 1024 * 1024) => {
  let sentAt = 0;
  let sequence = 0, inFlight: number | null = null, bytes = 0, needsKey = true;
  let queued: { frame: NativeCaptureFrame; at: number }[] = [];
  const drain = () => {
    if (inFlight !== null) return;
    while (queued.length) {
      const item = queued.shift()!; bytes -= item.frame.data!.byteLength;
      if (Date.now() - item.at > 200) { needsKey = true; continue; }
      if (needsKey && !item.frame.keyFrame) continue;
      needsKey = false; inFlight = ++sequence; sentAt = Date.now();
      send({ ...item.frame, sequence }); return;
    }
  };
  return {
    offer: (frame: NativeCaptureFrame) => {
      // An output window may reload before acknowledging a frame. Do not
      // permanently block that display or let a late ACK unlock a newer frame.
      if (inFlight !== null && Date.now() - sentAt > 500) {
        inFlight = null;
        queued = []; bytes = 0; needsKey = true;
      }
      // Up to 200 ms at 60 Hz, still constrained by the byte and age limits.
      if (queued.length >= 12 || bytes + frame.data!.byteLength > maxBytes) {
        queued = []; bytes = 0; needsKey = true;
      }
      if (needsKey && !frame.keyFrame && !queued.length) return;
      queued.push({ frame, at: Date.now() }); bytes += frame.data!.byteLength; drain();
    },
    acknowledge: (value: number) => { if (value === inFlight) { inFlight = null; drain(); } }
  };
};
