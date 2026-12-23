import { RefObject, useEffect, useState } from "react";
import type { VideoResolution } from "../../shared/types";
import { onCanvasFrame } from "../utils/canvasFrames";
import { createProgramVideoEncoder } from "../utils/programVideoEncoder";

export const useEncodedProjection = (canvasRef: RefObject<HTMLCanvasElement>, fps: number, enabled: boolean, resolution?: VideoResolution) => {
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    const canvas = canvasRef.current;
    setReady(false);
    setFallback(false);
    if (!enabled || !canvas) return;
    if (typeof VideoEncoder === "undefined" || !window.dualcast.sendProgramVideoFrame) {
      setFallback(true);
      return;
    }

    const peers = new Set<number>();
    let encoder: Awaited<ReturnType<typeof createProgramVideoEncoder>> | null = null;
    let starting = false, active = true, generation = 0;
    let lastOutput = 0, lastRestart = -Infinity;
    let offFrames = () => {};
    const release = () => {
      generation++;
      starting = false;
      offFrames();
      offFrames = () => {};
      encoder?.stop();
      encoder = null;
      setReady(false);
    };
    const fail = () => {
      if (!active) return;
      // Ignore WebRTC registration signals after switching transport. They
      // otherwise restart the failed encoder alongside its replacement.
      active = false;
      release();
      setFallback(true);
    };
    const start = async () => {
      if (!active || starting || encoder || !peers.size) return;
      starting = true;
      const session = ++generation;
      lastOutput = performance.now();
      try {
        const current = await createProgramVideoEncoder(canvas, fps, resolution, frame => {
          if (session !== generation || !peers.size) return;
          lastOutput = performance.now();
          window.dualcast.sendProgramVideoFrame(frame);
          setReady(true);
        }, () => { if (session === generation) fail(); });
        if (session !== generation) { current.stop(); return; }
        encoder = current;
        offFrames = onCanvasFrame(canvas, now => current.draw(now), fps);
        current.draw(performance.now());
      } catch {
        if (session === generation) fail();
      } finally {
        if (session === generation) starting = false;
      }
    };

    // A driver can silently stop emitting frames without an encoder error.
    // Retry once at the same dimensions and rate before using local WebRTC.
    const watchdog = window.setInterval(() => {
      const now = performance.now();
      if (!active || !peers.size || now - lastOutput < 3000) return;
      if (now - lastRestart < 15000) { fail(); return; }
      lastRestart = now;
      release();
      void start();
    }, 500);
    const off = window.dualcast.onProjectionSignal(signal => {
      if (!active) return;
      if (signal.type === "fallback") { fail(); return; }
      if (!signal.peerId) return;
      if (signal.type === "closed") {
        peers.delete(signal.peerId);
        if (!peers.size) { release(); lastRestart = -Infinity; }
      }
      if (signal.type === "ready") {
        peers.add(signal.peerId);
        encoder?.requestKeyFrame();
        void start();
      }
    });
    window.dualcast.sendProjectionSignal({ type: "register" });
    return () => { active = false; window.clearInterval(watchdog); off(); release(); };
  }, [canvasRef, fps, enabled, resolution]);
  return { ready, fallback };
};
