import { create } from "zustand";

// Session-only. Never start sharing computer audio on a project load.
export const usePcPlayback = create<{
  stream: MediaStream | null; starting: boolean; online: boolean; gain: number;
  house: string; houseGain: number; error: string;
}>(() => ({ stream: null, starting: false, online: false, gain: 1, house: "", houseGain: 0.7, error: "" }));

let generation = 0;
let speaker: HTMLAudioElement | undefined;
const stopTracks = (stream: MediaStream | null) => stream?.getTracks().forEach(track => track.stop());
function disconnectHouse() {
  if (speaker) { speaker.pause(); speaker.srcObject = null; speaker = undefined; }
  usePcPlayback.setState({ house: "" });
}
export function stopPcPlayback(error = "") {
  generation++;
  disconnectHouse();
  const { stream } = usePcPlayback.getState();
  usePcPlayback.setState({ stream: null, online: false, starting: false, error });
  stopTracks(stream);
  navigator.mediaDevices?.removeEventListener("devicechange", checkHouse);
}
export async function startPcPlayback() {
  if (usePcPlayback.getState().starting || usePcPlayback.getState().stream) return;
  const ticket = ++generation;
  usePcPlayback.setState({ starting: true, error: "" });
  try {
    const screen = (await window.dualcast.listDisplays()).find(d => d.sourceType === "screen");
    if (!screen || ticket !== generation) throw Error();
    // Chromium desktop loopback requires a companion video request. Release
    // that track immediately and never attach it to a scene or recording.
    const capture = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "desktop" } },
      video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: screen.id, maxFrameRate: 1 } }
    } as MediaStreamConstraints);
    capture.getVideoTracks().forEach(track => track.stop());
    const track = capture.getAudioTracks()[0];
    if (ticket !== generation || !track || track.readyState !== "live") { stopTracks(capture); throw Error(); }
    track.addEventListener("ended", () => {
      if (ticket === generation) stopPcPlayback("PC audio ended. Start capture again.");
    }, { once: true });
    navigator.mediaDevices.addEventListener("devicechange", checkHouse);
    usePcPlayback.setState({ stream: new MediaStream([track]), starting: false });
  } catch {
    if (ticket === generation) stopPcPlayback("PC audio is unavailable. Check system audio capture permissions and your default playback device.");
  }
}
export async function playbackOutputs() {
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audiooutput");
  const main = devices.find(d => d.deviceId === "default");
  const physical = devices.filter(d => d.deviceId && !["default", "communications"].includes(d.deviceId));
  // Windows can omit group IDs but expose "Default - <endpoint>".
  // Require a positive match before allowing an additional loopback send.
  const isDefault = (d: MediaDeviceInfo) => Boolean((main?.groupId && d.groupId === main.groupId)
    || (d.label && (main?.label === d.label || main?.label?.endsWith(" - " + d.label))));
  const identified = physical.some(isDefault);
  return {
    original: main?.label || "System default playback device",
    outputs: physical.filter(d => !isDefault(d) && (identified || Boolean(main?.groupId && d.groupId)))
  };
}
export async function houseOutputs() { return (await playbackOutputs()).outputs; }
async function checkHouse() {
  const active = speaker;
  if (!active) return;
  const devices = await houseOutputs().catch(() => []);
  if (active === speaker && !devices.some(d => d.deviceId === active.sinkId)) {
    disconnectHouse();
    usePcPlayback.setState({error:"House output changed. Select a separate output again."});
  }
}
export async function routeHouse(id: string) {
  disconnectHouse();
  usePcPlayback.setState({error:""});
  const { stream, houseGain } = usePcPlayback.getState();
  if (!stream || !id) return;
  const audio = speaker = new Audio();
  try {
    if (!(await houseOutputs()).some(d => d.deviceId === id)) throw Error();
    await audio.setSinkId(id);
    if (audio !== speaker) return;
    audio.volume = houseGain;
    audio.srcObject = stream;
    await audio.play();
    if (audio === speaker) usePcPlayback.setState({house:id});
  } catch {
    if (audio === speaker) {
      disconnectHouse();
      usePcPlayback.setState({error:"Could not play to this output. Choose a separate connected speaker or interface."});
    }
  }
}
export function setHouseGain(houseGain: number) {
  if (speaker) speaker.volume = houseGain;
  usePcPlayback.setState({houseGain});
}
