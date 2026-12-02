import { AudioInputPreset } from "../../shared/programAudio";

const fadeSeconds = 0.02;
// Chromium's compressor adds makeup gain. Match preset loudness before the
// operator's fader and leave headroom for the two summed Choir taps.
const presetTrim: Record<AudioInputPreset, number> = { clean: 1, radio: 0.51, vocal: 0.65, choir: 0.68, drums: 0.75, piano: 0.83, strings: 0.84 };
const profiles = {
  radio:   { cutoff: 75, toneHz: 165, toneDb: 2.5, presenceHz: 2650, presenceDb: 3, threshold: -22, ratio: 3.5, attack: 0.004, release: 0.12 },
  vocal:   { cutoff: 85, toneHz: 300, toneDb: -2.5, presenceHz: 3200, presenceDb: 2.5, threshold: -19, ratio: 3, attack: 0.009, release: 0.13 },
  choir:   { cutoff: 70, toneHz: 320, toneDb: -2, presenceHz: 2800, presenceDb: 1.5, threshold: -17, ratio: 2, attack: 0.018, release: 0.20 },
  drums:   { cutoff: 30, toneHz: 245, toneDb: -2.5, presenceHz: 3700, presenceDb: 2, threshold: -16, ratio: 2.5, attack: 0.024, release: 0.085 },
  piano:   { cutoff: 35, toneHz: 230, toneDb: -1.5, presenceHz: 2500, presenceDb: 1, threshold: -14, ratio: 1.6, attack: 0.025, release: 0.16 },
  strings: { cutoff: 50, toneHz: 335, toneDb: -2, presenceHz: 2900, presenceDb: -1.5, threshold: -16, ratio: 1.7, attack: 0.024, release: 0.22 }
};

export const createAudioInputEffect = (context: BaseAudioContext, initialPreset: AudioInputPreset) => {
  const input = context.createGain();
  const output = context.createGain();

  const createPath = (preset: AudioInputPreset, gain: number) => {
    const level = context.createGain();
    level.gain.value = gain * presetTrim[preset];
    level.connect(output);
    const nodes: AudioNode[] = [level];
    const oscillators: OscillatorNode[] = [];
    let first: AudioNode = level;

    if (preset !== "clean") {
      const profile = profiles[preset];
      const highpass = context.createBiquadFilter();
      highpass.type = "highpass";
      highpass.frequency.value = profile.cutoff;
      highpass.Q.value = -3;
      first = highpass;

      const tone = context.createBiquadFilter();
      tone.type = preset === "radio" ? "lowshelf" : "peaking";
      tone.frequency.value = profile.toneHz;
      tone.gain.value = profile.toneDb;
      tone.Q.value = 0.85;
      highpass.connect(tone);

      const presence = context.createBiquadFilter();
      presence.type = "peaking";
      presence.frequency.value = profile.presenceHz;
      presence.gain.value = profile.presenceDb;
      presence.Q.value = 0.85;
      tone.connect(presence);

      const compressor = context.createDynamicsCompressor();
      compressor.threshold.value = profile.threshold;
      compressor.knee.value = 16;
      compressor.ratio.value = profile.ratio;
      compressor.attack.value = profile.attack;
      compressor.release.value = profile.release;
      presence.connect(compressor);
      compressor.connect(level);
      nodes.push(highpass, tone, presence, compressor);

      if (preset === "choir") {
        // Modulated short taps spread vowel harmonics while leaving the direct
        // vocal in the center. No feedback, model, or per-sample JavaScript.
        for (const voice of [
          { delay: 0.019, rate: 0.72, pan: -0.85 },
          { delay: 0.034, rate: 1.03, pan: 0.85 }
        ]) {
          const delay = context.createDelay(0.05);
          delay.delayTime.value = voice.delay;
          const drift = context.createOscillator();
          drift.frequency.value = voice.rate;
          const depth = context.createGain();
          depth.gain.value = 0.0023;
          drift.connect(depth).connect(delay.delayTime);
          drift.start();
          oscillators.push(drift);

          const wet = context.createGain();
          wet.gain.value = 0.15;
          const pan = context.createStereoPanner();
          pan.pan.value = voice.pan;
          compressor.connect(delay).connect(wet).connect(pan).connect(level);
          nodes.push(delay, drift, depth, wet, pan);
        }
      }
    }

    input.connect(first);
    return {
      level,
      stop: () => {
        input.disconnect(first);
        oscillators.forEach(oscillator => oscillator.stop());
        nodes.forEach(node => node.disconnect());
      }
    };
  };

  let preset = initialPreset;
  type Path = ReturnType<typeof createPath> & { cleanup?: ReturnType<typeof setTimeout> };
  const paths = new Map<AudioInputPreset, Path>([[preset, createPath(preset, 1)]]);

  return {
    input,
    output,
    setPreset: (next: AudioInputPreset) => {
      if (next === preset) return;
      const now = context.currentTime;
      const end = now + fadeSeconds;
      const previous = preset;
      const retiring = paths.get(previous)!;
      retiring.level.gain.cancelAndHoldAtTime(now);
      retiring.level.gain.linearRampToValueAtTime(0, end);
      retiring.cleanup = setTimeout(() => {
        retiring.stop();
        paths.delete(previous);
      }, 60);
      const current: Path = paths.get(next) ?? createPath(next, 0);
      clearTimeout(current.cleanup);
      current.level.gain.cancelAndHoldAtTime(now);
      current.level.gain.linearRampToValueAtTime(presetTrim[next], end);
      paths.set(next, current);
      preset = next;
    },
    stop: () => {
      paths.forEach(path => {
        clearTimeout(path.cleanup);
        path.stop();
      });
      paths.clear();
      output.disconnect();
    }
  };
};
