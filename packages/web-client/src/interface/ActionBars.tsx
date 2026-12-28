import { createPortal } from "react-dom";
import { BANK_SCREEN } from "./BankScreen.js";
import { CopyCode, SharePaste } from "./SharePaste.js";
import { useModuleHead } from "../layout/ModuleFrame.js";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSkin } from "../skins/index.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { useActionLayout } from "../actions/useActionLayout.js";
import { cleanLine, COMMAND_MAX, LABEL_MAX, ownerOf } from "../actions/layout.js";
import { useNextCharacter, useStepBack } from "../actions/useActionLayout.js";
import type { Landmark } from "@lazarus/automation/model/stream/rooms-layout";
import { useScreen, type OpenScreen } from "./screen.js";
import { useActionMode } from "./mode.js";
import { PACK_SCREEN } from "./PackScreen.js";
import { isGenericGlyph, slotIcon, type SlotIcon } from "./spellIcons/slotIcon.js";
import { SlotTile } from "./spellIcons/SlotTile.js";
import { keyOn, onWords, type KeyOn } from "./keyStates.js";
import { hoverCard, whyCard, type HoverCard } from "./hoverCard.js";
import { hideCard, KeyCardAbove, KeyCardBody, showCard, useKeyRect, useShownCard } from "./KeyCard.js";
import { clearReplace, dropFill, endFill, FILL_TYPE, fillInFlight, fillTargets, noteReplace, overFill, replacedWords, useFillDrag, useFillOver, useReplace } from "./dragFill.js";
import { Icon } from "../components/Icon.js";
import { PhoneSetList, SetIcon, SetMenu, SetsRow } from "./BarSets.js";
import { STAT_SHEET_SCREEN } from "./StatSheet.js";
import { SHOP_SCREEN } from "./ShopScreen.js";
import { SPELL_BOOK_SCREEN } from "./SpellBook.js";
import { askPick, GAME_ACTION_NAMES, opensShop, pressSlot, SCREEN_NAMES, slotTitle, SWITCH_NAMES, VERB_NAMES, castsOnWords, type SlotFacts, type SlotPress } from "./slotKinds.js";
import {
  addBar, addPage, dropUnplaced, placeUnplaced, allPages, belowBars, MAX_PAGES, pageCount, pageShown, removePage, showPage, editingCopy, keepLock, besideBar, BESIDE_MAX, DEFAULT_BARS, MAX_BARS, MAX_SLOTS, moveSlot, removeBar, setLocked, setNames, setRing, setSlot,
  SEQUENCE_MAX, setList, setShown, showSet, setSlotCount, setVertical, k1Fires, k1Label, k4Label, actionKey, slotKind, type Bar, type Bars,
  type BarSlot, type SlotAt, type SlotKind, type SlotScreen, type SlotSwitch,
} from "./bars.js";
import { firstBars } from "./moveOver.js";
import { KeyEditor } from "./KeyEditor.js";
import { useWorldSpellIcons } from "./spellIcons/useWorldSpellIcons.js";
import type { WorldSpellIcons } from "./spellIcons/slotIcon.js";
import { loadBindings } from "../keybinds/bindings.js";
import { useTrip, type TripReach } from "./tripContext.js";
import type { TripChoice } from "./travelSlot.js";
import { nextThumbBar, thumbBarName, thumbBars, thumbSlots } from "./thumbBar.js";
import { helpOf, helpWhere, pressHelp, setHelp, useHelp } from "./helpTarget.js";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { AskList, askOf, closeAsk, noteSent, openAsk, pickAsk, sentOf, useAsk } from "./askList.js";
export { noteSent };
import "./actionBars.css";

/**
 * SYS-platform-beta/v15-bars-core (AB1): the Action Bars panel (Lazarus; it takes the Actions panel's place below the command
 * line) and the one optional bar beside the command line. A slot sends its line, exactly as typed. Locked (the default),
 * a click only sends; unlocked, a slot can be picked up and put down on another (or dragged), filled, emptied, and bars
 * turned, sized, added or removed. Nothing moves a slot but the player. A pressed slot holds one steady gold ring for
 * PRESS_RING_MS (owner s698: no flashing; noFlashing.test.ts).
 */

/** The steady ring on a pressed slot (owner s698: "one steady gold ring, ~0.5 s"). */
// cap: owner s698 one steady gold ring, about 0.5 s
export const PRESS_RING_MS = 500;

/** The character's bars (on its Actions layout, so they sync with it) and their setter. */
export function useBars(account: string | null, characterName: string): [Bars, (next: Bars) => void] {
  const [layout, setLayout] = useActionLayout(account, characterName);
  const bars = layout.bars ?? DEFAULT_BARS;
  const update = useCallback((next: Bars) => setLayout({ ...layout, bars: next }), [layout, setLayout]);
  return [bars, update];
}

/**
 * SYS-platform-beta/v15-bars-move-over: the first time the Lazarus bars show for a character with none saved, its first bars
 * are made from its Actions and key bindings (`moveOver.ts`) and saved, once. Waits for the server's copy of the settings
 * (`synced`, storage/serverSettings.ts), so a fresh device never builds from (and then sends) defaults over the player's own
 * Actions, and for the engine's capabilities and the `self` push's spells, so the bars hold what the panel would show.
 */
export function useFirstBars({ on, account, state }: { on: boolean; account: string | null; state: Pick<GameState, "characterName" | "caps" | "spells"> }): void {
  const [layout, setLayout] = useActionLayout(account, state.characterName);
  const { caps, spells, characterName } = state;
  useEffect(() => {
    const bars = firstBars({ on, account, characterName, layout, caps, spells, bindings: () => loadBindings(account) });
    if (bars) setLayout({ ...layout, bars });
  }, [on, account, characterName, layout, setLayout, caps, spells]);
}

interface BarEnv {
  state: GameState;
  bars: Bars;
  /** The saved bars where `bars` is a send-only copy (the rail, the bar beside the line): a fill lands on these, lock kept. */
  saved?: Bars;
  update(next: Bars): void;
  /** What a press of this slot would do now, or why it is dimmed (AB3, slotKinds.ts). */
  press(slot: BarSlot): SlotPress;
  fire(slot: BarSlot, key: string): void;
  pressed: string | null;
  picked: SlotAt | null;
  setPicked(at: SlotAt | null): void;
  editing: SlotAt | null;
  setEditing(at: SlotAt | null): void;
  barPicked: string | null;
  setBarPicked(id: string | null): void;
  /** Sends a line (an "Ask each time" pick). */
  send(line: string): void;
  /** The Help Target and where they are, for the words under a Spell key. */
  help: SlotFacts["help"];
  /** The icons the world's spells name (client-spell-icon-from-world, nav.json); null until loaded or when none. */
  worldIcons: WorldSpellIcons | null;
}

