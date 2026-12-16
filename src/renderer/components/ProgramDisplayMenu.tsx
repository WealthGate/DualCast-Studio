import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { explicitDisplayRouting } from "../../shared/displayBackgroundState";
import { useAppStore } from "../store/useAppStore";
import { useConnectedDisplays } from "../store/useConnectedDisplays";

export default function ProgramDisplayMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const { displays, loading, error } = useConnectedDisplays();
  const menu = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  useEffect(() => {
    void useConnectedDisplays.getState().refresh();
    menu.current?.focus();
  }, []);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    window.addEventListener("pointerdown", outside);
    return () => window.removeEventListener("pointerdown", outside);
  }, [onClose]);

  const show = async (id: string) => {
    setBusy(true);
    setFailure("");
    const studio = useAppStore.getState();
    const targets = studio.isProjecting ? Array.from(new Set([...studio.projectionTargetIds, id])) : [id];
    const routing = explicitDisplayRouting(studio.settings.sanctuaryDisplay, studio.settings.displayBackgrounds);
    try {
      await studio.updateSettings({ sanctuaryDisplay: { ...routing, displayModes: { ...routing.displayModes, [id]: "program" } } });
      if (!await window.dualcast.openProjection(targets)) throw Error("Could not open the selected screen.");
      studio.setProjectionTargetIds(targets);
      studio.setIsProjecting(true);
      onClose();
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : "Could not open the selected screen.");
    } finally {
      setBusy(false);
    }
  };

  return createPortal(<div ref={menu} className="context-menu program-display-menu" role="group" aria-label="Show Program on a display" tabIndex={-1}
    style={{ left: Math.max(6, Math.min(x, window.innerWidth - 270)), top: Math.max(6, Math.min(y, window.innerHeight - 235)) }}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    <strong>Show Program on</strong>
    {displays.map(display => <button key={display.id} type="button" disabled={busy} onClick={() => void show(display.id)}>
      {display.name}{display.isPrimary ? " · Primary" : ""}
    </button>)}
    {loading && !displays.length && <p role="status">Detecting screens…</p>}
    {!loading && !displays.length && !error && <p>No connected screens</p>}
    {(failure || error) && <p role="alert">{failure || error}</p>}
  </div>, document.body);
}
