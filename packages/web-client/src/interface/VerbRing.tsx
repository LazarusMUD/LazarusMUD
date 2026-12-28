import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from "react";
import { packListing } from "../stream/packListing.js";
import { useScreenSocket } from "./screen.js";
import { useQuery } from "./useQuery.js";
import { createPortal } from "react-dom";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { ARC_FOLDED, arcOffsets, arcRadius, arcSide, type ArcSide, pillSide, RING_SHAPE, ringCentre, ringGiveLine, ringOffsets, ringVerbs, type RingShape, type RingTarget, type RingVerb, type RingVerbId } from "./ringVerbs.js";
import "./verbRing.css";
import { chooseHelp, helpCandidates, NO_HELP, setHelp, useHelp } from "./helpTarget.js";
import { ownerOf } from "../actions/layout.js";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { hereList } from "@lazarus/automation/model/occupants";
import { givenName } from "@lazarus/automation/model/party";

/**
 * SYS-platform-beta/v15-verb-ring (W1): the ring of verbs on a name (ringVerbs.ts has the lines). One ring at a time, opened by
 * `useVerbRing().open(target, point)` from whatever shows a name (the Here panel now; printed names in the terminal later,
 * v15-clickable-names). Desktop: pills around the point; phone: a sheet of full-width buttons at the bottom (44 px targets,
 * the long labels don't fit round a thumb). A verb sends its line and closes the ring; Give first lists the carried items (as the
 * Pack's Give), sending `i` when no listing has been read yet. A map room's verbs are client actions: `open`'s `act` runs them. Escape, a click outside or Close shuts it. Steady: no animation.
 */

interface RingOpen {
  target: RingTarget;
  x: number;
  y: number;
  /** Runs a client action verb (a map room's Travel here / Pin); verbs with a line never reach it. */
  act?: (id: RingVerbId) => void;
}

interface VerbRingApi {
  open(target: RingTarget, point: { x: number; y: number }, act?: (id: RingVerbId) => void): void;
  close(): void;
  /** The target whose ring is open, if any (the opener marks itself). */
  openOn: RingTarget | null;
}

const VerbRingContext = createContext<VerbRingApi | null>(null);

/** The opener, or null outside a provider (Original interface, tests): callers then keep their plain button. */
export const useVerbRing = (): VerbRingApi | null => useContext(VerbRingContext);

const DESK_RADIUS = 78;
/** The arc's radius: tighter than the ring, the pills fan out from the name (CWF-style wheel idea). */
const ARC_RADIUS = 92;
/** How tall the stack can get (name, five verbs, a short tray): it moves up only past this from the bottom. */
const STACK_HEIGHT = 300;
/** How far the ring spreads: the radius plus the widest side pill ("Invite to Party") across; down, Give's item list under the disc. */
const DESK_REACH = { x: DESK_RADIUS + 150, y: 170 };

/** `on` = the Lazarus interface; off, no ring (Original keeps its plain buttons). */
/** `shape`: the layout (players get RING_SHAPE, the fan; the fixture draws the others). Phone always gets the sheet. */
/** `write`: puts a line on the command line unsent (Telepath); without it Telepath sends nothing and is left off. */
export function VerbRingProvider({ state, send, write, phone, on, shape = RING_SHAPE, children }: { state: GameState; send: (line: string) => void; write?: (line: string) => void; phone: boolean; on: boolean; shape?: RingShape; children: ReactNode }) {
  const [ring, setRing] = useState<RingOpen | null>(null);
  const close = useCallback(() => setRing(null), []);
  const open = useCallback((target: RingTarget, point: { x: number; y: number }, act?: (id: RingVerbId) => void) => setRing({ target, ...point, act }), []);
  const api = useMemo<VerbRingApi>(() => ({ open, close, openOn: ring?.target ?? null }), [open, close, ring]);
  useEffect(() => { if (!on) setRing(null); }, [on]);
  if (!on) return <>{children}</>;
  return (
    <VerbRingContext.Provider value={api}>
      {children}
      {ring && <Ring ring={ring} state={state} send={send} write={write} phone={phone} shape={shape} close={close} />}
    </VerbRingContext.Provider>
  );
}

/** Carried items (no worn slot), from `packListing`; null before one. Give asks for a fresh frame as it opens. */
export function carriedNames(state: Pick<GameState, "pack" | "inventory" | "inventorySeen">): string[] | null {
  const { items, seen } = packListing(state);
  return seen ? items.filter((i) => !i.slot).map((i) => i.name) : null;
}