/**
 * SYS-platform-beta/v15-bar-sets-pages (AB4 A; owner pick (d), tightened, s730): a bar with more than one page shows the page
 * as its label, just the number (2/3), with a chevron above-pointing before it and a down-pointing one after: the first shows
 * the page before, the second the next, each round the ends. Only the player turns a page; nothing turns it for them. It takes
 * the label's own room, so a paged bar's slots line up with the others; each chevron's target is the label's full height
 * (44 px), reaching over the number rather than adding width. A one-page bar keeps its name.
 */
function PageChevrons({ bar, name, env, label }: { bar: Bar; name: string; env: BarEnv; label?: React.ReactNode }) {
  const n = pageCount(bar);
  const at = pageShown(bar);
  const prev = (at - 1 + n) % n;
  const next = (at + 1) % n;
  const glyph = (back: boolean) => (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={back ? "M3 10l5-5 5 5" : "M3 6l5 5 5-5"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  const turn = (to: number) => env.update(showPage(env.bars, bar.id, to));
  return (
    <span className="lz-page-chev" role="group" aria-label={`${name}, page ${at + 1} of ${n}`}>
      <button type="button" className="lz-chev prev" aria-label={`${name}: show page ${prev + 1} of ${n}`} title={`Show page ${prev + 1}`}
        onMouseDown={(e) => e.preventDefault()} onClick={() => turn(prev)}>{glyph(true)}</button>
      {label ?? <span className="lz-chev-at" aria-hidden="true">{pageNumber(bar)}</span>}
      <button type="button" className="lz-chev next" aria-label={`${name}: show page ${next + 1} of ${n}`} title={`Show page ${next + 1}`}
        onMouseDown={(e) => e.preventDefault()} onClick={() => turn(next)}>{glyph(false)}</button>
    </span>
  );
}

/** The page shown, as compactly as reads clearly: "2/3" (which page, and that there are more). */
const pageNumber = (bar: Bar): string => `${pageShown(bar) + 1}/${pageCount(bar)}`;

const slotKey = (at: SlotAt) => `${at.bar}#${at.index}`;
const DRAG_TYPE = "application/x-lazarus-slot";
/** An Unplaced Keys key on the move (its index); its own type, so a slot move never reads it. */
const UNPLACED_TYPE = "application/x-lazarus-unplaced";

/**
 * vellum-parity-leaves pick 3 A (owner s781): keys from the retired short bar that found no room on Bar 2, shown while the bars
 * are open for editing. Drag one onto any slot (a key there comes back here), or remove it.
 */
function UnplacedKeys({ bars, update }: { bars: Bars; update(b: Bars): void }) {
  return (
    <div className="lz-unplaced" role="group" aria-label="Unplaced Keys">
      <span className="lz-unplaced-head">Unplaced Keys</span>
      <span className="lz-bars-what">Drag onto a slot</span>
      {bars.unplaced!.map((k, i) => (
        <span key={i} className="lz-unplaced-key" draggable onDragStart={(e) => { e.dataTransfer.setData(UNPLACED_TYPE, String(i)); e.dataTransfer.effectAllowed = "move"; }}>
          {k.label || "Key"}
          <button type="button" className="lz-bar-tool" aria-label={`Remove ${k.label || "key"}`} title="Remove this key" onClick={() => update(dropUnplaced(bars, i))}>×</button>
        </span>
      ))}
    </div>
  );
}

/**
 * The pressed ring, shared by every view of a character's bars (the panel, the rail, the bar beside the line) and by its
 * keys (K1), so a slot fired from the keyboard rings where it is drawn. Keyed by character.
 */
const pressedSlot = new Map<string, string>();
const pressTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pressListeners = new Set<() => void>();
const notifyPress = () => pressListeners.forEach((f) => f());
function ring(owner: string, key: string): void {
  closeAsk(owner);
  pressedSlot.set(owner, key);
  const t = pressTimers.get(owner);
  if (t) clearTimeout(t);
  pressTimers.set(owner, setTimeout(() => { pressedSlot.delete(owner); pressTimers.delete(owner); notifyPress(); }, PRESS_RING_MS));
  notifyPress();
}
const subscribePress = (f: () => void) => { pressListeners.add(f); return () => { pressListeners.delete(f); }; };
const usePressed = (owner: string) => useSyncExternalStore(subscribePress, () => pressedSlot.get(owner) ?? null, () => null);

const SCREENS: Record<SlotScreen, OpenScreen> = { pack: PACK_SCREEN, stats: STAT_SHEET_SCREEN, spells: SPELL_BOOK_SCREEN, bank: BANK_SCREEN };

/** What a slot press reaches besides the game: the screens and the client's switches (null = nothing to do now). */
interface Reach {
  state: GameState;
  send(line: string): void;
  show(screen: OpenScreen): void;
  nextCharacter: (() => void) | null;
  stepBack: (() => void) | null;
  /**
   * The room's landmark (the map's, `roomMarkOf`): a bank lights Deposit All, a shop lights Shop (v15-shop-button); absent = not
   * known here, so both stay greyed.
   */
  roomMark?: Landmark | null;
  /** Travel (v15-bar-travel-slots); null = none here, so a Travel slot press does nothing. */
  trip?: TripReach | null;
  /** The bars and their save, for a Set key (v15-bar-sets-pages slice 2); absent = a Set key does nothing. */
  bars?: Bars;
  saveBars?: (next: Bars) => void;
}

const factsOf = (r: Reach): SlotFacts => {
  const help = helpOf(ownerOf(r.state.characterName ?? ""));
  return {
    state: r.roomMark === undefined ? r.state : { ...r.state, bank: { here: r.roomMark === "bank", copper: r.state.copper ?? 0 }, shop: { here: r.roomMark === "shop" } },
    switches: { nextchar: !!r.nextCharacter, stepback: !!r.stepBack },
    help: { name: help.name, where: helpWhere(help, gameNow()) },
    ...(r.bars && r.saveBars ? { sets: { list: setList(r.bars), shown: setShown(r.bars) } } : {}),
  };
};

/** Does what the slot does (AB3, slotKinds.ts) and rings it. False when it is dimmed: nothing was done. */
function runSlot(r: Reach, slot: BarSlot, key: string): boolean {
  const press = pressSlot(slot, factsOf(r));
  const { does } = press;
  if (!does) return false;
  // v15-help-target: a line for the Help Target goes through the window (sent, or held until they arrive).
  if (press.help && "send" in does) {
    const owner = ownerOf(r.state.characterName ?? "");
    const { next, send } = pressHelp(helpOf(owner), does.send, gameNow());
    setHelp(owner, next);
    if (send) { noteSent(owner, key, send); r.send(send); }
    ring(owner, key);
    return true;
  }
  // v15-shop-screen: a lit Shop slot opens the Shop, which sends the same `list` itself as it opens.
  if (opensShop(slot) && "send" in does) { noteSent(ownerOf(r.state.characterName ?? ""), key, does.send); r.show(SHOP_SCREEN); }
  else if ("send" in does) { noteSent(ownerOf(r.state.characterName ?? ""), key, does.send); r.send(does.send); }
  else if ("lines" in does) for (const line of does.lines) { noteSent(ownerOf(r.state.characterName ?? ""), key, line); r.send(line); }
  else if ("screen" in does) r.show(SCREENS[does.screen]);
  else if ("trip" in does) r.trip?.press(does.trip);
  else if ("set" in does) { if (r.bars && r.saveBars) r.saveBars(showSet(r.bars, does.set)); }
  else if ("ask" in does) { openAsk(ownerOf(r.state.characterName ?? ""), key, does.ask); return true; }
  else (does.client === "stepback" ? r.stepBack : r.nextCharacter)?.();
  ring(ownerOf(r.state.characterName ?? ""), key);
  return true;
}

/** The reach from where the bars are drawn (inside CharacterView's switch providers). */
function useReach(state: GameState, send: (line: string) => void, roomMark?: Landmark | null): Reach {
  const { show } = useScreen();
  return { state, send, show, nextCharacter: useNextCharacter(), stepBack: useStepBack(), roomMark, trip: useTrip() };
}

/**
 * SYS-platform-beta/v15-bar-keys-k1 (AB2 K1): the digits 1-9, 0 on an empty command line fire Bar 1's slots (`k1Fires`,
 * bars.ts). `enabled` is the keybinds' gate (no dialog, form, stat editor or held transcript open); `commandLine` is the
 * line, so a digit typed into a started line still types. In Action Mode (v15-bar-action-mode-k4) `actionKey` rules instead.
 */
export function useBarKeys({ enabled, state, send, account, commandLine, nextCharacter = null, stepBack = null, roomMark, trip = null }: {
  enabled: boolean;
  state: GameState;
  send(line: string): void;
  account: string;
  commandLine(): HTMLInputElement | null;
  /** The client switches a slot can press (CharacterView owns them; its providers sit below this hook). */
  nextCharacter?: (() => void) | null;
  stepBack?: (() => void) | null;
  /** The room's landmark (`roomMarkOf`), for Deposit All and Shop slots. */
  roomMark?: Landmark | null;
  /** Travel, for Travel slots (CharacterView owns it, as the switches). */
  trip?: TripReach | null;
}): void {
  const [bars, saveBars] = useBars(account || null, state.characterName);
  const { show } = useScreen();
  const actionMode = useActionMode();
  const reach: Reach = { state, send, show, nextCharacter, stepBack, roomMark, trip, bars, saveBars };
  const live = useRef({ bars, reach, commandLine, actionMode });
  live.current = { bars, reach, commandLine, actionMode };
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const { bars, reach, commandLine, actionMode } = live.current;
      const line = commandLine();
      const elsewhere = (e.target instanceof Element && e.target.closest('[aria-modal="true"]') !== null) || typingElsewhere(line);
      // SYS-platform-beta/v15-ask-list-digits: while an Ask list is open, its number keys pick from it before any bar key fires.
      const owner = ownerOf(reach.state.characterName ?? "");
      const asking = askOf(owner);
      if (asking) {
        const n = askPick({
          code: e.code,
          count: asking.choices.length,
          repeat: e.repeat,
          modified: e.ctrlKey || e.altKey || e.shiftKey || e.metaKey,
          composing: e.isComposing,
          typing: elsewhere || (line !== null && document.activeElement === line && line.value !== ""),
        });
        if (n !== null) {
          pickAsk(owner, asking.key, asking.choices[n]!, reach.send);
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }
      if (actionMode) {
        // SYS-platform-beta/v15-bar-action-mode-k4: the closed line's keys fire Bar 1 / Shift Bar 2; Enter opens the line.
        const act = actionKey(bars, {
          code: e.code,
          shift: e.shiftKey,
          command: e.ctrlKey || e.altKey || e.metaKey,
          repeat: e.repeat,
          composing: e.isComposing,
          lineOpen: line !== null && document.activeElement === line,
          elsewhere,
        });
        if (!act) return;
        if (act.kind === "open") line?.focus();
        else if (act.kind === "fire") runSlot(reach, act.slot, slotKey(act.at));
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const hit = k1Fires(bars, {
        code: e.code,
        repeat: e.repeat,
        modified: e.ctrlKey || e.altKey || e.shiftKey || e.metaKey,
        composing: e.isComposing,
        lineEmpty: !line || line.value === "",
        elsewhere,
      });
      if (!hit || !runSlot(reach, hit.slot, slotKey(hit.at))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [enabled]);
}

/** A text field other than the command line (or the terminal's own) has the keys. */
function typingElsewhere(line: HTMLInputElement | null): boolean {
  const el = document.activeElement;
  if (!el || el === line || el.classList.contains("xterm-helper-textarea")) return false;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ||
    (el as HTMLElement).isContentEditable;
}

/**
 * v15-slot-editor-redesign (owner s756): the words under a Spell key's name saying who it hits ("Self", "Brannoc", "Room";
 * `castsOnWords`, one word since owner s823), replacing the reach badge. A key whose person isn't here says so (the key is dimmed).
 */
function WhoMark({ text }: { text: string }) {
  return <small className="lz-help-who">{text}</small>;
}

/** The hover text's marks (owner s756: every mark explained): the key that fires it, and the ring and its tag. */
const markTitle = (title: string, shortcut: string | null | undefined, on: KeyOn | null, refused: string | null = null): string =>
  [title, shortcut ? `Press ${shortcut}` : null, on ? onWords(on) : null, refused].filter(Boolean).join(". ");

/**
 * SYS-platform-beta/v15-bar-live-states (owner pick s756, style 1): what a key shows of the game now. `on`: who its spell is on
 * (`keyOn`; null with the Spells On You setting off). `under`: the words under a Spell key: the game's refusal of this key's
 * last press (until the next command), else why it can't be used now (greyed), else who it hits. `why`: those words are a
 * reason, not a name.
 */
function keyLive(slot: BarSlot | null, key: string, press: SlotPress | null, dimmed: boolean, env: BarEnv): { face: SlotIcon | null; on: KeyOn | null; under: string | null; why: boolean; refused: string | null } {
  const face = slot ? slotIcon(slot, env.state.spells, env.state, env.worldIcons) : null;
  if (!slot || slot.kind !== "spell") return { face, on: null, under: null, why: false, refused: null };
  const on = env.bars.ring === false ? null : keyOn(slot, { state: env.state, help: env.help, now: Date.now() });
  const sent = sentOf(ownerOf(env.state.characterName ?? ""));
  const r = env.state.castRefusal;
  const refused = r && sent && sent.key === key && r.after === sent.sent ? r.line : null;
  if (refused) return { face, on, under: refused, why: true, refused };
  if (dimmed && press?.dim) return { face, on, under: press.dim, why: true, refused: null };
  return { face, on, under: castsOnWords(slot, env.state.spells, env.help), why: false, refused: null };
}

/** The hover text with a spell's full name first (v15-spell-icons pick S: the short name shows, the full name on hover). */
const withFull = (face: SlotIcon | null, title: string): string => (face?.full && !title.toLowerCase().includes(face.full.toLowerCase()) ? `${face.full}. ${title}` : title);

// cap: budget the room list's long press (modules/room.tsx LONG_PRESS_MS): a held finger past this shows a key's full name
// cap: internal same hold as HOLD_MS in packages/web-client/src/interface/dragFill.ts
const PEEK_MS = 500;

/**
 * v15-spell-icons pick S on a phone: a long press on a key shows its hover text (full name, what it sends or why it is dimmed)
 * above the keys while the finger stays down; that press sends nothing. Steady text, no animation.
 */
function usePeek(): { card: HoverCard | null; start(e: React.PointerEvent, card: HoverCard): void; end(): void; held(): boolean; show(card: HoverCard): void } {
  const [card, setCard] = useState<HoverCard | null>(null);
  // vellum-key-reason-cut: a tapped dimmed key's card stays after the finger lifts, until the next touch anywhere.
  useEffect(() => {
    if (!card) return;
    const off = () => setCard(null);
    document.addEventListener("pointerdown", off, true);
    return () => document.removeEventListener("pointerdown", off, true);
  }, [card]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return {
    card,
    start(e, t) {
      fired.current = false;
      if (e.pointerType !== "touch") return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => { fired.current = true; setCard(t); }, PEEK_MS);
    },
    end() {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setCard(null);
    },
    held: () => fired.current,
    show: setCard,
  };
}

/**
 * v15-bar-drag-to-fill: the drop each key element takes, for a phone's touch drag (it finds the key under the finger; HTML5
 * drag and drop doesn't run on touch). Refreshed every render, so the closure always holds the bars as drawn.
 */

/** Lands the drag in flight on `at` (any key, locked or not); a replace leaves an Undo line. */
function landFill(env: BarEnv, bar: Bar, at: SlotAt): void {
  const d = fillInFlight();
  endFill();
  if (!d) return;
  const base = env.saved ?? env.bars;
  const r = dropFill(base, at, d.slot);
  if (!r) return;
  env.update(r.bars);
  const owner = ownerOf(env.state.characterName ?? "");
  if (r.replaced) noteReplace({ owner, source: d.source, before: base, after: r.bars, words: replacedWords(r.replaced, `Bar ${base.bars.findIndex((b) => b.id === bar.id) + 1}`, at.index) });
  else clearReplace(owner);
}

/** What would land, faded, over the key under the drag (pick 3a B). */
function FillGhost({ slot, env }: { slot: BarSlot; env: BarEnv }) {
  const face = slotIcon(slot, env.state.spells, null, env.worldIcons);
  return <span className="lz-fill-ghost" aria-hidden="true">{face ? <SlotTile icon={face} names label={slot.label} /> : <span>{slot.label}</span>}</span>;
}

/**
 * The Undo line after a drop replaced a key (pick 3b a): until the next bar change or the source screen closes. It sits in the
 * panel's head beside the lock (where "No keys on your bars yet" sits), since the bars keep their height; on a phone, under the keys.
 */
function FillUndo({ env }: { env: BarEnv }) {
  const owner = ownerOf(env.state.characterName ?? "");
  const r = useReplace(owner, env.saved ?? env.bars);
  if (!r) return null;
  return (
    <p className="lz-fill-undo" role="status">
      {r.words}{" "}
      <button type="button" className="lz-bar-tool" onClick={() => { clearReplace(owner); env.update(r.before); }}>Undo</button>
    </p>
  );
}

function SlotButton({ bar, index, slot, env }: { bar: Bar; index: number; slot: BarSlot | null; env: BarEnv }) {
  const at: SlotAt = { bar: bar.id, index };
  const key = slotKey(at);
  const { bars, picked } = env;
  const cardId = useId();
  const filling = useFillDrag();
  const fillOver = useFillOver() === cardId;

  const isPicked = picked !== null && slotKey(picked) === key;
  // Dimmed in place (AB3 rule 2) only while locked: unlocked, every filled slot can still be picked up.
  const press = slot ? env.press(slot) : null;
  const dimmed = bars.locked && press?.dim != null;
  const help = bars.locked ? press?.help : undefined;
  // "Spells On You" (owner s756: the ring stays, as a setting); P2: ring + corner tag, reasons and refusals under the key.
  const { face, on, under: who, why, refused } = keyLive(slot, key, press, dimmed, env);
  const cls = ["lz-slot", filling && fillOver ? "tgt" : "", face ? "lz-iconed" : "", help ? "lz-help" : "", who ? "lz-who" : "", why ? "lz-why" : "", slot ? "" : "empty", dimmed ? "dim" : "", env.pressed === key ? "pressed" : "", isPicked ? "picked" : ""].filter(Boolean).join(" ");
  const label = slot ? slot.label : bars.locked ? "Empty slot" : "Empty slot: add a line";
  const actionMode = useActionMode();
  const digit = actionMode ? k4Label(bars, at) : k1Label(bars, at);
  const shortcut = digit?.startsWith("⇧") ? `Shift+${digit.slice(1)}` : digit;
  // v15-bar-hover-card (owner pick A, s758): on a locked bar a filled key's words show in the card, not the native title; the
  // same words stay the key's accessible description.
  const cardRect = useShownCard(cardId);
  // vellum-key-reason-cut: the game's whole refusal stands over the key by itself, for as long as the words under it do.
  const keyEl = useRef<HTMLButtonElement | null>(null);
  const whyRect = useKeyRect(bars.locked && !!refused, keyEl);
  const card = bars.locked && slot && press ? hoverCard(slot, press, { state: env.state, help: env.help, sets: setList(bars) }, { on, refused, shortcut, full: face?.full }) : null;
  const words = slot ? markTitle(withFull(face, bars.locked ? slotTitle(slot, press!, setList(bars)) : `${slot.label}: click to move or edit`), shortcut, on, refused) : null;
  const onClick = () => {
    if (bars.locked) {
      // vellum-key-reason-cut: a dimmed key does nothing, so a click or tap on it shows its card (the whole reason) at once.
      if (dimmed && card && keyEl.current) showCard(cardId, keyEl.current, true);
      else if (slot) env.fire(slot, key);
      return;
    }
    if (picked) {
      env.update(moveSlot(bars, picked, at));
      env.setPicked(null);
    } else if (slot) env.setPicked(at);
    else env.setEditing(at);
  };
  return (
    <button
      type="button"
      className={cls}
      data-slot={index + 1}
      aria-label={slot ? undefined : label}
      aria-keyshortcuts={slot && shortcut ? shortcut : undefined}
      aria-pressed={bars.locked ? undefined : isPicked}
      aria-disabled={dimmed || undefined}
      disabled={bars.locked && !slot}
      title={card ? undefined : words ?? (bars.locked ? undefined : "Add a key")}
      aria-describedby={card ? `${cardId}d` : undefined}
      onPointerEnter={card ? (e) => { if (e.pointerType === "mouse" && e.buttons === 0) showCard(cardId, e.currentTarget, false); } : undefined}
      onPointerLeave={() => hideCard(cardId)}
      onPointerDown={() => hideCard(cardId)}
      // Keyboard focus only: a mouse press never focuses a locked key (onMouseDown below).
      onFocus={card ? (e) => { if (e.currentTarget.matches(":focus-visible")) showCard(cardId, e.currentTarget, true); } : undefined}
      onBlur={() => hideCard(cardId)}
      draggable={!bars.locked && !!slot}
      onDragStart={(e) => { hideCard(); e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(at)); e.dataTransfer.effectAllowed = "move"; }}
      ref={(el) => { keyEl.current = el; if (el) fillTargets.set(el, () => landFill(env, bar, at)); }}
      data-fill={cardId}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(FILL_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; overFill(cardId); return; }
        if (!bars.locked && (e.dataTransfer.types.includes(DRAG_TYPE) || e.dataTransfer.types.includes(UNPLACED_TYPE))) e.preventDefault();
      }}
      onDragLeave={() => { if (fillOver) overFill(null); }}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes(FILL_TYPE)) { landFill(env, bar, at); return; }
        if (e.dataTransfer.types.includes(UNPLACED_TYPE)) { env.update(placeUnplaced(bars, Number(e.dataTransfer.getData(UNPLACED_TYPE)), at)); return; }
        try {
          env.update(moveSlot(bars, JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as SlotAt, at));
          env.setPicked(null);
        } catch { /* not one of our slots */ }
      }}
      // A slot never takes focus from the command line on a mouse press (the Actions buttons' rule).
      onMouseDown={(e) => { if (bars.locked) e.preventDefault(); }}
      onClick={onClick}
    >
      {digit && <kbd className="lz-slot-key" aria-hidden="true">{digit}</kbd>}
      {face ? <SlotTile icon={face} names={bars.names !== false} label={slot!.label} on={on} /> : slot ? <span>{slot.label}</span> : !bars.locked && <span aria-hidden="true"><Icon name="plus" size={16} /></span>}
      {who && <WhoMark text={who} />}
      {slot && slotKind(slot) === "set" && <SetIcon />}
      {card && <span hidden id={`${cardId}d`}>{words}</span>}
      {card && cardRect && !filling && <KeyCardAbove card={card} rect={cardRect} />}
      {refused && whyRect && !cardRect && !filling && <KeyCardAbove card={whyCard(card?.title ?? slot!.label, refused)} rect={whyRect} />}
      {filling && fillOver && <FillGhost slot={filling.slot} env={env} />}
    </button>
  );
}

