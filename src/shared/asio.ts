export const ASIO_WORKLET_URL = "openchurch-audio://worklet/asio-worklet.js";
export type AsioDevice = { name: string; inputs: string[]; outputs: number; rates?: number[] };
export type AsioPacket = { token: string; rate: number; channels: number; samples: Float32Array } | { token: string; error: string };
export type AsioApi = {
  list(name?: string): Promise<AsioDevice[]>;
  panel(name: string): Promise<void>;
  start(name: string, token: string, rate?: number): Promise<void>;
  stop(token: string): void;
  subscribe(token: string, listener: (packet: AsioPacket) => void): () => void;
};

export function asioInput(name: string, channel: number) {
  return "asio:" + channel + ":" + name;
}
export function parseAsioInput(id?: string | null) {
  const match = /^asio:(\d+):(.+)$/.exec(id ?? "");
  return match ? { channel: Number(match[1]), name: match[2] } : null;
}
