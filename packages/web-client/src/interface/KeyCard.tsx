import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { HoverCard } from "./hoverCard.js";

/**
 * SYS-platform-beta/v15-bar-hover-card (owner pick A, s758): the themed card above a key. Shown after HOVER_MS of a mouse
 * resting on the key, at once on keyboard focus, never while dragging or while a key is picked up; one card in the window at a
 * time. Steady: no fade or slide (noFlashing.test.ts).
 */
export function KeyCardBody({ card, id }: { card: HoverCard; id?: string }) {
  return (
    <div className="lz-card" role="tooltip" id={id}>
      <div className="lz-card-title">{card.title}</div>
      <dl className="lz-card-rows">
        {card.rows.map((r, i) => (
          <div key={i} className={`lz-card-row${r.warn ? " warn" : ""}${r.k ? "" : " whole"}`}>
            {r.k && <dt>{r.k}</dt>}
            <dd>{r.code ? <code>{r.v}</code> : r.v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// cap: the hover delay the owner picked (s758, "about a third of a second"); keyboard focus skips it
// cap: owner s758 about a third of a second
export const HOVER_MS = 300;

/** The one key whose card shows (its React id), and where. */
let shown: { id: string; rect: DOMRect } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Show `id`'s card: after the hover delay, or `now` (keyboard focus). */
export function showCard(id: string, el: HTMLElement, now: boolean): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const put = () => { shown = { id, rect: el.getBoundingClientRect() }; notify(); };
  if (now) put();
  else timer = setTimeout(put, HOVER_MS);
}

/** Hide the card (any key's, or only `id`'s). */
export function hideCard(id?: string): void {
  if (timer && (!id || !shown || shown.id === id)) { clearTimeout(timer); timer = null; }
  if (shown && (!id || shown.id === id)) { shown = null; notify(); }
}

/**
 * vellum-key-reason-cut: where a key stands while `on` (a refusal's card shows by itself, with no hover to place it); measured
 * again on a scroll or resize. Null while off or before the key is drawn.
 */
export function useKeyRect(on: boolean, el: { current: HTMLElement | null }): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!on) { setRect(null); return; }
    const measure = () => setRect(el.current?.getBoundingClientRect() ?? null);
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => { window.removeEventListener("scroll", measure, true); window.removeEventListener("resize", measure); };
  }, [on, el]);
  return rect;
}

export const useShownCard = (id: string): DOMRect | null =>
  useSyncExternalStore(subscribe, () => (shown?.id === id ? shown.rect : null), () => null);

/** The card over its key, in a portal (the panel and its zone clip). Kept inside the window's left and right edges. */
export function KeyCardAbove({ card, rect, id }: { card: HoverCard; rect: DOMRect; id?: string }) {
  const [left, setLeft] = useState(rect.left);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const w = el?.offsetWidth ?? 0;
    setLeft(Math.max(4, Math.min(rect.left + rect.width / 2 - w / 2, window.innerWidth - w - 4)));
  }, [el, rect]);
  useEffect(() => {
    // A scroll or resize moves the key out from under the card: hide it rather than float it in the wrong place.
    const off = () => hideCard();
    window.addEventListener("scroll", off, true);
    window.addEventListener("resize", off);
    // vellum-key-reason-cut: a tapped dimmed key's card has no hover to end it; the next press anywhere does.
    document.addEventListener("pointerdown", off, true);
    return () => { window.removeEventListener("scroll", off, true); window.removeEventListener("resize", off); document.removeEventListener("pointerdown", off, true); };
  }, []);
  return createPortal(
    <div ref={setEl} className="lz-card-above" aria-hidden="true" style={{ left, bottom: window.innerHeight - rect.top + 6 }}>
      <KeyCardBody card={card} id={id} />
    </div>,
    document.body,
  );
}
