import type { LowerThirdSlide, ScrollingTextData } from "./types";

export type RemoteFont = {
  family: string; size: number; color: string; bold: boolean; italic: boolean; underline: boolean;
  align: "left" | "center" | "right";
};
export type RemoteDisplay = {
  screens: {id: string; name: string; isPrimary: boolean}[];
  targets: string[]; projecting: boolean; lowerOpen: boolean; lowerScreen: string | null;
  media: {id: string; name: string; kind: string}[];
  backgrounds: Record<string, {assetId: string; fit: string; opacity: number; color: string}>;
  presets: {id: string; name: string}[];
  preset: string; position: "top" | "bottom"; height: number; opacity: number;
  fonts: Record<string, RemoteFont>;
  mode: "independent" | "program"; textSource: "program" | "custom"; customText: string;
  vertical: "top" | "center" | "bottom";
};
export type RemoteCommand =
  | { action: "blank-screen"; id: string; blank: boolean }
  | { action: "browse-display" }
  | { action: "save-song"; title: string; text: string }
  | { action: "slide-edit" | "slide-delete"; slideId: string; original: string; originalTitle: string; live: boolean; text: string; title: string }
  | { action: "display-font"; target: "classic" | "title" | "content" | "sanctuary"; font: RemoteFont }
  | { action: "display-style"; preset: string; position: "top" | "bottom"; height: number; opacity: number }
  | { action: "display-background"; target: string; assetId: string; color: string; opacity: number; fit: "cover" | "contain"; reset: boolean }
  | { action: "display-output"; output: "projection" | "lowerThird"; enabled: boolean; ids: string[] }
  | { action: "display-sanctuary"; mode: "program" | "independent"; source: "program" | "custom"; text: string; vertical: "top" | "center" | "bottom" }
  | { action: "scene-preview" | "scene-live"; sceneId: string }
  | { action: "take"; transition: "cut" | "fade" | "crossfade" }
  | { action: "black" | "freeze" | "record" | "lower-third"; enabled: boolean }
  | { action: "text-mode"; mode: import("./displayText").DisplayTextMode }
  | { action: "text-stage"; kind?: "text" | "song" | "scripture"; text: string; title: string; lines: number }
  | { action: "scripture-stage" | "scripture-live"; reference: string }
  | { action: "browse-bible" | "browse-service" }
  | { action: "service-cue"; scheduleId: string; itemId: string; slide: number; live: boolean }
  | { action: "song-cue"; songId: string; slide: number; live: boolean }
  | { action: "text-live" | "text-clear" }
  | { action: "slide-cue"; slideId: string; live: boolean }
  | { action: "slide-step"; direction: -1 | 1; live: boolean }
  | { action: "ticker"; sourceId: string; text: string; speed: number; direction: ScrollingTextData["direction"]; enabled: boolean; paused: boolean }
  | { action: "master-gain"; gain: number };

export type RemoteCommandRequest = { id: string; command: RemoteCommand };
export type RemoteCatalog = {
  display?: RemoteDisplay;
  books?: { name: string; chapters: { number: number; count?: number; verses?: number[] }[] }[];
  schedules?: { id: string; name: string; items: { id: string; title: string; kind: string; choices: string[]; note?: string }[] }[];
  songs?: { id: string; title: string; choices: string[] }[];
  activeScheduleId?: string | null;
};
export type RemoteCommandResult = { ok: boolean; message: string; catalog?: RemoteCatalog };
export type RemoteCommandReply = RemoteCommandResult & { id: string };

// A deliberate allowlist: credentials, filesystem paths and provider settings
// never leave the desktop through the mobile control API.
export type RemoteControlState = {
  stationName: string;
  scenes: { id: string; name: string; cameras: string[]; enabled: boolean }[];
  previewSceneId: string | null;
  programSceneId: string | null;
  isBlack: boolean;
  isFrozen: boolean;
  isRecording: boolean;
  recordingSeconds: number;
  streamStatus: string;
  textMode: import("./displayText").DisplayTextMode;
  lowerThirdHidden: boolean;
  projectionScreens?: {id:string; name:string; blank:boolean}[];
  hasLogo: boolean;
  masterGain: number;
  slides: LowerThirdSlide[];
  activeSlideId: string | null;
  programSlideId: string | null;
  scriptureSource: string;
  tickers: { id: string; name: string; text: string; speed: number; direction: ScrollingTextData["direction"]; enabled: boolean; paused: boolean }[];
};

