import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";

const { handle, on, spawn } = vi.hoisted(() => ({ handle: vi.fn(), on: vi.fn(), spawn: vi.fn() }));
vi.mock("electron", () => ({ app: { getAppPath: () => "." }, ipcMain: { handle, on } }));
vi.mock("node:child_process", () => ({ spawn, execFile: vi.fn() }));
import { registerAsio } from "../asio";

it.runIf(process.platform === "win32")("ignores late data and close events after an ASIO token is reused", async () => {
  const studio = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() });
  const helper = () => Object.assign(new EventEmitter(), {
    stdin: new EventEmitter(), stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn()
  });
  const old = helper(), current = helper();
  spawn.mockReturnValueOnce(old).mockReturnValueOnce(current);
  registerAsio(studio as any);
  const start = handle.mock.calls.find(([name]) => name === "asio:start")![1];
  const stop = on.mock.calls.find(([name]) => name === "asio:stop")![1];
  const event = { sender: studio };
  await start(event, "driver", "mic");
  stop(event, "mic");
  await start(event, "driver", "mic");
  old.stdout.emit("data", Buffer.alloc(4));
  old.emit("close");
  expect(studio.send).not.toHaveBeenCalled();
  current.emit("close");
  expect(studio.send).toHaveBeenCalledOnce();
});
