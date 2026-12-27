import { normalizeEffectStrength, type ProgramDynamics } from "../../shared/programAudio";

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
  let applied: ReturnType<typeof createStage>[] = [];

  function createStage(source: AudioNode, preset: "glue" | "master") {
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
    source.connect(lowMid).connect(tone).connect(compressor).connect(trim);
    const nodes: AudioNode[] = [lowMid, tone, compressor, trim];
    let tail: AudioNode = trim;
    if (mastering) {
      const peakControl = context.createWaveShaper();
      peakControl.curve = peakCurve;
      peakControl.oversample = "4x";
      tail = trim.connect(peakControl);
      nodes.push(peakControl);
    }
    const setStrength = (strength: number | undefined) => {
      const amount = normalizeEffectStrength(strength) / 100;
      const now = context.currentTime;
      trim.gain.setTargetAtTime(1 - (mastering ? 0.18 : 0.22) * Math.min(1, amount), now, 0.015);
      tone.gain.setTargetAtTime(mastering ? 2.6 * amount : 0, now, 0.015);
      lowMid.gain.setTargetAtTime(mastering ? -2.2 * amount : 0, now, 0.015);
      compressor.threshold.setTargetAtTime((mastering ? -23 : -24) - (amount - 1) * 7, now, 0.015);
      compressor.ratio.setTargetAtTime(1 + (mastering ? 2 : 1.6) * amount, now, 0.015);
    };
    return { tail, preset, setStrength, stop: () => {
      source.disconnect(lowMid);
      for (const node of nodes) node.disconnect();
    } };
  }

  return {
    output,
    update: (preset: ProgramDynamics = "off", glueStrength?: number, masterStrength?: number) => {
      const useGlue = (preset === "glue" || preset === "both") && normalizeEffectStrength(glueStrength) > 0;
      const useMaster = (preset === "master" || preset === "both") && normalizeEffectStrength(masterStrength) > 0;
      preset = useGlue ? (useMaster ? "both" : "glue") : (useMaster ? "master" : "off");
      if (preset === mode) {
        for (const stage of applied) stage.setStrength(stage.preset === "glue" ? glueStrength : masterStrength);
        return;
      }
      const previous = applied;
      applied = [];
      let tail = input;
      if (preset === "glue" || preset === "both") {
        const glue = createStage(tail, "glue");
        glue.setStrength(glueStrength);
        applied.push(glue);
        tail = glue.tail;
      }
      if (preset === "master" || preset === "both") {
        const master = createStage(tail, "master");
        master.setStrength(masterStrength);
        applied.push(master);
        tail = master.tail;
      }
      tail.connect(output);
      if (mode === "off") input.disconnect(output);
      for (const stage of previous.reverse()) stage.stop();
      mode = preset;
    },
    stop: () => {
      for (const stage of applied.reverse()) stage.stop();
      if (mode === "off") input.disconnect(output);
      output.disconnect();
    }
  };
};
