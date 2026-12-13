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
    assert(panel.classList.contains('mixer-vertical') && bounds.height >= 80 && bounds.width >= 24, 'Missing compact vertical fader');
    assert(!panel.querySelector(':popover-open'), 'Mixer settings should start closed');
    byLabel('Program Master settings', panel).click();
    const bass = byLabel('Program equalizer bass', panel);
    assert(bass.type === 'range' && bass.className === program.className, 'Master and EQ faders must share the slider design');
    assert(program.style.getPropertyValue('--slider-fill') === '50%' && bass.style.getPropertyValue('--slider-fill') === '50%',
      'The track fill should start at unity gain and flat EQ');
    byLabel('Program Master settings', panel).click();
    assert(panel.querySelector('.mixer-meter').getBoundingClientRect().width <= 8, 'Vertical meter is too thick');
    program.focus();
    window.checkMixer = { store, assert, until, byLabel, button, choose, panel, program };
    return { width: bounds.width, height: bounds.height };
  })()`, true);
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Up" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Up" });
  const drag = async (resize) => {
    const coords = await window.webContents.executeJavaScript(`(() => {
      const {panel} = window.checkMixer;
      const grip = panel.querySelector('[data-strip-id="microphone"] .strip-${resize ? "size" : "grip"}');
      grip.scrollIntoView({block:'center'});
      const center = node => { const r=node.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}; };
      const start = center(grip);
      return {start, end:${resize ? "{x:start.x,y:start.y+32}" : "center(panel.querySelector('[data-strip-id=master] .strip-grip'))"}};
    })()`);
    const send = (type, point, args) => window.webContents.sendInputEvent({type, ...point, ...args});
    send("mouseMove",coords.start,{});
    send("mouseDown",coords.start,{button:"left",clickCount:1});
    await new Promise(resolve => setTimeout(resolve,50));
    send("mouseMove",coords.end,{button:"left",modifiers:["leftButtonDown"]});
    await new Promise(resolve => setTimeout(resolve,50));
    send("mouseUp",coords.end,{button:"left",clickCount:1});
    await window.webContents.executeJavaScript(`(async()=>{
      const {panel,until}=window.checkMixer;
      const strip=panel.querySelector('[data-strip-id=microphone]');
      await until(() => ${resize ? "strip.querySelector('.mixer-levels').getBoundingClientRect().height>=120" : "strip.style.order==='0'"},'Pointer drag failed: ${resize ? "resize" : "move"}');
      strip.querySelector('.strip-${resize ? "size" : "grip"}').dispatchEvent(new KeyboardEvent('keydown',{key:'${resize ? "Home" : "ArrowRight"}',bubbles:true}));
    })()`);
  };
  await drag(false);
  await drag(true);
  const result = await window.webContents.executeJavaScript(`(async () => {
    const { store, assert, until, byLabel, button, choose, panel, program } = window.checkMixer;
    await until(() => Number(program.value) > 1, 'Master fader did not respond to Up Arrow');
    assert(parseFloat(program.style.getPropertyValue('--slider-fill')) > 50, 'Fader track did not follow the master gain');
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
    byLabel('Primary microphone settings', primary).click();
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
    byLabel('Mixer settings', panel).click();
    const mode = byLabel('Program audio sources', panel);
    choose(mode, 'both');
    await until(() => captures.length === 1, 'Mic and instrument did not open their shared device');
    await until(() => parseFloat(second.querySelector('.meter-left').style.height) > 55, 'Instrument level did not reach Program');
    assert(primary.querySelector('.meter-left').style.height !== '0%', 'Primary signal did not reach the mixer');
    assert(captures.length === 1 && captures[0].deviceId.exact === 'usb-mixer', 'The same interface opened more than once');
    assert(byLabel('Primary microphone effect', primary).value === 'radio' &&
      byLabel('Keyboard effect', second).value === 'choir', 'Input presets were not independent');
    byLabel('Mute Keyboard', second).click();
    await until(() => parseFloat(second.querySelector('.meter-left').style.height) === 0, 'Mute did not silence Keyboard');
    assert(captures.length === 1 && parseFloat(primary.querySelector('.meter-left').style.height) > 55, 'Keyboard mute disrupted the mic');
    assert(store.getState().programAudioStream.getAudioTracks()[0] === originalTrack, 'Mixer edits replaced the Program output track');
    const saved = structuredClone(store.getState().settings);
    assert(saved.audioInputLines[0].name === 'Keyboard' && saved.audioInputLines[0].channel === 2 &&
      saved.audioInputLines[0].preset === 'choir', 'Line settings did not reach the settings bridge');
    byLabel('Float Audio Mixer').click();
    const floating = await until(() => byLabel('Floating Audio Mixer'), 'Audio Mixer could not float');
    assert(floating.contains(panel) && panel.scrollWidth <= panel.clientWidth + 2, 'Mixer layout overflowed or remounted in a floating dock');
    const previousWidth = panel.style.width;
    const layout = byLabel('Mixer layout', panel);
    for (const vertical of [false, true]) {
      choose(layout, vertical ? 'vertical' : 'horizontal');
      await until(() => panel.classList.contains(vertical ? 'mixer-vertical' : 'mixer-horizontal'), 'Layout did not change');
      for (const width of [280, 720]) {
        panel.style.width = width + 'px';
        const strips = panel.querySelector('.mixer-strips');
        assert(panel.scrollWidth <= panel.clientWidth + 2 && strips.scrollWidth <= strips.clientWidth + 2,
          'Mixer overflow at ' + width + 'px');
        const first = primary.getBoundingClientRect(), next = second.getBoundingClientRect();
        assert(vertical || width === 720 ? Math.abs(next.top - first.top) < 2 : next.top >= first.bottom,
          'Input strip packing failed at ' + width + 'px');
        const meter = primary.querySelector('.mixer-meter').getBoundingClientRect();
        assert((vertical ? meter.width : meter.height) <= 8, 'Meter exceeded 8px');
      }
    }
    // Fill all eight input lines and check real strip and menu geometry in a floating dock.
    const savedLines = store.getState().settings.audioInputLines;
    await store.getState().updateSettings({audioInputLines:[...savedLines, ...Array.from({length:6},(_,i)=>({
      ...savedLines[0],id:'density-'+i,name:'Input '+(i+3),muted:true
    }))]});
    await until(() => panel.querySelectorAll('.mixer-input-line').length === 8, 'Missing input strips');
    panel.style.width = '800px';
    const allInputs = [...panel.querySelectorAll('.mixer-input-line')];
    const first = allInputs[0].getBoundingClientRect(), last = allInputs.at(-1).getBoundingClientRect();
    assert(first.top === last.top && first.height < 185, 'Eight inputs did not fit in a single compact row');
    const trigger = byLabel('Keyboard settings', second);
    trigger.click();
    const menu = second.querySelector(':popover-open');
    assert(menu && menu.contains(document.querySelector('[aria-label="Keyboard effect"]')), 'Channel settings did not open');
    const box = menu.getBoundingClientRect();
    assert(box.width > 180 && box.left >= 0 && box.right <= innerWidth + 1 && box.top >= 0 && box.bottom <= innerHeight + 1,
      'Settings menu exceeds viewport: '+ JSON.stringify(box));
    assert(last.top === allInputs.at(-1).getBoundingClientRect().top && first.height === allInputs[0].getBoundingClientRect().height,
      'Opening a dropdown resized the strips');
    trigger.click();
    await store.getState().updateSettings({audioInputLines:savedLines});
    panel.style.width = previousWidth;
    byLabel('Dock Audio Mixer').click();
    byLabel('Keyboard settings', second).click();
    byLabel('Remove Keyboard', second).click();
    await until(() => !byLabel('Keyboard', panel), 'Remove line did not remove Keyboard');
    const primaryStrip = panel.querySelector('[data-strip-id="microphone"]');
    const move = primaryStrip.querySelector('.strip-grip'), size = primaryStrip.querySelector('.strip-size');
    const key = (el,key) => el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
    const level = primaryStrip.querySelector('.mixer-levels'), beforeHeight = level.getBoundingClientRect().height;
    key(size,'ArrowDown');
    await until(() => level.getBoundingClientRect().height > beforeHeight, 'Vertical strip did not grow');
    key(move,'ArrowLeft');
    await until(() => primaryStrip.style.order==='0','Could not move primary before master');
    assert(store.getState().programAudioStream.getAudioTracks()[0]===originalTrack, 'Layout replaced live audio');
    byLabel('Mixer settings',panel).click();
    button('Reset mixer arrangement',panel).click();
    await until(() => primaryStrip.style.order==='1' && level.getBoundingClientRect().height===beforeHeight,'Reset failed');
    byLabel('Mixer settings',panel).click();
    byLabel('Scene tone settings',panel).click();
    button('Remove audio from mixer',panel).click();
    await until(() => !panel.querySelector('[data-strip-id="source:tone"]'), 'Channel did not hide');
    byLabel('Mixer settings',panel).click();
    byLabel('Delete Scene tone permanently',panel).click();
    await until(() => panel.querySelector('dialog[open]'),'Delete confirmation missing');
    button('Cancel',panel).click();
    assert(store.getState().sources.tone,'Cancel deleted the source');
    byLabel('Mixer settings',panel).click();
    byLabel('Delete Scene tone permanently',panel).click();
    button('Delete permanently',panel).click();
    await until(() => !store.getState().sources.tone && !store.getState().programSources['program:tone'],'Source not deleted');
    choose(mode, 'none');
    await until(() => output.stream.getAudioTracks()[0].readyState === 'ended', 'Mute all did not release the input capture');
    oscillators.forEach(oscillator => oscillator.stop());
    await context.close();
    devices.getUserMedia = originalGet;
    devices.enumerateDevices = originalEnumerate;
    return { savedLines: saved.audioInputLines, independentPresets: true, numberedInputs: true, sharedCapture: true, floatingMixer: true, inputsInOneRowAt800px: 8, stripHeight: first.height, stableProgramTrack: true };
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
