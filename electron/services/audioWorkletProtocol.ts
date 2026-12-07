import { ASIO_WORKLET_URL } from "../../src/shared/asio";
import { protocol } from "electron";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { AUDIO_WORKLET_FILE, AUDIO_WORKLET_SCHEME, AUDIO_WORKLET_URL } from "../../src/shared/audioPlugins";

export const declareAudioWorkletProtocol = () => protocol.registerSchemesAsPrivileged([
  { scheme: AUDIO_WORKLET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);

export const registerAudioWorkletProtocol = (rendererPath: string) => protocol.handle(AUDIO_WORKLET_SCHEME, async request => {
  const file = request.url === AUDIO_WORKLET_URL ? AUDIO_WORKLET_FILE : request.url === ASIO_WORKLET_URL ? "asio-worklet.js" : null;
  if (request.method !== "GET" || !file) return new Response(null, { status: 404 });
  const source = await readFile(path.join(rendererPath, file), "utf8");
  return new Response(source, { headers: { "Content-Type": "text/javascript", "Access-Control-Allow-Origin": "*" } });
});
