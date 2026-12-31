const {spawn}=require("node:child_process");
const {createServer,connect}=require("node:net");
const {createInterface}=require("node:readline");
const {setTimeout:wait}=require("node:timers/promises");

module.exports=async function receiver({log,file,ffmpeg,seconds}){
  const listen=async server=>{
    await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
    return server.address().port;
  };
  const reserve=createServer(), target=await listen(reserve);
  await new Promise(resolve=>reserve.close(resolve));
  let decoder,session=0,stopping=false,interrupted=false,paused=false,frames=0,started;
  const first=new Promise(resolve=>{started=resolve});
  const trace=require("node:fs").createWriteStream(file("decoder.csv"));
  // Collect the timestamps at decode time but write in batches so the
  // observer does not create a filesystem notification for every frame.
  let batch="";
  const record=packet=>{
    batch+=packet.join(",")+"\n";
    if(batch.length>=16384){trace.write(batch);batch=""}
  };
  const timers=[],sockets=new Set();
  const decode=()=>{
    if(stopping)return;
    const id=++session;
    decoder=spawn(ffmpeg,["-hide_banner","-nostats","-loglevel","info","-filter_threads","1","-threads","1",
      "-listen","1","-probesize","131072","-analyzeduration","500000","-i","rtmp://127.0.0.1:"+target+"/live/probe",
      "-vf","freezedetect=n=-45dB:d=0.25,crop=64:64:16:16,showinfo=checksum=1",
      "-af","ashowinfo,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level,ametadata=print:key=lavfi.astats.Overall.Peak_level",
      "-fps_mode","passthrough","-enc_time_base:v","1:1000","-f","null","-"],{windowsHide:true,stdio:["ignore","ignore","pipe"]});
    let video=0,audio=0,at,failures=0;
    log("decoder",{id,pid:decoder.pid});
    createInterface({input:decoder.stderr}).on("line",line=>{
      if(line.includes("Parsed_showinfo")&&line.includes("pts_time:")){
        const hit=/pts_time:\s*([-\d.e+]+).*mean:\[(\d+)/.exec(line);
        if(hit){
          if(!video++){log("picture",{id});started()}
          record([Date.now(),id,"v",hit[1],hit[2]]);
          frames++;
        }
      }else if(line.includes("Parsed_ashowinfo")){
        const pts=/pts_time:\s*([-\d.e+]+)/.exec(line);if(pts)at=pts[1];
      }else if(line.includes("lavfi.astats.Overall.Peak_level=")&&at!=null){
        record([Date.now(),id,"a",at,line.split("=").at(-1)]);audio++;at=null;
      }else if(/lavfi.freezedetect/.test(line))log("freeze",{id,line});
      else if(/error|invalid|failed|non.monoton/i.test(line) && ++failures<=8)log("decode-warning",{id,line});
    });
    decoder.on("close",code=>{
      log("decoder-exit",{id,code,video,audio,failures});
      if(!stopping)setTimeout(decode,60);
    });
  };
  decode();
  const proxy=createServer(client=>{
    if(interrupted){log("refused");client.destroy();return;}
    const upstream=connect(target,"127.0.0.1");
    const pair={client,upstream};sockets.add(pair);
    const close=()=>{if(sockets.delete(pair)){log("disconnect");client.destroy();upstream.destroy()}};
    for(const socket of [client,upstream]){socket.on("error",close);socket.on("close",close)}
    upstream.once("connect",()=>log("connect"));
    client.pipe(upstream);upstream.pipe(client);
    if(paused)client.pause();
  });
  const port=await listen(proxy);
  const schedule=()=>{
    const cases=seconds>=7200 ? [[180,"pause",2],[600,"cut",3],[1350,"cut",12],[2100,"pause",5],
      [3000,"cut",30],[3900,"pause",2],[4800,"cut",8],[5700,"cut",45],[6600,"pause",4]]
      : [[10,"pause",2],[22,"cut",3],[48,"cut",12],[110,"cut",30],[165,"pause",5],[225,"cut",45],[315,"cut",8],[365,"pause",4]];
    for(const [when,kind,duration] of cases){
      if(when+duration+4>=seconds)continue;
      timers.push(setTimeout(()=>{
        log("fault",{kind,duration});
        if(kind==="pause"){paused=true;for(const p of sockets)p.client.pause()}
        else {interrupted=true;for(const p of sockets){p.client.destroy();p.upstream.destroy()}}
        timers.push(setTimeout(()=>{
          interrupted=paused=false;
          for(const p of sockets)p.client.resume();
          log("restored",{kind});
        },duration*1000));
      },when*1000));
    }
  };
  return {port,schedule,first,frames:()=>frames,stop:async()=>{
    stopping=true;timers.forEach(clearTimeout);proxy.close();
    for(const p of sockets){p.client.destroy();p.upstream.destroy()}
    if(decoder.exitCode===null)decoder.kill();
    await wait(350);await new Promise(resolve=>trace.end(batch,resolve));
  }};
};
