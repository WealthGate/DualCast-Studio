const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

module.exports = async function verifyFileSync(window, root) {
  const ffmpeg = require("ffmpeg-static");
  const run = args => {
    const result = spawnSync(ffmpeg, ["-hide_banner", "-nostats", ...args], { encoding: "utf8", windowsHide: true });
    if (result.status !== 0) throw Error(result.stderr);
    return result.stderr;
  };
  // Left half changes brightness every source frame. Right half flashes in
  // sync with a tone, so both motion and A/V timing can be read after encoding.
  const file = path.join(root, "tmp", "file-sync-source.webm");
  run(["-y", "-f", "lavfi", "-i", "nullsrc=s=320x180:r=50,geq=lum='if(lt(X,W/2),30+3*mod(N,50),if(lt(mod(N,50),8),230,16))':cb=128:cr=128",
    "-f", "lavfi", "-i", "aevalsrc=0.4*sin(2*PI*880*t)*lt(mod(t\\,1)\\,0.16):s=48000",
    "-t", "12", "-c:v", "libvpx", "-deadline", "realtime", "-threads", "2", "-c:a", "libopus", file]);
  const measure = async url => {
    const { useAppStore: store } = await import("/store/useAppStore.ts");
    const { createStreamingCapture } = await import("/utils/streamingCapture.ts");
    const { onCanvasFrame } = await import("/utils/canvasFrames.ts");
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const source = { id: "sync-file", type: "video", name: "Sync file", enabled: true, audioEnabled: true,
      data: { url, loop: true }, rect: { x: 0, y: 0, width: 100, height: 100 } };
    const scene = { id: "sync-scene", name: "Sync test", sourceIds: [source.id] };
    store.setState({ settings: { ...store.getState().settings, frameRate: 60, outputResolution: "1080p", audioMode: "system" } });
    store.getState().setStudioState({ scenes: [scene], sources: { [source.id]: source }, groups: [], previewSceneId: scene.id, programSceneId: scene.id });
    await wait(1500);
    const canvas = document.querySelector(".program-pane canvas");
    const probe = document.createElement("canvas"); probe.width = probe.height = 1;
    const pixel = probe.getContext("2d", { willReadFrequently: true });
    let changes = 0, previous = -1;
    const off = onCanvasFrame(canvas, () => {
      pixel.drawImage(canvas, canvas.width / 4, canvas.height / 2, 1, 1, 0, 0, 1, 1);
      const value = pixel.getImageData(0, 0, 1, 1).data[0];
      if (Math.abs(value - previous) >= 2) { changes++; previous = value; }
    });
    const count = async duration => {
      changes = 0;
      const start = performance.now(); await wait(duration);
      return changes * 1000 / (performance.now() - start);
    };
    const before = await count(1500);
    const capture = createStreamingCapture(canvas, "high", 30, "1080p");
    const audio = store.getState().programAudioStream.getAudioTracks()[0];
    const recorder = new MediaRecorder(new MediaStream([...capture.stream.getVideoTracks(), audio]), { mimeType: "video/webm;codecs=h264,opus" });
    const data = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Timed out waiting for the file recording")), 15000);
      recorder.onerror = event => { clearTimeout(timer); reject(event.error); };
      recorder.ondataavailable = event => { clearTimeout(timer); resolve(event.data); };
    });
    recorder.start();
    const during = await count(5500);
    recorder.stop();
    const bytes = Array.from(new Uint8Array(await (await data).arrayBuffer()));
    capture.stop();
    const after = await count(1500);
    off();
    return { before, during, after, bytes };
  };
  const url = "/@fs/" + file.replace(/\\/g, "/");
  const { bytes, ...motion } = await window.webContents.executeJavaScript(`(${measure})(${JSON.stringify(url)})`);
  const output = path.join(root, "tmp", "file-sync-recording.webm");
  fs.writeFileSync(output, Buffer.from(bytes));
  const analysis = run(["-i", output, "-vf", "crop=16:16:iw*3/4:ih/2,blackdetect=d=0.2",
    "-af", "silencedetect=n=-35dB:d=0.2", "-f", "null", "-"]);
  const times = pattern => [...analysis.matchAll(pattern)].map(match => Number(match[1]));
  const flashes = times(/black_end:([\d.]+)/g), tones = times(/silence_end: ([\d.]+)/g);
  // Ignore partial detector intervals at recorder startup and shutdown.
  const offsets = tones.filter(time => time >= 1.2 && time <= 4.9).map(time => Math.min(...flashes.map(flash => Math.abs(flash - time))));
  if (offsets.length < 3 || flashes.length < 3 || Math.max(...offsets) > 0.15)
    throw Error("Recorded flash/tone timing failed " + JSON.stringify({ flashes, tones, offsets }));
  if (Math.min(...Object.values(motion)) < 12 || motion.during < Math.min(motion.before, motion.after) * 0.75)
    throw Error("File motion stalled during playback " + JSON.stringify(motion));
  return { distinctPicturesPerSecond: motion, flashToneOffsetMs: offsets.map(seconds => Math.round(seconds * 1000)) };
};
