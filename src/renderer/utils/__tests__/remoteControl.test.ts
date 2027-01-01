import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeRemoteCommand, getRemoteControlState } from "../remoteControl";
import { useAppStore } from "../../store/useAppStore";
import { defaultScrollingText } from "../../../shared/scrollingText";
import type { Settings, SettingsUpdate } from "../../../shared/types";

const initial = useAppStore.getState();
const recorder = { startRecording: vi.fn(async () => {}), stopRecording: vi.fn() };
beforeEach(() => {
  useAppStore.setState(initial);
  vi.stubGlobal("window", { dualcast: {
    updateSettings: vi.fn(async (update: SettingsUpdate): Promise<Settings> => ({ ...useAppStore.getState().settings, ...update })),
    fetchScripture: vi.fn(async () => ({ reference: "John 3:16", text: "<p>For God so loved the world</p>" }))
  } });
  useAppStore.getState().setStudioState({
    scenes: [{ id: "a", name: "Wide", sourceIds: ["ticker", "camera"] }, { id: "b", name: "Close", sourceIds: [] }, { id: "off", name: "Disabled", sourceIds: [], enabled: false }],
    sources: {
      ticker: { id: "ticker", name: "Announcements", type: "scrolling-text", rect: { x: 0, y: 90, width: 100, height: 10 }, enabled: true, audioEnabled: false, data: { ...defaultScrollingText, text: "Original ticker" } },
      camera: { id: "camera", name: "Wide camera", type: "camera", rect: { x: 0, y: 0, width: 100, height: 100 }, enabled: true, audioEnabled: false, data: { deviceId: "private-camera-device-id" } }
    }, groups: [], previewSceneId: "b", programSceneId: "a"
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); useAppStore.setState(initial); });
describe("mobile production controls", () => {
  it("blanks selected screens without cutting Program or affecting audio", async () => {
    useAppStore.setState({isProjecting:true,projectionTargetIds:["left","right"],isCutToBlack:false});
    await executeRemoteCommand({action:"blank-screen",id:"left",blank:true}, recorder);
    expect(getRemoteControlState("live").projectionScreens?.map(s => s.blank)).toEqual([true,false]);
    expect(useAppStore.getState().isCutToBlack).toBe(false);
    await executeRemoteCommand({action:"blank-screen",id:"*",blank:false}, recorder);
    expect(useAppStore.getState().blankScreens).toEqual([]);
  });
  it("rejects stale edits and sanitizes typed Scripture before and after editing", async () => {
    await executeRemoteCommand({ action: "text-stage", kind: "scripture", title: "Psalm 23:1", text: "<p>The Lord</p>", lines: 3 }, recorder);
    const snapshot = getRemoteControlState("idle");
    const slide = snapshot.slides.find(item => item.id === snapshot.activeSlideId)!;
    expect(slide.text).toBe("The Lord");
    const edit = { action: "slide-edit", slideId: slide.id, original: slide.text, originalTitle: slide.reference!,
      live: false, title: "Psalm 23:1", text: "<b>My shepherd</b>" } as const;
    await executeRemoteCommand({ action: "slide-cue", slideId: slide.id, live: true }, recorder);
    await expect(executeRemoteCommand(edit, recorder)).rejects.toThrow("live status changed");
    await executeRemoteCommand({ ...edit, live: true }, recorder);
    await expect(executeRemoteCommand({ ...edit, action: "slide-delete", live: true }, recorder)).rejects.toThrow("changed");
    expect(useAppStore.getState().settings.lowerThird.slides.find(item => item.id === slide.id)?.text).toBe("My shepherd");
  });
  it("only permits available studio background assets and connected screens", async () => {
    window.dualcast.listProjectionDisplays = async () => [];
    window.dualcast.listBackgroundMedia = async () => [];
    const bg = { action: "display-background", target: "program", color: "#010203", opacity: 1,
      fit: "cover", assetId: "file:///private", reset: false } as const;
    await expect(executeRemoteCommand(bg, recorder)).rejects.toThrow("unavailable");
    await expect(executeRemoteCommand({ ...bg, assetId: "", target: "display:unknown" }, recorder)).rejects.toThrow("Refresh");
    expect(window.dualcast.updateSettings).not.toHaveBeenCalled();
  });
  it("preserves text-only mode when showing a new presentation and can restore logos explicitly", async () => {
    await executeRemoteCommand({ action: "text-mode", mode: "text-only" }, recorder);
    expect(useAppStore.getState().displayTextMode).toBe("text-only");
    await executeRemoteCommand({ action: "text-stage", title: "Welcome", text: "New service", lines: 2 }, recorder);
    await executeRemoteCommand({ action: "text-live" }, recorder);
    expect(useAppStore.getState().displayTextMode).toBe("text-only");
    await executeRemoteCommand({ action: "text-mode", mode: "show" }, recorder);
    expect(useAppStore.getState().displayTextMode).toBe("show");
  });
  it("does not repopulate a cleared queue from a slow remote Scripture lookup", async () => {
    let finish: (result: { reference: string; text: string }) => void = () => undefined;
    window.dualcast.fetchScripture = vi.fn(() => new Promise<{ reference: string; text: string }>(resolve => { finish = resolve; }));
    const pending = executeRemoteCommand({ action: "scripture-stage", reference: "John 3:16" }, recorder);
    await useAppStore.getState().clearLowerThirdSlides();
    finish({ reference: "John 3:16", text: "For God so loved" });
    await expect(pending).rejects.toThrow("queue was cleared");
    expect(useAppStore.getState().settings.lowerThird.slides).toEqual([]);
  });
  it("stages camera scenes independently of Program and rejects disabled scenes", async () => {
    await executeRemoteCommand({ action: "scene-preview", sceneId: "a" }, recorder);
    expect(useAppStore.getState().programSceneId).toBe("a");
    await executeRemoteCommand({ action: "scene-live", sceneId: "b" }, recorder);
    expect(useAppStore.getState().programSceneId).toBe("b");
    await expect(executeRemoteCommand({ action: "scene-live", sceneId: "off" }, recorder)).rejects.toThrow("unavailable");
  });
  it("stages text privately, then commits it explicitly", async () => {
    await executeRemoteCommand({ action: "text-stage", title: "Welcome", text: "Welcome to church", lines: 2 }, recorder);
    let lower = useAppStore.getState().settings.lowerThird;
    expect(lower.activeSlideId).toBeTruthy(); expect(lower.programSlideId).toBeNull();
    await executeRemoteCommand({ action: "text-live" }, recorder);
    lower = useAppStore.getState().settings.lowerThird;
    expect(lower.programSlideId).toBe(lower.activeSlideId);
  });
  it("sanitizes Scripture and keeps it off Program until explicitly shown", async () => {
    await executeRemoteCommand({ action: "scripture-stage", reference: "John 3:16" }, recorder);
    const lower = useAppStore.getState().settings.lowerThird;
    expect(lower.slides.at(-1)?.text).toBe("For God so loved the world"); expect(lower.programSlideId).toBeNull();
  });
  it("does not apply delayed Scripture results after the command expires", async () => {
    const now = Date.now();
    window.dualcast.fetchScripture = vi.fn(async () => { vi.spyOn(Date, "now").mockReturnValue(now + 20_000); return { reference: "John 3:16", text: "For God so loved" }; });
    await expect(executeRemoteCommand({ action: "scripture-stage", reference: "John 3:16" }, recorder, now + 1000)).rejects.toThrow("expired");
    expect(useAppStore.getState().settings.lowerThird.slides).toHaveLength(0);
  });
  it("keeps slide navigation inside the current presentation", async () => {
    await useAppStore.getState().stageLowerThird([{ id: "one", text: "One", deckId: "song" }, { id: "two", text: "Two", deckId: "song" }, { id: "other", text: "Other", deckId: "scripture" }], "one", true);
    await executeRemoteCommand({ action: "slide-step", direction: 1, live: true }, recorder);
    expect(useAppStore.getState().settings.lowerThird.programSlideId).toBe("two");
    await expect(executeRemoteCommand({ action: "slide-step", direction: 1, live: true }, recorder)).rejects.toThrow("last slide");
    expect(useAppStore.getState().settings.lowerThird.programSlideId).toBe("two");
  });
  it("edits the committed ticker while leaving unrelated Preview edits staged", async () => {
    useAppStore.getState().setProgramScene("a"); useAppStore.getState().selectPreviewScene("b");
    useAppStore.getState().updateSource("ticker", { rect: { x: 10, y: 20, width: 70, height: 15 }, data: { ...defaultScrollingText, fontSize: 96 } });
    const snapshot = useAppStore.getState().programSceneSnapshot;
    await executeRemoteCommand({ action: "ticker", sourceId: "program:ticker", text: "Service at 10", speed: 80, direction: "right", enabled: true, paused: true }, recorder);
    const next = useAppStore.getState();
    expect(next.previewSceneId).toBe("b"); expect(next.programSceneSnapshot).toBe(snapshot);
    expect(next.programSources["program:ticker"].data).toMatchObject({ text: "Service at 10", speed: 80, direction: "right" });
    expect(next.programSources["program:ticker"].media?.paused).toBe(true);
    expect(next.sources.ticker.rect.x).toBe(10);
    expect(next.sources.ticker.data).toMatchObject({ fontSize: 96, text: "Service at 10" });
    expect(next.programSources["program:ticker"].data).toMatchObject({ fontSize: 48 });
  });
  it("uses explicit black/freeze states so repeated requests cannot toggle twice", async () => {
    for (let i = 0; i < 2; i++) await executeRemoteCommand({ action: "black", enabled: true }, recorder);
    expect(useAppStore.getState().isCutToBlack).toBe(true);
    for (let i = 0; i < 2; i++) await executeRemoteCommand({ action: "freeze", enabled: true }, recorder);
    expect(useAppStore.getState().isFrozen).toBe(true);
  });
  it("reports recording start failures instead of claiming success", async () => {
    await expect(executeRemoteCommand({ action: "record", enabled: true }, recorder)).rejects.toThrow("could not start");
  });
  it("publishes production state without settings, credentials, paths or camera device IDs", () => {
    const remote = getRemoteControlState("live");
    expect(remote.scenes[0].cameras).toEqual(["Wide camera"]);
    expect(JSON.stringify(remote)).not.toMatch(/operatorPin|rtmp|private-camera-device-id|saveDirectory|integrations/);
    expect(remote.streamStatus).toBe("live");
  });
});
