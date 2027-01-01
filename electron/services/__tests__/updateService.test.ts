import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { isPackaged: true, getVersion: () => "1.0.0" },
  BrowserWindow: { getAllWindows: () => [] }
}));
vi.mock("electron-updater", () => ({
  autoUpdater: Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn()
  })
}));

import { autoUpdater } from "electron-updater";
import { initializeUpdater, stopUpdater, checkForUpdates, downloadUpdate, installUpdate } from "../updateService";

it("keeps a download and its installer available across repeat checks", async () => {
  initializeUpdater();
  try {
    const info = { version: "1.1.0", files: [], path: "setup.exe", sha512: "", releaseDate: "2026-01-01" };
    autoUpdater.emit("update-available", info);
    const download = downloadUpdate();
    expect((await checkForUpdates()).state).toBe("downloading");
    expect(await download).toBe(true);
    autoUpdater.emit("update-downloaded", { ...info, downloadedFile: info.path });
    expect((await checkForUpdates()).state).toBe("downloaded");
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(installUpdate()).toBe(true);
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledOnce();
  } finally {
    stopUpdater();
  }
});