function BarRow({ bar, name, env }: { bar: Bar; name: string; env: BarEnv }) {
  const chosen = env.barPicked === bar.id;
  const owner = ownerOf(env.state.characterName ?? "");
  const asking = useAsk(owner);
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setRow} className={`lz-bar${bar.vertical ? " vertical" : ""}`} data-bar={bar.id} data-place={bar.place} role="group" aria-label={name}>
      {asking?.key.startsWith(`${bar.id}#`) && <AskList owner={owner} at={asking.key} choices={asking.choices} send={env.send} row={row} />}
      {pageCount(bar) > 1 && env.bars.locked ? (
        <PageChevrons bar={bar} name={name} env={env} />
      ) : pageCount(bar) > 1 ? (
        // Unlocked, the number picks the bar (its tools in the panel's head row), as a one-page bar's name does.
        <PageChevrons bar={bar} name={name} env={env} label={
          <button type="button" className="lz-bar-name lz-chev-at" aria-pressed={chosen} aria-label={name} title={`Edit ${name}`} onClick={() => { env.setPicked(null); env.setEditing(null); env.setBarPicked(chosen ? null : bar.id); }}>
            {pageNumber(bar)}
          </button>
        } />
      ) : env.bars.locked ? (
        <span className="lz-bar-name">{name}</span>
      ) : (
        // Unlocked, a bar's name picks the bar: its tools show in the panel's head row, so the slots keep their size.
        <button type="button" className="lz-bar-name" aria-pressed={chosen} title={`Edit ${name}`} onClick={() => { env.setPicked(null); env.setEditing(null); env.setBarPicked(chosen ? null : bar.id); }}>
          {name}
        </button>
      )}
      <div className="lz-bar-slots">
        {bar.slots.map((s, i) => <SlotButton key={i} bar={bar} index={i} slot={s} env={env} />)}
      </div>
    </div>
  );
}

