import { ipcMain, type WebContents } from "electron";
import { connect, type Socket } from "node:net";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { safeSend } from "./safeSend";
export function registerVelora(view: WebContents) {
  for(const bus of [1,2,3]) registerFeed(view,bus);
}
function registerFeed(view: WebContents, bus: number) {
  const channel = bus === 1 ? "velora:audio" : "velora:audio"+bus;
  let socket: Socket | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    epoch = 0;
  const stop = () => {
    epoch++;
    clearTimeout(timer);
    socket?.destroy();
    socket = undefined;
  };
  const listen = async (id: number) => {
    const retry = () => {
      if (epoch === id && !view.isDestroyed()) {
        if (!safeSend(view, channel, 0)) return;
        timer = setTimeout(() => void listen(id), 1500);
      }
    };
    try {
      const { port, token } = JSON.parse(
        await readFile(join(homedir(), ".velora-b"+bus+".json"), "utf8"),
      );
      if (epoch !== id) return;
      if (
        !Number.isInteger(port) ||
        port < 1024 ||
        port > 65535 ||
        !/^[0-9a-f]{64}$/.test(token)
      )
        throw Error();
      const peer = (socket = connect(port, "127.0.0.1", () =>
        peer.write(token + "\n"),
      ));
      peer.setTimeout(3000, () => peer.destroy());
      peer.on("error", () => peer.destroy());
      peer.on("close", retry);
      let pending = "";
      peer.on("data", (chunk) => {
        pending += chunk;
        if (pending.length > 196608) return peer.destroy();
        const lines = pending.split("\n");
        pending = lines.pop() || "";
        if (pending.length > 64007) return peer.destroy();
        for (const line of lines) {
          const [rate, data, extra] = line.split(" ");
          if (
            extra !== undefined ||
            !["44100", "48000", "88200", "96000", "192000"].includes(rate) ||
            !data ||
            data.length % 8 ||
            data.length > 64000 ||
            !/^[a-f0-9]+$/.test(data)
          )
            return peer.destroy();
          if (epoch !== id || !safeSend(view, channel, +rate, Buffer.from(data, "hex")))
            return peer.destroy();
        }
      });
    } catch {
      retry();
    }
  };
  const toggle = (event: Electron.IpcMainEvent, on: boolean, requested = 1) => {
    if(requested !== bus || typeof on !== 'boolean')return;
    if (event.sender !== view) return;
    stop();
    if (on) void listen(epoch);
  };
  ipcMain.on("velora:toggle", toggle);
  view.on("did-start-loading", stop);
  view.on("render-process-gone", stop);
  view.once("destroyed", () => {
    stop();
    ipcMain.off("velora:toggle", toggle);
  });
}
