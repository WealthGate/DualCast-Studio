// Real Chromium UI -> HTTP -> Electron IPC -> production store verification.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const root = path.resolve(__dirname, "..");
if (!process.versions.electron) {
  (async () => {
    fs.mkdirSync(path.join(root, "tmp"), { recursive: true });
    require("esbuild").buildSync({ stdin: { contents: `exports.network = require('./electron/services/networkOutputService'); exports.ipc = require('./electron/services/remoteControlIpc');`, resolveDir: root },
      bundle: true, platform: "node", format: "cjs", external: ["electron"], outfile: path.join(root, "tmp/mobile-verification.cjs") });
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const vite = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5176", "--strictPort"], { cwd: root, env, windowsHide: true, stdio: "ignore" });
    let electron;
    try {
      for (let i = 0; i < 600; i++) {
        if (await fetch("http://127.0.0.1:5176").then(response => response.ok).catch(() => false)) break;
        if (i === 599) throw Error("Verification renderer did not start.");
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      electron = spawn(require("electron"), [__filename], { cwd: root, env, windowsHide: true, stdio: "inherit" });
      process.exitCode = await new Promise(resolve => electron.once("exit", code => resolve(code ?? 1)));
    } finally { vite.kill(); electron?.kill(); }
  })().catch(error => { console.error(error); process.exitCode = 1; });
} else {
  const { app, BrowserWindow, ipcMain } = require("electron");
  const { network, ipc } = require("../tmp/mobile-verification.cjs");
  app.setPath("userData", path.join(root, "tmp/mobile-verification-profile"));
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
  app.whenReady().then(async () => {
    let hub, studio, phone, heartbeat;
    const results = [];
    const assert = (condition, message) => { if (!condition) throw Error(message); results.push(message); };
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const js = code => phone.webContents.executeJavaScript(code);
    const until = async (code, message) => {
      for (let i = 0; i < 100; i++) { if (await js(code)) return; await wait(100); }
      throw Error("Timed out: " + message + " / " + await js("document.getElementById('toast').textContent + ' / ' + document.getElementById('display-note').textContent"));
    };
    try {
      const preload = path.join(root, "tmp/mobile-verification-preload.cjs");
      fs.writeFileSync(preload, `const {contextBridge,ipcRenderer}=require('electron'); contextBridge.exposeInMainWorld('__mobileBridge', {
        publish:state=>ipcRenderer.send('dualcast:remote-control-state',state),
        frame:data=>ipcRenderer.send('dualcast:program-frame',data),
        reply:data=>ipcRenderer.send('dualcast:remote-command-reply',data),
        on:handler=>ipcRenderer.on('dualcast:remote-command',(_event,data)=>handler(data))});`);
      studio = new BrowserWindow({ width: 1400, height: 950, show: false, webPreferences: { preload, contextIsolation: true, backgroundThrottling: false } });
      ipc.registerRemoteControlIpc(studio.webContents);
      ipcMain.on("dualcast:program-frame", (_event, frame) => network.updateNetworkProgramFrame(frame));
      await studio.loadURL("http://127.0.0.1:5176");
      await studio.webContents.executeJavaScript(`(async()=>{
        const {useAppStore:store}=await import('/store/useAppStore.ts');
        const remote=await import('/utils/remoteControl.ts');
        const {defaultScrollingText}=await import(${JSON.stringify('/@fs/' + root.replace(/\\/g, '/') + '/src/shared/scrollingText.ts')});
        const picture=(id,color)=>({id,name:id,type:'image',enabled:true,audioEnabled:false,rect:{x:0,y:0,width:100,height:100},data:{url:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="'+color+'"/><text x="480" y="245" font-family="sans-serif" font-size="40" text-anchor="middle" fill="white">OPENCHURCH</text><text x="480" y="300" font-family="sans-serif" font-size="21" text-anchor="middle" fill="white">Sunday Worship Service</text></svg>')}});
        store.getState().setStudioState({scenes:[{id:'wide',name:'Sanctuary wide',sourceIds:['stage','ticker']},{id:'close',name:'Pulpit camera',sourceIds:['pulpit']},{id:'worship',name:'Worship team',sourceIds:['stage']}],sources:{
          stage:picture('stage','#153d3a'),pulpit:picture('pulpit','#293556'),
          ticker:{id:'ticker',name:'Service notices',type:'scrolling-text',enabled:true,audioEnabled:false,rect:{x:0,y:90,width:100,height:10},data:{...defaultScrollingText,text:'Welcome to our Sunday service'}}},groups:[],previewSceneId:'close',programSceneId:'wide'});
        store.getState().setSettings({...store.getState().settings,operatorStationName:'Sunday service',swapPreviewProgram:false,
          lowerThird:{...store.getState().settings.lowerThird,slides:[],activeSlideId:null,programSlideId:null,mode:'classic'},
          serviceSchedules:[{id:'sunday',name:'Sunday service',date:'',items:[{id:'opening',title:'Opening hymn',kind:'slides',minutes:0,notes:'',slides:[{id:'h1',kind:'song',text:'First verse'},{id:'h2',kind:'song',text:'Second verse'},
              ...Array.from({length: 14}, (_, i) => ({id:'long'+i, kind:'song', text:'A long lyric with several phrases for a narrow controller. '.repeat(3) + String.fromCharCode(10) + 'Praise'.repeat(16) + ' end'}))]}]}]});
        window.dualcast.saveRemoteSong=async(title,text)=>{ window.savedLyrics={title,text}; };
        window.dualcast.listSongs=async()=>[{id:'library-hymn',title:'Evening hymn',lyrics:'Evening hymn lyrics'}];
        window.dualcast.fetchScripture=async({reference})=>({reference,text:'<p>The Lord is my shepherd; I shall not want.</p>'});
        window.__mobileFixturePublish=()=>{
          window.__mobileBridge.publish(remote.getRemoteControlState('idle'));
          const canvas=document.querySelector('.program-canvas')||document.querySelectorAll('canvas')[1];
          if(canvas&&canvas.width) window.__mobileBridge.frame(canvas.toDataURL('image/webp',0.6));
        };
        window.__mobileBridge.on(async({id,command,expiresAt})=>{
          try{const result=await remote.handleRemoteCommand(command,{startRecording:async()=>{},stopRecording:()=>{}},expiresAt);window.__mobileFixturePublish();window.__mobileBridge.reply({id,...result});}
          catch(error){window.__mobileBridge.reply({id,ok:false,message:error.message});}
        });
        window.__mobileFixturePublish();
      })()`);
      heartbeat = setInterval(() => { if (!studio.isDestroyed()) void studio.webContents.executeJavaScript("window.__mobileFixturePublish()"); }, 500);
      hub = network.createNetworkOutputServer({ operatorPin: "58319427", assetDirectory: path.join(root, "assets/mobile") });
      await new Promise(resolve => hub.listen(0, "127.0.0.1", resolve));
      phone = new BrowserWindow({ width: 390, height: 844, show: false, useContentSize: true, webPreferences: { backgroundThrottling: false } });
      await phone.loadURL(`http://127.0.0.1:${hub.address().port}/operator`);
      await js(`document.getElementById('pin').value='58319427';document.getElementById('login-form').requestSubmit()`);
      await until(`document.getElementById('connection').textContent==='Connected'`, "phone sign-in");
      assert(await js(`document.getElementById('desk').hidden===false`), "PIN unlock reaches the live mobile desk");
      assert(await js(`document.documentElement.scrollWidth<=innerWidth`), "390px phone layout has no horizontal overflow");
      await until(`document.getElementById('program-image').naturalWidth>0`, "Program confidence picture");
      assert(await js(`!document.getElementById('program-image').hidden`), "Authenticated Program picture appears on the phone");
      await wait(500);
      // A hidden window's first capture can contain its previous compositor frame.
      await phone.webContents.capturePage(); await wait(100);
      fs.writeFileSync(path.join(root, "tmp/mobile-phone.png"), (await phone.webContents.capturePage()).toPNG());
      await js(`document.querySelector('[data-tab=text]').click();document.getElementById('text-body').value='Welcome to church';document.getElementById('text-form').requestSubmit()`);
      await until(`document.getElementById('toast').textContent.includes('slide(s) ready')`, "stage announcement");
      const staged = await studio.webContents.executeJavaScript(`import('/store/useAppStore.ts').then(({useAppStore:s})=>({active:s.getState().settings.lowerThird.activeSlideId,live:s.getState().settings.lowerThird.programSlideId}))`);
      assert(staged.active && !staged.live, "Phone stages text without changing live presentation text");
      await until(`document.querySelector('#slide-cards button:not(:disabled)')`, "show text enabled"); await js(`const card=document.querySelector('#slide-cards button');card.click();card.click()`);
      await until(`document.getElementById('toast').textContent==='Slide is live.'`, "show text");
      assert(await studio.webContents.executeJavaScript(`import('/store/useAppStore.ts').then(({useAppStore:s})=>s.getState().settings.lowerThird.programSlideId===s.getState().settings.lowerThird.activeSlideId)`), "Phone commits staged text to the real Program store");
      await js(`document.querySelector('[data-tab=scripture]').click();document.getElementById('reference').value='Psalm 23:1';document.getElementById('scripture-form').requestSubmit()`);
      await until(`document.getElementById('toast').textContent.includes('Psalm 23:1 slides ready')`, "scripture lookup");
      await until(`document.getElementById('slide-cards').textContent.includes('Psalm 23:1')`, "scripture cue state refresh");
      assert(await js(`document.getElementById('slide-cards').textContent.includes('Psalm 23:1')`), "Scripture loaded through the desktop adapter appears in presentation cues");
      await until(`document.querySelector('#verse-grid button') && !document.getElementById('verse-live').disabled`, "Bible navigator ready");
      await js(`const book=document.getElementById('bible-book');book.value='John';book.onchange();const chapter=document.getElementById('bible-chapter');chapter.value='3';chapter.onchange();const verse=document.querySelector('[aria-label="John 3:16"]');verse.click();verse.click()`);
      await until(`document.getElementById('toast').textContent.includes('John 3:16 is in Preview and live')`, "double tap on verse");
      const liveReference = () => studio.webContents.executeJavaScript(`import('/store/useAppStore.ts').then(({useAppStore:s})=>{const l=s.getState().settings.lowerThird;return l.activeSlideId===l.programSlideId && l.slides.find(x=>x.id===l.programSlideId)?.reference})`);
      assert(await liveReference()==='John 3:16',"Double-tapped verse reaches Preview and Program together");
      await js(`document.querySelector('[data-tab=service]').click()`);
      await until(`document.getElementById('service-item').value==='opening' && !document.getElementById('service-live').disabled`, "schedule items");
      await js(`const choice=document.querySelectorAll('#service-cards button')[1];choice.click();choice.click()`);
      await until(`document.getElementById('toast').textContent==='Service cue is live.'`, "stage scheduled hymn");
      assert(await studio.webContents.executeJavaScript(`import('/store/useAppStore.ts').then(({useAppStore:s})=>{const l=s.getState().settings.lowerThird;return l.slides.find(x=>x.id===l.activeSlideId)?.text==='Second verse' && l.slides.find(x=>x.id===l.programSlideId)?.text==='Second verse'})`), "Double-clicking the visible hymn slide shows it on Program");
      await until(`!document.getElementById('previous-slide').disabled`, "previous slide available");
      await js(`document.getElementById('previous-slide').click()`);
      await until(`document.getElementById('live-slide').textContent.includes('First verse') && !document.getElementById('next-slide').disabled`, "previous live verse");
      await js(`document.getElementById('next-slide').click()`);
      await until(`document.getElementById('live-slide').textContent.includes('Second verse') && !document.getElementById('service-live').disabled`, "next live verse");
      for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1050, 650], [1366, 768], [1920, 1080]]) {
        phone.webContents.enableDeviceEmulation({ screenPosition: "desktop", viewSize: { width, height }, scale: 1 });
        await until(`innerWidth === ${width}`, "controller viewport");
        for (const tab of ["service", "text"]) {
          await js(`document.querySelector('[data-tab=${tab}]').click()`);
          const selector = tab === "service" ? "#service-cards" : "#slide-cards";
          await until(`document.querySelector('${selector}').textContent.includes('PraisePraise')`, "long slide content");
          const measurements = await js(`(() => {
            const list = document.querySelector('${selector}');
            const cards = [...list.children];
            const long = cards.find(card => card.textContent.includes('PraisePraise'));
            const rect = long.getBoundingClientRect();
            return [long.clientHeight, long.scrollHeight, list.clientWidth, list.scrollWidth,
              cards.every(card => card.scrollHeight <= card.clientHeight + 1 && card.scrollWidth <= card.clientWidth + 1),
              rect.left >= 0 && rect.right <= innerWidth && long.textContent.endsWith(' end')];
          })()`);
          assert(measurements[4] && measurements[5] && measurements[2] >= measurements[3],
            `${tab} full slide text fits at ${width}×${height} (${measurements})`);
        }
      }
      phone.webContents.disableDeviceEmulation();
      await js(`document.querySelector('[data-tab=service]').click()`);
      await until(`document.getElementById('service-item').value==='opening'`, "schedule restored");
      await js(`const group=document.getElementById('service-group');group.value='songs';group.onchange();document.getElementById('service-live').click()`);
      await until(`document.getElementById('toast').textContent==='Song is live.'`, "song library live cue");
      await studio.webContents.executeJavaScript(`(async()=>{
        const {useAppStore:store}=await import('/store/useAppStore.ts');
        store.getState().setSettings({...store.getState().settings,scriptureSourceId:'test-offline'});
        window.dualcast.getScriptureLibraryCatalog=async()=>({libraryId:'test-offline',books:[{name:'Psalms',chapters:[{number:23,verses:[1,4]}]}]});
      })()`);
      await js(`document.querySelector('[data-tab=scripture]').click()`);
      await until(`document.querySelector('[aria-label="Psalms 23:4"]')`, "offline verse selection");
      assert(await js(`document.querySelectorAll('#verse-grid button').length===2`), "Offline Bible picker respects missing verse numbers");
      await js(`document.querySelector('[data-tab=ticker]').click();document.getElementById('ticker-text').value='Prayer meeting Wednesday';document.getElementById('ticker-speed').value='75';document.getElementById('ticker-form').requestSubmit()`);
      await until(`document.getElementById('toast').textContent==='Program ticker updated.'`, "ticker apply");
      assert(await studio.webContents.executeJavaScript(`import('/store/useAppStore.ts').then(({useAppStore:s})=>s.getState().programSources['program:ticker'].data.text==='Prayer meeting Wednesday')`), "Phone changes only the committed Program ticker");
      await js(`document.querySelector('[data-tab=live]').click()`);
      await until(`!document.getElementById('take').disabled`, "scene controls enabled");
      await js(`[...document.querySelectorAll('.scene')].find(tile=>tile.textContent.includes('Pulpit camera')).querySelectorAll('button')[1].click()`);
      await until(`document.getElementById('program-name').textContent==='Pulpit camera'`, "camera switch");
      assert(await studio.webContents.executeJavaScript(`import('/store/useAppStore.ts').then(({useAppStore:s})=>s.getState().programSceneId==='close')`), "Camera scene changes reach Program through HTTP and Electron IPC");
      for (const [width, height] of [[320, 740], [768, 1024], [1024, 768], [1366, 768]]) {
        phone.setContentSize(width, height); await wait(150);
        assert(await js(`document.documentElement.scrollWidth<=innerWidth`), `${width}×${height} layout has no horizontal overflow`);
      }
      phone.webContents.enableDeviceEmulation({ screenPosition: "desktop", viewSize: { width: 1366, height: 768 }, scale: 1 });
      await until(`innerWidth === 1366`, "desktop viewport");
      assert(await js(`document.querySelector(".confidence").getBoundingClientRect().left >= document.querySelector(".workspace").getBoundingClientRect().right`), "Desktop monitor sits beside the controls");
      phone.webContents.disableDeviceEmulation();
      phone.setContentSize(320, 740);
      for (const tab of ["service", "text", "scripture", "ticker", "display", "more"]) {
        await js(`document.querySelector('[data-tab=${tab}]').click()`); await wait(50);
        assert(await js(`document.documentElement.scrollWidth<=innerWidth`), `${tab} controls fit a 320px phone`);
      }
      await js("document.getElementById('hide-lower').click()");
      await until("document.getElementById('hide-lower').textContent==='Show lower third' && !document.getElementById('hide-lower').disabled", "persistent visibility control");
      await js("document.getElementById('hide-lower').click()");
      await until("document.getElementById('hide-lower').textContent==='Hide lower third'", "restore from any tab");
      await js(`document.querySelector('[data-tab=live]').click()`); phone.setContentSize(1024, 768); await wait(150);
      fs.writeFileSync(path.join(root, "tmp/mobile-tablet.png"), (await phone.webContents.capturePage()).toPNG());
      await js(`document.querySelector('[data-tab=text]').click();
        (()=>{const dt=new DataTransfer();dt.items.add(new File(['Imported chorus'],'Worship.txt'));
        const file=document.getElementById('lyrics-file');file.files=dt.files;file.dispatchEvent(new Event('change'))})()`);
      await until("document.getElementById('text-body').value==='Imported chorus'", "device song import");
      await js("document.getElementById('save-song').click()");
      await until("document.getElementById('file-note').textContent.includes('Song saved')", "save lyrics");
      assert(await studio.webContents.executeJavaScript("savedLyrics.title==='Worship' && savedLyrics.text==='Imported chorus'"), "Device lyrics reach studio library bridge");
      await js("document.getElementById('text-form').requestSubmit()");
      await until("document.getElementById('slide-cards').textContent.includes('Imported chorus') && !document.getElementById('edit-slide').disabled", "lyrics converted");
      await js("document.getElementById('edit-slide').click();document.getElementById('edit-body').value='Edited chorus';document.getElementById('edit-form').requestSubmit()");
      await until("document.getElementById('slide-cards').textContent.includes('Edited chorus') && !document.getElementById('editor').open", "edit slide");
      await js("document.getElementById('selected-live').click()");
      await until("document.getElementById('live-slide').textContent.includes('Edited chorus') && !document.getElementById('delete-slide').disabled", "edited slide live");
      await js("document.getElementById('delete-slide').click()");
      assert(await js("document.getElementById('confirm-title').textContent.includes('live slide')"), "Live deletion requires confirmation");
      await js("document.querySelector('#confirm [value=confirm]').click()");
      await until("!document.getElementById('slide-cards').textContent.includes('Edited chorus') && !document.getElementById('edit-slide').disabled", "confirmed removal");
      await js(`document.querySelector('[data-tab=scripture]').click();document.getElementById('manual-ref').value='Psalm 23:1';document.getElementById('manual-body').value='<p>Manual passage</p>';document.getElementById('manual-form').requestSubmit()`);
      await until("document.getElementById('slide-cards').textContent.includes('Manual passage')", "typed passage");
      await js(`document.querySelector('[data-tab=display]').click()`);
      await until("!document.getElementById('display-tools').hidden && !document.querySelector('#style-form button').disabled", "display controls");
      await js("document.getElementById('preset').selectedIndex=1;document.getElementById('style-form').requestSubmit()");
      await until("document.getElementById('font-target').value==='content'", "designer preset");
      await js("document.getElementById('size').value=41;document.getElementById('font-form').requestSubmit()");
      await until("document.getElementById('display-note').textContent.includes('Typography saved')", "font update");
      await js("document.getElementById('base').value='#123456';document.getElementById('bg-form').requestSubmit()");
      await until("document.getElementById('display-note').textContent.includes('Background updated')", "background update");
      assert(await studio.webContents.executeJavaScript(`import('/store/useAppStore.ts').then(({useAppStore:s})=>{const settings=s.getState().settings;return settings.lowerThird.design.content.fontSize===41 && settings.displayBackgrounds.program.color==='#123456'})`), "Remote font and background persist in studio settings");
      await js(`(async()=>{
        const dt=new DataTransfer(), canvas=document.createElement('canvas');
        const blob=await new Promise(resolve=>canvas.toBlob(resolve));
        dt.items.add(new File([blob],'Sunday.png',{type:'image/png'}));
        document.getElementById('bg-file').files=dt.files;
        document.getElementById('bg-upload').click();
      })()`);
      await until("document.getElementById('bg-message').textContent.startsWith('Uploaded.')", "phone image upload");
      assert(await js("document.getElementById('asset').selectedOptions[0].textContent.includes('Sunday.png')"), "Uploaded image selected for application");
      clearInterval(heartbeat); network.updateRemoteControlState(null);
      await until(`!document.getElementById('offline').hidden`, "disconnected banner");
      assert(await js(`[...document.querySelectorAll('[data-control]')].every(button=>button.disabled)`), "Disconnected studio disables every production control");
      await js(`document.getElementById('lock').click()`);
      await until(`document.getElementById('desk').hidden`, "lock sign-out");
      assert(await js(`!document.getElementById('login').hidden`), "Lock revokes the session and returns to sign-in");
      console.log(JSON.stringify({ ok: true, checks: results, screenshots: ["tmp/mobile-phone.png", "tmp/mobile-tablet.png"] }, null, 2));
      app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
    finally { clearInterval(heartbeat); hub?.closeAllConnections(); hub?.close(); phone?.destroy(); studio?.destroy(); }
  });
}