/** The picked bar's tools (in the head row): across/upright, slot count, remove. */
function BarTools({ bar, name, env }: { bar: Bar; name: string; env: BarEnv }) {
  const { bars, update } = env;
  const max = bar.place === "beside" ? BESIDE_MAX : MAX_SLOTS;
  const trailingEmpty = allPages(bar).every((pg) => pg[pg.length - 1] == null);
  return (
    <span className="lz-bar-tools" role="group" aria-label={`${name} tools`}>
      <span className="lz-bars-what">{name}</span>
      {bar.place === "below" && (
        <button type="button" className="lz-bar-tool" onClick={() => update(setVertical(bars, bar.id, !bar.vertical))}>
          {bar.vertical ? "Turn Across" : "Turn Upright"}
        </button>
      )}
      <button type="button" className="lz-bar-tool" aria-label={`One slot fewer on ${name}`} disabled={bar.slots.length <= 1 || !trailingEmpty} onClick={() => update(setSlotCount(bars, bar.id, bar.slots.length - 1))}><Icon name="minus" size={16} /></button>
      <span className="lz-bar-count" aria-label={`${bar.slots.length} slots`}>{bar.slots.length}</span>
      <button type="button" className="lz-bar-tool" aria-label={`One slot more on ${name}`} disabled={bar.slots.length >= max} onClick={() => update(setSlotCount(bars, bar.id, bar.slots.length + 1))}><Icon name="plus" size={16} /></button>
      <CopyCode bar={bar} name={name} />
      <button type="button" className="lz-bar-tool" disabled={pageCount(bar) >= MAX_PAGES} title={`Up to ${MAX_PAGES} pages a bar`} onClick={() => update(addPage(bars, bar.id))}>Add Page</button>
      {pageCount(bar) > 1 && (
        <button type="button" className="lz-bar-tool" disabled={bar.slots.some((s) => s !== null)} title={bar.slots.some((s) => s !== null) ? "Clear its keys first" : undefined} onClick={() => update(removePage(bars, bar.id))}>Remove Page</button>
      )}
      <button type="button" className="lz-bar-tool" disabled={allPages(bar).some((pg) => pg.some((s) => s !== null))} title={allPages(bar).some((pg) => pg.some((s) => s !== null)) ? "Clear its keys first" : undefined} onClick={() => { update(removeBar(bars, bar.id)); env.setBarPicked(null); }}>Remove Bar</button>
      <button type="button" className="lz-bar-tool" onClick={() => env.setBarPicked(null)}>Done</button>
    </span>
  );
}

