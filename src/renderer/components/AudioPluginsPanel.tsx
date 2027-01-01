import React, { useEffect, useState } from "react";
import { AudioPluginAction } from "../../shared/audioPlugins";
import "./AudioPluginsPanel.css";
import { useAppStore } from "../store/useAppStore";

const AudioPluginsPanel: React.FC<{ target: string; targets: { id: string; name: string }[]; onTargetChange: (target: string) => void }> = ({ target, targets, onTargetChange }) => {
  const status = useAppStore(state => state.programPlugin);
  const master = target === "master";
  const activeId = status?.inserts?.[target]?.activeId ?? (master ? status?.activeId : null);
  const running = Boolean(activeId);
  const [choice, setSelected] = useState("");
  const selected = activeId ?? (status?.plugins.some(plugin => plugin.id === choice) ? choice : status?.plugins[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setError(""), [target]);
  const action = async (operation: AudioPluginAction["action"], routing?: AudioPluginAction["routing"]) => {
    setBusy(true); setError("");
    try {
      await window.dualcast.configureAudioPlugin({ action: operation, id: selected, routing, target });
    }
    catch (reason) { setError(reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(reason)); }
    finally { setBusy(false); }
  };
  const plugin = status?.plugins.find(item => item.id === selected);
  return <div className="audio-plugins">
    <div className="audio-plugin-heading"><strong>VST effects</strong><span>{running ? "Processing" : "Bypassed"}</span></div>
    <label>Apply to
      <select aria-label="VST channel" disabled={busy} value={target} onChange={event => onTargetChange(event.target.value)}>
        {targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    <div className="audio-plugin-actions">
      <button type="button" className="btn btn-outline" disabled={busy || !status?.supported} onClick={() => void action("scan")}>Scan installed VST plugins</button>
      <button type="button" className="btn btn-outline" disabled={busy || !status?.supported} onClick={() => void action("scan-folder")}>Scan folder…</button>
    </div>
    <div className="audio-plugin-select">
      <label>Plugin from this device<select aria-label="Audio plugin" value={selected} disabled={busy || running || !status?.plugins.length} onChange={event => setSelected(event.target.value)}>
        {!status?.plugins.length && <option value="">No plugins added</option>}
        {status?.plugins.map(item => <option key={item.id} value={item.id}>{item.name} · {item.format.toUpperCase()}{item.vendor ? ` · ${item.vendor}` : ""}{item.available === false ? " · File missing" : ""}</option>)}
      </select></label>
      <button type="button" className="btn btn-outline" disabled={busy || !status?.supported} onClick={() => void action("add")}>Add plugin file</button>
    </div>
    {master && status?.supported && <label>Program audio routing
      <select aria-label="Program audio routing" value={status.routing ?? "process"} disabled={busy || running}
        onChange={event => void action("routing", event.target.value === "replace" ? "replace" : "process")}>
        <option value="process">Process Source Audio</option>
        <option value="replace">Replace Source Audio</option>
      </select>
    </label>}
    {master && status?.routing === "replace" && <p className="field-help">Program takes audio only from the plugin. Program stays silent if the plugin is stopped or has no audio.</p>}
    <div className="audio-plugin-actions">
      <button type="button" className="btn btn-primary" aria-pressed={running ?? false} disabled={busy || (!running && (!status?.supported || !plugin || plugin.available === false))} onClick={() => void action(running ? "stop" : "start")}>{busy ? "Please wait…" : running ? "Bypass plugin" : "Enable plugin"}</button>
      <button type="button" className="btn btn-outline" disabled={busy || !running || !plugin?.hasEditor} onClick={() => void action("editor")}>Open plugin controls</button>
      <button type="button" className="btn btn-outline" disabled={busy || !plugin || running || Object.values(status?.inserts ?? {}).some(insert => insert.activeId === selected)} onClick={() => void action("remove")}>Remove</button>
    </div>
    <p className="field-help" role="status">{(!status?.supported || master ? status?.message : status.insertMessages?.[target]) ?? (status ? "" : "Checking audio plugin support…")}</p>
    {plugin?.available === false && <p role="alert">This plugin file has moved or was removed. Scan its current folder or add the installed plugin file again.</p>}
    {status?.scan && status.scan.issues.length > 0 && <details className="audio-plugin-scan-results"><summary>Scan details ({status.scan.issues.length}{status.scan.issues.length >= 20 ? "+" : ""})</summary><ul>{status.scan.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>}
    {plugin && <p className="field-help">48 kHz stereo · bridge latency 43 ms{plugin.latencyFrames > 0 ? ` + plugin ${Math.round(plugin.latencyFrames / 48)} ms` : ""}.</p>}
    {error && <p className="audio-plugin-error" role="alert">{error}</p>}
  </div>;
};
export default AudioPluginsPanel;
