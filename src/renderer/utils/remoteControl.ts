import { applyRemoteDisplay, remoteDisplayCatalog } from "./remoteDisplay";
import type { RemoteCommand, RemoteControlState, RemoteCommandResult } from "../../shared/remoteControl";
import { playScheduleItem } from "./playScheduleItem";
import verseCounts from "../../shared/bibleVerseCounts.json";
import { isRemoteCommand } from "../../shared/remoteControl";
import { useAppStore } from "../store/useAppStore";
import { createScriptureSlides, splitTextIntoSlides } from "./presentationSlides";
import { sanitizeScriptureText } from "../../shared/scriptureText";
import { presentationTextMode } from "../../shared/displayText";

export const getRemoteControlState = (streamStatus: string): RemoteControlState => {
  const s = useAppStore.getState();
  const lower = s.settings.lowerThird;
  return {
    stationName: s.settings.operatorStationName,
    projectionScreens: s.isProjecting ? s.projectionTargetIds.map((id, index) => ({
      id, name: s.displays.find(d => d.sourceType === "screen" && d.displayId === id)?.name || "Screen " + (index + 1),
      blank: s.blankScreens.includes(id)
    })) : [],
    scenes: s.scenes.map(scene => ({ id: scene.id, name: scene.name, enabled: scene.enabled !== false,
      cameras: scene.sourceIds.flatMap(id => s.sources[id]?.type === "camera" && s.sources[id].enabled ? [s.sources[id].name] : []) })),
    previewSceneId: s.previewSceneId, programSceneId: s.presentedProgram ? s.presentedProgram.scene?.id ?? null : s.programSceneId,
    isBlack: s.isCutToBlack, isFrozen: s.isFrozen, isRecording: s.isRecording, recordingSeconds: s.recordingSeconds,
    streamStatus, textMode: s.displayTextMode, lowerThirdHidden: s.isLowerThirdHidden,
    hasLogo: Boolean(lower.imageUrl || lower.bibleImageUrl), masterGain: s.settings.masterAudioGain,
    slides: lower.slides.map(({ id, text, title, reference, kind, deckId, deckTitle }) => ({
      id, text: kind === "scripture" ? sanitizeScriptureText(text) : text, title,
      reference: kind === "scripture" ? sanitizeScriptureText(reference ?? "") : reference, kind, deckId, deckTitle
    })),
    activeSlideId: lower.activeSlideId, programSlideId: lower.programSlideId,
    scriptureSource: s.settings.scriptureSourceId && s.settings.scriptureSourceId !== "online" ? "Desktop offline Bible library" : "Desktop online Bible provider",
    tickers: Object.values(s.programSources).flatMap(source => source.type === "scrolling-text" ? [{
      id: source.id, name: source.name, text: source.data.text, speed: source.data.speed,
      direction: source.data.direction, enabled: source.enabled, paused: source.media?.paused === true
    }] : [])
  };
};

type RecordingController = { startRecording: () => Promise<void>; stopRecording: () => void };

const songSlides = (lyrics: string) => splitTextIntoSlides(lyrics, { linesPerSlide: 4 });

export async function handleRemoteCommand(command: RemoteCommand, recorder: RecordingController, expiresAt: number): Promise<RemoteCommandResult> {
  const s = useAppStore.getState();
  if (command.action === "browse-display") return { ok: true, message: "Display controls ready.", catalog: { display: await remoteDisplayCatalog() } };
  if (command.action === "browse-bible") {
    const id = s.settings.scriptureSourceId;
    const books = id && id !== "online" ? (await window.dualcast.getScriptureLibraryCatalog(id)).books
      : Object.entries(verseCounts).map(([name, counts]) => ({ name, chapters: counts.map((count, index) => ({ number: index + 1, count })) }));
    return { ok: true, message: "Choose a verse.", catalog: { books } };
  }
  if (command.action === "browse-service") {
    const schedules = (s.settings.serviceSchedules ?? []).map(service => ({ id: service.id, name: service.name, items: service.items.map(item => ({
      id: item.id, title: item.title, kind: item.kind, ...(item.kind === "note" && { note: item.notes }),
      choices: item.kind === "slides" ? item.slides.map(slide => (slide.kind === "scripture" ? sanitizeScriptureText([slide.reference, slide.text].filter(Boolean).join("\n")) : slide.text)) : []
    })) }));
    let songError = "";
    const library = await window.dualcast.listSongs().catch(() => {
      songError = "The song library could not be loaded. Tap Refresh to retry.";
      return [];
    });
    const songs = library.map(song => ({ id: song.id, title: song.title, choices: songSlides(song.lyrics) }));
    return { ok: true, message: songError, catalog: { schedules, songs, activeScheduleId: s.activeScheduleId } };
  }
  return { ok: true, message: await executeRemoteCommand(command, recorder, expiresAt) };
}

