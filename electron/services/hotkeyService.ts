import { sendToWindow } from "./safeSend";
import { BrowserWindow, globalShortcut } from "electron";
import { IpcChannels } from "../../src/shared/ipc";
import { defaultHotkeys, HotkeyAction } from "../../src/shared/types";

let registered = false;
let windowGetter: (() => BrowserWindow | null) | null = null;
let activeBindings: Partial<typeof defaultHotkeys> = {};
export const configureHotkeys = (bindings = defaultHotkeys) => {
  globalShortcut.unregisterAll();
  if (!windowGetter) return;
  for (const [action, accelerator] of Object.entries(bindings)) {
    if (accelerator) {
      let success = false;
      try { success = globalShortcut.register(accelerator, () => sendHotkey(windowGetter!, action as HotkeyAction)); } catch { /* Report below. */ }
      if (!success) {
        globalShortcut.unregisterAll();
        for (const [previousAction, previousKey] of Object.entries(activeBindings)) {
          if (previousKey) globalShortcut.register(previousKey, () => sendHotkey(windowGetter!, previousAction as HotkeyAction));
        }
        throw new Error(`Hotkey ${accelerator} is invalid or already in use. Choose another shortcut.`);
      }
    }
  }
  activeBindings = { ...bindings };
};

const sendHotkey = (getWindow: () => BrowserWindow | null, action: HotkeyAction) => {
  const window = getWindow();
  if (!window || window.isDestroyed()) {
    return;
  }
  sendToWindow(window, IpcChannels.hotkey, { action });
};

export const registerHotkeys = (getWindow: () => BrowserWindow | null, bindings = defaultHotkeys) => {
  if (registered) {
    return;
  }
  registered = true;

  windowGetter = getWindow;
  // A busy shortcut at launch should not disable the remaining saved bindings.
  for (const action of Object.keys(defaultHotkeys) as HotkeyAction[]) {
    const key = bindings[action];
    if (!key) continue;
    try {
      if (globalShortcut.register(key, () => sendHotkey(getWindow, action))) {
        activeBindings[action] = key;
        continue;
      }
    } catch { /* Invalid saved accelerator. */ }
    console.warn("Could not register shortcut for", action);
  }
};

export const unregisterHotkeys = () => {
  if (!registered) {
    return;
  }
  globalShortcut.unregisterAll();
  registered = false;
  windowGetter = null;
  activeBindings = {};
};
