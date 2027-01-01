import React, { useEffect, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import { FrameRatePreset, QualityPreset, StreamingCredentialProvider, StreamingCredentialStatus, VideoResolution, GraphicsMode, HardwareCapabilities, StreamingEncoder } from "../../shared/types";
import { interfaceThemes } from "../../shared/interfaceThemes";
import { VIDEO_RESOLUTIONS } from "../../shared/recording";
import { STREAMING_ENCODER_OPTIONS } from "../../shared/streamingEncoders";
import { use8KSupport, supports8KEncoding } from "../hooks/use8KSupport";

const SettingsPanel: React.FC = () => {
  const { settings, updateSettings } = useAppStore();
  const eightK = use8KSupport(settings.frameRate);
  const resolutionOptions = VIDEO_RESOLUTIONS.map(item => <option key={item.value} value={item.value} disabled={item.value === "8k" && eightK !== true}>{item.label}{item.value === "8k" && eightK === false ? " — hardware encoding unavailable" : ""}</option>);
  const [hardware, setHardware] = useState<HardwareCapabilities | null>(null);
  const [hardwareError, setHardwareError] = useState("");
  const [credentialStatus, setCredentialStatus] = useState<Record<StreamingCredentialProvider, StreamingCredentialStatus | null>>({ youtube: null, facebook: null });
  const [credentials, setCredentials] = useState({ youtube: { clientId: "", clientSecret: "" }, facebook: { clientId: "", clientSecret: "" } });
  const [accountMessage, setAccountMessage] = useState<string | null>(null);
  const [appearanceError, setAppearanceError] = useState("");

  const refreshCredentialStatus = async () => {
    try {
      const [youtube, facebook] = await Promise.all([
        window.dualcast.getStreamingCredentialStatus("youtube"),
        window.dualcast.getStreamingCredentialStatus("facebook")
      ]);
      setCredentialStatus({ youtube, facebook });
    } catch (error) {
      setAccountMessage(error instanceof Error ? error.message : "Streaming account status could not be loaded.");
    }
  };

  useEffect(() => { void refreshCredentialStatus(); }, []);
  useEffect(() => { void window.dualcast.getHardwareCapabilities().then(setHardware).catch(error => setHardwareError(String(error))); }, []);

  const saveCredentials = async (provider: StreamingCredentialProvider) => {
    try {
      const status = await window.dualcast.setStreamingCredentials({ provider, ...credentials[provider] });
      setCredentialStatus((current) => ({ ...current, [provider]: status }));
      setCredentials((current) => ({ ...current, [provider]: { clientId: "", clientSecret: "" } }));
      setAccountMessage(`${provider === "youtube" ? "YouTube" : "Facebook"} application credentials were encrypted and saved. You can now connect the account in Stream Setup.`);
    } catch (error) {
      setAccountMessage(error instanceof Error ? error.message : "The credentials could not be saved.");
    }
  };

  const clearCredentials = async (provider: StreamingCredentialProvider) => {
    try {
      const status = await window.dualcast.clearStreamingCredentials(provider);
      setCredentialStatus((current) => ({ ...current, [provider]: status }));
      setAccountMessage(`${provider === "youtube" ? "YouTube" : "Facebook"} credentials and saved sign-in were removed from this computer.`);
    } catch (error) {
      setAccountMessage(error instanceof Error ? error.message : "The credentials could not be removed.");
    }
  };

  const disconnectAccount = async (provider: StreamingCredentialProvider) => {
    try {
      const status = await window.dualcast.disconnectStreamingAccount(provider);
      setCredentialStatus((current) => ({ ...current, [provider]: status }));
      setAccountMessage("The saved account authorization was removed. The application credentials were kept.");
    } catch (error) {
      setAccountMessage(error instanceof Error ? error.message : "The saved account could not be disconnected.");
    }
  };

  const handleDirectoryChange = async () => {
    const selected = await window.dualcast.selectSaveDirectory();
    if (selected) {
      updateSettings({ saveDirectory: selected });
    }
  };

  return (
    <section className="panel settings-panel">
      <h2>Settings</h2>
      <fieldset className="theme-chooser">
        <legend>Appearance</legend>
        <div className="theme-choices">
          {interfaceThemes.map(theme => (
            <button key={theme.id} type="button" className="theme-choice" aria-pressed={settings.theme === theme.id}
              onClick={() => {
                setAppearanceError("");
                void updateSettings({ theme: theme.id }).catch(() => setAppearanceError("The theme could not be saved. Try again."));
              }}>
              <span className="theme-swatch" aria-hidden="true">
                {theme.colors.map(color => <i key={color} style={{ backgroundColor: color }} />)}
              </span>
              <span>{theme.label}</span>
            </button>
          ))}
        </div>
        {appearanceError ? <p role="alert">{appearanceError}</p> : null}
      </fieldset>
      <h3>General</h3>
      <fieldset className="settings-section">
        <legend>Keep awake</legend>
        <label><input type="checkbox" checked={settings.awakeStreaming !== false}
          onChange={e => void updateSettings({awakeStreaming:e.target.checked}).catch(() => setAppearanceError("Could not save the streaming power setting."))} />
          Keep the computer and screen awake while streaming</label>
        <label><input type="checkbox" checked={settings.awakeDisplays !== false}
          onChange={e => void updateSettings({awakeDisplays:e.target.checked}).catch(() => setAppearanceError("Could not save the display power setting."))} />
          Keep screens awake during projection or lower-third output</label>
        <p className="field-help">Normal sleep settings resume when the selected activities stop. Keep your computer plugged in during services.</p>
      </fieldset>
      <details className="settings-section" open>
        <summary>Graphics and video acceleration</summary>
        <p className="field-help">{hardware ? hardware.devices.length ? hardware.devices.map(device => `${device.name}${device.active ? " (active)" : ""}`).join(" · ") : "No graphics device was reported." : hardwareError || "Detecting graphics devices and usable encoders…"}</p>
        {hardware && <p className="field-help">{hardware.accelerated ? "Hardware graphics acceleration is active." : "Software graphics rendering is active."}</p>}
        {hardware && hardwareError && <p role="alert" className="field-help">{hardwareError}</p>}
        <div className="field">
          <label htmlFor="graphicsMode">Graphics device preference</label>
          <select id="graphicsMode" value={settings.graphicsMode ?? "auto"} onChange={event => updateSettings({ graphicsMode: event.target.value as GraphicsMode })}>
            <option value="auto">Automatic (system choice)</option>
            <option value="high-performance">High-performance GPU (NVIDIA / AMD / discrete graphics)</option>
            <option value="power-saving">Power-saving GPU (integrated graphics)</option>
            <option value="software">Software rendering (CPU)</option>
          </select>
          {hardware && (settings.graphicsMode ?? "auto") !== hardware.graphicsMode && <p role="status" className="field-help">Graphics preference saved. Restart the app when your live session is finished.</p>}
        </div>
        <div className="field">
          <label htmlFor="hardwareStreamEncoder">Streaming video encoder</label>
          <select id="hardwareStreamEncoder" value={settings.streamEncoder} onChange={event => updateSettings({ streamEncoder: event.target.value as StreamingEncoder })}>
            <option value="auto">Automatic (best usable hardware)</option>
            {STREAMING_ENCODER_OPTIONS.map(option => <option key={option.id} value={option.id} disabled={!hardware?.streamEncoders.includes(option.id)}>{option.label}{hardware?.streamEncoders.includes(option.id) ? "" : " — unavailable on this device"}</option>)}
          </select>
        </div>
        {hardware?.platform === "win32" && <div className="field">
          <label htmlFor="captureEncoder">Window and screen capture encoder</label>
          <select id="captureEncoder" value={settings.captureEncoder ?? "auto"} onChange={event => updateSettings({ captureEncoder: event.target.value as StreamingEncoder })}>
            <option value="auto">Automatic (best usable hardware)</option>
            {STREAMING_ENCODER_OPTIONS.filter(option => ["nvenc", "qsv", "amf", "x264"].includes(option.id)).map(option => <option key={option.id} value={option.id} disabled={!hardware.captureEncoders.includes(option.id)}>{option.label}{hardware.captureEncoders.includes(option.id) ? "" : " — unavailable with this driver/runtime"}</option>)}
          </select>
        </div>}
      </details>
      <details className="settings-section streaming-account-settings" open>
        <summary>Streaming Accounts</summary>
        {(["youtube", "facebook"] as const).map((provider) => {
          const status = credentialStatus[provider];
          const label = provider === "youtube" ? "YouTube Live" : "Facebook Live";
          return (
            <fieldset key={provider} className="credential-card">
              <legend>{label}</legend>
              <div className="credential-status-row">
                <span className={status?.configured ? "tag" : "warn-pill"}>{status?.configured ? `Configured (${status.source})` : "Setup required"}</span>
                {status?.clientIdHint ? <span className="field-help">Client: {status.clientIdHint}</span> : null}
                {status?.account ? <span className="tag">Signed in: {status.account.includes("@") ? label : status.account}</span> : null}
              </div>
              <div className="field"><label htmlFor={`${provider}-client-id`}>{provider === "youtube" ? "Desktop OAuth Client ID" : "App ID"}</label><input id={`${provider}-client-id`} autoComplete="off" value={credentials[provider].clientId} onChange={(event) => setCredentials((current) => ({ ...current, [provider]: { ...current[provider], clientId: event.target.value } }))} placeholder={status?.configured ? "Enter only to replace saved credentials" : provider === "youtube" ? "…apps.googleusercontent.com" : "Facebook App ID"} /></div>
              <div className="field"><label htmlFor={`${provider}-client-secret`}>{provider === "youtube" ? "Client Secret (optional)" : "App Secret"}</label><input id={`${provider}-client-secret`} type="password" autoComplete="new-password" value={credentials[provider].clientSecret} onChange={(event) => setCredentials((current) => ({ ...current, [provider]: { ...current[provider], clientSecret: event.target.value } }))} placeholder={status?.configured ? "Saved securely; enter only to replace" : provider === "youtube" ? "Enter only if Google supplied one" : "Application client secret"} /></div>
              <div className="button-row">
                <button className="btn btn-primary" onClick={() => void saveCredentials(provider)} disabled={!credentials[provider].clientId.trim() || (provider === "facebook" && !credentials[provider].clientSecret.trim())}>Save Securely</button>
                {status?.account ? <button className="btn btn-outline" onClick={() => void disconnectAccount(provider)}>Disconnect Account</button> : null}
                {status?.configured && status.source === "secure" ? <button className="btn btn-danger" onClick={() => void clearCredentials(provider)}>Remove Credentials</button> : null}
              </div>
              {provider === "youtube" ? (
                <ol className="setup-steps">
                  <li>In Google Cloud Console, create or select a project and enable <strong>YouTube Data API v3</strong>.</li>
                  <li>Configure the OAuth consent screen and add your account as a test user while the app is in testing.</li>
                  <li>Open Google Auth Platform → Clients → Create Client, choose <strong>Desktop app</strong>, and copy the Client ID.</li>
                  <li>Paste it into <strong>Desktop OAuth Client ID</strong> above. Paste the Client Secret only if Google supplied one, then choose <strong>Save Securely</strong>.</li>
                  <li>Open Stream Setup, choose YouTube Live, enter the broadcast details, and click Connect.</li>
                </ol>
              ) : <p className="field-help">Create a Meta developer app with Facebook Login and the permissions required for the Page or profile you are authorized to stream to.</p>}
            </fieldset>
          );
        })}
        {accountMessage ? <div className="profile-message" role="status">{accountMessage}</div> : null}
      </details>
      <div className="field">
        <label>Save directory</label>
        <div className="field-row">
          <span className="path">{settings.saveDirectory || "Not set"}</span>
          <button className="btn btn-outline" onClick={handleDirectoryChange}>
            Change
          </button>
        </div>
      </div>
      <div className="field">
        <label htmlFor="quality">Recording compression quality</label>
        <select
          id="quality"
          value={settings.qualityPreset}
          onChange={(event) => updateSettings({ qualityPreset: event.target.value as QualityPreset })}
        >
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="outputResolution">Program and recording resolution</label>
        <select id="outputResolution" value={settings.outputResolution ?? "auto"} onChange={event => updateSettings({ outputResolution: event.target.value as VideoResolution })}>
          {resolutionOptions}
        </select>
      </div>
      <div className="field">
        <label htmlFor="displayResolution">Live display resolution</label>
        <select id="displayResolution" value={settings.displayResolution ?? "auto"} onChange={event => updateSettings({ displayResolution: event.target.value as VideoResolution })}>
          {resolutionOptions}
        </select>
      </div>
      <div className="field">
        <label htmlFor="frameRate">Frame rate</label>
        <select
          id="frameRate"
          value={settings.frameRate}
          onChange={async event => {
            const frameRate=Number(event.target.value) as FrameRatePreset;
            if((settings.outputResolution==="8k"||settings.displayResolution==="8k") && !await supports8KEncoding(frameRate)){setHardwareError(`8K at ${frameRate} fps is not supported by this device's hardware encoder.`);return;}
            void updateSettings({frameRate});
          }}
        >
          <option value={15}>15 fps</option>
          <option value={24}>24 fps</option>
          <option value={25}>25 fps</option>
          <option value={30}>30 fps</option>
          <option value={50}>50 fps</option>
          <option value={60}>60 fps</option>
        </select>
      </div>
    </section>
  );
};

export default SettingsPanel;
