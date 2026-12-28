import { useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode, type RefObject } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomTracker } from "../../stream/room-tracker.js";
import { MODULE_COMPONENTS } from "../../modules/index.js";
import type { ModuleProps } from "../../modules/types.js";
import type { ModuleId } from "../../layout/registry.js";
import { useCoarsePointer } from "../../layout/useCoarsePointer.js";
import { touchTextFocus } from "../../layout/layoutSize.js";
import { useViewport } from "../../layout/useViewport.js";
import { useScreen, useScreenSocket, type OpenScreen, type ScreenEnv } from "../screen.js";
import { ActionBarsView, useBars } from "../ActionBars.js";
import { BuffStrip } from "../BuffStrip.js";
import { partyShown } from "../PartyVerbs.js";
import { CharacterLeaf } from "./CharacterLeaf.js";
import { ShopLeaf } from "./VellumLeaves.js";
import { MapLeaf, PlaceMap } from "./VellumMap.js";
import { SPELL_BOOK_SCREEN } from "../SpellBook.js";
import { useVellumState } from "./VellumProvider.js";
import { ExitsRose } from "./ExitsRose.js";
import { LastRooms, PartyCards, PlaceView, PlateMarkers } from "./VellumPlace.js";
import { VellumFight } from "./VellumFight.js";
import { BookAvatar, type AvatarSpot } from "./BookAvatar.js";
import { ExpCue, OnlineCount, SessionCue } from "./BookCues.js";
import { BookTokens, KeeperMark, PlacePlate, TabIcon } from "./art/VellumArt.js";
import { keeperMark, partyCards, type PartyCard } from "./place.js";
import { memberHelpHint, usePartyMemberTarget } from "../partyMemberTarget.js";
import { PhoneActionsRow, roomMarkOf } from "../../modules/controls.js";
import { bookBars } from "./bookBars.js";
import { xpBar } from "../../modules/character.js";
import { useForgotten } from "../../storage/worldReset.js";
import { bookLeaves, darkened, stageDark, exitKeysShown, hasSpells, loadSeen, newSpells, ribbon, saveSeen, shownLeaves, shortBarNoteKey, shortBarNoteText, starterKey, type LeafId, type ShortBarNote } from "./vellum.js";
import { FirstWord, useBrandGivesWay, useFirstWordFloor } from "../../components/HeadName.js";
import "../../skins/vellum/vellum.css";

/**
 * SYS-platform-beta/vellum-shell: the open book (docs/streams/ui-study-vellum-greenlight.md "What Vellum is"). Left page: the
 * terminal at its fixed size, the Hits/Mana ribbon, the Exp line, the command line and the action bar. Right page: a leaf per
 * index tab. Each leaf's own design is a later row (place, character-wares, map, parity); until then a leaf holds today's
 * Lazarus screen or panel for it, so every control still works in the preview. A Lazarus screen a key opens (Pack, Stat Sheet,
 * Bank...) shows on the right page.
 */
