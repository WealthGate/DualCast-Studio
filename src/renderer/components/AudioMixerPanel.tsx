import React, { useEffect, useRef, useState } from "react";
import { AudioMode, Source } from "../../shared/types";
import {
  AudioInputLine, AudioInputPreset, audioInputMeterId, audioInputPresets, maxAdditionalAudioInputs, maxAudioInputChannels,
  ProgramDynamics, maxEffectStrength, normalizeEffectStrength
} from "../../shared/programAudio";
import { useAudioMeterLevels } from "../audioMeterBus";
import { useAppStore } from "../store/useAppStore";
import ProgramEqualizerControls from "./ProgramEqualizerControls";
import AudioPluginsPanel from "./AudioPluginsPanel";
import Meter from "./AudioMeter";
import StreamAudioCheck from "./StreamAudioCheck";

const supportsAudio = (source: Source) =>
  source.type === "display" ||
  source.type === "window" ||
  source.type === "video" ||
  source.type === "audio";

type MicrophoneDevice = { deviceId: string; label: string };

const Fader: React.FC<{
  label: string; gain: number; onChange: (gain: number) => void; onCommit?: () => void; max?: number; disabled?: boolean;
}> = ({ label, gain, onChange, onCommit, max = 2, disabled }) => (
  <input className="mixer-fader" aria-label={label} aria-valuetext={`${Math.round(gain * 100)} percent`}
    type="range" min={0} max={max} step={0.05} value={gain} disabled={disabled}
    onChange={event => onChange(Number(event.target.value))}
    onPointerUp={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
);

const InputStatus: React.FC<{ id: string; wholeDevice: boolean }> = ({ id, wholeDevice }) => {
  const meters = useAudioMeterLevels();
  if (meters[id]) return null;
  return <span className="mixer-input-status">{wholeDevice ? "Waiting for input" : "Waiting for device channel"}</span>;
};

const presets = Object.entries(audioInputPresets) as [AudioInputPreset, (typeof audioInputPresets)[AudioInputPreset]][];
const inputChannels = Array.from({ length: maxAudioInputChannels }, (_, index) => index + 1);

const EffectSelect = ({ name, value, onChange }: {
  name: string; value: AudioInputPreset; onChange: (preset: AudioInputPreset) => void;
}) => (
  <select className="mixer-scope" aria-label={`${name} effect`} title={audioInputPresets[value].description}
    value={value} onChange={event => onChange(event.target.value as AudioInputPreset)}>
    {presets.map(([key, preset]) => <option key={key} value={key} title={preset.description}>{preset.label}</option>)}
  </select>
);

const EffectStrength = ({ label, value, onChange }: { label: string; value?: number; onChange: (value: number) => void }) => {
  const strength = normalizeEffectStrength(value);
  return <div className="mixer-effect-strength" role="group" aria-label={`${label} effect strength`}>
    <button type="button" className="btn btn-outline" disabled={strength <= 100}
      aria-label={`Decrease ${label} effect strength by 5 percent`} onClick={() => onChange(strength - 5)}>−5%</button>
    <output aria-live="polite">{strength}%</output>
    <button type="button" className="btn btn-outline" disabled={strength >= maxEffectStrength}
      aria-label={`Increase ${label} effect strength by 5 percent`} onClick={() => onChange(strength + 5)}>+5%</button>
  </div>;
};

const InputLineControls: React.FC<{
  line: AudioInputLine;
  meterId: string;
  enabled: boolean;
  devices: MicrophoneDevice[];
  onChange: (update: Partial<AudioInputLine>) => void;
  onRemove?: () => void;
  openSettings?: boolean;
  vertical: boolean;
  onVst: () => void;
}> = ({ line, meterId, enabled, devices, onChange, onRemove, openSettings, vertical, onVst }) => {
  const [draftName, setDraftName] = useState(line.name);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => setDraftName(line.name), [line.name]);
  useEffect(() => {
    if (openSettings) nameInput.current?.focus();
  }, [openSettings]);
  const saveName = (value: string) => {
    const name = value.trim() || line.name;
    setDraftName(name);
    if (name !== line.name) onChange({ name });
  };
  const deviceMissing = line.deviceId && !devices.some(device => device.deviceId === line.deviceId);
  const issue = useAppStore(state => state.audioInputIssues[line.deviceId || "default"]);

  return (
    <article className="mixer-input-line" aria-label={line.name}>
      <div className="mixer-input-heading">
        <strong>{line.name}</strong>
        <output>{Math.round(line.gain * 100)}%</output>
        <button type="button" className={`mixer-mute ${line.muted ? "active" : ""}`}
          aria-label={`Mute ${line.name}`} aria-pressed={line.muted}
          onClick={() => onChange({ muted: !line.muted })}>{line.muted ? "Muted" : "Mute"}</button>
      </div>
      <Meter id={meterId} label={line.name} horizontal={!vertical} />
      <Fader label={`${line.name} volume`} gain={line.gain} onChange={gain => onChange({ gain })} />
      <EffectSelect name={line.name} value={line.preset} onChange={preset => onChange({ preset })} />
      {line.preset !== "clean" && <EffectStrength label={line.name} value={line.effectStrength} onChange={effectStrength => onChange({ effectStrength })} />}
      <button type="button" className="btn btn-outline mixer-insert-button" onClick={onVst} aria-label={`VST for ${line.name}`}>VST</button>
      {enabled && !line.muted && (issue ? <p role="alert">{issue}</p> : <InputStatus id={meterId} wholeDevice={line.channel === null} />)}
      <details className="mixer-input-settings" open={openSettings}>
        <summary>Input settings</summary>
        <div className="mixer-input-fields">
          {onRemove ? <label>
            Name
            <input ref={nameInput} type="text" aria-label={`${line.name} name`} value={draftName} maxLength={64}
              onChange={event => setDraftName(event.target.value)} onBlur={event => saveName(event.currentTarget.value)}
              onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
          </label> : null}
          <label>
            Device
            <select aria-label={`${line.name} device`} value={line.deviceId ?? ""}
              onChange={event => onChange({ deviceId: event.target.value || null, channel: null })}>
              <option value="">System default</option>
              {deviceMissing ? <option value={line.deviceId!}>Disconnected input</option> : null}
              {devices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
            </select>
          </label>
          <label>
            Channel
            <select aria-label={`${line.name} channel`} value={line.channel ?? ""}
              onChange={event => onChange({ channel: Number(event.target.value) || null })}>
              <option value="">Device mix</option>
              {inputChannels.map(channel => <option key={channel} value={channel}>Channel {channel}</option>)}
            </select>
          </label>
          {onRemove ? <button type="button" className="btn btn-outline" aria-label={`Remove ${line.name}`}
            onClick={onRemove}>Remove line</button> : null}
        </div>
      </details>
    </article>
  );
};

const AudioMixerPanel: React.FC = () => {
  const {
    sources,
    programSources,
    settings,
    updateSettings,
    mixSource,
    persistStudioState,
    isProgramAudioMonitoring,
    programAudioMonitorGain,
    setProgramAudioMonitoring,
    setProgramAudioMonitorGain
  } = useAppStore();
  const [microphones, setMicrophones] = useState<MicrophoneDevice[]>([]);
  const [newLineId, setNewLineId] = useState<string>();
  const [settingsError, setSettingsError] = useState("");
  const activeInserts = useAppStore(state => state.programPlugin?.inserts);
  const vstSection = useRef<HTMLDivElement>(null);
  const [vstTarget, setVstTarget] = useState("master");
  const [vertical, setVertical] = useState(() => localStorage.getItem("openchurch:mixer-layout") === "vertical");
  const audioSources = Object.values(sources).filter(supportsAudio).map(source => {
    const live = programSources[`program:${source.id}`];
    return live ? { ...source, volume: live.volume, audioEnabled: live.audioEnabled, audioScope: live.audioScope,
      audioPreset: live.audioPreset, audioEffectStrength: live.audioEffectStrength } : source;
  });
  const microphoneEnabled = settings.audioMode === "microphone" || settings.audioMode === "both";
  const lines = settings.audioInputLines ?? [];
  const vstTargets = [
    { id: "master", name: "Program Master" },
    { id: "microphone", name: "Primary microphone" },
    ...lines.map(line => ({ id: audioInputMeterId(line.id), name: line.name })),
    ...audioSources.map(source => ({ id: source.id, name: source.name }))
  ];
  for (const id of Object.keys(activeInserts ?? {})) {
    if (!vstTargets.some(target => target.id === id)) vstTargets.push({ id, name: "Removed channel" });
  }
  const openVst = (target: string) => {
    setVstTarget(target);
    vstSection.current?.scrollIntoView({ block: "start" });
    vstSection.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    let revision = 0;
    const refresh = async () => {
      const request = ++revision;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (request !== revision) return;
        setMicrophones(
          devices
            .filter((device) => device.kind === "audioinput" && device.deviceId && device.deviceId !== "default")
            .map((device, index) => ({
              deviceId: device.deviceId,
              label: device.label || `Audio input ${index + 1}`
            }))
        );
      } catch {
        if (request === revision) setMicrophones([]);
      }
    };
    void refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => {
      revision += 1;
      navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
    };
  }, [microphoneEnabled]);

  const saveSettings: typeof updateSettings = async patch => {
    setSettingsError("");
    try { await updateSettings(patch); }
    catch { setSettingsError("Could not save the mixer change. Try again."); }
  };
  const editLine = (id: string, update: Partial<AudioInputLine>) => {
    const current = useAppStore.getState().settings.audioInputLines ?? [];
    void saveSettings({ audioInputLines: current.map(line => line.id === id ? { ...line, ...update } : line) });
  };
  const addLine = () => {
    const currentSettings = useAppStore.getState().settings;
    const current = currentSettings.audioInputLines ?? [];
    if (current.length >= maxAdditionalAudioInputs) return;
    const usedDevices = new Set([currentSettings.microphoneDeviceId, ...current.map(line => line.deviceId)]);
    const deviceId = microphones.find(device => !usedDevices.has(device.deviceId))?.deviceId ?? null;
    const id = crypto.randomUUID();
    let number = 2;
    while (current.some(line => line.name === `Input ${number}`)) number += 1;
    const line: AudioInputLine = { id, name: `Input ${number}`, deviceId, channel: null, gain: 1, muted: true, preset: "clean" };
    setNewLineId(id);
    void saveSettings({ audioInputLines: [...current, line] });
  };

  const saveMix = () => {
    persistStudioState().catch(() => setSettingsError("The live mix changed, but it could not be saved. Try the mixer change again."));
  };
  const persistSourceUpdate = (sourceId: string, update: Parameters<typeof mixSource>[1]) => {
    mixSource(sourceId, update);
    saveMix();
  };
  const glue = settings.audioDynamics === "glue" || settings.audioDynamics === "both";
  const master = settings.audioDynamics === "master" || settings.audioDynamics === "both";
  return (
    <section className={`compact-dock-panel audio-mixer-panel ${vertical ? "mixer-vertical" : "mixer-horizontal"}`}>
      <div className="mixer-strip-toolbar">
        <button type="button" className="btn btn-outline" aria-label="Vertical mixer layout" aria-pressed={vertical} onClick={() => {
          localStorage.setItem("openchurch:mixer-layout", vertical ? "horizontal" : "vertical");
          setVertical(!vertical);
        }}>{vertical ? "Vertical" : "Horizontal"}</button>
        <button type="button" className="btn btn-outline" onClick={addLine}
          disabled={lines.length >= maxAdditionalAudioInputs}>Add input line</button>
      </div>
      {settingsError && <p role="alert" className="mixer-input-status">{settingsError}</p>}
      <div className="mixer-strips" aria-label="Mixer channels">
        <div className="mixer-master">
          <div className="mixer-master-heading">
            <strong>Program Master</strong>
            <output>{Math.round(settings.masterAudioGain * 100)}%</output>
          </div>
          <Meter id="master" label="Program master" horizontal={!vertical} />
          <Fader label="Master Program audio" gain={settings.masterAudioGain}
            onChange={masterAudioGain => { void saveSettings({ masterAudioGain }); }} />
          <div className="mixer-master-effects" role="group" aria-label="Program dynamics">
            <select className="mixer-scope" aria-label="Program mastering effect" value={settings.audioDynamics ?? "off"}
              onChange={event => void saveSettings({ audioDynamics: event.target.value as ProgramDynamics })}>
              <option value="off">Dynamics off</option>
              <option value="glue">Glue</option>
              <option value="master">Master</option>
              <option value="both">Glue + Master</option>
            </select>
            <button type="button" className="btn btn-outline mixer-vst-jump" onClick={() => openVst("master")}>Master VST</button>
            {glue && <EffectStrength label="Glue" value={settings.glueStrength} onChange={glueStrength => void saveSettings({ glueStrength })} />}
            {master && <EffectStrength label="Master" value={settings.masterStrength} onChange={masterStrength => void saveSettings({ masterStrength })} />}
          </div>
        </div>
        <section className="mixer-inputs" aria-label="Audio input lines">
          <InputLineControls meterId="microphone" devices={microphones} enabled={microphoneEnabled} vertical={vertical} onVst={() => openVst("microphone")}
            line={{ id: "microphone", name: "Primary microphone", deviceId: settings.microphoneDeviceId === "default" ? null : settings.microphoneDeviceId,
              channel: settings.microphoneChannel ?? null, gain: settings.microphoneGain,
              muted: settings.microphoneMuted ?? false, preset: settings.microphonePreset ?? "clean", effectStrength: settings.microphoneEffectStrength }}
            onChange={patch => { void saveSettings({
              ...(patch.deviceId !== undefined ? { microphoneDeviceId: patch.deviceId } : {}),
              ...(patch.channel !== undefined ? { microphoneChannel: patch.channel } : {}),
              ...(patch.gain !== undefined ? { microphoneGain: patch.gain } : {}),
              ...(patch.muted !== undefined ? { microphoneMuted: patch.muted } : {}),
              ...(patch.preset !== undefined ? { microphonePreset: patch.preset } : {}),
              ...(patch.effectStrength !== undefined ? { microphoneEffectStrength: patch.effectStrength } : {})
            }); }}
          />
          {lines.map(line => <InputLineControls key={line.id} line={line} meterId={audioInputMeterId(line.id)}
            enabled={microphoneEnabled} devices={microphones} vertical={vertical} onVst={() => openVst(audioInputMeterId(line.id))} openSettings={newLineId === line.id || undefined}
            onChange={patch => editLine(line.id, patch)} onRemove={() => {
              const current = useAppStore.getState().settings.audioInputLines ?? [];
              void saveSettings({ audioInputLines: current.filter(input => input.id !== line.id) });
            }} />)}
        </section>
        {audioSources.length > 0 ? <div className="mixer-channels" aria-label="Scene audio sources">
          {audioSources.map((source) => (
            <div key={source.id} className={`mixer-channel ${source.audioEnabled ? "active" : "muted"}`}>
              <div className="mixer-channel-name" title={source.name}>{source.name}</div>
              <Meter id={source.id} label={source.name} horizontal={!vertical} />
              <Fader label={`${source.name} volume`} gain={source.volume ?? 1}
                onChange={volume => mixSource(source.id, { volume })}
                onCommit={saveMix} />
              <span className="mixer-value">{Math.round((source.volume ?? 1) * 100)}%</span>
              <EffectSelect name={source.name} value={source.audioPreset ?? "clean"}
                onChange={audioPreset => persistSourceUpdate(source.id, { audioPreset })} />
              {source.audioPreset && source.audioPreset !== "clean" && <EffectStrength label={source.name} value={source.audioEffectStrength}
                onChange={audioEffectStrength => persistSourceUpdate(source.id, { audioEffectStrength })} />}
              <button type="button" className="btn btn-outline mixer-insert-button" onClick={() => openVst(source.id)} aria-label={`VST for ${source.name}`}>VST</button>
              <select
                className="mixer-scope"
                aria-label={`${source.name} routing`}
                value={source.audioScope ?? "scene"}
                onChange={(event) => persistSourceUpdate(source.id, { audioScope: event.target.value as "scene" | "persistent" })}
              >
                <option value="scene">This scene</option>
                <option value="persistent">All scenes</option>
              </select>
              <button
                className={`mixer-mute ${source.audioEnabled ? "" : "active"}`}
                onClick={() => persistSourceUpdate(source.id, { audioEnabled: !source.audioEnabled })}
              >
                {source.audioEnabled ? "Mute" : "Unmute"}
              </button>
            </div>
          ))}
        </div> : null}
      </div>
      <div className="mixer-routing">
        <StreamAudioCheck />
        <label>Program audio
          <select value={settings.audioMode} onChange={event => void saveSettings({ audioMode: event.target.value as AudioMode })}>
            <option value="system">Scene audio sources</option>
            <option value="microphone">Microphones &amp; instruments</option>
            <option value="both">Scene audio + microphones &amp; instruments</option>
            <option value="none">Mute all</option>
          </select>
        </label>
        <label title="Increase this when the picture arrives after the audio">Program audio delay
          <select value={settings.audioSyncMs ?? 0} onChange={event => void saveSettings({ audioSyncMs: Number(event.target.value) })}>
            {Array.from({ length: 51 }, (_, index) => index * 5).map(ms => <option key={ms} value={ms}>{ms} ms</option>)}
          </select>
        </label>
      </div>
      <ProgramEqualizerControls />
      <div className="mixer-output-mode">
        <span>Program output</span>
        <button type="button" className="btn btn-outline"
          aria-label={`Program output: ${settings.audioChannelMode === "mono" ? "Mono" : "Stereo"}. Toggle mono and stereo`}
          aria-pressed={settings.audioChannelMode === "mono"}
          onClick={() => saveSettings({ audioChannelMode: settings.audioChannelMode === "mono" ? "stereo" : "mono" })}>
          {settings.audioChannelMode === "mono" ? "Mono" : "Stereo"}
        </button>
      </div>
      <div className="mixer-monitor">
        <button type="button" className={`monitor-toggle ${isProgramAudioMonitoring ? "active" : ""}`}
          aria-pressed={isProgramAudioMonitoring} onClick={() => setProgramAudioMonitoring(!isProgramAudioMonitoring)}>
          {isProgramAudioMonitoring ? "Stop Listening" : "Listen to Program"}
        </button>
        <label>
          Monitor volume
          <Fader label="Local Program monitor volume" gain={programAudioMonitorGain} max={1}
            disabled={!isProgramAudioMonitoring} onChange={setProgramAudioMonitorGain} />
          <span>{Math.round(programAudioMonitorGain * 100)}%</span>
        </label>
      </div>
      <div ref={vstSection} tabIndex={-1} aria-label="VST effects"><AudioPluginsPanel
        target={vstTargets.some(item => item.id === vstTarget) ? vstTarget : "master"} targets={vstTargets} onTargetChange={setVstTarget} /></div>
    </section>
  );
};

export default AudioMixerPanel;
