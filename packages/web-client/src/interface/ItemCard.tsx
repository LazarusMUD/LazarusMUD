import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ButtonHTMLAttributes, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ItemDescMessage } from "@lazarus/protocol/messages";
import { sendItemDescQuery } from "../stream/query.js";
import type { HoverCard } from "./hoverCard.js";
import { hideCard, KeyCardBody, showCard, useShownCard } from "./KeyCard.js";
import "./itemCard.css";

/**
 * SYS-platform-beta/vellum-item-description-popover (owner s823): the card over an item's name on a Shop or Pack list, holding
 * what the game's `look <item>` prints for it. Asked silently each time the card opens (stream/query.ts: no command runs, nothing
 * prints in the terminal), never kept: the game answers for now (a blind or in-the-dark player gets look's own refusal).
 *
 * Opening it: a mouse resting on the name (the key card's delay), keyboard focus, or a tap. The tap never takes the place of what
 * the row already does: a Shop name is its own target beside the Buy / Sell buttons, and a Pack row's tap still picks the row (its
 * verbs open under it) with the card opening over it at the same time. The card takes no pointer events, so it never covers a tap.
 */
export type ItemFrom = ItemDescMessage["from"];
export type ItemDesc = Pick<ItemDescMessage, "lines" | "refused" | "none">;

/** Where descriptions come from: the socket in the game, a fixed table in tests and the fixture. */
export interface ItemDescSource {
  /** The answer to the last `ask` for this item, once it has arrived. */
  get(from: ItemFrom, name: string): ItemDesc | undefined;
  /** Drops the last answer and asks again. */
  ask(from: ItemFrom, name: string): void;
  subscribe(f: () => void): () => void;
}

const keyOf = (from: ItemFrom, name: string) => `${from}|${name}`;

/** The live source: one per socket, answers read off its `itemDesc` frames. */
const sources = new WeakMap<WebSocket, ItemDescSource>();
export function socketItemDescs(ws: WebSocket): ItemDescSource {
  const had = sources.get(ws);
  if (had) return had;
  const answers = new Map<string, ItemDesc>();
  const listeners = new Set<() => void>();
  ws.addEventListener("message", (event: MessageEvent) => {
    if (typeof event.data !== "string" || !event.data.includes('"type":"itemDesc"')) return;
    try {
      const m = JSON.parse(event.data) as ItemDescMessage;
      answers.set(keyOf(m.from, m.name), { lines: m.lines, refused: m.refused, none: m.none });
      listeners.forEach((f) => f());
    } catch {
      // not a frame: nothing to show
    }
  });
  const src: ItemDescSource = {
    get: (from, name) => answers.get(keyOf(from, name)),
    ask(from, name) {
      answers.delete(keyOf(from, name));
      sendItemDescQuery(ws, from, name);
    },
    subscribe: (f) => { listeners.add(f); return () => { listeners.delete(f); }; },
  };
  sources.set(ws, src);
  return src;
}

/** A fixed table (tests, the fixture): `name -> answer`, the same for either list. */
export function fixedItemDescs(table: Readonly<Record<string, ItemDesc>>): ItemDescSource & { asked: string[] } {
  const asked: string[] = [];
  return { asked, get: (_f, name) => table[name], ask: (from, name) => { asked.push(keyOf(from, name)); }, subscribe: () => () => {} };
}

const ItemDescContext = createContext<ItemDescSource | null>(null);

/** Gives the lists under it their descriptions: from the socket, or from `source` when one is handed in. */
export function ItemDescs({ ws, source, children }: { ws?: WebSocket | null; source?: ItemDescSource | null; children: ReactNode }) {
  const value = useMemo(() => source ?? (ws ? socketItemDescs(ws) : null), [ws, source]);
  return <ItemDescContext.Provider value={value}>{children}</ItemDescContext.Provider>;
}

/** The card's words: the item's name over what `look` printed (a paragraph a row), or look's refusal. Null = nothing to show. */
export function itemCard(name: string, d: ItemDesc | undefined): HoverCard | null {
  if (!d || d.none) return null;
  if (d.refused !== undefined) return { title: name, rows: d.refused ? [{ k: null, v: d.refused, warn: true }] : [] };
  return { title: name, rows: (d.lines ?? []).map((v) => ({ k: null, v })) };
}

/** Where the card sits: over the name, or under it when there is no room above; kept inside the window's edges. */
export function cardPlace(rect: { left: number; top: number; bottom: number; width: number }, card: { w: number; h: number }, win: { w: number; h: number }): { left: number; top: number } {
  const left = Math.max(4, Math.min(rect.left + rect.width / 2 - card.w / 2, win.w - card.w - 4));
  const above = rect.top - 6 - card.h;
  return { left, top: above >= 4 ? above : Math.min(rect.bottom + 6, Math.max(4, win.h - card.h - 4)) };
}