/** The slot a filled-in form makes, or null while something it needs is missing. */
export function formSlot(f: { kind: SlotKind; label: string; line: string; spell: string; verb: string; item: string; screen: SlotScreen; action: SlotSwitch; game?: string; lines?: string; trip?: string; set?: string }, spellName?: string, trips: readonly TripChoice[] = [], sets: readonly { id: string; name: string }[] = []): BarSlot | null {
  const label = f.label.trim();
  switch (f.kind) {
    case "line": {
      const line = f.line.trim();
      return line ? { label: label || line, line } : null;
    }
    case "spell": {
      const spell = f.spell.trim();
      return spell ? { kind: "spell", label: label || spellName || spell, spell } : null;
    }
    case "item": {
      const item = f.item.trim();
      return item ? { kind: "item", label: label || `${VERB_NAMES[f.verb] ?? f.verb} ${item}`, verb: f.verb, item } : null;
    }
    case "screen":
      return { kind: "screen", label: label || SCREEN_NAMES[f.screen], screen: f.screen };
    case "client":
      return { kind: "client", label: label || SWITCH_NAMES[f.action], action: f.action };
    case "action":
      return f.game && GAME_ACTION_NAMES[f.game] ? { kind: "action", label: label || GAME_ACTION_NAMES[f.game], action: f.game } : null;
    case "sequence": {
      const lines = (f.lines ?? "").split("\n").map((l) => cleanLine(l, COMMAND_MAX)).filter(Boolean);
      if (lines.length === 0 || lines.length > SEQUENCE_MAX) return null;
      return { kind: "sequence", label: label || cleanLine(lines.join(" · "), LABEL_MAX), lines };
    }
    case "travel": {
      // `trip` is the choice's key (`destination:<id>` / `loop:<id>`), so a place and a loop with one id stay apart.
      const c = trips.find((t) => tripKey(t) === f.trip);
      return c ? { kind: "travel", label: label || cleanLine(c.name, LABEL_MAX), trip: c.trip, id: c.id, name: c.name } : null;
    }
    case "set": {
      const set = sets.find((x) => x.id === f.set);
      return set ? { kind: "set", label: label || cleanLine(set.name, LABEL_MAX), set: set.id } : null;
    }
  }
}

