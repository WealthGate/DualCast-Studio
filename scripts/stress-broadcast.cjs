// Run with node scripts/stress-broadcast.cjs [seconds] [--contention] [--separate] [--fps=25].
// Hidden test windows use their own profile. Only generated media reaches loopback.
const fs = require("node:fs"), path = require("node:path");
const {spawn, spawnSync} = require("node:child_process");
const {createInterface} = require("node:readline");
const {setTimeout: wait} = require("node:timers/promises");
const root = path.resolve(__dirname,".."), velora = path.join(root,"OpenChurchAudioStudio");
const ffmpeg = require("ffmpeg-static");
const seconds = Number(process.argv[2] || 7200);
const fps = Number(process.env.TEST_FPS || process.argv.find(v=>v.startsWith("--fps="))?.slice(6) || 30);
if (![15,24,25,30,50,60].includes(fps)) throw Error("Unsupported test rate");
if (!Number.isInteger(seconds) || seconds<30 || seconds>10800) throw Error("Use 30 to 10800 seconds.");
const localScratch=process.argv.includes("--local-temp");
const dir = process.env.BROADCAST_TEST_DIR || (localScratch
  ? fs.mkdtempSync(path.join(require("node:os").tmpdir(),"oc-broadcast-"))
  : path.join(root,"tmp","broadcast-"+Date.now()));
