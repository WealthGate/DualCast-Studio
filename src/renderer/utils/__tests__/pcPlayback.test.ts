import { afterEach, expect, it, vi } from "vitest";
import { houseOutputs, routeHouse, startPcPlayback, stopPcPlayback, usePcPlayback } from "../pcPlayback";

afterEach(() => { stopPcPlayback(); vi.unstubAllGlobals(); });

it("identifies the original speaker by label when Windows omits group IDs", async () => {
  const devices = [["default", "Default - Main speakers"], ["a", "Main speakers"], ["b", "USB mixer"]];
  vi.stubGlobal("navigator", { mediaDevices: {
    removeEventListener:vi.fn(), enumerateDevices:async () => devices.map(([deviceId,label]) => ({kind:"audiooutput",deviceId,label,groupId:""}))
  } });
  expect((await houseOutputs()).map(d => d.deviceId)).toEqual(["b"]);
});

it("releases companion video, excludes loopback and disconnects a lost house output", async () => {
  const track = { readyState:"live", addEventListener:vi.fn(), stop:vi.fn() };
  const video = { stop:vi.fn() };
  const devices = [{deviceId:"default",groupId:"A"}, {deviceId:"main",groupId:"A"}, {deviceId:"hall",groupId:"B"}];
  const media = new EventTarget();
  Object.assign(media, {
    enumerateDevices:async () => devices.map(d => ({...d,kind:"audiooutput"})),
    getUserMedia:async () => ({ getAudioTracks:()=>[track], getVideoTracks:()=>[video] })
  });
  vi.stubGlobal("navigator", { mediaDevices:media });
  vi.stubGlobal("window", { dualcast:{ listDisplays:async()=>[{sourceType:"screen",id:"screen:1"}] } });
  vi.stubGlobal("MediaStream", class {getTracks(){ return [track]; }});
  vi.stubGlobal("Audio", class {
    sinkId = "";
    async setSinkId(id:string) { this.sinkId = id; }
    async play() {}
    pause() {}
  });
  await startPcPlayback();
  expect(video.stop).toHaveBeenCalled();
  expect(usePcPlayback.getState().online).toBe(false);
  expect((await houseOutputs()).map(d => d.deviceId)).toEqual(["hall"]);
  await routeHouse("hall");
  expect(usePcPlayback.getState().house).toBe("hall");
  devices.pop();
  media.dispatchEvent(new Event("devicechange"));
  await vi.waitFor(() => expect(usePcPlayback.getState().house).toBe(""));
  stopPcPlayback();
  expect(track.stop).toHaveBeenCalled();
});