export const tripKey = (t: { trip: string; id: string }) => `${t.trip}:${t.id}`;

function useEnv(state: GameState, send: (line: string) => void, bars: Bars, update: (next: Bars) => void, firstBar: string | null = null, roomMark?: Landmark | null): BarEnv {
  const reach = { ...useReach(state, send, roomMark), bars, saveBars: update };
  const pressed = usePressed(ownerOf(state.characterName ?? ""));
  useHelp(ownerOf(state.characterName ?? "")); // re-reads the keys when the Help Target or its place changes
  const facts = factsOf(reach);
  const press = (slot: BarSlot) => pressSlot(slot, facts);
  const fire = (slot: BarSlot, key: string) => { runSlot(reach, slot, key); };
  const worldIcons = useWorldSpellIcons();
  const [picked, setPicked] = useState<SlotAt | null>(null);
  const [editing, setEditing] = useState<SlotAt | null>(null);
  const [barPicked, setBarPicked] = useState<string | null>(firstBar);
  // Locking drops a half-done pick or edit.
  useEffect(() => { if (bars.locked) { setPicked(null); setEditing(null); setBarPicked(null); } }, [bars.locked]);
  return { state, bars, update, press, fire, pressed, picked, setPicked, editing, setEditing, barPicked, setBarPicked, send, help: facts.help, worldIcons };
}

interface ViewProps {
  state: GameState;
  send(line: string): void;
  bars: Bars;
  update(next: Bars): void;
  /** A bar whose tools show at first (tests and the fixture; a click picks one in play). */
  pickedBar?: string;
  /** The room's landmark (`roomMarkOf`), for Deposit All and Shop slots. */
  roomMark?: Landmark | null;
  /**
   * SYS-platform-beta/v15-bars-editor (AB7): the bars inside Settings' Action Bars place. Always editable there, with every bar
   * shown (upright ones too) and no lock: the panel's own lock is kept as the player left it.
   */
  editor?: boolean;
  /** v15-phone-bars-empty-state: the phone's Settings place (tap, not click). */
  phone?: boolean;
  /**
   * SYS-platform-beta/vellum-shell: the book's one bar. While locked, a bar past Bar 1 with no key on any page is left out
   * (the book draws a single 12-key bar); a bar the player filled still shows, and Edit Bars shows them all.
   */
  oneBar?: boolean;
}

/**
 * Every slot of every saved bar empty (a new character's first bars, or the player emptied them). DEFAULT_BARS itself is the
 * stand-in before anything is saved (`useBars`): not yet made, so no line (the move-over may still fill them).
 */
/** No key on any page of `bar`. */
const barKeyless = (bar: Bars["bars"][number]): boolean => allPages(bar).every((pg) => pg.every((x) => x === null));

export const barsEmpty = (bars: Bars): boolean => bars !== DEFAULT_BARS && bars.bars.every((b) => allPages(b).every((pg) => pg.every((x) => x === null)));

/**
 * v15-slot-editor-redesign: in the Action Bars panel the key editor rises above the panel (the panel and its zone scroll and
 * clip), anchored to the panel's top edge and width, so the bars stay in sight while a key is made.
 */
