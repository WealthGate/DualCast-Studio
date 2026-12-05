import React from "react";
import { defaultProgramEqualizer, normalizeProgramEqualizer, ProgramEqualizerSettings } from "../../shared/programAudio";
import { useAppStore } from "../store/useAppStore";
import "./programEqualizer.css";

const bands = [
  { key: "lowGainDb", label: "Bass", frequency: "180 Hz" },
  { key: "midGainDb", label: "Mid", frequency: "1 kHz" },
  { key: "highGainDb", label: "Treble", frequency: "6 kHz" }
] as const;

const ProgramEqualizerControls: React.FC = () => {
  const value = useAppStore(state => state.settings.audioEqualizer);
  const updateSettings = useAppStore(state => state.updateSettings);
  const eq = normalizeProgramEqualizer(value);
  const update = (patch: Partial<ProgramEqualizerSettings>) => void updateSettings({ audioEqualizer: { ...eq, ...patch } });
  return (
    <section className="program-equalizer" aria-label="Program audio equalizer">
      <div className="program-equalizer-heading">
        <strong>Program Equalizer</strong>
        <select aria-label="Program equalizer mode" value={eq.enabled ? "on" : "off"}
          onChange={event => update({ enabled: event.target.value === "on" })}>
          <option value="off">EQ bypassed</option><option value="on">EQ on</option>
        </select>
        <button type="button" className="btn btn-outline"
          onClick={() => update({ ...defaultProgramEqualizer, enabled: eq.enabled })}>Reset flat</button>
      </div>
      <div className="program-equalizer-bands">
        {bands.map(band => (
          <label key={band.key}>
            <span>{band.label} <small>{band.frequency}</small></span>
            <select value={eq[band.key]} disabled={!eq.enabled} aria-label={`Program equalizer ${band.label.toLowerCase()}`}
              onChange={event => update({ [band.key]: Number(event.target.value) })}>
              {[...new Set([...Array.from({ length: 49 }, (_, i) => i / 2 - 12), eq[band.key]])].sort((a, b) => a - b).map(db =>
                <option key={db} value={db}>{db > 0 ? "+" : ""}{db} dB</option>)}
            </select>
          </label>
        ))}
      </div>
    </section>
  );
};

export default ProgramEqualizerControls;
