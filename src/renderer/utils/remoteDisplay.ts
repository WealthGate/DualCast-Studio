import { normalizeDisplayBackgrounds, type BackgroundSelection } from "../../shared/backgrounds";
import { explicitDisplayRouting } from "../../shared/displayBackgroundState";
import { lowerThirdDesignPresets, normalizeLowerThirdDesign } from "../../shared/lowerThirdDesign";
import type { RemoteCommand, RemoteDisplay, RemoteFont } from "../../shared/remoteControl";
import { useAppStore } from "../store/useAppStore";

export async function remoteDisplayCatalog(): Promise<RemoteDisplay> {
  const [screens, media] = await Promise.all([window.dualcast.listProjectionDisplays(), window.dualcast.listBackgroundMedia()]);
  const { settings, isProjecting, projectionTargetIds, isLowerThirdProjecting } = useAppStore.getState();
  const lower = settings.lowerThird;
  const design = normalizeLowerThirdDesign(lower.design);
  const routing = explicitDisplayRouting(settings.sanctuaryDisplay, settings.displayBackgrounds);
  const bg = normalizeDisplayBackgrounds(settings.displayBackgrounds);
  const backgrounds: RemoteDisplay["backgrounds"] = {};
  function add(id: string, selection?: BackgroundSelection) {
    if (!selection) return;
    const { assetId, color, opacity, fit } = selection;
    backgrounds[id] = { assetId, color, opacity, fit };
  }
  add("program", bg.program);
  add("sanctuary", bg.sanctuary);
  add("lowerThird", bg.lowerThird);
  for (const [id, selection] of Object.entries(bg.displays)) add("display:" + id, selection);
  const font = (style: typeof design.content): RemoteFont => ({
    family: style.fontFamily, size: style.fontSize, color: style.color, align: style.align,
    bold: style.bold, italic: style.italic, underline: style.underline
  });
  return {
    screens: screens.map(({id, name, isPrimary}) => ({id, name, isPrimary})),
    targets: projectionTargetIds, projecting: isProjecting, lowerOpen: isLowerThirdProjecting, lowerScreen: lower.displayId,
    media: media.filter(item => !item.missing).map(({id, name, kind}) => ({id, name, kind})), backgrounds,
    presets: lowerThirdDesignPresets.map(({id, name}) => ({id, name})),
    preset: lower.mode === "designer" ? design.preset : "classic", position: lower.position,
    height: lower.heightPercent, opacity: lower.backgroundOpacity,
    fonts: {
      classic: { family: lower.fontFamily, size: lower.fontSize, color: lower.textColor, bold: lower.bold,
        italic: lower.italic, underline: lower.underline, align: lower.textAlign },
      content: font(design.content), title: font(design.title),
      sanctuary: { family: routing.fontFamily, size: routing.fontSize, color: routing.textColor, bold: routing.bold,
        italic: routing.italic, underline: false, align: routing.textAlign }
    },
    mode: routing.mode, textSource: routing.textSource, customText: routing.customText, vertical: routing.verticalAlign
  };
}