const string = (value: unknown, max: number) => typeof value === "string" && value.length > 0 && value.length <= max;
const number = (value: unknown, min: number, max: number) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const choice = (value: unknown, options: string[]) => typeof value === "string" && options.includes(value);

export const isRemoteCommand = (value: unknown): value is RemoteCommand => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const c = value as Record<string, unknown>;
  switch (c.action) {
    case "scene-preview": case "scene-live": return string(c.sceneId, 200);
    case "take": return choice(c.transition, ["cut", "fade", "crossfade"]);
    case "black": case "freeze": case "record": case "lower-third": return typeof c.enabled === "boolean";
    case "text-mode": return choice(c.mode, ["show", "text-only", "hide", "theme", "logo"]);
    case "blank-screen": return string(c.id, 150) && typeof c.blank === "boolean";
    case "browse-display": return true;
    case "save-song": return string(c.title, 120) && string(c.text, 10000);
    case "slide-edit": case "slide-delete":
      return string(c.slideId, 200) && typeof c.original === "string" && c.original.length <= 10000
        && typeof c.originalTitle === "string" && c.originalTitle.length <= 500 && typeof c.live === "boolean"
        && typeof c.text === "string" && c.text.length <= 10000 && typeof c.title === "string" && c.title.length <= 500;
    case "display-font": {
      const f = c.font as Partial<RemoteFont> | null;
      return choice(c.target, ["classic", "title", "content", "sanctuary"]) && !!f && typeof f.family === "string"
        && /^[\p{L}\p{N} ._-]{1,100}$/u.test(f.family) && number(f.size, c.target === "sanctuary" ? 12 : 16, c.target === "classic" ? 160 : c.target === "sanctuary" ? 240 : 120)
        && typeof f.color === "string" && /^#[a-f0-9]{6}$/i.test(f.color) && choice(f.align, ["left","center","right"])
        && typeof f.bold === "boolean" && typeof f.italic === "boolean" && typeof f.underline === "boolean";
    }
    case "display-style": return string(c.preset, 60) && choice(c.position, ["top","bottom"]) && number(c.height,10,50) && number(c.opacity,0,1);
    case "display-background": return string(c.target, 160) && typeof c.assetId === "string" && c.assetId.length <= 100
      && typeof c.color === "string" && /^#[a-f0-9]{6}$/i.test(c.color) && number(c.opacity,0,1) && choice(c.fit,["cover","contain"]) && typeof c.reset === "boolean";
    case "display-output": return choice(c.output, ["projection","lowerThird"]) && typeof c.enabled === "boolean"
      && Array.isArray(c.ids) && c.ids.length <= 64 && c.ids.every(id => string(id, 150));
    case "display-sanctuary": return choice(c.mode,["program","independent"]) && choice(c.source,["program","custom"])
      && typeof c.text === "string" && c.text.length <= 10000 && choice(c.vertical,["top","center","bottom"]);
    case "text-stage": return (c.kind === undefined || choice(c.kind, ["text","song","scripture"])) && string(c.text, 10_000) && typeof c.title === "string" && c.title.length <= 120 && number(c.lines, 1, 6) && Number.isInteger(c.lines);
    case "scripture-stage": case "scripture-live": return string(c.reference, 160);
    case "browse-bible": case "browse-service": return true;
    case "service-cue": case "song-cue":
      return (c.action === "service-cue" ? string(c.scheduleId, 200) && string(c.itemId, 200) : string(c.songId, 200))
        && number(c.slide, 0, 499) && Number.isInteger(c.slide) && typeof c.live === "boolean";
    case "text-live": case "text-clear": return true;
    case "slide-cue": return string(c.slideId, 200) && typeof c.live === "boolean";
    case "slide-step": return (c.direction === -1 || c.direction === 1) && typeof c.live === "boolean";
    case "master-gain": return number(c.gain, 0, 1);
    case "ticker": return string(c.sourceId, 200) && typeof c.text === "string" && c.text.length <= 10_000
      && number(c.speed, 0, 1000) && choice(c.direction, ["left", "right", "up", "down"])
      && typeof c.enabled === "boolean" && typeof c.paused === "boolean";
    default: return false;
  }
};

export const normalizeRemoteUrl = (value: unknown): string => {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password && (url.pathname === "/" || url.pathname === "/operator") && !url.search && !url.hash
      ? url.origin : "";
  } catch { return ""; }
};