export const executeRemoteCommand = async (command: RemoteCommand, recorder: RecordingController, expiresAt = Date.now() + 10_000): Promise<string> => {
  const assertCurrent = () => { if (Date.now() > expiresAt) throw new Error("Command expired. Check the connection and try again."); };
  assertCurrent();
  if (!isRemoteCommand(command)) throw new Error("Invalid mobile command.");
  const s = useAppStore.getState();
  const showText = () => {
    useAppStore.getState().setDisplayTextMode(presentationTextMode(useAppStore.getState().displayTextMode));
    if (useAppStore.getState().isLowerThirdHidden) useAppStore.getState().toggleLowerThirdHidden();
  };
  const cue = async (slideId: string, live: boolean) => {
    const lower = useAppStore.getState().settings.lowerThird;
    if (!lower.slides.some(slide => slide.id === slideId)) throw new Error("This slide no longer exists. Refresh the remote.");
    if (live) showText();
    await useAppStore.getState().stageLowerThird(lower.slides, slideId, live);
  };
  switch (command.action) {
    case "display-output": case "display-style": case "display-font": case "display-background": case "display-sanctuary":
      return applyRemoteDisplay(command, assertCurrent);
    case "save-song": {
      if (!window.dualcast.saveRemoteSong) throw Error("Update the desktop studio to save songs.");
      try { await window.dualcast.saveRemoteSong(command.title.trim(), command.text.trim()); }
      catch { throw Error("Could not save this song. Check the title, lyrics and studio storage."); }
      return "Song saved to the studio library.";
    }
    case "slide-edit": case "slide-delete": {
      const lower = s.settings.lowerThird;
      const slide = lower.slides.find(item => item.id === command.slideId);
      if (!slide) throw Error("This slide has been removed.");
      const scripture = slide.kind === "scripture";
      const clean = (value: string) => scripture ? sanitizeScriptureText(value) : value;
      const live = lower.programSlideId === slide.id;
      if (live !== command.live || clean(slide.text) !== command.original || clean((scripture ? slide.reference : slide.title) ?? "") !== command.originalTitle)
        throw Error("The slide or its live status changed. Reopen it before continuing.");
      if (command.action === "slide-delete") {
        const slides = lower.slides.filter(item => item.id !== slide.id);
        await s.updateSettings({ lowerThird: { ...lower, slides, activeSlideId: lower.activeSlideId === slide.id ? null : lower.activeSlideId,
          programSlideId: live ? null : lower.programSlideId } });
        return "Slide deleted.";
      }
      const text = clean(command.text.trim()), title = clean(command.title.trim());
      if (!text || (scripture && !title)) throw Error("Enter slide text and a reference for Scripture.");
      const edited = { ...slide, text, ...(scripture ? { reference: title, title: undefined } : { title }) };
      await s.updateSettings({ lowerThird: { ...lower, slides: lower.slides.map(item => item.id === slide.id ? edited : item) } });
      return "Slide saved.";
    }
    case "browse-display": case "browse-bible": case "browse-service": throw Error("Open the mobile library to browse.");
    case "service-cue": {
      const item = s.settings.serviceSchedules?.find(service => service.id === command.scheduleId)?.items.find(item => item.id === command.itemId);
      if (!item || item.kind === "note") throw Error("This service cue is unavailable.");
      await playScheduleItem(command.scheduleId, item, command.slide, command.live);
      return command.live ? "Service cue is live." : "Service cue is in Preview.";
    }
    case "song-cue": {
      const song = (await window.dualcast.listSongs()).find(song => song.id === command.songId);
      assertCurrent();
      if (!song) throw Error("This song is no longer in the library.");
      const slides = songSlides(song.lyrics).map((text, i) => ({ id: String(i), kind: "song" as const, text }));
      await playScheduleItem("mobile-songs", { id: song.id, title: song.title, kind: "slides", notes: "", minutes: 0, slides }, command.slide, command.live);
      return command.live ? "Song is live." : "Song is in Preview.";
    }
    case "scene-preview": case "scene-live": {
      const scene = s.scenes.find(scene => scene.id === command.sceneId && scene.enabled !== false);
      if (!scene) throw new Error("This scene is unavailable.");
      if (command.action === "scene-preview") s.selectPreviewScene(scene.id);
      else s.setProgramScene(scene.id);
      return `${scene.name} ${command.action === "scene-live" ? "sent to Program" : "staged in Preview"}.`;
    }
    case "take":
      if (!s.scenes.some(scene => scene.id === s.previewSceneId && scene.enabled !== false)) throw new Error("Choose an enabled Preview scene first.");
      s.applyTransition(command.transition); return "Preview sent to Program.";
    case "blank-screen": {
      if (!s.isProjecting || !s.projectionTargetIds.length || (command.id !== "*" && !s.projectionTargetIds.includes(command.id)))
        throw Error("That projection is no longer open.");
      const targets = command.id === "*" ? s.projectionTargetIds : [command.id];
      const blank = new Set(s.blankScreens);
      for (const id of targets) command.blank ? blank.add(id) : blank.delete(id);
      useAppStore.setState({ blankScreens: [...blank] });
      return command.blank ? "Projection blanked. Program continues." : "Projection restored.";
    }
    case "black": command.enabled ? s.cutToBlack() : s.clearCutToBlack(); return command.enabled ? "Program is black." : "Program restored.";
    case "freeze": if (s.isFrozen !== command.enabled) s.toggleFreeze(); return command.enabled ? "Program frozen." : "Program unfrozen.";
    case "lower-third": if (s.isLowerThirdHidden === command.enabled) s.toggleLowerThirdHidden(); return command.enabled ? "Lower third shown." : "Lower third hidden.";
    case "text-mode":
      if (command.mode === "logo" && !getRemoteControlState("").hasLogo) throw new Error("Configure a logo in the desktop Lower Third Studio first.");
      s.setDisplayTextMode(command.mode); return "Display text mode updated.";
    case "record":
      if (command.enabled && !s.isRecording) {
        await recorder.startRecording();
        if (!useAppStore.getState().isRecording) throw new Error(useAppStore.getState().recordingError || "Recording could not start. Check the studio.");
      } else if (!command.enabled && s.isRecording) recorder.stopRecording();
      return command.enabled ? "Recording is running." : "Recording stop requested. The file is saved on the studio computer.";
    case "text-stage": {
      const deckId = crypto.randomUUID();
      const title = command.title.trim();
      const scripture = command.kind === "scripture";
      const reference = sanitizeScriptureText(title);
      if (scripture && !reference) throw Error("Enter a Scripture reference.");
      const slides = scripture ? createScriptureSlides({ reference, text: command.text }, {
        mode: "lines", linesPerSlide: command.lines, deckId, deckTitle: reference, createId: () => crypto.randomUUID()
      }) : splitTextIntoSlides(command.text, { linesPerSlide: command.lines }).map(text => ({
        id: crypto.randomUUID(), text, title, kind: command.kind ?? "text" as const, deckId, deckTitle: title || "Remote text"
      }));
      if (slides.length + s.settings.lowerThird.slides.length > 500) throw Error("The queue holds 500 slides. Remove slides before adding this presentation.");
      if (!slides.length) throw new Error("Enter some text first.");
      await s.stageLowerThird([...s.settings.lowerThird.slides, ...slides], slides[0].id);
      return `${slides.length} slide(s) ready. Double-click a slide to show it live.`;
    }
    case "scripture-stage": case "scripture-live": {
      const libraryId = s.settings.scriptureSourceId;
      const result = libraryId && libraryId !== "online"
        ? await window.dualcast.lookupScriptureLibrary({ libraryId, reference: command.reference.trim() })
        : await window.dualcast.fetchScripture({ reference: command.reference.trim() });
      assertCurrent();
      if (s.presentationGeneration !== useAppStore.getState().presentationGeneration) throw new Error("The slide queue was cleared. Load Scripture again when ready.");
      if (libraryId !== useAppStore.getState().settings.scriptureSourceId) throw new Error("The Bible translation changed. Refresh Bible books and choose the verse again.");
      const slides = createScriptureSlides(result, { mode: "verse", linesPerSlide: 2, deckId: crypto.randomUUID(), deckTitle: sanitizeScriptureText(result.reference), createId: () => crypto.randomUUID() });
      if (!slides.length) throw new Error("No Scripture text was returned.");
      const current = useAppStore.getState();
      if (command.action === "scripture-live") {
        const title = sanitizeScriptureText(result.reference);
        await playScheduleItem("mobile-scripture", { id: "passage", title, kind: "slides", slides, minutes: 0, notes: "" }, 0, true);
        return `${title} is in Preview and live on Program.`;
      }
      if (current.settings.lowerThird.slides.length + slides.length > 500) throw Error("The slide queue is full.");
      await current.stageLowerThird([...current.settings.lowerThird.slides, ...slides], slides[0].id);
      return `${sanitizeScriptureText(result.reference)} slides ready.`;
    }
    case "text-live":
      if (!s.settings.lowerThird.activeSlideId) throw new Error("Stage text or Scripture first.");
      showText(); await s.stageLowerThird(s.settings.lowerThird.slides, s.settings.lowerThird.activeSlideId, true); return "Staged text is live.";
    case "text-clear": await s.clearProgramText(); return "Presentation text cleared from Program.";
    case "slide-cue": await cue(command.slideId, command.live); return command.live ? "Slide is live." : "Slide staged in Preview.";
    case "slide-step": {
      const lower = s.settings.lowerThird;
      const current = lower.slides.find(slide => slide.id === (command.live ? lower.programSlideId : lower.activeSlideId));
      if (!current) throw new Error("Choose a slide first.");
      const deck = current.deckId ? lower.slides.filter(slide => slide.deckId === current.deckId) : lower.slides.filter(slide => !slide.deckId);
      const next = deck[deck.indexOf(current) + command.direction];
      if (!next) throw new Error(command.direction === 1 ? "This is the last slide in this presentation." : "This is the first slide in this presentation.");
      await cue(next.id, command.live); return command.live ? "Slide is live." : "Slide staged in Preview.";
    }
    case "ticker": {
      const source = s.programSources[command.sourceId];
      if (source?.type !== "scrolling-text") throw new Error("This ticker is no longer on Program. Refresh the remote.");
      const updated = { ...source, enabled: command.enabled, media: { ...source.media, paused: command.paused },
        data: { ...source.data, text: command.text, speed: command.speed, direction: command.direction } };
      // Edit the committed ticker without taking any other Preview edits live.
      useAppStore.setState({ programSources: { ...s.programSources, [source.id]: updated } });
      const originalId = source.id.replace(/^program:/, "");
      const original = s.sources[originalId];
      if (original?.type === "scrolling-text") {
        // Preserve pending desktop layout/style edits in the Preview source.
        s.updateSource(originalId, { enabled: command.enabled, media: { ...original.media, paused: command.paused },
          data: { ...original.data, text: command.text, speed: command.speed, direction: command.direction } });
        await s.persistStudioState();
      }
      return "Program ticker updated.";
    }
    case "master-gain": await s.updateSettings({ masterAudioGain: command.gain }); return `Master audio ${Math.round(command.gain * 100)}%.`;
  }
};