function ItemCardOver({ card, rect, id, anchor }: { card: HoverCard; rect: DOMRect; id: string; anchor: () => HTMLElement | null }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (el) setAt(cardPlace(rect, { w: el.offsetWidth, h: el.offsetHeight }, { w: window.innerWidth, h: window.innerHeight }));
  }, [el, rect, card]);
  useEffect(() => {
    // A scroll or resize moves the name out from under the card, and a tap anywhere else is done with it: hide it.
    // Only a scroll that moves the name: the game text scrolls on every line it prints.
    const scrolled = (e: Event) => { const a = anchor(); if (!a || !(e.target instanceof Node) || e.target.contains(a)) hideCard(id); };
    const off = () => hideCard(id);
    const down = (e: PointerEvent) => { if (!anchor()?.contains(e.target as Node)) hideCard(id); };
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", off);
    document.addEventListener("pointerdown", down, true);
    return () => {
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", off);
      document.removeEventListener("pointerdown", down, true);
    };
  }, [id, anchor]);
  return createPortal(
    <div ref={setEl} className="lz-card-above lz-item-card" style={at ? { left: at.left, top: at.top } : { left: 0, top: 0, visibility: "hidden" }}>
      <KeyCardBody card={card} id={id} />
    </div>,
    document.body,
  );
}

const keyboardFocus = (el: Element): boolean => {
  try {
    return el.matches(":focus-visible");
  } catch {
    return false;
  }
};

/**
 * A card that opens over a name: a mouse resting on it, keyboard focus, or a tap. `props` go on the name's own button; `over`
 * draws the card (a portal). `touchShows`: for a row whose tap already does something that opens and closes (a Pack row's
 * pick), whether this tap is the opening one, so the card follows the row; without it a tap shows the card and the next tap
 * puts it away. Also the "Spells on you" chips (BuffStrip.tsx).
 */
export function useNameCard(touchShows?: () => boolean) {
  const id = useId();
  const el = useRef<HTMLElement | null>(null);
  const touch = useRef(false);
  const rect = useShownCard(id);
  const open = rect !== null;
  useEffect(() => () => hideCard(id), [id]);
  const anchor = useRef(() => el.current).current;
  const props = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => { touch.current = e.pointerType !== "mouse"; },
    onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => { if (e.pointerType === "mouse") { el.current = e.currentTarget; showCard(id, e.currentTarget, false); } },
    onPointerLeave: (e: ReactPointerEvent<HTMLElement>) => { if (e.pointerType === "mouse") hideCard(id); },
    onFocus: (e: { currentTarget: HTMLElement }) => { if (keyboardFocus(e.currentTarget)) { el.current = e.currentTarget; showCard(id, e.currentTarget, true); } },
    onBlur: () => hideCard(id),
    onClick: (e: { currentTarget: HTMLElement }) => {
      if (!touch.current) return;
      touch.current = false;
      const show = touchShows ? touchShows() : !open;
      el.current = e.currentTarget;
      if (show) showCard(id, e.currentTarget, true);
      else hideCard(id);
    },
  };
  const over = (card: HoverCard | null) => (card && rect ? <ItemCardOver card={card} rect={rect} id={id} anchor={anchor} /> : null);
  return { id, open, props, over };
}

/** The card for one item name: `useNameCard` holding what `look <item>` prints, asked each time it opens. */
export function useItemCard(from: ItemFrom, name: string, touchShows?: () => boolean) {
  const src = useContext(ItemDescContext);
  const { id, open, props, over } = useNameCard(touchShows);
  useEffect(() => {
    if (open) src?.ask(from, name);
  }, [open, src, from, name]);
  const desc = useSyncExternalStore(src?.subscribe ?? noSub, () => src?.get(from, name), () => undefined);
  const card = open ? itemCard(name, desc) : null;
  if (!src) return { props: {}, card: null };
  return { props: { "aria-describedby": card ? id : undefined, ...props }, card: over(card) };
}
const noSub = () => () => {};

/** An item's name on a list whose row has its own buttons (Shop): the name is a plain-looking button that shows its card. */
export function ItemName({ from, name, children }: { from: ItemFrom; name: string; children?: ReactNode }) {
  const c = useItemCard(from, name);
  if (!("onClick" in c.props)) return <>{children ?? name}</>;
  return (
    <>
      <button type="button" className="lz-item-name" {...c.props}>{children ?? name}</button>
      {c.card}
    </>
  );
}

/** A Pack row's own button (its tap picks the row), with the item's card: `picked` is the row's state before the tap. */
export function ItemButton({ item, picked, onClick, ...rest }: { item: string; picked: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const c = useItemCard("pack", item, () => !picked);
  const p = c.props as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <>
      <button type="button" aria-pressed={picked} {...rest} {...p} onClick={(e) => { p.onClick?.(e); onClick?.(e); }} />
      {c.card}
    </>
  );
}