/** vellum-party-card-ring: a joined member of your party (not you, not an invitee): their ring has no Attack and no invites. */
export function isPartyMember(state: Pick<GameState, "party" | "characterName">, name: string): boolean {
  const me = givenName(state.characterName ?? "").toLowerCase();
  const n = name.toLowerCase();
  return n !== me && (state.party?.members ?? []).some((m) => !m.invited && givenName(m.name).toLowerCase() === n);
}

function Ring({ ring, state, send, write, phone, shape, close }: { ring: RingOpen; state: GameState; send: (line: string) => void; write?: (line: string) => void; phone: boolean; shape: RingShape; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [giving, setGiving] = useState(false);
  const owner = ownerOf(state.characterName ?? "");
  const helpName = useHelp(owner).name;
  const canHelp = ring.target.kind === "player" && helpCandidates(state.party, state.characterName ?? "").some((n) => n.toLowerCase() === ring.target.name.toLowerCase());
  const member = ring.target.kind === "player" && isPartyMember(state, ring.target.name);
  const verbs = ringVerbs(ring.target, { inGang: !!state.gang, member, help: !canHelp ? undefined : helpName?.toLowerCase() === ring.target.name.toLowerCase() ? "clear" : "set" })
    .filter((v) => !v.write || write);
  const carried = carriedNames(state);
  useQuery(useScreenSocket(), "pack", giving ? ring.target.name : null);

  useEffect(() => setGiving(false), [ring]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    };
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) close();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [close]);

  // Keyboard: focus the first verb on open (and the first item on Give); arrows move round the ring.
  useLayoutEffect(() => {
    box.current?.querySelector<HTMLButtonElement>(giving ? ".lz-vr-items button" : ".lz-vr-verb")?.focus();
  }, [giving, ring, carried === null]);
  const onArrows = (e: ReactKeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLButtonElement>("button")];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();
    all[(i + step + all.length) % all.length]?.focus();
  };

  const press = (v: RingVerb) => {
    if (v.disabled) return;
    if (v.id === "help") { setHelp(owner, chooseHelp(ring.target.name, hereList(state).players, gameNow())); close(); return; }
    if (v.id === "helpclear") { setHelp(owner, NO_HELP); close(); return; }
    if (v.action) { ring.act?.(v.id); close(); return; }
    if (v.write) { write?.(v.write); close(); return; }
    if (v.line) { send(v.line); close(); return; }
    setGiving(!giving);
  };
  const give = (item: string) => { send(ringGiveLine(item, ring.target.name)); close(); };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const arc = arcSide(ring.x, ring.y, vw, vh, ARC_RADIUS + 40);
  // The ring is moved in whole; the arc opens toward the room it has, so it stays on the name; the stack moves up only
  // when its column would run off the bottom.
  const centre = phone ? null
    : shape === "ring" ? ringCentre(ring.x, ring.y, DESK_REACH, vw, vh)
    : shape === "arc" ? ringCentre(ring.x, ring.y, { x: 90, y: 20 }, vw, vh)
    : { x: ring.x, y: Math.min(ring.y, vh - STACK_HEIGHT) };
  const side = shape === "arc" ? arc : ring.x > vw / 2 ? "left" : "right";
  return createPortal(
    <RingBody target={ring.target} verbs={verbs} giving={giving} carried={carried} centre={centre} shape={shape} side={side}
      boxRef={box} onKeyDown={onArrows} onVerb={press} onGive={give} onClose={close} />,
    document.body,
  );
}

