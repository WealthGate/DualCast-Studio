import React, { useEffect, useId, useRef, useState } from "react";
import { AudioMode, Source } from "../../shared/types";
import {
  AudioInputLine, AudioInputPreset, audioInputMeterId, audioInputPresets, maxAdditionalAudioInputs, maxAudioInputChannels,
  ProgramDynamics, maxEffectStrength, normalizeEffectStrength
} from "../../shared/programAudio";
import { useAudioMeterLevels } from "../audioMeterBus";
import { useAppStore } from "../store/useAppStore";
import ProgramEqualizerControls from "./ProgramEqualizerControls";
import AudioPluginsPanel from "./AudioPluginsPanel";
import { asioInput, parseAsioInput, type AsioDevice } from "../../shared/asio";
import { usePcPlayback, startPcPlayback, stopPcPlayback, routeHouse, setHouseGain, playbackOutputs } from "../utils/pcPlayback";
import { MixerLayout, MixerStrip, ResetStrips } from "./MixerStrip";
import Meter from "./AudioMeter";
import StreamAudioCheck from "./StreamAudioCheck";
import StudioSlider from "./StudioSlider";

const PcPlayback = ({openOnMount=false}:{openOnMount?:boolean}) => {
  const pc = usePcPlayback();
  const monitoring = useAppStore(s => s.isProgramAudioMonitoring);
  const muted = useAppStore(s => s.settings.audioMode === "none");
  const [original, setOriginal] = useState("System default playback device");
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (!pc.stream) return;
    let active = true;
    const refresh = () => void playbackOutputs().then(list => {
      if (active) { setOutputs(list.outputs); setOriginal(list.original); }
    }).catch(() => { if (active) setOutputs([]); });
    refresh();
    navigator.mediaDevices.addEventListener("devicechange", refresh);
    return () => { active = false; navigator.mediaDevices.removeEventListener("devicechange", refresh); };
  }, [pc.stream]);
  return <MixerMenu title={pc.stream ? "PC audio • On" : "PC audio"} label="PC playback audio" openOnMount={openOnMount}>
    <p>Capture all sound on the default PC output, including notifications. Turn off Program monitoring first to prevent feedback.</p>
    <button disabled={monitoring && !pc.stream && !pc.starting} onClick={() => pc.stream || pc.starting ? stopPcPlayback() : void startPcPlayback()}>
      {pc.starting ? "Cancel capture" : pc.stream ? "Stop PC audio" : "Start PC audio"}
    </button>
    {pc.error && <p role="alert">{pc.error}</p>}
    {pc.stream && <>
      <p>Now capturing <strong>{original}</strong></p>
      <label>Online audience · Program &amp; recording
        <select value={pc.online ? "on" : "off"} onChange={e => usePcPlayback.setState({online:e.target.value === "on"})}>
          <option value="off">Off</option><option value="on">Send to Program</option>
        </select>
      </label>
      <small>{muted ? "Program is muted." : "When on, replaces duplicate screen and window sound."}</small>
      <label>Program level · {Math.round(pc.gain*100)}%
        <input type="range" min="0" max="2" step="0.01" value={pc.gain} onChange={e => usePcPlayback.setState({gain:Number(e.target.value)})}/>
      </label>

      <label>In-house audience · extra output
        <select value={pc.house} onChange={e => void routeHouse(e.target.value)}>
          <option value="">Original PC output only</option>
          {outputs.map((d,i) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Speaker " + (i+1)}</option>)}
        </select>
      </label>
      <small>{outputs.length ? "Original playback continues. Only separate outputs are listed to prevent echo."
        : "No separate output detected. Connect speakers, HDMI or a USB interface and enable it in your system sound settings."}</small>
      <label>House level · {Math.round(pc.houseGain*100)}%
        <input type="range" disabled={!pc.house} min="0" max="1" step="0.01" value={pc.houseGain} onChange={e => setHouseGain(Number(e.target.value))}/>
      </label>
    </>}
  </MixerMenu>;
};

const supportsAudio = (source: Source) =>
  source.type === "display" ||
  source.type === "window" ||
  source.type === "video" ||
  source.type === "audio";

type MicrophoneDevice = { deviceId: string; label: string; asio?: AsioDevice };

const Fader: React.FC<{
  label: string; gain: number; onChange: (gain: number) => void; onCommit?: () => void; max?: number; disabled?: boolean;
}> = ({ label, gain, onChange, onCommit, max = 2, disabled }) => (
  <input className="mixer-fader" aria-label={label} aria-valuetext={gainDb(gain)}
    type="range" min={0} max={max} step={0.05} value={gain} disabled={disabled}
    onChange={event => onChange(Number(event.target.value))}
    onPointerUp={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
);

const gainDb = (gain: number) => gain === 0 ? "−∞ dB" : `${gain > 1 ? "+" : ""}${(20 * Math.log10(gain)).toFixed(1)} dB`;

const MixerMenu = ({ title, label, children, buttonRef, openOnMount }: {
  title: string; label: string; children: React.ReactNode; buttonRef?: React.RefObject<HTMLButtonElement>; openOnMount?: boolean;
}) => {
  const id = useId();
  const localButton = useRef<HTMLButtonElement>(null);
  const trigger = buttonRef ?? localButton;
  useEffect(() => {
    if (openOnMount && !document.getElementById(id)?.matches(":popover-open")) trigger.current?.click();
  }, [id, openOnMount, trigger]);
  return <>
    <button type="button" className="mixer-menu-button" aria-label={label} title={label} {...{ popovertarget: id }} ref={trigger}>
      <span>{title}</span><span aria-hidden="true">▾</span>
    </button>
    <div id={id} {...{ popover: "auto" }} className="mixer-menu" role="group" aria-label={label}>
      <strong className="mixer-menu-title">{label}</strong>
      {children}
    </div>
  </>;
};

const StripLevels = ({ id, name, gain, vertical, onChange, onCommit }: {
  id: string; name: string; gain: number; vertical: boolean; onChange: (gain: number) => void; onCommit?: () => void;
}) => <>
  <output className="mixer-db" title="Fader gain">{gainDb(gain)}</output>
  <div className="mixer-levels">
    {id === "master"
      ? <StudioSlider min={0} max={2} step={0.05} value={gain} vertical={vertical} aria-label="Master Program audio"
          aria-valuetext={gainDb(gain)} onChange={event => onChange(Number(event.target.value))} />
      : <Fader label={`${name} volume`} gain={gain} onChange={onChange} onCommit={onCommit} />}
    <Meter id={id} label={name} horizontal={!vertical} />
    {vertical && <span className="mixer-db-scale" aria-hidden="true">{[0, -12, -24, -36, -48, -60].map(db => <span key={db}>{db}</span>)}</span>}
  </div>
</>;

const InputStatus: React.FC<{ id: string; wholeDevice: boolean }> = ({ id, wholeDevice }) => {
  const meters = useAudioMeterLevels();
  if (meters[id]) return null;
  const message = wholeDevice ? "Waiting for input" : "Waiting for device channel";
  return <span className="mixer-input-status" aria-label={message} title={message}>Waiting</span>;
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
  return <label>{label} strength
    <select aria-label={`${label} effect strength`} value={strength} onChange={event => onChange(Number(event.target.value))}>
      <option value={0}>0% (Off)</option>
      {Array.from({ length: maxEffectStrength / 5 }, (_, i) => (i + 1) * 5).map(n => <option key={n} value={n}>{n}%</option>)}
    </select>
  </label>;
};

const InputLineControls: React.FC<{
  line: AudioInputLine;
  meterId: string;
  enabled: boolean;
  sharedDriver?: string | null;
  devices: MicrophoneDevice[];
  onChange: (update: Partial<AudioInputLine>) => void;
  onRemove?: () => void;
  openSettings?: boolean;
  vertical: boolean;
  onVst: () => void;
}> = ({ line, meterId, enabled, devices, sharedDriver, onChange, onRemove, openSettings, vertical, onVst }) => {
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
  const asio = parseAsioInput(line.deviceId);
  const selected = asio ? asioInput(asio.name, 1) : line.deviceId;
  const hardware = devices.find(device => device.deviceId === selected)?.asio;
  const deviceMissing = selected && !devices.some(device => device.deviceId === selected);
  const issue = useAppStore(state => state.audioInputIssues[line.deviceId || "default"]);

  return (
    <MixerStrip id={meterId} name={line.name}>
    <article className="mixer-input-line" aria-label={line.name}>
      <MixerMenu title={line.name} label={`${line.name} settings`} openOnMount={openSettings}>
        <div className="mixer-input-fields">
          {onRemove ? <label>
            Name
            <input ref={nameInput} type="text" aria-label={`${line.name} name`} value={draftName} maxLength={64}
              onChange={event => setDraftName(event.target.value)} onBlur={event => saveName(event.currentTarget.value)}
              onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
          </label> : null}
          {!sharedDriver && <label>
            Device
            <select aria-label={`${line.name} device`} value={selected ?? ""}
              onChange={event => onChange({ deviceId: event.target.value || null, channel: null })}>
              <option value="">System default</option>
              {deviceMissing ? <option value={selected!}>{asio ? "ASIO · " + asio.name : "Disconnected input"}</option> : null}
              {devices.filter(device => !device.asio || device.deviceId === selected).map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
            </select>
          </label>}
          {!sharedDriver && /^velora:b[123]$/.test(selected || "") && <small role="note">In Velora, start audio and choose Mixer → Sharing → Share B{selected?.slice(-1)}. In Velora 0.7, use Routing → Sharing. Use stereo and mute duplicate microphone or desktop sources.</small>}
          <label>
            Channel
            {asio ? <select aria-label={`${line.name} channel`} value={asio.channel}
              onChange={event => onChange({ deviceId: asioInput(asio.name, Number(event.target.value)), channel: null })}>
              {(!hardware || asio.channel > hardware.inputs.length) && <option value={asio.channel}>Input {asio.channel}</option>}
              {hardware?.inputs.map((name, index) => <option key={index} value={index + 1}>Input {index + 1} · {name}</option>)}
            </select> : <select aria-label={`${line.name} channel`} value={line.channel ?? ""}
              onChange={event => onChange({ channel: Number(event.target.value) || null })}>
              <option value="">Device mix</option>
              {inputChannels.map(channel => <option key={channel} value={channel}>Channel {channel}</option>)}
            </select>}
          </label>
          <label>Effect<EffectSelect name={line.name} value={line.preset} onChange={preset => onChange({ preset })} /></label>
          {line.preset !== "clean" && <EffectStrength label={line.name} value={line.effectStrength} onChange={effectStrength => onChange({ effectStrength })} />}
          <button type="button" className="btn btn-outline" onClick={onVst}>VST effects</button>
          {onRemove ? <button type="button" className="btn btn-outline" aria-label={`Remove ${line.name}`}
            onClick={onRemove}>Remove line</button> : null}
        </div>
      </MixerMenu>
      <StripLevels id={meterId} name={line.name} gain={line.gain} vertical={vertical} onChange={gain => onChange({ gain })} />
      <button type="button" className="mixer-mute" aria-label={`Mute ${line.name}`} aria-pressed={line.muted}
        onClick={() => onChange({ muted: !line.muted })}>{line.muted ? "Muted" : "Mute"}</button>
      {enabled && !line.muted && (issue ? <span className="mixer-input-status" role="alert" title={issue}>{issue}</span> : <InputStatus id={meterId} wholeDevice={line.channel === null} />)}
    </article></MixerStrip>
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
  const [asioDevices, setAsioDevices] = useState<MicrophoneDevice[]>([]);
  const [asioStatus, setAsioStatus] = useState("");
  const [scanning, setScanning] = useState(false);
  const scanAsio = async () => {
    if (!window.dualcast.asio || scanning) return;
    setScanning(true);
    try {
      const drivers = await window.dualcast.asio.list();
      setAsioDevices(drivers.map(asio => ({ deviceId: asioInput(asio.name, 1), asio,
        label: `ASIO · ${asio.name} (${asio.inputs.length} in / ${asio.outputs} out)` })));
      setAsioStatus(drivers.length ? "Choose the shared interface under ASIO, then assign each line its input channel."
        : "No available ASIO inputs. Connect the interface, install its 64-bit ASIO driver and scan again.");
    } catch { setAsioStatus("Could not scan ASIO drivers. Open the mixer in the main studio window and try again."); }
    finally { setScanning(false); }
  };
  const [microphones, setMicrophones] = useState<MicrophoneDevice[]>([]);
  const [newLineId, setNewLineId] = useState<string>();
  const deletion = useRef<HTMLDialogElement>(null);
  const [deleteId, setDeleteId] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const affected = useAppStore(state => state.scenes).filter(scene => scene.sourceIds.includes(deleteId));
  const [settingsError, setSettingsError] = useState("");
  const activeInserts = useAppStore(state => state.programPlugin?.inserts);
  const vstButton = useRef<HTMLButtonElement>(null);
  const [vstTarget, setVstTarget] = useState("master");
  const [vertical, setVertical] = useState(() => localStorage.getItem("openchurch:mixer-layout") !== "horizontal");
  const eligible = Object.values(sources).filter(supportsAudio);
  const audioSources = eligible.filter(source => !source.removedFromMixer).map(source => {
    const live = programSources[`program:${source.id}`];
    return live ? { ...source, volume: live.volume, audioEnabled: live.audioEnabled, audioScope: live.audioScope,
      audioPreset: live.audioPreset, audioEffectStrength: live.audioEffectStrength } : source;
  });
  const pcActive = usePcPlayback(s => !!s.stream || s.starting);
  const playback = usePcPlayback();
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
    vstButton.current?.click();
    vstButton.current?.parentElement?.querySelector<HTMLSelectElement>('[aria-label="VST channel"]')?.focus();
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
    try { await updateSettings(patch, "mixer"); }
    catch { setSettingsError("Could not save the mixer change. Try again."); }
  };
  const activeDriver = settings.asioDriver;
  useEffect(() => {
    if (!activeDriver || !window.dualcast.asio) return;
    let cancelled = false;
    // The active driver publishes its channel catalog after it starts capture.
    const timer = setTimeout(() => void window.dualcast.asio!.list(activeDriver).then(devices => {
      const asio = devices[0];
      if (!cancelled && asio) setAsioDevices(old => [...old.filter(d => d.asio?.name !== asio.name),
        { deviceId: asioInput(asio.name, 1), asio, label: `ASIO · ${asio.name} (${asio.inputs.length} in / ${asio.outputs} out)` }]);
    }).catch(() => {}), 1200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [activeDriver]);
  const hardware = asioDevices.find(device => device.asio?.name === activeDriver)?.asio;
  const individualRoutes = useRef(new Map<string, Pick<AudioInputLine, "deviceId" | "channel">>());
  const chooseDriver = (name: string) => {
    const state = useAppStore.getState().settings;
    const current = state.audioInputLines ?? [];
    const saved = individualRoutes.current;
    if (!name) {
      const main = saved.get("primary");
      // Mapping all strips to the default microphone multiplies its signal
      // and can clip Program. Never open an unassigned extra line unmuted.
      const lines = current.map(line => {
        const prior = saved.get(line.id);
        return prior ? { ...line, ...prior } : { ...line, deviceId:null, channel:null, muted:true };
      });
      if (current.some(line => !saved.has(line.id))) setAsioStatus("Unassigned inputs were muted. Select their devices before unmuting.");
      else setAsioStatus("Individual device assignments restored.");
      void saveSettings({ asioDriver:null, asioSampleRate:0, microphoneDeviceId:main?.deviceId ?? null,
        microphoneChannel:main?.channel ?? null, audioInputLines:lines });
      return;
    }
    if (!state.asioDriver) {
      saved.clear();
      if (!parseAsioInput(state.microphoneDeviceId)) saved.set("primary", {deviceId:state.microphoneDeviceId,channel:state.microphoneChannel ?? null});
      for (const line of current) if (!parseAsioInput(line.deviceId)) saved.set(line.id, {deviceId:line.deviceId,channel:line.channel});
    }
    setAsioStatus("");
    const count = asioDevices.find(device => device.asio?.name === name)?.asio?.inputs.length ?? 0;
    const route = (id: string | null, channel: number | null | undefined, index: number) => {
      const previous = parseAsioInput(id)?.channel ?? channel;
      return asioInput(name, previous && previous <= count ? previous : index + 1);
    };
    void saveSettings({ asioDriver: name || null, asioSampleRate: 0, microphoneDeviceId: route(state.microphoneDeviceId, state.microphoneChannel, 0),
      microphoneChannel: null, audioInputLines: current.map((line, index) => ({
        ...line, deviceId: route(line.deviceId, line.channel, index + 1), channel: null
      })) });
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
    let channel = 1;
    while (activeDriver && usedDevices.has(asioInput(activeDriver, channel))) channel++;
    const deviceId = activeDriver ? asioInput(activeDriver, channel) : microphones.find(device => !usedDevices.has(device.deviceId))?.deviceId ?? null;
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
      <MixerLayout vertical={vertical} ids={["master","microphone", ...(playback.stream ? ["pc-playback"] : []), ...lines.map(line => audioInputMeterId(line.id)), ...audioSources.map(source => "source:"+source.id)]}>
      <div className="mixer-strip-toolbar">
        <MixerMenu title="Mixer" label="Mixer settings">
          <div className="mixer-routing">
            {eligible.filter(source => source.removedFromMixer).map(source =>
              <div key={source.id} className="removed-strip">
                <button onClick={() => persistSourceUpdate(source.id, { removedFromMixer:false, audioEnabled:false })}>
                  Restore {source.name} (muted)
                </button>
                <button className="delete-strip" aria-label={"Delete " + source.name + " permanently"} onClick={event => {
                  event.currentTarget.closest<HTMLElement>(".mixer-menu")?.hidePopover();
                  setDeleteId(source.id);
                  setDeleteError("");
                  deletion.current?.showModal();
                }}>Delete</button>
              </div>)}
            <small>Drag the top grip to move a channel. Drag its bottom edge to resize, or double-click it to fill the panel.</small>
            <ResetStrips />
            <label>Layout
              <select aria-label="Mixer layout" value={vertical ? "vertical" : "horizontal"} onChange={event => {
                setVertical(event.target.value === "vertical");
                localStorage.setItem("openchurch:mixer-layout", event.target.value);
              }}>
                <option value="vertical">Compact vertical</option><option value="horizontal">Horizontal</option>
              </select>
            </label>
            <label>Program audio
              <select aria-label="Program audio sources" value={settings.audioMode} onChange={event => void saveSettings({ audioMode: event.target.value as AudioMode })}>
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
            <label>Program output
              <select value={settings.audioChannelMode ?? "stereo"} onChange={event => void saveSettings({ audioChannelMode: event.target.value as "mono" | "stereo" })}>
                <option value="stereo">Stereo</option><option value="mono">Mono</option>
              </select>
            </label>
            <label>Local monitoring
              <select disabled={pcActive} title={pcActive ? "Stop PC audio before monitoring Program" : undefined} value={isProgramAudioMonitoring ? "on" : "off"} onChange={event => setProgramAudioMonitoring(event.target.value === "on")}>
                <option value="off">Off</option><option value="on">Listen to Program</option>
              </select>
            </label>
            <label>Monitor volume
              <select value={programAudioMonitorGain} disabled={!isProgramAudioMonitoring} onChange={event => setProgramAudioMonitorGain(Number(event.target.value))}>
                {[...new Set([...Array.from({ length: 21 }, (_, i) => i / 20), programAudioMonitorGain])].sort((a, b) => a - b).map(gain =>
                  <option key={gain} value={gain}>{Math.round(gain * 100)}%</option>)}
              </select>
            </label>
            <StreamAudioCheck />
          </div>
        </MixerMenu>
        {!playback.stream && <PcPlayback />}
        <MixerMenu title="VST" label="VST effects" buttonRef={vstButton}>
          <AudioPluginsPanel
            target={vstTargets.some(item => item.id === vstTarget) ? vstTarget : "master"} targets={vstTargets} onTargetChange={setVstTarget} />
        </MixerMenu>
        {window.dualcast?.asio && <MixerMenu title="ASIO" label="ASIO device and settings">
          <p className="field-help">Choose one interface for all mixer inputs. Assign each microphone or instrument its channel in the mixer.</p>
          <button type="button" disabled={scanning} onClick={scanAsio}>{scanning ? "Scanning…" : "Find ASIO devices"}</button>
          <label>Input device for all lines
            <select value={activeDriver ?? ""} onChange={e => chooseDriver(e.target.value)}>
              <option value="">Individual input devices</option>
              {activeDriver && !hardware && <option value={activeDriver}>{activeDriver}</option>}
              {asioDevices.map(device => <option key={device.deviceId} value={device.asio!.name}>{device.label}</option>)}
            </select>
          </label>
          {activeDriver && <>
            <label>Audio safety buffer
              <select value={settings.asioBufferMs ?? 100} onChange={e => void saveSettings({ asioBufferMs: Number(e.target.value) })}>
                <option value={60}>60 ms</option><option value={100}>100 ms</option><option value={160}>160 ms</option>
              </select>
            </label>
            <label>Capture sample rate
              <select value={settings.asioSampleRate ?? 0} onChange={e => void saveSettings({ asioSampleRate: Number(e.target.value) })}>
                <option value={0}>Automatic</option>
                {[...new Set([...(hardware?.rates ?? []), ...(settings.asioSampleRate ? [settings.asioSampleRate] : [])])].map(rate => <option key={rate} value={rate}>{rate} Hz</option>)}
              </select>
            </label>
            <button type="button" onClick={() => void window.dualcast.asio!.panel(activeDriver).catch(() => setAsioStatus("Could not open the driver control panel."))}>Open driver control panel</button>
            <p className="field-help">A larger safety buffer adds delay and tolerates longer interruptions. Changing the sample rate or driver settings can briefly interrupt capture.</p>
          </>}
        </MixerMenu>}
        <button type="button" className="btn btn-outline" onClick={addLine}
          disabled={lines.length >= maxAdditionalAudioInputs}>Add input line</button>
      </div>
      {asioStatus && <p role="status" className="field-help">{asioStatus}</p>}
      {settingsError && <p role="alert" className="mixer-input-status">{settingsError}</p>}
      <div className="mixer-strips" aria-label="Mixer channels">
        <MixerStrip id="master" name="Program Master"><div className="mixer-master">
          <MixerMenu title="Program Master" label="Program Master settings">
            <label>Dynamics
              <select className="mixer-scope" aria-label="Program mastering effect" value={settings.audioDynamics ?? "off"}
                onChange={event => void saveSettings({ audioDynamics: event.target.value as ProgramDynamics })}>
                <option value="off">Dynamics off</option>
                <option value="glue">Glue</option>
                <option value="master">Master</option>
                <option value="both">Glue + Master</option>
              </select>
            </label>
            <button type="button" className="btn btn-outline mixer-vst-jump" onClick={() => openVst("master")}>Master VST</button>
            {glue && <EffectStrength label="Glue" value={settings.glueStrength} onChange={glueStrength => void saveSettings({ glueStrength })} />}
            {master && <EffectStrength label="Master" value={settings.masterStrength} onChange={masterStrength => void saveSettings({ masterStrength })} />}
            <ProgramEqualizerControls />
          </MixerMenu>
          <StripLevels id="master" name="Program master" gain={settings.masterAudioGain} vertical={vertical}
            onChange={masterAudioGain => { void saveSettings({ masterAudioGain }); }} />
        </div></MixerStrip>
        <section className="mixer-inputs" aria-label="Audio input lines">
          <InputLineControls meterId="microphone" sharedDriver={activeDriver} devices={[...microphones, ...[1,2,3].map(n=>({deviceId:"velora:b"+n,label:"Velora Audio Studio · B"+n})), ...asioDevices]} enabled={microphoneEnabled} vertical={vertical} onVst={() => openVst("microphone")}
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
          {playback.stream && <MixerStrip id="pc-playback" name="PC playback">
            <article className="mixer-input-line" aria-label="PC playback">
              <PcPlayback openOnMount />
              <StripLevels id="pc-playback" name="PC playback" gain={playback.gain} vertical={vertical}
                onChange={gain => usePcPlayback.setState({gain})} />
              <button className="mixer-mute" aria-pressed={!playback.online}
                onClick={() => usePcPlayback.setState({online:!playback.online})}>
                {playback.online ? "Mute send" : "Send live"}
              </button>
            </article>
          </MixerStrip>}
          {lines.map(line => <InputLineControls key={line.id} line={line} meterId={audioInputMeterId(line.id)}
            enabled={microphoneEnabled} sharedDriver={activeDriver} devices={[...microphones, ...[1,2,3].map(n=>({deviceId:"velora:b"+n,label:"Velora Audio Studio · B"+n})), ...asioDevices]} vertical={vertical} onVst={() => openVst(audioInputMeterId(line.id))} openSettings={newLineId === line.id || undefined}
            onChange={patch => editLine(line.id, patch)} onRemove={() => {
              const current = useAppStore.getState().settings.audioInputLines ?? [];
              void saveSettings({ audioInputLines: current.filter(input => input.id !== line.id) });
            }} />)}
        </section>
        {audioSources.length > 0 ? <div className="mixer-channels" aria-label="Scene audio sources">
          {audioSources.map((source) => (
            <MixerStrip key={source.id} id={"source:"+source.id} name={source.name}><div className={`mixer-channel ${source.audioEnabled ? "active" : "muted"}`}>
              <MixerMenu title={source.name} label={`${source.name} settings`}>
                <label>Effect<EffectSelect name={source.name} value={source.audioPreset ?? "clean"}
                  onChange={audioPreset => persistSourceUpdate(source.id, { audioPreset })} /></label>
                {source.audioPreset && source.audioPreset !== "clean" && <EffectStrength label={source.name} value={source.audioEffectStrength}
                  onChange={audioEffectStrength => persistSourceUpdate(source.id, { audioEffectStrength })} />}
                <button type="button" className="btn btn-outline mixer-insert-button" onClick={() => openVst(source.id)} aria-label={`VST for ${source.name}`}>VST</button>
                <label>Routing<select
                  className="mixer-scope"
                  aria-label={`${source.name} routing`}
                  value={source.audioScope ?? "scene"}
                  onChange={(event) => persistSourceUpdate(source.id, { audioScope: event.target.value as "scene" | "persistent" })}
                >
                  <option value="scene">This scene</option>
                  <option value="persistent">All scenes</option>
                </select></label>
                <button title="Mute this source and hide its strip. Restore it from Mixer settings."
                  onClick={() => persistSourceUpdate(source.id, { removedFromMixer:true })}>Remove audio from mixer</button>
              </MixerMenu>
              <StripLevels id={source.id} name={source.name} gain={source.volume ?? 1} vertical={vertical}
                onChange={volume => mixSource(source.id, { volume })} onCommit={saveMix} />
              <button aria-label={`Mute ${source.name}`} aria-pressed={!source.audioEnabled}
                className={`mixer-mute ${source.audioEnabled ? "" : "active"}`}
                onClick={() => persistSourceUpdate(source.id, { audioEnabled: !source.audioEnabled })}
              >
                {source.audioEnabled ? "Mute" : "Unmute"}
              </button>
            </div></MixerStrip>
          ))}
        </div> : null}
      </div>
      </MixerLayout>
      <dialog ref={deletion} className="delete-source-dialog" aria-labelledby="delete-source-title"
        onCancel={e => { if (deleting) e.preventDefault(); }}>
        <h3 id="delete-source-title">Delete {sources[deleteId]?.name} permanently?</h3>
        <p>This removes the source, including any picture, from the studio and all scenes. The original file stays on disk.</p>
        {affected.length > 0 && <p>Affected scenes: {affected.map(s => s.name).join(", ")}</p>}
        {programSources["program:"+deleteId] && <strong>This also removes it from Program immediately.</strong>}
        {deleteError && <p role="alert">{deleteError}</p>}
        <div>
          <button disabled={deleting} onClick={() => deletion.current?.close()}>Cancel</button>
          <button className="delete-strip" disabled={deleting || !sources[deleteId]?.removedFromMixer} onClick={async () => {
            setDeleting(true);
            try {
              await useAppStore.getState().deleteRemovedSource(deleteId);
              deletion.current?.close();
            } catch (error) { setDeleteError(error instanceof Error ? error.message : "Could not save the deletion."); }
            finally { setDeleting(false); }
          }}>Delete permanently</button>
        </div>
      </dialog>
    </section>
  );
};

export default AudioMixerPanel;