const file = name => path.join(dir,name);
const log = (event,fields={}) => {
  const entry = JSON.stringify({at:Date.now(),event,...fields});
  fs.appendFileSync(file("events.jsonl"),entry+"\n");
  if (event!=="metrics") console.log(entry);
};
async function prepare(){
  fs.mkdirSync(dir,{recursive:true});
  const evidence=localScratch?path.join(root,"tmp","broadcast-"+Date.now()):dir;
  if(localScratch)fs.mkdirSync(evidence);
  fs.mkdirSync(file("profile"),{recursive:true});
  fs.mkdirSync(file("mixer-profile"),{recursive:true});
  console.log(evidence);
  if(localScratch)console.log("Working directory",dir);
  const esbuild=require("esbuild");
  const build=(options)=>esbuild.build({...options,bundle:true,logLevel:"warning"});
  await build({entryPoints:[path.join(root,"electron/services/streamingService.ts"),path.join(root,"electron/services/velora.ts")],
    platform:"node",external:["electron","ffmpeg-static","electron-log"],format:"cjs",outdir:dir,outExtension:{".js":".cjs"},
    plugins:[{name:"isolated-feed",setup(b){
      b.onResolve({filter:/^(ffmpeg-static|electron-log)(\/.*)?$/},args=>({path:require.resolve(args.path),external:true}));
      b.onLoad({filter:/services[\\/]velora.ts$/},args=>({
      contents:fs.readFileSync(args.path,"utf8").replace("join(homedir(),","join(__dirname,"),loader:"ts"
    }))}}]});
  await build({entryPoints:[path.join(root,"src/renderer/main.tsx")],outfile:file("studio.js"),platform:"browser",format:"iife",
    jsx:"automatic",define:{"process.env.NODE_ENV":'"production"',"import.meta.env.PROD":"false"},
    plugins:[{name:"broadcast-probe",setup(b){
      b.onResolve({filter:/\?url$/},args=>({path:args.path,namespace:"unused-worklet"}));
      b.onLoad({filter:/.*/,namespace:"unused-worklet"},()=>({contents:"export default ''"}));
      b.onLoad({filter:/utils[\\/]velora.ts$/},args=>({loader:"ts",contents:fs.readFileSync(args.path,"utf8")
        .replace("const pcm = new DataView", "window.probePCM(bytes, timing.start-context.currentTime); const pcm = new DataView")}));
      b.onLoad({filter:/renderer[\\/]App.tsx$/},args=>({loader:"tsx",contents:fs.readFileSync(args.path,"utf8")
        .replace("const streamer = useProgramStreamer(programCanvasRef);","const streamer = useProgramStreamer(programCanvasRef); window.outputController = streamer;")}));
      b.onLoad({filter:/renderer[\\/]main.tsx$/},args=>({loader:"tsx",contents:fs.readFileSync(args.path,"utf8")
        .replace("installDevelopmentBridge();","installDevelopmentBridge(); Object.assign(window.dualcast, window.localStream);")
        +"\nimport {useAppStore} from './store/useAppStore'; import {onCanvasFrame} from './utils/canvasFrames'; window.testStudio={useAppStore,onCanvasFrame};"}));
    }}]});
  fs.writeFileSync(file("index.html"),'<html><head><meta charset="UTF-8"><link rel="stylesheet" href="studio.css"></head><body><div id="root"></div><script src="studio.js"></script></body></html>');
  fs.writeFileSync(file("preload.cjs"),"("+preload.toString()+")()");
  const video=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","testsrc2=size=1280x720:rate=30","-t","20","-c:v","libx264","-threads","2","-preset","veryfast","-crf","21","-an",file("motion.mp4")],{encoding:"utf8",windowsHide:true});
  if(video.status!==0)throw Error(video.stderr);
  // Continuous bed plus a clearly separated 200 ms marker every five seconds.
  const rate=48000, block=Buffer.alloc(rate*5*2), blocks=Math.ceil((seconds+180)/5);
  for(let i=0;i<block.length/2;i++){
    const t=i/rate, x=.028*Math.sin(t*440*Math.PI)+.013*Math.sin(t*660*Math.PI)+(t>=2 && t<2.2?.44*Math.sin(t*1800*Math.PI):0);
    block.writeInt16LE(Math.round(32767*x),2*i);
  }
  const head=Buffer.alloc(44);
  head.write("RIFF");head.writeUInt32LE(36+block.length*blocks,4);head.write("WAVEfmt ",8);
  head.writeUInt32LE(16,16);head.writeUInt16LE(1,20);head.writeUInt16LE(1,22);
  head.writeUInt32LE(rate,24);head.writeUInt32LE(rate*2,28);head.writeUInt16LE(2,32);head.writeUInt16LE(16,34);
  head.write("data",36);head.writeUInt32LE(block.length*blocks,40);
  const fd=fs.openSync(file("probe.wav"),"wx");
  fs.writeSync(fd,head);for(let i=0;i<blocks;i++)fs.writeSync(fd,block);fs.closeSync(fd);
  // Keep measurement and decoding outside the application's CPU limit.
  const receiver=await require("./stress-receiver.cjs")({log,file,ffmpeg,seconds});
  receiver.first.then(()=>{
    const start=Date.now();
    log("start",{seconds});receiver.schedule();fs.writeFileSync(file("started"),String(start));
  });
  const env={...process.env,BROADCAST_TEST_DIR:dir,BROADCAST_PORT:String(receiver.port),
    TEST_FPS:String(fps),
    TEST_MIXER:process.argv.includes("--separate")?require(path.join(velora,"node_modules/electron")):"",
    TEST_CONTENTION:process.argv.includes("--contention")?"yes":"no",
    TEST_ELECTRON:require("electron"),TEST_ENTRY:__filename,TEST_SECONDS:String(seconds)};
  delete env.ELECTRON_RUN_AS_NODE;
  const cores=require("node:os").cpus().length;
  const mask=process.argv.includes("--four-cpus")&&cores>=9?340:cores>=9?272:cores>=5?20:3;
  const command=process.platform==="win32" ? ["powershell.exe","-NoProfile","-NonInteractive","-Command",
    '$ErrorActionPreference="Stop"; $p=Get-Process -Id $PID; $p.ProcessorAffinity=[intptr]'+mask+'; Write-Output $p.ProcessorAffinity; $child=Start-Process -FilePath $env:TEST_ELECTRON -ArgumentList @(([char]34+$env:TEST_ENTRY+[char]34),$env:TEST_SECONDS) -WindowStyle Hidden -PassThru; $child.WaitForExit(); exit $child.ExitCode']
    : [env.TEST_ELECTRON,__filename,String(seconds)];
  log("limits",{cores,affinity:process.platform==="win32"?mask:null,fps,separate:Boolean(env.TEST_MIXER),awakeStreaming:true});
  const cpu=()=>require("node:os").cpus().map(c=>c.times);
  let before=cpu();
  const sampler=setInterval(()=>{
    const after=cpu();
    const usage=after.map((now,i)=>{
      const old=before[i]||now;
      const sum=Object.keys(now).reduce((s,k)=>s+now[k]-old[k],0);
      return sum?Math.round(100*(1-(now.idle-old.idle)/sum)):0;
    });
    before=after;
    fs.appendFileSync(file("cpu.jsonl"),JSON.stringify({at:Date.now(),cores:usage,free:Math.round(require("node:os").freemem()/1048576)})+"\n");
  },5000);
  try {
    const child=spawn(command[0],command.slice(1),{env,stdio:"inherit",windowsHide:true});
    process.exitCode=(await require("node:events").once(child,"exit"))[0]??1;
  } finally {
    clearInterval(sampler);
    await receiver.stop();
    if(localScratch)for(const name of ["events.jsonl","started","mixer.jsonl","decoder.csv","cpu.jsonl"]){
      if(fs.existsSync(file(name)))fs.copyFileSync(file(name),path.join(evidence,name));
    }
  }
}
function preload(){
  const {ipcRenderer:ipc,contextBridge:bridge}=require("electron");
  bridge.exposeInMainWorld("localStream",{
    startStream:p=>ipc.invoke("local-start",p),stopStream:()=>ipc.invoke("local-stop"),
    sendStreamChunk:data=>ipc.invoke("local-data",data),
    onStreamStatus:fn=>{const cb=(_,p)=>fn(p);ipc.on("local-status",cb);return()=>ipc.off("local-status",cb)}
  });
  bridge.exposeInMainWorld("veloraB1",(fn,bus=1)=>{
    const cb=(_,rate,data)=>fn(rate,data);
    ipc.on("velora:audio",cb);ipc.send("velora:toggle",true,bus);
    return()=>{ipc.off("velora:audio",cb);ipc.send("velora:toggle",false,bus)};
  });
}
async function configureStudio(port,url,fps){
  const {useAppStore:store,onCanvasFrame}=window.testStudio;
  let previous=0;
  window.pcmCount=window.pcmGap=0;
  window.probePCM=(bytes,lead)=>{
    window.lead=Math.round(1000*lead);
    const now=Date.now();
    if(previous)window.pcmGap=Math.max(window.pcmGap,now-previous);
    previous=now;
    window.pcmCount++;
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let i=0;i<bytes.length;i+=20)
      if(Math.abs(data.getInt16(i,true))>6000){window.pulseEnd=now+100;break}
  };
  const settings={...store.getState().settings,audioMode:"microphone",microphoneDeviceId:"velora:b1",
    microphoneGain:1,microphoneMuted:false,masterAudioGain:1,outputResolution:fps>30?"1080p":"720p",frameRate:fps,
    streamPreset:fps>30?"high":"low",streamResolution:fps>30?"1080p":"720p",streamFps:fps,streamAutoRecover:true,streamPassthrough:true,streamEncoder:"x264"};
  store.setState({settings,transitionType:"cut",isFrozen:false,isCutToBlack:false});
  const video={id:"movie",type:"video",name:"Moving test card",enabled:true,audioEnabled:false,
    rect:{x:0,y:0,width:100,height:100},data:{url,loop:true}};
  const scene={id:"test",name:"Test",sourceIds:[video.id]};
  store.getState().setStudioState({sources:{movie:video},scenes:[scene],groups:[],programSceneId:scene.id,previewSceneId:scene.id});
  await new Promise(resolve=>setTimeout(resolve,5000));
  const canvas=document.querySelector(".program-pane canvas"),ctx=canvas.getContext("2d");
  if(canvas.width!==(fps>30?1920:1280)||canvas.height!==(fps>30?1080:720))throw Error("Incorrect Program raster");
  let count=0, then=0, worst=0, slow=0;
  if (!window.pcmCount) throw Error("No Velora B1 audio at Program input");
  onCanvasFrame(canvas,now=>{
    if(then){worst=Math.max(worst,now-then);if(now-then>100)slow++;}
    count++;then=now;
    ctx.save();ctx.fillStyle=Date.now()<window.pulseEnd?"white":"black";ctx.fillRect(0,0,96,96);ctx.restore();
  });
  window.probeStats=()=>{
    const result={count,worst:Math.round(worst),slow,state:window.outputController.status,pcm:window.pcmCount,pcmGap:window.pcmGap,lead:window.lead};
    worst=slow=window.pcmGap=0;return result;
  };
  return window.outputController.startStream([{id:"local",name:"Local receiver",rtmpUrl:"rtmp://127.0.0.1:"+port+"/live",enabled:true,streamKey:"probe"}]);
}
async function desktop(){
  const {app,BrowserWindow,ipcMain,powerSaveBlocker}=require("electron");
  const mixerOnly=process.env.TEST_ROLE==="mixer";
  const separate=!!process.env.TEST_MIXER;
  app.setPath("userData",file(mixerOnly?"mixer-profile":"profile"));
  app.commandLine.appendSwitch("autoplay-policy","no-user-gesture-required");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  await app.whenReady();
  // Mirror the default awakeStreaming policy in electron/services/ipc.ts.
  const blocker=powerSaveBlocker.start(mixerOnly?"prevent-app-suspension":"prevent-display-sleep");
  const service=mixerOnly?null:require(file("streamingService.cjs"));
  const makeWindow=preload=>new BrowserWindow({show:false,width:1420,height:920,webPreferences:{preload,backgroundThrottling:false,contextIsolation:true}});
  const mixer=separate&&!mixerOnly?null:makeWindow(path.join(velora,"preload.cjs"));
  const studio=mixerOnly?null:makeWindow(file("preload.cjs"));
  const run=(win,fn,...args)=>win.webContents.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")",true);
  for(const [name,win] of [["mixer",mixer],["studio",studio]]){
    if(!win)continue;
    win.webContents.on("render-process-gone",(_,details)=>log("crash",{name,details}));
    win.webContents.on("console-message",e=>{if(e.level==="error")log("renderer-error",{name,message:e.message.slice(0,300)})});
    win.webContents.session.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  }
  let finishing=false;
  let events=0,playing=false,stopMixer,mixerProcess;
  if(mixer){
  const engine=spawn(path.join(velora,"bin/ocas.exe"),["--null"],{windowsHide:true,stdio:["pipe","pipe","pipe"]});
  const send=line=>{if(engine.stdin.writable)engine.stdin.write(line+"\n")};
  const bridge=require(path.join(velora,"bridge.cjs"))(send,dir,1,()=>engine);
  const notify=line=>mixer.webContents.send("event",line);
  createInterface({input:engine.stdout}).on("line",line=>{
    if(line.startsWith("pcm "))return bridge.pcm(line);
    if(line.startsWith("events "))events=Number(line.split(" ")[1]);
    if(line==="play")playing=true;
    if(line==="pause" || line==="stopped")playing=false;
    if(/^(error|running|stopped|play|pause)/.test(line))log("engine",{line});
    if(!mixer.isDestroyed())notify(line);
  });
  engine.on("exit",code=>log("engine-exit",{code}));
  engine.stderr.on("data",d=>log("engine-error",{error:d.toString().slice(-300)}));
  ipcMain.on("boot",()=>{notify("beginList");send("list")});
  ipcMain.handle("updates",()=>({current:require(path.join(velora,"package.json")).version,automatic:false}));
  ipcMain.handle("login",()=>false);
  ipcMain.handle("studio",()=>false);
  ipcMain.handle("bridge",async(_,on)=>{if(on)await bridge.start();else bridge.stop();return !!on});
  ipcMain.on("command",(_,cmd)=>{
    if(cmd.startsWith("start "))send("track "+file("probe.wav"));
    if(/^(start |set |wire |poll$|stop$|play$|pause$)/.test(cmd))send(cmd);
  });
  await mixer.loadFile(path.join(velora,"index.html"));
  await run(mixer,async()=>{
    const until=async predicate=>{for(let n=0;n<150;n++){if(predicate())return;await new Promise(r=>setTimeout(r,50))}throw Error("Mixer startup timed out")};
    await until(()=>ready);
    trackName="probe.wav";state.period=512;state.rate=48000;
    const track=state.channels[5];track.fx=structuredClone(library.find(x=>x.name==="Small Choir").fx);
    track.preset="Small Choir";track.singer=true;track.mask=3;
    state.finishStyle=6;state.finishScope=0;applyFinish();draw();
    document.querySelector("#start").click();await until(()=>running);
    await audio.bridge(true,1);audio.command("play");
    setInterval(()=>{if(running&&document.hidden)audio.command("poll")},50);
  });
  log("mixer-process",{main:process.pid,engine:engine.pid,renderer:mixer.webContents.getOSProcessId()});
  stopMixer=()=>{bridge.stop();send("stop");engine.stdin.end()};
  if(mixerOnly){
    const deadline=Date.now()+(seconds+120)*1000;
    while(!fs.existsSync(file("stop-mixer")) && Date.now()<deadline){
      try {process.kill(Number(process.env.TEST_PARENT),0)} catch {break}
      const metrics=app.getAppMetrics();
      fs.appendFileSync(file("mixer.jsonl"),JSON.stringify({at:Date.now(),events,playing,
        rssMiB:Math.round(metrics.reduce((s,v)=>s+v.memory.workingSetSize,0)/1024),
        cpu:metrics.reduce((s,v)=>s+v.cpu.percentCPUUsage,0)})+"\n");
      await wait(1000);
    }
    stopMixer();await wait(500);powerSaveBlocker.stop(blocker);app.exit(0);return;
  }
  } else {
    mixerProcess=spawn(process.env.TEST_MIXER,[__filename,String(seconds)],{
      env:{...process.env,TEST_ROLE:"mixer",TEST_PARENT:String(process.pid)},stdio:"ignore",windowsHide:true
    });
    stopMixer=()=>fs.writeFileSync(file("stop-mixer"),"1");
    app.once("will-quit",stopMixer);
    for(let i=0;!fs.existsSync(file("mixer.jsonl"));i++){
      if(i>450 || mixerProcess.exitCode!==null)throw Error("Separate mixer startup failed");
      await wait(100);
    }
  }
  const port=Number(process.env.BROADCAST_PORT);
  require(file("velora.cjs")).registerVelora(studio.webContents);
  let status="";
  service.setStreamStatusPublisher(p=>{
    if(!studio.isDestroyed())studio.webContents.send("local-status",p);
    if(status!==p.status||p.restartRequired){log("stream",{status:p.status,reason:p.message,restart:p.restartRequired});status=p.status}
  });
  ipcMain.handle("local-start",(_,p)=>{
    if(p.destinations.length!==1||p.destinations[0].rtmpUrl!=="rtmp://127.0.0.1:"+port+"/live")throw Error("Local destinations only");
    log("capture",{copy:p.copyVideo,fps:p.fps,resolution:p.resolution});return service.startStreaming(p)
  });
  ipcMain.handle("local-data",(_,data)=>service.sendStreamChunk(data));
  ipcMain.handle("local-stop",()=>service.stopStreaming());
  await studio.loadFile(file("index.html"));await wait(1200);
  log("processes",{main:process.pid,studio:studio.webContents.getOSProcessId(),mixer:mixerProcess?.pid||process.pid});
  const result=await run(studio,configureStudio,port,require("node:url").pathToFileURL(file("motion.mp4")).href,fps);
  if(!result.ok)throw Error(JSON.stringify(result));
  for(let i=0;!fs.existsSync(file("started"));i++){
    if(i>300)throw Error("No receiver video");
    await wait(100);
  }
  const end=Number(fs.readFileSync(file("started"),"utf8"))+seconds*1000;
  // Optional bounded, single-threaded competing encode. Inherits the same
  // affinity as the two studios. Do not save a second copy of the video.
  if (process.env.TEST_CONTENTION==="yes" && seconds>=300 && process.platform==="win32") {
    setTimeout(()=>{
      const load=spawn(ffmpeg,["-nostdin","-loglevel","error","-stream_loop","-1","-re","-threads","1",
        "-i",file("motion.mp4"),"-t","110","-an","-filter_threads","1","-c:v","libx264",
        "-preset","fast","-threads","1","-f","null","-"],{windowsHide:true,stdio:"ignore"});
      log("contention",{pid:load.pid});
      const stop=setTimeout(()=>load.kill(),120000);
      load.once("exit",code=>{clearTimeout(stop);log("contention-end",{code})});
    },85000);
  }
  let sampling=false;
  const sample=async()=>{
    if(sampling||finishing)return;
    sampling=true;
    try{
      const probe=await run(studio,()=>window.probeStats());
      const metrics=app.getAppMetrics();
      const extra=separate?JSON.parse(fs.readFileSync(file("mixer.jsonl"),"utf8").trim().split("\n").at(-1)):{events,playing,rssMiB:0,cpu:0};
      log("metrics",{...probe,events:extra.events,playing:extra.playing&&(!separate||Date.now()-extra.at<4000),
        rssMiB:extra.rssMiB+Math.round(metrics.reduce((s,v)=>s+v.memory.workingSetSize,0)/1024),
        gpuMiB:Math.round((metrics.find(v=>v.type==="GPU")?.memory.workingSetSize||0)/1024),
        cpu:Math.round(metrics.reduce((s,v)=>s+v.cpu.percentCPUUsage,extra.cpu))});
    }finally{sampling=false}
  };
  await sample();
  const timer=setInterval(()=>sample().catch(e=>log("probe-error",{message:e.message})),10000);
  await wait(Math.max(0,end-Date.now()));clearInterval(timer);await sample();finishing=true;log("end");
  await run(studio,()=>window.outputController.stopStream());
  await wait(3000);service.forceStopStreaming();stopMixer();
  if(mixerProcess && mixerProcess.exitCode===null)await Promise.race([require("node:events").once(mixerProcess,"exit"),wait(4000)]);
  await wait(500);powerSaveBlocker.stop(blocker);log("complete");app.exit(0);
}
if(process.versions.electron){
  desktop().catch(error=>{log("fatal",{error:error.stack});require("electron").app.exit(1)});
}else prepare().catch(error=>{console.error(error);process.exitCode=1});