export async function applyRemoteDisplay(command: Extract<RemoteCommand, {action: `display-${string}`}>, assertCurrent: () => void) {
  const studio = useAppStore.getState();
  const lower = studio.settings.lowerThird;
  const routing = explicitDisplayRouting(studio.settings.sanctuaryDisplay, studio.settings.displayBackgrounds);
  switch (command.action) {
    case "display-style": {
      const preset = lowerThirdDesignPresets.find(p => p.id === command.preset);
      if (!preset && command.preset !== "classic") throw Error("Refresh the lower-third styles.");
      await studio.updateSettings({ lowerThird: { ...lower, mode: preset ? "designer" : "classic",
        design: preset && preset.id !== lower.design?.preset ? preset.design : lower.design,
        position: command.position, heightPercent: command.height, backgroundOpacity: command.opacity } });
      return "Lower third updated.";
    }
    case "display-font": {
      const f = command.font;
      const style = { fontFamily: f.family, fontSize: f.size, bold: f.bold, italic: f.italic };
      if (command.target === "sanctuary") {
        await studio.updateSettings({ sanctuaryDisplay: { ...routing, ...style, textColor: f.color, textAlign: f.align } });
      } else if (command.target === "classic") {
        await studio.updateSettings({ lowerThird: { ...lower, ...style, underline: f.underline, textColor: f.color, textAlign: f.align } });
      } else {
        const design = normalizeLowerThirdDesign(lower.design);
        const previous = design[command.target];
        design[command.target] = { ...previous, ...style, weight: f.bold === previous.bold ? previous.weight : f.bold ? 700 : 400,
          color: f.color, align: f.align, underline: f.underline };
        await studio.updateSettings({ lowerThird: { ...lower, design } });
      }
      return "Typography saved.";
    }
    case "display-sanctuary":
      await studio.updateSettings({ sanctuaryDisplay: { ...routing, mode: command.mode, textSource: command.source,
        customText: command.text, verticalAlign: command.vertical } });
      return "Sanctuary display updated.";
    case "display-background": {
      const [screens, items] = await Promise.all([window.dualcast.listProjectionDisplays(), window.dualcast.listBackgroundMedia()]);
      assertCurrent();
      const current = useAppStore.getState();
      const backgrounds = normalizeDisplayBackgrounds(current.settings.displayBackgrounds);
      const routes = explicitDisplayRouting(current.settings.sanctuaryDisplay, current.settings.displayBackgrounds);
      const asset = items.find(item => item.id === command.assetId && !item.missing);
      if (!command.reset && command.assetId && !asset) throw Error("This background is unavailable. Refresh the display library.");
      const selection: BackgroundSelection = { kind: asset?.kind ?? "none", assetId: asset?.id ?? "", url: asset?.url ?? "",
        color: command.color, fit: command.fit, opacity: command.opacity };
      const target = command.target;
      if (target === "sanctuary" || target === "program" || target === "lowerThird") {
        if (command.reset) delete backgrounds[target];
        else backgrounds[target] = selection;
        if (target === "sanctuary" && !command.reset) routes.mode = "independent";
      } else {
        const screen = screens.find(d => "display:" + d.id === target);
        if (!screen || (current.isLowerThirdProjecting && screen.id === current.settings.lowerThird.displayId)) throw Error("Refresh the screen list or choose Lower third.");
        if (command.reset) { delete backgrounds.displays[screen.id]; delete routes.displayModes![screen.id]; }
        else { backgrounds.displays[screen.id] = selection; routes.displayModes![screen.id] = "independent"; }
      }
      await current.updateSettings({ displayBackgrounds: backgrounds, sanctuaryDisplay: routes });
      return "Background updated.";
    }
    case "display-output": {
      const screens = await window.dualcast.listProjectionDisplays();
      assertCurrent();
      const current = useAppStore.getState();
      const ids = [...new Set(command.ids)];
      if (command.enabled && (!ids.length || ids.some(id => !screens.some(d => d.id === id)))) throw Error("Choose a connected display.");
      if (command.output === "projection") {
        if (command.enabled) {
          if (current.isProjecting) throw Error("Stop projection before changing screens.");
          if (current.isLowerThirdProjecting && ids.includes(current.settings.lowerThird.displayId ?? "")) throw Error("A selected screen is showing lower thirds.");
          if (!await window.dualcast.openProjection(ids)) throw Error("Projection could not start.");
          current.setProjectionTargetIds(ids);
        } else await window.dualcast.closeProjection();
        current.setIsProjecting(command.enabled);
      } else {
        if (command.enabled) {
          if (ids.length !== 1 || current.isLowerThirdProjecting || (current.isProjecting && current.projectionTargetIds.includes(ids[0]))) throw Error("Choose one free screen for lower thirds.");
          if (!await window.dualcast.openLowerThird(ids[0])) throw Error("Lower-third display could not open.");
        } else await window.dualcast.closeLowerThird();
        current.setIsLowerThirdProjecting(command.enabled);
        const latest = useAppStore.getState().settings.lowerThird;
        await current.updateSettings({ lowerThird: { ...latest, enabled: command.enabled, displayId: command.enabled ? ids[0] : latest.displayId } });
      }
      return command.enabled ? "Display started." : "Display stopped.";
    }
  }
}