export interface VellumBookProps {
  state: GameState;
  send(line: string): void;
  account: string;
  roomTracker: RefObject<RoomTracker | null>;
  tap: ModuleProps["tap"];
  /** The terminal (the page passes it the Vellum skin). */
  terminal: ReactNode;
  overlay?: ReactNode;
  /** The command line alone: the bar is the book's. */
  command: ReactNode;
  /** The Travel / automation status line (RunStatusLine), under the command line. */
  status?: ReactNode;
  /** Travel, Auto-Combat and Buffs, beside the run status line (owner pick 4A, s779). */
  play?: ReactNode;
  /** The server's event badge (a boost), after the character's name (pick 4A). */
  badge?: ReactNode;
  /** The running head's buttons (Notices, Characters, Help, the menu, Leave the Realm), as icons (pick 4A). */
  actions: ReactNode;
  /** Chat docked in the page's foot (vellum-place-leaf), given the leaf's Enlarge Chat / Show Picture control; absent while the
   * player has Chat turned off. The floating Chat window is not drawn while the book is open. */
  chat?: (end: ReactNode) => ReactNode;
  /** Chat's new lines across its tabs (the store's total), for the Chat stamp while the player has Chat put away. */
  chatUnread?: number;
  /** Debug mode (?debug=1): the Stream Tap tab, as Original's Stream Tap panel (lazarus-debug-stream-tap). */
  debug?: boolean;
  /** Puts a line on the command line unsent (CommandInput `written`): the party's Look and Telepath, as on the phone (s803). */
  write?: (line: string) => void;
  /** The leaf open first (fixture shots). */
  /** Candidate spots for the player's avatar (vellum-gap-avatar-look); fixture only until the owner picks. */
  avatarSpot?: AvatarSpot;
  initialLeaf?: LeafId;
  /** One tab per character on in this window (CharacterChips `tabs`), over the game text; left out with one character. */
  charTabs?: ReactNode;
  /** The doors the exits line printed, with their buttons (DoorsStrip), on their own row so none is cut off (owner s803 item 2). */
  doors?: ReactNode;
}