/** What one ring draws, with no effects (tests render it as markup). `centre` null = the phone's sheet. */
export function RingBody({ target, verbs, giving, carried, centre, shape = RING_SHAPE, side = "right", boxRef, onKeyDown, onVerb, onGive, onClose }: {
  target: RingTarget;
  shape?: RingShape;
  side?: ArcSide;
  verbs: readonly RingVerb[];
  giving: boolean;
  carried: readonly string[] | null;
  centre: { x: number; y: number } | null;
  boxRef?: Ref<HTMLDivElement>;
  onKeyDown?: (e: ReactKeyboardEvent) => void;
  onVerb: (v: RingVerb) => void;
  onGive: (item: string) => void;
  onClose: () => void;
}) {
  const items = giving && (
    <div className="lz-vr-items" role="group" aria-label={`Give to ${target.name}`}>
      {carried === null ? (
        <span className="empty">Listing your pack</span>
      ) : carried.length === 0 ? (
        <span className="empty">Nothing to give</span>
      ) : (
        carried.map((item, i) => (
          <button key={`${item}-${i}`} type="button" className="tbtn" title={`Sends: ${ringGiveLine(item, target.name)}`} onClick={() => onGive(item)}>
            {item}
          </button>
        ))
      )}
    </div>
  );
  const verbButton = (v: RingVerb, extra?: { className: string; style: CSSProperties }) => (
    <button key={v.id} type="button" className={`tbtn lz-vr-verb${extra ? ` ${extra.className}` : ""}`} style={extra?.style} data-verb={v.id}
      title={v.disabled ?? (v.line ? `Sends: ${v.line}` : v.write ? `Writes: ${v.write.trim()}` : undefined)} aria-expanded={v.line || v.action || v.write ? undefined : giving}
      aria-disabled={v.disabled ? true : undefined} onClick={() => onVerb(v)}>
      {v.label}
    </button>
  );
  const label = `${target.name}: what to do`;
  const [inviting, setInviting] = useState(false);
  // The fan shows one tray at a time: Give's items close the invites, and the Invite spoke closes Give's items. A fresh open
  // (a new target object, even for the same name) starts with both closed.
  useEffect(() => setInviting(false), [target]);
  useEffect(() => { if (giving) setInviting(false); }, [giving]);
  const invitesOpen = inviting && !giving; // never drawn with Give's items, not even for the frame before the effect runs
  const toggleInvites = () => {
    const give = verbs.find((v) => v.id === "give");
    if (!invitesOpen && giving && give) onVerb(give);
    setInviting(!invitesOpen);
  };
  if (!centre) {
    return (
      <div className="lz-vr-sheet" ref={boxRef} role="dialog" aria-label={label} onKeyDown={onKeyDown}>
        <div className="lz-vr-head">
          <span className="lz-vr-name">{target.name}</span>
          <button type="button" className="tbtn lz-vr-close" onClick={onClose}>Close</button>
        </div>
        <div className="lz-vr-list">{verbs.map((v) => verbButton(v))}</div>
        {items}
      </div>
    );
  }
  if (shape === "arc") {
    // One spoke per verb, the invites folded behind "Invite" (a tray, as Give's items are).
    const folded = verbs.filter((v) => ARC_FOLDED.includes(v.id));
    const spokes: (RingVerb | "invite")[] = [...verbs.filter((v) => !ARC_FOLDED.includes(v.id)), ...(folded.length ? ["invite" as const] : [])];
    const at = arcOffsets(spokes.length, arcRadius(target.name, ARC_RADIUS), side);
    return (
      <div className={`lz-vr shape-arc open-${side}`} ref={boxRef} role="dialog" aria-label={label} style={{ left: centre.x, top: centre.y }} onKeyDown={onKeyDown}>
        <button type="button" className="lz-vr-name" title="Close" onClick={onClose}>{target.name}</button>
        {spokes.map((v, i) => {
          const style = { left: at[i]!.x, top: at[i]!.y };
          const cls = `side-${side === "left" || side === "right" ? side : pillSide(at[i]!.x)}`;
          if (v !== "invite") return verbButton(v, { className: cls, style });
          return (
            <button key="invite" type="button" className={`tbtn lz-vr-verb ${cls}`} style={style} data-verb="invite"
              aria-expanded={invitesOpen} onClick={toggleInvites}>
              Invite
            </button>
          );
        })}
        {invitesOpen && <div className="lz-vr-items lz-vr-invites" role="group" aria-label={`Invite ${target.name}`}>{folded.map((v) => verbButton(v))}</div>}
        {items}
      </div>
    );
  }
  if (shape === "stack") {
    return (
      <div className={`lz-vr shape-stack open-${side}`} ref={boxRef} role="dialog" aria-label={label} style={{ left: centre.x, top: centre.y }} onKeyDown={onKeyDown}>
        <div className="lz-vr-col">
          <button type="button" className="lz-vr-name" title="Close" onClick={onClose}>{target.name}</button>
          {verbs.map((v) => verbButton(v))}
          {items}
        </div>
      </div>
    );
  }
  const at = ringOffsets(verbs.length, DESK_RADIUS);
  return (
    <div className="lz-vr" ref={boxRef} role="dialog" aria-label={label} style={{ left: centre.x, top: centre.y }} onKeyDown={onKeyDown}>
      <button type="button" className="lz-vr-name" title="Close" onClick={onClose}>{target.name}</button>
      {verbs.map((v, i) => verbButton(v, { className: `side-${pillSide(at[i]!.x)}`, style: { left: at[i]!.x, top: at[i]!.y } }))}
      {items}
    </div>
  );
}
