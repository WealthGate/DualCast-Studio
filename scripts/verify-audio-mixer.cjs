module.exports = async function verifyAudioMixer(window) {
  const toneFile = require("node:path").resolve(__dirname, "../tmp/mixer-tone.wav");
  const generated = require("node:child_process").spawnSync(require("ffmpeg-static"),
    ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", toneFile], { windowsHide: true });
  if (generated.status !== 0) throw Error("Could not generate the mixer audio fixture");
  const setup = await window.webContents.executeJavaScript(`(async () => {
    const { useAppStore: store } = await import('/store/useAppStore.ts');
    const assert = (value, message) => { if (!value) throw Error(message); };
    const until = async (check, message) => {
      for (let i = 0; i < 100; i++) {
        const value = check();
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw Error(message);
    };
    const byLabel = (label, root = document) => root.querySelector('[aria-label="' + label + '"]');
    const button = (text, root = document) => [...root.querySelectorAll('button')].find(item => item.textContent === text);
    const choose = (select, value) => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); };
    const tab = await until(() => [...document.querySelectorAll('[role="tab"]')].find(item => item.textContent.endsWith('Audio Mixer')), 'Audio Mixer tab missing');
    tab.click();
    const panel = await until(() => document.querySelector('.audio-mixer-panel'), 'Audio Mixer did not open');
    const program = byLabel('Master Program audio', panel);
    const bounds = program.getBoundingClientRect();
    assert(bounds.height >= 24 && bounds.width >= panel.clientWidth - 50, 'Program master is too small');
    assert(getComputedStyle(panel.querySelector('.mixer-master')).position === 'sticky', 'Master fader is not pinned');
    assert(panel.querySelector('.mixer-meter').getBoundingClientRect().height <= 8, 'Horizontal meter is too thick');
    program.focus();
    window.checkMixer = { store, assert, until, byLabel, button, choose, panel, program };
    return { width: bounds.width, height: bounds.height };
  })()`, true);
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Right" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Right" });
  const result = await window.webContents.executeJavaScript(`(async () => {
    const { store, assert, until, byLabel, button, choose, panel, program } = window.checkMixer;
    await until(() => Number(program.value) > 1, 'Master fader did not respond to Right Arrow');
    const originalTrack = (await until(() => store.getState().programAudioStream, 'Program audio missing')).getAudioTracks()[0];
    const source = { id: 'tone', name: 'Scene tone', type: 'audio', enabled: true, audioEnabled: false,
      rect: {x:0,y:0,width:100,height:100}, data: { url: ${JSON.stringify('/@fs/' + toneFile.replace(/\\/g, '/'))}, loop: true } };
    const title = { ...source, id: 'title', type: 'text', data: {text:'Audio check'} };
    const scene = { id: 'scene', name: 'Service', sourceIds: ['title','tone'] };
    store.getState().setStudioState({scenes:[scene], sources:{tone:source,title}, groups:[], previewSceneId:'scene', programSceneId:'scene'});
    const strip = await until(() => [...panel.querySelectorAll('.mixer-channel')].find(item => item.textContent.includes('Scene tone')), 'Missing scene strip');
    button('Unmute', strip).click();
    const streamMeter = document.querySelector('.stream-audio-check .meter-left');
    await until(() => parseFloat(streamMeter.style.width) > 30, 'Unmuting the on-air file did not reach the stream meter');
    button('Mute', strip).click();
    await until(() => parseFloat(streamMeter.style.width) === 0, 'Muted file still reached the stream meter');
    const devices = navigator.mediaDevices;
    const originalGet = devices.getUserMedia.bind(devices);
    const originalEnumerate = devices.enumerateDevices.bind(devices);
    const captures = [];
    devices.enumerateDevices = async () => [
      { kind: 'audioinput', deviceId: 'usb-mixer', label: 'Two-channel interface' },
      { kind: 'audioinput', deviceId: 'singer-mic', label: 'USB microphone' }
    ];
    const context = new AudioContext({ sampleRate: 48000 });
    const merger = context.createChannelMerger(2);
    const output = context.createMediaStreamDestination();
    const oscillators = [440, 730].map((frequency, index) => {
      const oscillator = context.createOscillator(); oscillator.frequency.value = frequency;
      const gain = context.createGain(); gain.gain.value = index ? 0.1 : 0.2;
      oscillator.connect(gain).connect(merger, 0, index);
      oscillator.start();
      return oscillator;
    });
    merger.connect(output);
    await context.resume();
    devices.getUserMedia = constraints => {
      if (constraints.audio && !constraints.video) {
        captures.push(constraints.audio);
        return Promise.resolve(output.stream);
      }
      return originalGet(constraints);
    };
    const primary = byLabel('Primary microphone', panel);
    primary.querySelector('summary').click();
    const primaryDevice = byLabel('Primary microphone device', primary);
    await until(() => {
      const ready = [...primaryDevice.options].some(option => option.value === 'usb-mixer');
      if (!ready) devices.dispatchEvent(new Event('devicechange'));
      return ready;
    }, 'Device picker did not update');
    choose(primaryDevice, 'usb-mixer');
    choose(byLabel('Primary microphone channel', primary), '1');
    choose(byLabel('Primary microphone effect', primary), 'radio');
    button('Add input line', panel).click();
    const second = await until(() => byLabel('Input 2', panel), 'Adding a second line did not show it');
    assert(byLabel('Mute Input 2', second).getAttribute('aria-pressed') === 'true', 'A new line went live before setup');
    const name = byLabel('Input 2 name', second);
    await until(() => document.activeElement === name, 'The new line did not focus its name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, 'Keyboard');
    name.dispatchEvent(new Event('input', { bubbles: true }));
    name.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await until(() => byLabel('Keyboard', panel), 'Input name did not save');
    choose(byLabel('Keyboard device', second), 'usb-mixer');
    choose(byLabel('Keyboard channel', second), '2');
    choose(byLabel('Keyboard effect', second), 'choir');
    byLabel('Mute Keyboard', second).click();
    const mode = panel.querySelector('.mixer-routing select');
    choose(mode, 'both');
    await until(() => captures.length === 1, 'Mic and instrument did not open their shared device');
    await until(() => parseFloat(second.querySelector('.meter-left').style.width) > 55, 'Instrument level did not reach Program');
    assert(primary.querySelector('.meter-left').style.width !== '0%', 'Primary signal did not reach the mixer');
    assert(captures.length === 1 && captures[0].deviceId.exact === 'usb-mixer', 'The same interface opened more than once');
    assert(byLabel('Primary microphone effect', primary).value === 'radio' &&
      byLabel('Keyboard effect', second).value === 'choir', 'Input presets were not independent');
    byLabel('Mute Keyboard', second).click();
    await until(() => parseFloat(second.querySelector('.meter-left').style.width) === 0, 'Mute did not silence Keyboard');
    assert(captures.length === 1 && parseFloat(primary.querySelector('.meter-left').style.width) > 55, 'Keyboard mute disrupted the mic');
    assert(store.getState().programAudioStream.getAudioTracks()[0] === originalTrack, 'Mixer edits replaced the Program output track');
    const saved = structuredClone(store.getState().settings);
    assert(saved.audioInputLines[0].name === 'Keyboard' && saved.audioInputLines[0].channel === 2 &&
      saved.audioInputLines[0].preset === 'choir', 'Line settings did not reach the settings bridge');
    byLabel('Float Audio Mixer').click();
    const floating = await until(() => byLabel('Floating Audio Mixer'), 'Audio Mixer could not float');
    assert(floating.contains(panel) && panel.scrollWidth <= panel.clientWidth + 2, 'Mixer layout overflowed or remounted in a floating dock');
    const previousWidth = panel.style.width;
    const layout = byLabel('Vertical mixer layout', panel);
    for (const vertical of [false, true]) {
      if (vertical) layout.click();
      await until(() => layout.getAttribute('aria-pressed') === String(vertical), 'Layout did not change');
      for (const width of [280, 720]) {
        panel.style.width = width + 'px';
        const strips = panel.querySelector('.mixer-strips');
        assert(panel.scrollWidth <= panel.clientWidth + 2 && strips.scrollWidth <= strips.clientWidth + 2,
          'Mixer overflow at ' + width + 'px');
        const first = primary.getBoundingClientRect(), next = second.getBoundingClientRect();
        assert(width === 280 ? next.top >= first.bottom : Math.abs(next.top - first.top) < 2,
          'Input strips did not wrap to fit ' + width + 'px');
        const meter = primary.querySelector('.mixer-meter').getBoundingClientRect();
        assert((vertical ? meter.width : meter.height) <= 8, 'Meter exceeded 8px');
      }
    }
    layout.click();
    panel.style.width = previousWidth;
    byLabel('Dock Audio Mixer').click();
    if (!second.querySelector('details').open) second.querySelector('summary').click();
    byLabel('Remove Keyboard', second).click();
    await until(() => !byLabel('Keyboard', panel), 'Remove line did not remove Keyboard');
    choose(mode, 'none');
    await until(() => output.stream.getAudioTracks()[0].readyState === 'ended', 'Mute all did not release the input capture');
    oscillators.forEach(oscillator => oscillator.stop());
    await context.close();
    devices.getUserMedia = originalGet;
    devices.enumerateDevices = originalEnumerate;
    return { savedLines: saved.audioInputLines, independentPresets: true, numberedInputs: true, sharedCapture: true, floatingMixer: true, stableProgramTrack: true };
  })()`, true);
  const settings = require("../tmp/schedule-settings-verification.cjs");
  const assert = require("node:assert/strict");
  settings.updateSettings({ audioInputLines: result.savedLines });
  assert.deepEqual(settings.getSettings().audioInputLines, result.savedLines);
  const { app } = require("electron");
  const persisted = require(require("node:path").join(app.getPath("userData"), "config.json"));
  assert.deepEqual(persisted.audioInputLines, result.savedLines);
  const { savedLines, ...checks } = result;
  return { masterFader: setup, inputSettingsPersisted: true, ...checks };
};
