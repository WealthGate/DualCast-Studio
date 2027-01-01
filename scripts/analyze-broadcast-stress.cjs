// Read an active or finished local stress run. Compare media PTS within each
// connection, but use arrival time for network outages and recovery latency.
const fs = require("node:fs"), path = require("node:path");
const { createInterface } = require("node:readline");
const dir = process.argv[2];
if (!dir) throw Error("Supply the tmp/broadcast-* run directory");
const file = name => path.join(dir, name);
const events = fs.readFileSync(file("events.jsonl"), "utf8").split("\n")
  .filter(line => line.endsWith("}")).map(line => JSON.parse(line)).sort((a,b) => a.at-b.at);
const by = event => events.filter(e => e.event === event);
const start = by("start")[0], end = by("end")[0];
if (!start) throw Error("The receiver has not started");
const round = n => Math.round(n * 100) / 100;
const elapsed = time => round((time - start.at) / 1000);
const metrics = by("metrics");
const percentile = (arr, q) => {
  if (!arr.length) return null;
  const sorted = [...arr].sort((a,b) => a-b);
  return round(sorted[Math.floor(q * (sorted.length - 1))]);
};
const ranges = arr => ({
  count: arr.length, min: percentile(arr,0), median: percentile(arr,.5),
  p95: percentile(arr,.95), max: percentile(arr,1)
});
const faults = by("fault").map((event, i) => {
  const restored = by("restored")[i];
  const stop = by("fault")[i+1]?.at ?? end?.at ?? Infinity;
  const picture = event.kind === "cut" && by("picture").find(e => e.at >= restored?.at && e.at < stop);
  const status = by("stream").find(e => e.at >= event.at && e.at < (restored?.at ?? stop) && e.status === "reconnecting");
  const liveDuringCut = by("stream").filter(e => e.at >= event.at && e.at < restored?.at && e.status === "live").length;
  return { at: event.at, t: elapsed(event.at), kind: event.kind, seconds: event.duration,
    restored: restored?.at, reconnected: picture ? picture.at : undefined, liveDuringCut,
    detectionMs: status ? status.at - event.at : null, resumeMs: null };
});
const planned = time => faults.some(f => f.kind === "cut" && time >= f.at && time <= (f.restored ?? Infinity));
const inRun = time => time >= start.at && time < (end?.at ?? Infinity);
const unexpectedDisconnects = by("disconnect").filter(e => inRun(e.at) && !planned(e.at)).map(e => elapsed(e.at));
const freezes = by("freeze").filter(e => e.line.includes("freeze_duration:")).map(e => ({
  t:elapsed(e.at), ms: Math.round(Number(e.line.split(": ").at(-1)) * 1000)
}));
function track() {
  return { count:0, first:null, last:null, maxGap:0, late:0, ties:0, reversals:0, markers:[], silent:0, silentRun:0, maxSilent:0 };
}
async function analyze() {
  const sessions = new Map(), lateFrames = [], silentRuns = [], rawPairs = [];
  let latest = 0, lastVideo = 0, worstArrivalMs = 0;
  for await (const line of createInterface({ input:fs.createReadStream(file("decoder.csv")) })) {
    const [time,id,kind,stamp,level] = line.split(",");
    if (!level || !["a","v"].includes(kind)) continue;
    const pts=Number(stamp), wall=Number(time), video=kind==="v";
    if (!Number.isFinite(pts)) continue;
    latest = wall;
    if (!sessions.has(id)) sessions.set(id, {id:Number(id), v:track(), a:track()});
    const tr=sessions.get(id)[kind];
    const gap=tr.count ? (pts-tr.last)*1000 : 0;
    // FFmpeg's printed pts_time has limited precision on long connections.
    if (tr.count && gap===0) tr.ties++;
    if (tr.count && gap<0) tr.reversals++;
    if (Math.round(gap) > (video ? 100 : 45)) {
      tr.late++;
      if (video) lateFrames.push({t:elapsed(wall),ms:Math.round(gap)});
    }
    tr.maxGap = Math.max(gap,tr.maxGap);
    tr.first ??= pts;
    tr.last = pts;
    tr.count++;
    if (video) {
      // A picture after a second outage cannot prove that the first one
      // recovered. Ignore data flushed by the decoder during shutdown.
      const fault = faults.findLast(f => f.at <= wall);
      if (fault && fault.resumeMs === null && wall >= fault.restored && inRun(wall)) {
        fault.resumeMs = wall - fault.restored;
        fault.arrivalGapMs = lastVideo ? wall - lastVideo : null;
      }
      if (lastVideo && !faults.some(f => f.at <= wall && lastVideo <= (f.restored ?? Infinity))) {
        worstArrivalMs = Math.max(worstArrivalMs, wall-lastVideo);
      }
      lastVideo = wall;
    } else {
      if (level === "-inf" || Number(level)<-55) {
        tr.silent++;
        tr.silentRun++;
        tr.maxSilent = Math.max(tr.maxSilent,tr.silentRun);
        if (tr.silentRun === 1) silentRuns.push({t:elapsed(wall),frames:1});
        else silentRuns.at(-1).frames++;
      } else tr.silentRun=0;
    }
    const marker = video ? Number(level)>160 : Number(level)>-16;
    if (marker && (!tr.markers.length || pts - tr.markers.at(-1).pts > 1)) {
      tr.markers.push({pts,t:elapsed(wall)});
    }
  }
  const connections = [...sessions.values()];
  for (const {id, v, a} of connections) {
    let index=0;
    for (const flash of v.markers) {
      while (index<a.markers.length && a.markers[index].pts<flash.pts-1) index++;
      const hit = a.markers[index];
      if (!hit || hit.pts>flash.pts+1) continue;
      rawPairs.push({id,t:flash.t,ms:Math.round((hit.pts-flash.pts)*1000)});
      index++;
    }
  }
  const sum = fn => connections.reduce((s,c)=>s+fn(c),0);
  const maximum = fn => connections.reduce((s,c)=>Math.max(s,fn(c)),0);
  const fps = ({v}) => v.count>1 ? round((v.count-1)/(v.last-v.first)) : null;
  const videoSeconds = sum(({v})=>v.last-v.first);
  const first = metrics[0], last = metrics.at(-1);
  const offsets = rawPairs.map(p=>p.ms);
  const runtime = elapsed(end?.at ?? latest);
  const report = {
    start: new Date(start.at).toISOString(), runtime, complete:Boolean(by("complete").length && end && runtime>=start.seconds),
    affinity: by("limits")[0], crashes: by("crash").length, errors: events.filter(e=>["fatal","renderer-error","engine-error","probe-error"].includes(e.event)),
    faults, unexpectedDisconnects, unexpectedWarnings:by("decode-warning").filter(e=>inRun(e.at)&& !planned(e.at)),
    connections:connections.map(c=>({id:c.id,frames:c.v.count,seconds:round(c.v.last-c.v.first),fps:fps(c),late:c.v.late,
      silent:c.a.silent,signals:c.a.markers.length,flashes:c.v.markers.length})),
    video:{frames:sum(c=>c.v.count),fps:round(sum(c=>Math.max(0,c.v.count-1))/videoSeconds),
      seconds:round(videoSeconds),maxGapMs:round(maximum(c=>c.v.maxGap)),over100ms:lateFrames.length,
      ties:sum(c=>c.v.ties),reversals:sum(c=>c.v.reversals),freezes:freezes.length,worstFreezeMs:percentile(freezes.map(f=>f.ms),1),
      worstArrivalMs,lastFrameBeforeEndMs:end?Math.max(0,end.at-lastVideo):null},
    audio:{frames:sum(c=>c.a.count),maxGapMs:round(maximum(c=>c.a.maxGap)),over45ms:sum(c=>c.a.late),
      ties:sum(c=>c.a.ties),reversals:sum(c=>c.a.reversals),silent:sum(c=>c.a.silent),silentRuns:silentRuns.length,
      maxSilentMs:round(maximum(c=>c.a.maxSilent)*1024/48),signals:sum(c=>c.a.markers.length),flashes:sum(c=>c.v.markers.length)},
    audioMinusVideoMs:{...ranges(offsets),firstMinute:percentile(rawPairs.filter(p=>p.t<60).map(p=>p.ms),.5),
      lastMinute:percentile(rawPairs.filter(p=>runtime-p.t<=60).map(p=>p.ms),.5),outside150ms:offsets.filter(n=>Math.abs(n)>150).length},
    program: first&&last ? {fps:round((last.count-first.count)*1000/(last.at-first.at)),
      samples:metrics.length, missedPolls:metrics.filter(m=>!m.playing).length,
      warmupEvents:first.events,engineEvents:last.events-first.events,pcmGapMs:percentile(metrics.slice(1).map(m=>m.pcmGap),1),
      rssMiB:ranges(metrics.map(m=>m.rssMiB)),initialMiB:first.rssMiB,lastMiB:last.rssMiB,
      cpuPercent:ranges(metrics.slice(1).map(m=>m.cpu)),leadMs:ranges(metrics.map(m=>m.lead).filter(Number.isFinite))}:null
  };
  console.log(JSON.stringify(report));
  if (end) {
    fs.writeFileSync(file("summary.json"), JSON.stringify(report,null,2)+"\n");
    fs.writeFileSync(file("details.json"), JSON.stringify({freezes, lateFrames, silentRuns, rawPairs}, null, 2)+"\n");
  }
}
analyze().catch(e=>{ console.error(e); process.exitCode=1; });
