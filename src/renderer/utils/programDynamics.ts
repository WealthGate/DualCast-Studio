import type { ProgramDynamics } from "../../shared/programAudio";

// Leave roughly 1 dB of sample headroom for the encoder. The soft knee
// preserves ordinary levels and rounds peaks after the linked stereo compressor.
const peakCurve = Float32Array.from({ length: 4097 }, (_, index) => {
  const sample = (index - 2048) / 2048;
  const magnitude = Math.abs(sample);
  return Math.sign(sample) * (magnitude <= 0.75 ? magnitude : 0.75 + 0.14 * (1 - Math.exp(-(magnitude - 0.75) / 0.085)));
});

export const createProgramDynamics = (context: AudioContext, input: AudioNode) => {
  const output = context.createGain();
  input.connect(output);
  let mode: ProgramDynamics = "off";
  let applied: ReturnType<typeof createPath> | null = null;

  function createPath(preset: Exclude<ProgramDynamics, "off">) {
    const mastering = preset === "master";
    const tone = context.createBiquadFilter();
    tone.type = "highshelf";
    tone.frequency.value = 4500;
    tone.gain.value = mastering ? 2.6 : 0;
    const lowMid = context.createBiquadFilter();
    lowMid.type = "peaking";
    lowMid.frequency.value = 320;
    lowMid.Q.value = 0.8;
    lowMid.gain.value = mastering ? -2.2 : 0;
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = mastering ? -23 : -24;
    compressor.knee.value = 12;
    compressor.ratio.value = mastering ? 3 : 2.6;
    compressor.attack.value = mastering ? 0.009 : 0.022;
    compressor.release.value = mastering ? 0.17 : 0.24;
    const trim = context.createGain();
    trim.gain.value = mastering ? 0.82 : 0.78;
    const peakControl = context.createWaveShaper();
    peakControl.curve = peakCurve;
    input.connect(lowMid).connect(tone).connect(compressor).connect(trim);
    if (mastering) trim.connect(peakControl).connect(output);
    else trim.connect(output);
    return { stop: () => {
      input.disconnect(lowMid);
      for (const node of [lowMid, tone, compressor, trim, peakControl]) node.disconnect();
    } };
  }

  return {
    output,
    update: (preset: ProgramDynamics = "off") => {
      if (preset === mode) return;
      const previous = applied;
      applied = preset === "off" ? null : createPath(preset);
      if (preset === "off") input.connect(output);
      if (mode === "off") input.disconnect(output);
      previous?.stop();
      mode = preset;
    },
    stop: () => {
      applied?.stop();
      if (mode === "off") input.disconnect(output);
      output.disconnect();
    }
  };
};