function KeyEditorAbove({ anchor, head, children }: { anchor: React.RefObject<HTMLDivElement | null>; head: HTMLElement | null; children: React.ReactNode }) {
  const [at, setAt] = useState<{ left: number; width: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      // Above the panel's head row (the lock), when the panel has one.
      const top = Math.min(r?.top ?? Infinity, head?.getBoundingClientRect().top ?? Infinity);
      if (r) setAt({ left: r.left, width: Math.max(r.width, 360), bottom: window.innerHeight - top + 6 });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor, head]);
  if (!at) return null;
  return createPortal(<div className="lz-key-above" style={{ left: at.left, width: at.width, bottom: at.bottom }}>{children}</div>, document.body);
}

/** The panel's body, given the bars (tests and the fixture pass them in). */

export function ActionBarsView({ state, send, bars: saved, update: store, pickedBar, roomMark, editor = false, phone = false, oneBar = false }: ViewProps) {
  const given = editor ? editingCopy(saved) : saved;
  const save = editor ? (next: Bars) => store(keepLock(saved, next)) : store;
  const env = useEnv(state, send, given, save, pickedBar ?? null, roomMark);
  const { bars, update, picked, editing } = env;
  const [pasting, setPasting] = useState(false);
  useEffect(() => { if (bars.locked) setPasting(false); }, [bars.locked]);
  const root = useRef<HTMLDivElement | null>(null);
  const below = belowBars(bars);
  const pickedSlot = picked ? bars.bars.find((b) => b.id === picked.bar)?.slots[picked.index] ?? null : null;
  const names = new Map(bars.bars.map((b, i) => [b.id, `Bar ${i + 1}`]));
  const chosenBar = bars.bars.find((b) => b.id === env.barPicked) ?? null;
  const keyEditor = editing && <KeyEditor key={slotKey(editing)} at={editing} env={env} slotName={`${names.get(editing.bar) ?? "Bar"}, key ${editing.index + 1}`} />;
  // The lock sits in the panel's head (the AB1 mock), so the bars keep the body's height; inline where there is no head.
  const moduleHead = useModuleHead();
  const head = editor ? null : moduleHead;
  const lock = editor ? null : (
    <button type="button" className="lz-bars-lock" aria-pressed={!bars.locked} onClick={() => update(setLocked(bars, !bars.locked))}>
      {bars.locked ? "Locked · Edit Bars" : "Lock Bars"}
    </button>
  );
  // v15-bars-move-over-own-only (owner s729): bars hold only what the player placed, so a new character's start empty; the line
  // sits beside the lock (the panel's head), so the bars keep their height.
  const empty = !editor && bars.locked && barsEmpty(bars) ? <span className="lz-bars-empty hint" role="status"><b>Edit Bars</b> to add keys</span> : null;
  return (
    <div ref={root} className={`lz-bars${bars.locked ? " locked" : " unlocked"}${editor ? " editor" : ""}`}>
      {editor && <SetsRow bars={bars} update={update} />}
      <div className="lz-bars-head" hidden={!!head && bars.locked && !picked}>
        {!bars.locked && !editing && picked && pickedSlot && (
          <span className="lz-bars-pick" role="status">
            Moving {pickedSlot.label}: {phone ? "tap" : "click"} a slot
            <button type="button" className="lz-bar-tool" onClick={() => { env.setEditing(picked); env.setPicked(null); }}>Edit</button>
            <button type="button" className="lz-bar-tool" onClick={() => { update(setSlot(bars, picked, null)); env.setPicked(null); }}>Clear Slot</button>
            <button type="button" className="lz-bar-tool" onClick={() => env.setPicked(null)}>Cancel</button>
          </span>
        )}
        {!bars.locked && !editing && !picked && chosenBar && <BarTools bar={chosenBar} name={names.get(chosenBar.id)!} env={env} />}
        {!bars.locked && !editing && !picked && !chosenBar && !pasting && (
          <span className="lz-bars-add">
            <span className="lz-bars-what">{phone ? "Tap" : "Click"} a slot, a key, or a bar's name to edit it</span>
            <button type="button" className="lz-bar-tool" disabled={below.length >= MAX_BARS} onClick={() => update(addBar(bars, "below"))}>Add Bar</button>
            {/* Pasting lives in Settings' Action Bars place, where the preview has room for every line. */}
            {editor && <button type="button" className="lz-bar-tool" title="Preview before adding" onClick={() => setPasting(true)}>Paste Share Code</button>}
            {/* v15-spell-icons pick S: names under the icons, on unless turned off. */}
            <button type="button" className="lz-bar-tool" aria-pressed={bars.names !== false} title="Name under each icon" onClick={() => update(setNames(bars, bars.names === false))}>Show Names</button>
            {/* v15-slot-editor-redesign (owner s756): the ring on a spell the game says is on you, on unless turned off. */}
            <button type="button" className="lz-bar-tool" aria-pressed={bars.ring !== false} title="Ring on active spells" onClick={() => update(setRing(bars, bars.ring === false))}>Spells On You</button>
          </span>
        )}
        {!head && !editor && <SetMenu bars={bars} update={update} />}
        {!head && empty}
        {!head && !editor && <FillUndo env={env} />}
        {!head && lock}
      </div>
      {head && lock && createPortal(<><SetMenu bars={bars} update={update} />{empty}<FillUndo env={env} />{lock}</>, head)}
      {!bars.locked && editing && (editor
        ? keyEditor
        : <KeyEditorAbove anchor={root} head={moduleHead}>{keyEditor}</KeyEditorAbove>)}
      {!bars.locked && pasting && !editing && !picked && !chosenBar && <SharePaste bars={bars} update={update} names={names} onDone={() => setPasting(false)} />}
      <div className="lz-bars-body">
        {/* Across bars stack upwards from Bar 1 at the foot (the AB1 mock); upright bars stand beside them. */}
        <div className="lz-bars-across">
          {[...below].filter((b) => !b.vertical && !(oneBar && bars.locked && b !== below[0] && barKeyless(b))).reverse().map((b) => <BarRow key={b.id} bar={b} name={names.get(b.id)!} env={env} />)}
          {!bars.locked && besideBar(bars) && <BarRow bar={besideBar(bars)!} name={`${names.get(besideBar(bars)!.id)} (beside the line)`} env={env} />}
        </div>
        {below.filter((b) => b.vertical).map((b) => <BarRow key={b.id} bar={b} name={names.get(b.id)!} env={env} />)}
      </div>
      {!bars.locked && !!bars.unplaced?.length && <UnplacedKeys bars={bars} update={update} />}
    </div>
  );
}

/**
 * SYS-platform-beta/v15-phone-thumb-bar (AB5 A): the phone's action row under Lazarus: one bar's filled slots and today's exit
 * chips: the exits and the Bar key above, the bar's keys below (owner pick B, s722), pressed as on the desktop (dim rules, the steady pressed ring); the Bar key at the thumb's edge shows the next
 * bar. Setting bars up stays in Settings' Action Bars place, so the row always presses, locked or not.
 */
