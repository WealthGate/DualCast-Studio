import { EventEmitter, once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import type { WebContents } from "electron";

const config = vi.hoisted(() => ({ port: 0, token: "a".repeat(64) }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return { ipcMain: new EventEmitter() };
});
vi.mock("node:fs/promises", () => ({ readFile: async () => JSON.stringify(config) }));
import { ipcMain } from "electron";
import { registerVelora } from "../velora";

it("receives split stereo frames at all Velora rates and drops malformed streams", async () => {
  const view = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() });
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  config.port = (server.address() as AddressInfo).port;
  registerVelora(view as unknown as WebContents);
  try {
    const incoming = once(server, "connection");
    ipcMain.emit("velora:toggle", { sender: view }, true);
    const [peer] = await incoming;
    const [token] = await once(peer, "data");
    expect(token.toString()).toEqual(config.token + "\n");
    peer.write("44100 0040");
    peer.write("00c0\n48000 004000c0\n88200 004000c0\n96000 004000c0\n192000 004000c0\n");
    await vi.waitFor(() => expect(view.send).toHaveBeenCalledTimes(5));
    for (const rate of [44100,48000,88200,96000,192000])
      expect(view.send).toHaveBeenCalledWith("velora:audio",rate,Buffer.from([0,64,0,192]));
    peer.write("48000 0011\n48000 00000000\n");
    await vi.waitFor(() => expect(view.send).toHaveBeenLastCalledWith("velora:audio",0));
    expect(view.send).toHaveBeenCalledTimes(6);
  } finally {
    view.emit("destroyed");
    server.close();
  }
  expect(ipcMain.listenerCount("velora:toggle")).toBe(0);
});