export function VellumBook(p: VellumBookProps) {
  const { state, send, account } = p;
  const v = useVellumState();
  const dark = darkened(v.pages);
  const [leaf, setLeaf] = useState<LeafId>(p.initialLeaf ?? "place");
  // Enlarge Chat (owner copy pick 2A): Chat takes the leaf, so the Place leaf (Here, On the Ground, the Exits compass) is out of sight.
  // Any tab or screen gives the leaf back.
  const [tall, setTall] = useState(false);
  const { open: opened, close: closeScreen } = useScreen();
  // A key whose screen is one of the tabs (the Shop key, lazarus-buy-sell-parity gap 5) turns to that tab: never a second drawing.
  const screen = opened?.leaf ? null : opened;
  const ws = useScreenSocket();
  const env: ScreenEnv = { state, send, ws, write: p.write };
  const character = state.characterName;

  const { bars, saveBars, fresh, joined, note, closeNote } = useBookLeaves(state, account, leaf, () => setLeaf("place"));

  const book = useKeyboardSide();
  const pick = (id: LeafId) => {
    book.putAway();
    closeScreen();
    setLeaf(id);
    setTall(false);
  };
  const leaves = bookLeaves(state, joined, p.debug);
  const toLeaf = opened?.leaf;
  useEffect(() => {
    if (toLeaf) pick(toLeaf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  const r = ribbon(state);
  // A screen a key opens gives the leaf back too.
  useEffect(() => {
    if (!screen) return;
    setTall(false);
    book.putAway();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);
  // lazarus-chat-quick-hide: Hide puts Chat away (the right page is the open tab's alone) and the Chat stamp in the page head brings
  // it back, with the new-line count, as Original's Hide and Chat chip do (owner s437). Unmounted while away, so its lines count.
  const hidden = v.chatHidden && !!p.chat;
  const big = tall && !!p.chat && !hidden;
  const unread = p.chatUnread ?? 0;
  const chatDock = hidden ? undefined : p.chat?.(
    <>
      <button type="button" className="chat-btn vl-tall" aria-pressed={big} onClick={() => setTall(!big)}>
        {big ? "Show Picture" : "Enlarge Chat"}
      </button>
      <button type="button" className="chat-btn vl-chathide" onClick={() => { setTall(false); v.set({ chatHidden: true }); }}>Hide</button>
    </>,
  );
  const module = (id: ModuleId) => {
    const M = MODULE_COMPONENTS[id];
    return <M state={state} send={send} roomTracker={p.roomTracker} tap={p.tap} username={account} zone="right" write={p.write} />;
  };

  const placeOpen = !screen && leaf === "place";
  const keeper = roomMarkOf(p.roomTracker, state.currentRoomId); // the place's map mark: the keeper mark and its tooltip
  const whoRef = useFirstWordFloor<HTMLSpanElement>();
  const headRef = useRef<HTMLElement>(null);
  useBrandGivesWay(headRef);
  const touch = useCoarsePointer();
  return (
    <BookTokens.Provider value={dark}>
    <div className="vl-stage" data-dark={stageDark(v.pages)} data-combat={state.inCombat ? "1" : "0"} data-keyboard={book.side}>
      <div className="vl-book" onFocus={book.onFocus}>
        {/* lazarus-tab-order-head-after-chat: the left page's paper, drawn behind its two parts (the page and its foot below). */}
        <div className="vl-versopaper" aria-hidden="true" />
        <section className="vl-page vl-verso" aria-label="Game text page">
          <header className="vl-runhead" ref={headRef}>
            <span className="vl-brand">LazarusMUD</span>
            {p.avatarSpot === "head" && <BookAvatar state={state} account={account} spot="head" />}
            <span className="vl-who" ref={whoRef}>
              <b><FirstWord text={character || account} /></b>
              {state.race && state.className ? ` · ${state.race} ${state.className}` : ""}
            </span>
            {p.badge}
            <span className="vl-sp" />
            {/* Online B (owner s781): the count and its list, beside the running head's buttons. */}
            <span className="vl-actions"><OnlineCount state={state} />{p.actions}</span>
          </header>
          {/* Multi-character (owner s803 item 7): a tab per character on in this window, over the game text. */}
          {p.charTabs && <div className="vl-chartabs">{p.charTabs}</div>}
          <main className="vl-term" aria-label="Game output">
            {p.terminal}
            {p.overlay}
            {note && <ShortBarNotice note={note} onClose={closeNote} />}
          </main>
          {/* Owner s803 items 1 and 9 (D page pick): Hits, Mana and Exp in one block with one border, Exp on its own line in it. */}
          <div className="vl-vitals" role="group" aria-label="Hits, Mana and Exp">
            {p.avatarSpot === "vitals" && <BookAvatar state={state} account={account} spot="vitals" />}
            <div className="vl-ribbon" role="group" aria-label="Hits and Mana">
              <Vital kind="hits" label="Hits" fill={r.hits.fill} text={r.hits.text} />
              {r.mana && <Vital kind="mana" label={state.poolLabel ?? "Mana"} fill={r.mana.fill} text={r.mana.text} />}
            </div>
            {/* Session A (owner s781): time played, or the loop's exp/hr, opening the Session figures. */}
            <ExpLine state={state} send={send} cue={<SessionCue state={state} send={send} roomTracker={p.roomTracker} tap={p.tap} username={account} zone="right" />} />
          </div>
          <VellumFight state={state} send={send} />
          {/* vellum-parity-leaves: "Spells on you" under Hits and Mana, as on the 1.5 screen (v15-buff-strip, owner s758). */}
          <BuffStrip state={state} />
        </section>
        <section className="vl-page vl-recto" aria-label={screen ? screen.title : leaves.find((l) => l.id === leaf)?.name}>
          {/* Owner s803 item 6 (D1): the tabs run across the top of the right page and share its width; no column down the side. */}
          <nav className="vl-toptabs" aria-label="Book tabs">
            {leaves.map((l) => (
              <button
                key={l.id}
                type="button"
                className={`vl-ttab${!screen && leaf === l.id ? " on" : ""}${l.id === "spells" && fresh.length > 0 ? " new" : ""}`}
                data-leaf={l.id}
                aria-current={!screen && leaf === l.id ? "page" : undefined}
                title={l.id === "spells" && fresh.length > 0 ? `New spells: ${fresh.join(", ")}` : undefined}
                onClick={() => pick(l.id)}
              >
                <TabIcon leaf={l.id} dark={dark} />
                <span>{l.name}</span>
              </button>
            ))}
          </nav>
          <header className="vl-placehead">
            <h2 className="vl-roomname">{screen ? screen.title : leaf === "place" ? state.roomName || "—" : leaves.find((l) => l.id === leaf)?.name}</h2>
            {placeOpen && keeperMark(keeper) && <KeeperMark dark={dark} kind={keeper} />}
            <span className="vl-sp" />
            {hidden && (
              <button type="button" className="vl-stamp vl-chatchip" onClick={() => { book.putAway(); v.set({ chatHidden: false }); }} aria-label={unread ? `Chat, ${unread} new` : "Chat"}>
                Chat{unread > 0 && <span className="n" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>}
              </button>
            )}
            {screen && <button type="button" className="vl-stamp" onClick={closeScreen}>Close</button>}
          </header>
          <BookSplit chat={!big && chatDock ? <>{leaf !== "party" || screen ? <PartyStrip state={state} /> : null}{chatDock}</> : undefined} share={v.chatShare} onShare={(chatShare) => v.set({ chatShare })}>
            <div className="vl-leaf" data-leaf={screen ? `screen:${screen.id}` : leaf}>
              {!screen && leaf === "character" && p.avatarSpot === "leaf" && <BookAvatar state={state} account={account} spot="leaf" />}
              {big && chatDock ? chatDock : screen ? <ScreenBody screen={screen} env={env} /> : (
                <Leaf id={leaf} env={env} module={module} map={() => <MapLeaf state={state} roomTracker={p.roomTracker} username={account} />} placeMap={(markers) => <PlaceMap state={state} roomTracker={p.roomTracker} username={account} markers={markers} />} roomTracker={p.roomTracker} rose={<ExitsRose exits={state.exits} send={send} />} />
              )}
            </div>
          </BookSplit>
        </section>
        {/* lazarus-tab-order-head-after-chat: the left page's foot (command line, exit keys, doors, run line, bar) comes after the
            right page in the page's order, so its controls are the page's last and Tab from the command line reaches the head
            next, never the whole right page first. The book's grid puts it back under the game text. */}
        <div className="vl-page vl-versofoot">
          <div className="vl-cmd">{p.command}</div>
          {/* D1 (owner s805): the compass lives on the Place tab; while another tab or a screen is open, the exits are keys here.
              vellum-exitkeys-touch-only (owner s821): on a touch screen only; a computer has its keys, the compass and typed moves. */}
          {exitKeysShown({ touch, placeOpen, big }) && (
            <div className="vl-exitkeys" role="group" aria-label="Exits"><PhoneActionsRow state={state} send={send} roomTracker={p.roomTracker} exits account={account} /></div>
          )}
          {p.doors && <div className="vl-doorrow">{p.doors}</div>}
          {(p.status || p.play) && (
            <div className="vl-statusrow">
              <div className="vl-status">{p.status}</div>
              {p.play && <span className="vl-play">{p.play}</span>}
            </div>
          )}
          <div className="vl-bar">
            <ActionBarsView state={state} send={send} bars={bars} update={saveBars} oneBar roomMark={roomMarkOf(p.roomTracker, state.currentRoomId)} />
          </div>
        </div>
      </div>
    </div>
    </BookTokens.Provider>
  );
}

/**
 * What the book and its phone form (VellumPhone) share around the leaves: the starter bar, the Spell Book tab's "new" mark, and
 * a leaf that stops applying (no spells, left the party) dropped (`drop`: the book turns to Place, the phone gives the text back).
 */
export function useBookLeaves(state: GameState, account: string, leaf: string | null, drop: () => void) {
  const character = state.characterName;
  const [bars, saveBars] = useBars(account, character);
  // The Spell Book tab: hidden with no spells; highlighted while a spell is new since the player last opened it (owner s765).
  const [seen, setSeen] = useState<string[] | null>(() => (account && character ? loadSeen(account, character) : null));
  useEffect(() => setSeen(account && character ? loadSeen(account, character) : null), [account, character]);
  useEffect(() => {
    if (!account || !character || !state.spells) return;
    if (seen === null || leaf === "spells") {
      const all = state.spells.map((s) => s.short);
      if (seen && all.every((s) => seen.includes(s))) return;
      saveSeen(account, character, all);
      setSeen(all);
    }
  }, [account, character, state.spells, seen, leaf]);
  // vellum-retire-15 slice 1 (bookBars.ts): once the bars are saved, the short bar's keys move to Bar 2 (owner s781 pick 3 A) and
  // the starter keys fill an empty Bar 1 once (owner s765); one pass, one way. A one-time note says what moved.
  const [note, setNote] = useState<ShortBarNote | null>(null);
  useForgotten(() => {
    setSeen(null); // reset-world: the old character's spells and its one-time note
    setNote(null);
  });
  useEffect(() => {
    if (!account || !character) return setNote(null);
    try {
      const raw = localStorage.getItem(shortBarNoteKey(account, character));
      setNote(raw ? (JSON.parse(raw) as ShortBarNote) : null);
    } catch {
      setNote(null);
    }
  }, [account, character]);
  useEffect(() => {
    if (!account || !character) return;
    let seededBefore = false;
    try {
      seededBefore = localStorage.getItem(starterKey(account, character)) !== null;
    } catch {
      return; // no storage: change nothing rather than every visit
    }
    const r = bookBars(bars, seededBefore, state.caps);
    if (!r) return;
    saveBars(r.bars);
    if (!r.moved.length && !r.unplaced) return;
    const n = { moved: r.moved, unplaced: r.unplaced };
    setNote(n);
    try {
      localStorage.setItem(shortBarNoteKey(account, character), JSON.stringify(n));
    } catch {
      // no storage: the note shows this visit only
    }
  }, [account, character, bars, saveBars, state.caps]);
  const closeNote = () => {
    setNote(null);
    try {
      localStorage.removeItem(shortBarNoteKey(account, character));
    } catch {
      // nothing stored
    }
  };
  const fresh = newSpells(state.spells, seen);
  const joined = partyShown(state, true);
  useEffect(() => {
    if ((leaf === "spells" && !hasSpells(state)) || (leaf === "party" && !joined)) drop();
  }, [leaf, state, joined, drop]);

  return { bars, saveBars, fresh, joined, note, closeNote };
}

/**
 * The Exp line. SYS-platform-beta/vellum-gap-exp-time-to-level (owner s807): the Exp figure opens the time-to-level card (BookCues
 * `ExpCue`), on the computer and the phone alike; the line itself keeps the percent, or the levels banked, as Original's Exp bar.
 */
export function ExpLine({ state, send, cue, className = "" }: { state: GameState; send(command: string): void; cue?: ReactNode; className?: string }) {
  const xp = xpBar(state);
  return (
    <div className={`vl-exp ${className}`.trim()} aria-label="Exp">
      <ExpCue state={state} send={send} />
      <div className="vl-rule"><i style={{ width: `${Math.max(0, Math.min(100, xp.percent))}%` }} /></div>
      <span>[{xp.text}]</span>
      {cue}
    </div>
  );
}

export function Vital({ kind, label, fill, text }: { kind: "hits" | "mana"; label: string; fill: number; text: string }) {
  return (
    <div className={`vl-vital ${kind}`}>
      <span className="vl-lab">{label}</span>
      <div className="vl-vbar"><i style={{ width: `${fill * 100}%` }} /></div>
      <b>{text}</b>
    </div>
  );
}

export function ScreenBody({ screen, env }: { screen: OpenScreen; env: ScreenEnv }) {
  return <div className="vl-screen">{typeof screen.body === "function" ? screen.body(env) : screen.body}</div>;
}

export function Leaf({ id, env, module, map, placeMap, roomTracker, rose }: { id: LeafId; env: ScreenEnv; module(id: ModuleId): ReactNode; map(): ReactNode; placeMap(markers: ReactNode): ReactNode; roomTracker: RefObject<RoomTracker | null>; rose?: ReactNode }) {
  const v = useVellumState();
  const dark = darkened(v.pages);
  // the tour's Here step points at this list (onboarding/tour.ts)
  const hereList = <div data-tour="here">{module("here")}</div>;
  switch (id) {
    case "place":
      // vellum-art-plates: the room's picture heads the leaf in V's drawn frame: its special place's (shop, bank, trainer,
      // healer's temple, town square) by the room's map mark, else its area's; nothing when there is none or the data is not built.
      // vellum-picture-map-switch (mockup 6b): the frame holds the picture or the map; the rest of the leaf is the same.
      return (
        <div className={rose ? "vl-stack vl-place-rose" : "vl-stack"}>
          <PlaceView
            shows={v.placeShows}
            onShow={(placeShows) => v.set({ placeShows })}
            dark={dark}
            plate={<PlacePlate here={env.state.currentRoomId} mark={roomMarkOf(roomTracker, env.state.currentRoomId)} dark={dark} overlay={<PlateMarkers state={env.state} send={env.send} />} />}
            map={placeMap(<PlateMarkers state={env.state} send={env.send} slip />)}
          />
          {/* D1 (owner s805): the compass at the right of who and what is here, under the picture (the phone keeps its exit keys). */}
          {rose ? <><div className="vl-here-col">{hereList}{module("ground")}</div><div className="vl-rose-slot">{rose}</div></> : <>{hereList}{module("ground")}</>}
          <LastRooms roomTracker={roomTracker} />
          <PartyCards state={env.state} write={env.write} />
        </div>
      );
    case "character":
      return <CharacterLeaf {...env} />;
    case "shop":
      return <ShopLeaf {...env} />;
    case "spells":
      return <ScreenBody screen={SPELL_BOOK_SCREEN} env={env} />;
    case "map":
      return map();
    case "party":
      return module("party");
    case "tap":
      return module("debug");
  }
}

/** vellum-parity-leaves pick 3 A: the one-time note over the game text after the short bar's keys moved. */
export function ShortBarNotice({ note, onClose }: { note: ShortBarNote; onClose(): void }) {
  return (
    <div className="vl-notice" role="status">
      <b>The short bar is gone.</b>
      <span>{shortBarNoteText(note)}</span>
      <button type="button" className="vl-stamp" onClick={onClose}>Close</button>
    </div>
  );
}

/* The book's divider (owner s805 asked for the line between the open tab and Chat to move). Every limit below is main's call
   (owner s775: engineering limits no player notices, past keeping both frames on screen). */
const MIN_CHAT_PX = 170; // cap: measured s805 (1280x800): Chat's head, channel tabs, send line and about three lines stay readable, so Chat never disappears
const MIN_LEAF_PX = 160; // cap: screen: the tab's title and its first row stay on screen, so the open tab never disappears
const KEY_STEP_PX = 24; // cap: screen: one arrow press moves about one line of chat
const PAGE_STEP_PX = 120; // cap: screen: Page Up / Page Down move about five lines, the usual larger step
/** The default height, as before the divider moved: about a third of the window, kept between a short and a tall chat. */
const DEFAULT_CHAT = "clamp(210px, 36vh, 420px)"; // cap: owner s804 D page, the height the owner picked D1 at

/* Upright tablet (SYS-platform-beta/lazarus-tablet-upright-text-strip): Chat stands beside the open tab, so the divider moves
   Chat's width. The style sheet picks the arrangement (`.vl-split`'s flex direction); the code reads it and follows. */
const MIN_CHAT_W_PX = 260; // cap: measured s898 (768 px wide, the narrowest book): Chat's channel tabs and send line stay whole
const MIN_LEAF_W_PX = 300; // cap: measured s898: the Place tab's list and compass stay side by side
const DEFAULT_CHAT_W = 0.42; // cap: screen: the open tab keeps the wider part, as it keeps the taller part on a computer

/** Chat's height on screen from a saved share, kept inside both minimums. */
export function chatHeight(share: number | null, total: number): number {
  const max = Math.max(MIN_CHAT_PX, total - MIN_LEAF_PX);
  const want = share == null ? Math.min(420, Math.max(210, 0.36 * window.innerHeight)) : share * total;
  return Math.round(Math.max(MIN_CHAT_PX, Math.min(max, want)));
}

/** Chat's width on screen beside the open tab, from the same saved share, kept inside both minimums. */
export function chatWidth(share: number | null, total: number): number {
  const max = Math.max(MIN_CHAT_W_PX, total - MIN_LEAF_W_PX);
  return Math.round(Math.max(MIN_CHAT_W_PX, Math.min(max, (share ?? DEFAULT_CHAT_W) * total)));
}

/**
 * SYS-platform-beta/ipad-keyboard-text-height: which part of the book the on-screen keyboard is typing into, while it takes height
 * from the window: the command line ("text"), Chat, or a field on the open tab ("leaf"). The style sheet gives that part the room,
 * as the phone form does: the keys step aside, and an upright book closes the open tab and Chat unless the field is there.
 * `putAway` closes the keyboard, for a press that opens a tab or screen the keyboard keeps out of sight.
 */
export type KeyboardSide = "text" | "chat" | "leaf";
export const keyboardSideOf = (el: Element): KeyboardSide => (el.closest(".vl-chatrow") ? "chat" : el.closest(".vl-recto") ? "leaf" : "text");
function useKeyboardSide() {
  const { shortened } = useViewport();
  const [at, setAt] = useState<KeyboardSide>("text");
  const side = shortened ? at : undefined;
  return {
    side,
    onFocus: (e: { target: Element }) => { if (touchTextFocus()) setAt(keyboardSideOf(e.target)); },
    putAway: () => { if (side === "text" && touchTextFocus()) (document.activeElement as HTMLElement).blur(); },
  };
}

/**
 * The right page's open tab over Chat (beside it on an upright tablet), with a divider the player drags (mouse or touch), moves
 * with the arrow keys (focus it with Tab), and puts back with a double-click or Enter. The size is saved as Chat's share of the
 * split in the book's settings, which the server keeps for the account (vellum-prefs-server-sync).
 */
export function BookSplit({ chat, share, onShare, children }: { chat?: ReactNode; share: number | null; onShare(share: number | null): void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<number | null>(null);
  // The split's size along its axis, kept current so the saved share turns into pixels inside the minimums at any window size.
  const [t, setT] = useState(0);
  const [side, setSide] = useState(false);
  const isSide = () => (box.current ? getComputedStyle(box.current).flexDirection === "row" : side);
  const sizeOf = (el: HTMLElement, s: boolean) => (s ? el.getBoundingClientRect().width : el.getBoundingClientRect().height);
  const total = () => (box.current ? sizeOf(box.current, isSide()) : t);
  const on = !!chat;
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const read = () => {
      const s = getComputedStyle(el).flexDirection === "row";
      setSide(s);
      setT(sizeOf(el, s));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [on]);
  const fit = (sh: number | null, tot: number) => (isSide() ? chatWidth(sh, tot) : chatHeight(sh, tot));
  const save = (px: number | null) => {
    const t = total();
    onShare(px == null || t <= 0 ? null : Math.round((px / t) * 1000) / 1000);
  };
  const current = () => live ?? fit(share, total());
  const fitChat = (px: number) => fit(px / Math.max(1, total()), total());
  const drag = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser no longer tracks: the move still follows while it stays over the divider.
    }
    const s = isSide();
    const at = (ev: { clientX: number; clientY: number }) => (s ? ev.clientX : ev.clientY);
    const p0 = at(e);
    const h0 = current();
    let last = h0;
    const move = (ev: PointerEvent) => {
      last = fitChat(h0 + p0 - at(ev));
      setLive(last);
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      if (last !== h0) save(last);
      setLive(null);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };
  const minChat = side ? MIN_CHAT_W_PX : MIN_CHAT_PX;
  const minLeaf = side ? MIN_LEAF_W_PX : MIN_LEAF_PX;
  const key = (e: RKeyboardEvent<HTMLDivElement>) => {
    const t = total();
    const h = current();
    const s = isSide();
    const to: Record<string, number | null> = {
      [s ? "ArrowLeft" : "ArrowUp"]: h + KEY_STEP_PX, [s ? "ArrowRight" : "ArrowDown"]: h - KEY_STEP_PX, PageUp: h + PAGE_STEP_PX, PageDown: h - PAGE_STEP_PX,
      Home: s ? MIN_CHAT_W_PX : MIN_CHAT_PX, End: t - (s ? MIN_LEAF_W_PX : MIN_LEAF_PX), Enter: null,
    };
    if (!(e.key in to)) return;
    e.preventDefault();
    const next = to[e.key];
    save(next == null ? null : fitChat(next));
  };
  if (!chat) return <div ref={box} className="vl-split">{children}</div>;
  const shown = t > 0 ? current() : null;
  const style = shown != null ? { flexBasis: `${shown}px` } : { flexBasis: share != null ? `${share * 100}%` : side ? `${DEFAULT_CHAT_W * 100}%` : DEFAULT_CHAT };
  return (
    <div ref={box} className="vl-split" data-dragging={live != null ? "1" : undefined}>
      {children}
      <div
        className="vl-divider"
        role="separator"
        tabIndex={0}
        aria-orientation={side ? "vertical" : "horizontal"}
        aria-label={side ? "Chat width" : "Chat height"}
        aria-valuemin={t > 0 ? Math.round((minChat / t) * 100) : undefined}
        aria-valuemax={t > 0 ? Math.round(((t - minLeaf) / t) * 100) : undefined}
        aria-valuenow={shown != null && t > 0 ? Math.round((shown / t) * 100) : undefined}
        title={side ? "Drag to make Chat wider or narrower; double-click to put it back" : "Drag to make Chat taller or shorter; double-click to put it back"}
        onPointerDown={drag}
        onDoubleClick={() => save(null)}
        onKeyDown={key}
      ><i /></div>
      <div className="vl-chatrow" style={style}>{chat}</div>
    </div>
  );
}

/**
 * D1 party (owner s805 pick A): a strip of the party at the top of the Chat frame, so it rides the divider. Each member's first name,
 * marks (P poisoned, R resting, M meditating, as PARTY prints them) and Hits and Mana/Kai bars. The full cards stay on Place and the
 * Party tab (left out while that tab is open); the phone keeps its own (VellumPhone).
 */
export function PartyStrip({ state }: { state: GameState }) {
  const cards = partyCards(state.party);
  if (cards.length === 0) return null;
  return (
    <div className="vl-pstrip" role="group" aria-label="Party">
      {cards.map((c) => <StripMember key={c.name} c={c} state={state} />)}
    </div>
  );
}

/** vellum-party-card-ring (owner s820): a strip member is the Party leaf's member too (tap = Help Target, hold/right-click = ring). */
function StripMember({ c, state }: { c: PartyCard; state: GameState }) {
  const t = usePartyMemberTarget(state, c.name);
  const hint = memberHelpHint(t.help);
  const facts = `${c.name}: Hits ${c.hits}%${c.pool ? `, ${c.pool.kind} ${c.pool.pct}%` : ""}${c.poisoned ? ", poisoned" : ""}${c.state === "R" ? ", resting" : c.state === "M" ? ", meditating" : ""}`;
  return (
    <div className={`vl-pm ${t.className}`} title={hint ? `${c.name} · ${hint}` : c.name} {...t.row} {...t.focus}
      aria-label={t.focus["aria-label"] ? `${facts}. ${t.focus["aria-label"]}` : facts}>
      <span className="vl-pn">{c.name.split(" ")[0]}{c.poisoned && <b className="p"> P</b>}{c.state && <b> {c.state}</b>}</span>
      <span className="vl-pb hits"><i style={{ width: `${c.hits}%` }} /></span>
      {/* a member with no Mana or Kai keeps the row's height but shows no bar (an empty bar would read as none left) */}
      <span className={c.pool ? "vl-pb pool" : "vl-pb pool none"} aria-hidden={c.pool ? undefined : true}>{c.pool && <i style={{ width: `${c.pool.pct}%` }} />}</span>
    </div>
  );
}