interface ThumbProps {
  state: GameState;
  send(line: string): void;
  roomMark?: Landmark | null;
  /** Today's exit chips (null: the Move tab shows them). */
  exits: React.ReactNode;
}

export function PhoneThumbBar({ account, ...props }: ThumbProps & { account: string }) {
  const [saved, update] = useBars(account || null, props.state.characterName);
  return <PhoneThumbBarView {...props} bars={saved} update={update} />;
}

/** The thumb bar's body, given the bars (tests pass them in). */
export function PhoneThumbBarView({ state, send, roomMark, exits, bars: saved, update }: ThumbProps & { bars: Bars; update(next: Bars): void }) {
  const bars = useMemo(() => ({ ...saved, locked: true }), [saved]);
  // A page turn keeps the player's lock (the row presses locked whatever the lock says).
  const env = useEnv(state, send, bars, (next) => update({ ...next, locked: saved.locked }), null, roomMark);
  const hold = usePeek();
  const filling = useFillDrag();
  const fillOver = useFillOver();
  const owner = ownerOf(state.characterName ?? "");
  const asking = useAsk(owner);
  const shown = thumbBars(bars);
  const [at, setAt] = useState(0);
  const bar = shown.length ? shown[Math.min(at, shown.length - 1)] : null;
  const name = bar ? thumbBarName(bars, bar) : "";
  const next = shown.length > 1 ? shown[nextThumbBar(Math.min(at, shown.length - 1), shown.length)] : null;
  const switchKey = next && (
    <button type="button" className="lz-thumb-switch" title={`Show ${thumbBarName(bars, next)}`} aria-label={`${name}: show ${thumbBarName(bars, next)}`}
      onMouseDown={(e) => e.preventDefault()} onClick={() => setAt(nextThumbBar(Math.min(at, shown.length - 1), shown.length))}>
      <span>{name}</span>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
  let refusedCard: HoverCard | null = null;
  const slots = bar && (
    <div className="lz-thumb-slots" role="group" aria-label={name} onPointerUp={hold.end} onPointerCancel={hold.end} onPointerLeave={hold.end}>
      {thumbSlots(bar).map(({ index, slot }) => {
        const key = slotKey({ bar: bar.id, index });
        const press = env.press(slot);
        const dimmed = press.dim != null;
        const { face, on, under: who, why, refused } = keyLive(slot, key, press, dimmed, env);
        const peekText = markTitle(withFull(face, slotTitle(slot, press, setList(bars))), null, on, refused);
        const card = hoverCard(slot, press, { state: env.state, help: env.help, sets: setList(bars) }, { on, refused, full: face?.full });
        if (refused) refusedCard = whyCard(card.title, refused);
        const fillId = `thumb:${key}`;
        return (
          <button key={key} type="button" data-fill={fillId} ref={(el) => { if (el) fillTargets.set(el, () => landFill(env, bar, { bar: bar.id, index })); }}
            className={["lz-slot", "lz-thumb-slot", filling && fillOver === fillId ? "tgt" : "", face ? "lz-iconed" : "", face && isGenericGlyph(face.glyph) ? "lz-generic" : "", press.help ? "lz-help" : "", who ? "lz-who" : "", why ? "lz-why" : "", dimmed ? "dim" : "", env.pressed === key ? "pressed" : ""].filter(Boolean).join(" ")}
            data-slot={index + 1} aria-disabled={dimmed || undefined} title={peekText}
            onMouseDown={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => hold.start(e, card)}
            onClick={() => { if (hold.held()) return; if (dimmed) hold.show(card); else env.fire(slot, key); }}>
            {face ? <SlotTile icon={face} names={bars.names !== false || isGenericGlyph(face.glyph)} label={slot.label} on={on} /> : <span>{slot.label}</span>}
            {who && <WhoMark text={who} />}
            {slotKind(slot) === "set" && <SetIcon />}
            {filling && fillOver === fillId && <FillGhost slot={filling.slot} env={env} />}
          </button>
        );
      })}
    </div>
  );
  // The page key stays outside the keys' scroller, so it is always in reach at its end of the row.
  // The phone row has no bar label: the chevrons and the number sit at its left, outside the scrolling keys.
  // v15-bar-hover-card (owner pick A, s758): a held key shows the same card as a desktop hover, above the thumb bar.
  // vellum-key-reason-cut: a tapped dimmed key shows it too, and a refused key's whole line stands there by itself.
  const peekCard = hold.card ?? refusedCard;
  // The panel around the keys clips (phone.css, `.mod-b`), so once the row is measured the card is fixed to the window above it.
  const thumbEl = useRef<HTMLDivElement | null>(null);
  const thumbRect = useKeyRect(!!peekCard, thumbEl);
  const peekAt = thumbRect ? { position: "fixed" as const, left: thumbRect.left, right: "auto", width: thumbRect.width, bottom: window.innerHeight - thumbRect.top } : undefined;
  const peek = peekCard && <div className="lz-peek" role="status" style={peekAt}><KeyCardBody card={peekCard} /></div>;
  const keysRow = slots && (bar && pageCount(bar) > 1 ? <div className="lz-thumb-keys"><PageChevrons bar={bar} name={name} env={env} />{slots}</div> : slots);
  // v15-phone-bars-empty-state (main s730): saved bars with no key on them say where they are set up (Settings, Action Bars).
  const empty = barsEmpty(saved) ? <p className="lz-bars-empty lz-thumb-empty hint" role="status">Add keys in <b>Settings</b>, <b>Action Bars</b></p> : null;
  return (
    <div className="lz-thumb two" ref={thumbEl}>
      {/* A held key's card stands above the thumb bar while the finger stays down; the exits' row stays. */}
      {peek}<div className="lz-thumb-head">{(asking && bar && asking.key.startsWith(`${bar.id}#`) ? <AskList owner={owner} at={asking.key} choices={asking.choices} send={env.send} inline /> : <div className="acts lz-thumb-top">{exits}</div>)}{switchKey}</div>
      {keysRow ?? empty}
      <FillUndo env={env} />
    </div>
  );
}

/**
 * v15-bar-sets-pages slice 2, P2 (owner pick s733): the phone's Bar Sets list under More, as one of the tab's panels; nothing
 * with one set.
 */
export function PhoneBarSets({ account, characterName }: { account: string; characterName: string }) {
  const [bars, update] = useBars(account || null, characterName);
  if (setList(bars).length < 2) return null;
  return (
    <section className="mod" data-module="barsets" aria-label="Bar Sets" style={{ flex: "none" }}>
      <div className="mod-h" style={{ height: 26 }}><span className="t">Bar Sets</span></div>
      <div className="mod-b"><PhoneSetList bars={bars} update={update} /></div>
    </section>
  );
}
