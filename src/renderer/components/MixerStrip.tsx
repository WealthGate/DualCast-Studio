import React, { createContext, useContext, useRef, useState } from "react";

type Layout = { order: string[]; lengths: Record<string, number> };
const storageKey = "openchurch:mixer-strips:v1";
const clamp = (n: number) => Math.max(0, Math.min(1500, Math.round(n)));
function readLayout(): Layout {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (Array.isArray(data?.order) && data.order.every((id: unknown) => typeof id === "string"))
      return { order: [...new Set<string>(data.order)], lengths: data.lengths ?? {} };
  } catch { /* A missing layout must not prevent audio controls opening. */ }
  return { order: [], lengths: {} };
}

export function moveStrip(order: string[], from: string, to: string) {
  if (!order.includes(from) || !order.includes(to) || from === to) return order;
  const result = order.filter(id => id !== from);
  result.splice(order.indexOf(to), 0, from);
  return result;
}

const LayoutContext = createContext<{
  order: string[]; lengths: Layout["lengths"]; vertical: boolean;
  save: (patch: Partial<Layout>) => void;
} | null>(null);

export function MixerLayout({ids, vertical, children}: {ids:string[]; vertical:boolean; children:React.ReactNode}) {
  const [layout, setLayout] = useState(readLayout);
  const [error, setError] = useState(false);
  const order = [...layout.order.filter(id => ids.includes(id)), ...ids.filter(id => !layout.order.includes(id))];
  const save = (patch: Partial<Layout>) => {
    const next = {...layout, ...patch};
    setLayout(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); setError(false); }
    catch { setError(true); }
  };
  return <LayoutContext.Provider value={{order, lengths:layout.lengths, vertical, save}}>
    {error && <small role="alert">Mixer arrangement could not be saved on this PC.</small>}
    {children}
  </LayoutContext.Provider>;
}

export function ResetStrips() {
  const context = useContext(LayoutContext)!;
  return <button onClick={() => context.save({order:[], lengths:{}})}>Reset mixer arrangement</button>;
}

export function MixerStrip({id, name, children}: {id:string; name:string; children:React.ReactNode}) {
  const {order, lengths, vertical, save} = useContext(LayoutContext)!;
  const ref = useRef<HTMLDivElement>(null);
  const key = (vertical ? "v:" : "h:") + id;
  const extra = Number.isFinite(lengths[key]) ? clamp(lengths[key]) : 0;
  const index = order.indexOf(id);
  const resize = (length:number) => save({lengths:{...lengths, [key]:clamp(length)}});
  const move = (to:string) => save({order:moveStrip(order,id,to)});
  const drag = useRef<{pointer:number; y:number; length:number; target?:HTMLElement; resizing:boolean} | null>(null);
  const start = (event:React.PointerEvent<HTMLButtonElement>, resizing:boolean) => {
    if (event.button !== 0 || drag.current) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {pointer:event.pointerId, y:event.clientY, length:extra, resizing};
    ref.current?.classList.add(resizing ? "strip-resizing" : "strip-moving");
  };
  const change = (event:React.PointerEvent) => {
    const action = drag.current, node = ref.current;
    if (!action || !node || action.pointer !== event.pointerId) return;
    if (action.resizing) {
      action.length = clamp(extra + event.clientY - action.y);
      node.style.setProperty("--strip-extra", action.length + "px");
      return;
    }
    const panel = node.closest<HTMLElement>(".audio-mixer-panel")!;
    const bounds = panel.getBoundingClientRect();
    if (event.clientY < bounds.top + 24) panel.scrollTop -= 15;
    if (event.clientY > bounds.bottom - 24) panel.scrollTop += 15;
    const target = document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>("[data-strip-id]");
    action.target?.classList.remove("strip-target");
    action.target = target && target !== node && panel.contains(target) ? target : undefined;
    action.target?.classList.add("strip-target");
  };
  const end = (event:React.PointerEvent) => {
    const action = drag.current;
    if (!action || action.pointer !== event.pointerId) return;
    drag.current = null;
    ref.current?.classList.remove("strip-moving","strip-resizing");
    action.target?.classList.remove("strip-target");
    if (event.type !== "pointerup") {
      ref.current?.style.setProperty("--strip-extra",extra+"px");
      return;
    }
    if (action.resizing) resize(action.length);
    else if (action.target?.dataset.stripId) move(action.target.dataset.stripId);
  };
  const fit = () => {
    const node = ref.current!;
    const panel = node.closest<HTMLElement>(".audio-mixer-panel")!;
    resize(extra + panel.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom - 8);
  };
  return <div ref={ref} data-strip-id={id} className={"arrange-strip" + (index === 0 ? " first-strip" : "")}
    style={{order:index, "--strip-extra":extra+"px"} as React.CSSProperties}
    onPointerMove={change} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
    <button className="strip-grip" aria-label={"Move " + name} title="Drag to another channel or use the arrow keys"
      onPointerDown={e => start(e,false)} onKeyDown={e => {
        const step = ["ArrowLeft","ArrowUp"].includes(e.key) ? -1 : ["ArrowRight","ArrowDown"].includes(e.key) ? 1 : 0;
        if (step) { e.preventDefault(); if (order[index+step]) move(order[index+step]); }
      }}>⠿</button>
    {children}
    <button className="strip-size" aria-label={"Resize " + name} title="Drag down to lengthen. Double-click to fill the panel. Use Up, Down or Home to reset."
      onPointerDown={e => start(e,true)} onDoubleClick={fit} onKeyDown={e => {
        if (e.key === "Home" || e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault(); resize(e.key === "Home" ? 0 : extra + (e.key === "ArrowUp" ? -12 : 12));
        } else if (e.key === "Enter") fit();
      }}><span /></button>
  </div>;
}
