import { isGlyph, type GlyphId } from "./spellIcons/glyphIds.js";
import { cleanLine, COMMAND_MAX, LABEL_MAX } from "../actions/layout.js";
import { ACTIONS, ITEM_VERBS } from "@lazarus/automation/model/actions/catalog";

/**
 * SYS-platform-beta/v15-bars-core (AB1, owner s698/s699; plan `mmud/docs/ideas/ui-v15-talk.md`): the player's action bars
 * under the Lazarus interface. Bars sit below the command line (the default); one short bar may share the command line's
 * row; never between the terminal and the line. A bar holds 1 to 12 slots, runs across or upright, and the bars lock so a
 * stray click moves nothing. A slot never moves unless the player moves it: slots are positions, an empty one stays empty,
 * and nothing here reorders, filters or hides a slot on its own.
 *
 * A slot is a line the player could type (client only, ADR-0021: it sends exactly that line) or a named client action
 * (AB3, `v15-bar-slot-kinds`: the kinds below; what each sends and when it dims is `slotKinds.ts`); keys are K1/K4 (`v15-bar-keys-k1`,
 * `v15-bar-action-mode-k4`); the full editor is AB7 (`v15-bars-editor`); first bars from today's Actions are
 * `v15-bars-move-over`. Kept on the character's Actions layout (`actions/layout.ts` `bars`), so it syncs with it.
 */

/** A typed line (stored without `kind`, as AB1 stored it). */
export interface LineSlot {
  kind?: "line";
  label: string;
  /** One command line; `{target}` becomes the attack target (`keybinds/bindings.ts` resolveCommand). */
  line: string;
}
/** A spell from the character's spells, by short name: cast as the Spells group aims it. */
export interface SpellSlot {
  kind: "spell";
  label: string;
  spell: string;
  /**
   * SYS-platform-beta/v15-slot-editor-redesign (Casts on, owner s756): who the key casts on, from the choices the spell's own
   * target data allows (`castsOnChoices`, slotKinds.ts). Absent = the filled-in one: the Help Target for a spell that can go
   * on another player (you while none is picked), the attack target for an attack spell.
   */
  on?: SpellOn;
  /** The player a `name` key always casts on. */
  who?: string;
}
/** `name`: a player the key names (`who`); `target`: the monster you're attacking; `ask`: a short list on each press. */
export const SPELL_ONS = ["you", "help", "ask", "name", "target"] as const;
export type SpellOn = (typeof SPELL_ONS)[number];
/** An item verb (catalog ITEM_VERBS command) on an item by name: `<verb> <item>`. */
export interface ItemSlot { kind: "item"; label: string; verb: string; item: string }
/** The Lazarus screens a slot opens (Spell Book joins with its row; Bank with v15-bank-screen, placed only by the player; the Shop is the Game Action Shop, which dims outside a shop, v15-shop-screen). */
export const SLOT_SCREENS = ["pack", "stats", "spells", "bank"] as const;
export type SlotScreen = (typeof SLOT_SCREENS)[number];
export interface ScreenSlot { kind: "screen"; label: string; screen: SlotScreen }
/** The client's own switches a slot can press (catalog CLIENT_ACTIONS). */
export const SLOT_SWITCHES = ["nextchar", "stepback"] as const;
export type SlotSwitch = (typeof SLOT_SWITCHES)[number];
export interface SwitchSlot { kind: "client"; label: string; action: SlotSwitch }

/**
 * One of the Actions panel's game buttons (catalog ACTIONS id), pressed as the panel presses it: the same room checks, target
 * and lines (`filter.ts` actionCommands). The move-over (`moveOver.ts`) makes these from the player's Actions.
 */
export interface GameActionSlot { kind: "action"; label: string; action: string }

/**
 * SYS-platform-beta/v15-bar-sequence-slots (AB3 Sequence): several typed lines sent in order on one press, each as its own
 * line (`{target}` as a Typed Line). The game paces them as typed lines (v15-sequence-slots-queue-check, U4 Q4: a burst in one
 * write counts per line; with 9+ waiting it warns, 13+ it drops). SEQUENCE_MAX = one line that starts a delay (a move) plus 9
 * that wait under the warning count from an empty queue (add_delayed_command, PENDWARN 8): a full slot pressed
 * with nothing waiting never draws the queue warning (v15-bar-sequence-check).
 */
export interface SequenceSlot { kind: "sequence"; label: string; lines: string[] }
// cap: source add_delayed_command warns at 9 waiting (PENDWARN 8): 1 delay-setting line + 9 queued = 10 lines with no warning
export const SEQUENCE_MAX = 10;

/**
 * SYS-platform-beta/v15-bar-travel-slots (AB3 Travel): one of Travel's places or loops, by its Travel id (a catalogue
 * destination id, or a loop id: the catalogue's, `gen:` or `rec:`). A press starts that trip under the player's Travel
 * settings, as Travel's Start does (`travelSlot.ts`); it never dims. `name` is the name it had when filled, for the title
 * while the entry can't be found.
 */
export interface TravelSlot { kind: "travel"; label: string; trip: "destination" | "loop"; id: string; name: string }
// cap: internal a Travel id is a catalogue id or `gen:`/`rec:` + a short key; 200 is far past any of them
export const TRAVEL_ID_MAX = 200;

/** v15-bar-sets-pages slice 2 (owner pick s733, "Set key kind: yes"): shows the named Bar Set (`set` is its id, so a rename keeps it). */
export interface SetSlot { kind: "set"; label: string; set: string }

/**
 * `icon`: the drawing the player picked in the Fill form (v15-spell-icons, a `spellIcons/glyphIds.ts` glyph id); absent = the
 * slot's own (a spell's reviewed icon, an action's glyph). Kept only when it names a glyph.
 */
/**
 * `icon`: the player's pick (absent = the slot's own). `labelSet` (v15-slot-editor-redesign): the player typed the label, so it
 * stays theirs when the pick changes; absent = filled in from the pick (`autoLabel`).
 */
export type BarSlot = (LineSlot | SpellSlot | ItemSlot | ScreenSlot | SwitchSlot | GameActionSlot | SequenceSlot | TravelSlot | SetSlot) & { icon?: GlyphId; labelSet?: true };
export type SlotKind = NonNullable<BarSlot["kind"]>;
export const slotKind = (s: BarSlot): SlotKind => s.kind ?? "line";

/** Where a bar docks (owner s699 AB1): below the command line, or sharing its row. */
export type BarPlace = "below" | "beside";

export interface Bar {
  /** Stable id, "bar:<n>". */
  id: string;
  place: BarPlace;
  vertical: boolean;
  /** Positions, left to right (or top to bottom); null = an empty slot. Length 1..MAX_SLOTS (BESIDE_MAX beside the line). */
  slots: (BarSlot | null)[];
  /**
   * SYS-platform-beta/v15-bar-sets-pages (AB4 A: only the player turns a page): every page of the bar when it has more than
   * one, in order; `slots` is the page shown, `pages[page]` its stored copy (written back on a turn). Absent = one page.
   */
  pages?: (BarSlot | null)[][];
  /** The page shown, 0-based (absent = 0). */
  page?: number;
}

export interface Bars {
  locked: boolean;
  bars: Bar[];
  /**
   * SYS-platform-beta/v15-bar-sets-pages slice 2 (AB4 A: only the player switches; owner picks s733): every Bar Set in order,
   * once the player has made or named one; `bars` is the set shown, `sets[i].bars` its stored copy (written back on a switch).
   * Absent = one set, named `FIRST_SET_NAME`. The lock is not part of a set.
   */
  sets?: BarSet[];
  /** The id of the set shown (absent = the first). */
  set?: string;
  /** v15-spell-icons pick S: false = icons only, no name under a slot (the Action Bars setting); absent = names shown. */
  names?: false;
  /** v15-slot-editor-redesign: false = no ring on a spell the game says is on you ("Spells On You"); absent = shown. */
  ring?: false;
  /**
   * vellum-parity-leaves pick 3 A (owner s781): keys from a retired short bar that found no empty slot on Bar 2. They wait under
   * Unplaced Keys while the bars are open for editing, until the player drags each onto a slot or removes it. Absent = none.
   */
  unplaced?: BarSlot[];
  /**
   * vellum-retire-15 slice 1: the book's starter keys have been offered for this character, once (seeded into an empty Bar 1, or
   * the player's own Bar 1 kept). Kept in the bars, which sync with the server, so a second device never seeds again. Absent = not yet.
   */
  started?: true;
}

export interface BarSet {
  /** Stable id, "set:<n>": a Set key names this, so a rename keeps the key. */
  id: string;
  /** The player's name for it (N1), 1..SET_NAME_MAX characters, unique ignoring case. */
  name: string;
  bars: Bar[];
}

// cap: budget 12 slots a bar, the owner's AB1 pick (1-0, -, = on one keyboard row)
export const MAX_SLOTS = 12;
// cap: budget 6 slots for the bar beside the command line, the AB1 mock: the line keeps about 35 characters in view at 1280
export const BESIDE_MAX = 6;
// cap: budget 4 bars below the line: the bottom row's height holds two rows of slots; more is a taste limit, not a game one
export const MAX_BARS = 4;
// cap: budget 4 pages a bar (AB4): a page key cycles them, so more pages means more presses to reach one; a taste limit
export const MAX_PAGES = 4;

// cap: budget 4 sets, as pages (the pick page's givens, owner s733): the head menu and the More list stay short
export const MAX_SETS = 4;
// cap: budget 20 characters a set name: the head button and the phone list show it whole at 390 px
export const SET_NAME_MAX = 20;
/** The name of a character's only set before a second is made. */
export const FIRST_SET_NAME = "Set 1";

const emptySlots = (n: number): null[] => Array.from({ length: n }, () => null);

/** Two empty bars of twelve below the line, locked (a character's first bars come from `moveOver.ts`; this is the empty shape). */
export const DEFAULT_BARS: Bars = {
  locked: true,
  bars: [
    { id: "bar:1", place: "below", vertical: false, slots: emptySlots(MAX_SLOTS) },
    { id: "bar:2", place: "below", vertical: false, slots: emptySlots(MAX_SLOTS) },
  ],
};

const maxFor = (place: BarPlace) => (place === "beside" ? BESIDE_MAX : MAX_SLOTS);

// cap: budget 16 characters for a spell's short name: the engine's short names are a few letters; this only bounds stored junk
export const SPELL_MAX = 16;
const VERBS: ReadonlySet<string> = new Set(ITEM_VERBS.map((v) => v.command));
const ACTION_IDS: ReadonlySet<string> = new Set(ACTIONS.map((a) => a.id));

/** One stored slot, checked by kind; anything malformed is null (an empty slot in the same place). */
export function readSlot(raw: unknown): BarSlot | null {
  const slot = readSlotKind(raw);
  if (!slot) return null;
  const r = raw as Record<string, unknown>;
  return { ...slot, ...(isGlyph(r.icon) ? { icon: r.icon } : {}), ...(r.labelSet === true ? { labelSet: true as const } : {}) };
}

function readSlotKind(raw: unknown): BarSlot | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? cleanLine(v, max) : "");
  const label = str(r.label, LABEL_MAX);
  if (!label) return null;
  switch (r.kind ?? "line") {
    case "line": {
      const line = str(r.line, COMMAND_MAX);
      return line ? { label, line } : null;
    }
    case "spell": {
      const spell = str(r.spell, SPELL_MAX);
      if (!spell || /\s/.test(spell)) return null;
      const on = (SPELL_ONS as readonly unknown[]).includes(r.on) ? (r.on as SpellOn) : undefined;
      const who = str(r.who, COMMAND_MAX);
      if (on === "name") return who && !/\s/.test(who) ? { kind: "spell", label, spell, on, who } : { kind: "spell", label, spell };
      return { kind: "spell", label, spell, ...(on ? { on } : {}) };
    }
    case "item": {
      const item = str(r.item, COMMAND_MAX);
      return item && typeof r.verb === "string" && VERBS.has(r.verb) ? { kind: "item", label, verb: r.verb, item } : null;
    }
    case "screen":
      return (SLOT_SCREENS as readonly unknown[]).includes(r.screen) ? { kind: "screen", label, screen: r.screen as SlotScreen } : null;
    case "action":
      return typeof r.action === "string" && ACTION_IDS.has(r.action) ? { kind: "action", label, action: r.action } : null;
    case "client":
      return (SLOT_SWITCHES as readonly unknown[]).includes(r.action) ? { kind: "client", label, action: r.action as SlotSwitch } : null;
    case "sequence": {
      if (!Array.isArray(r.lines) || r.lines.some((l) => typeof l !== "string")) return null;
      const lines = (r.lines as string[]).map((l) => cleanLine(l, COMMAND_MAX)).filter(Boolean);
      return lines.length > 0 && lines.length <= SEQUENCE_MAX ? { kind: "sequence", label, lines } : null;
    }
    case "set":
      return typeof r.set === "string" && SET_ID.test(r.set) ? { kind: "set", label, set: r.set } : null;
    case "travel": {
      const id = typeof r.id === "string" ? r.id.trim() : "";
      if (!id || id.length > TRAVEL_ID_MAX || (r.trip !== "destination" && r.trip !== "loop")) return null;
      return { kind: "travel", label, trip: r.trip, id, name: str(r.name, COMMAND_MAX) || label };
    }
    default:
      return null;
  }
}

/**
 * Stored bars read defensively. A malformed slot becomes an empty one in the same position (never closing the gap, so
 * the slots after it stay put); a malformed bar is dropped; only one bar may sit beside the line (the first one stored).
 */
export function readBars(raw: unknown): Bars {
  if (typeof raw !== "object" || raw === null) return cloneBars(DEFAULT_BARS);
  const r = raw as Record<string, unknown>;
  const bars = readBarList(r.bars);
  const unplaced = (Array.isArray(r.unplaced) ? r.unplaced : []).slice(0, UNPLACED_MAX).map(readSlot).filter((x): x is BarSlot => x !== null);
  return { locked: r.locked !== false, bars, ...readSets(r.sets, r.set, bars), ...(r.names === false ? { names: false as const } : {}), ...(r.ring === false ? { ring: false as const } : {}), ...(unplaced.length ? { unplaced } : {}), ...(r.started === true ? { started: true as const } : {}) };
}

const SET_ID = /^set:\d{1,3}$/;

/** The stored sets: up to MAX_SETS valid ones (unique ids and names); `set` names the shown one, whose copy is `shown`. */
function readSets(raw: unknown, at: unknown, shown: Bar[]): Pick<Bars, "sets" | "set"> {
  if (!Array.isArray(raw)) return {};
  const sets: BarSet[] = [];
  for (const x of raw) {
    if (sets.length >= MAX_SETS || typeof x !== "object" || x === null) continue;
    const { id, name, bars } = x as Record<string, unknown>;
    const n = typeof name === "string" ? cleanSetName(name) : "";
    if (typeof id !== "string" || !SET_ID.test(id) || !n || sets.some((o) => o.id === id || sameName(o.name, n))) continue;
    sets.push({ id, name: n, bars: readBarList(bars) });
  }
  if (sets.length === 0) return {};
  const set = sets.some((x) => x.id === at) ? (at as string) : sets[0]!.id;
  return { sets: sets.map((x) => (x.id === set ? { ...x, bars: shown } : x)), set };
}

/** A list of stored bars (see `readBars`). */
function readBarList(raw: unknown): Bar[] {
  const bars: Bar[] = [];
  const seen = new Set<string>();
  let beside = false;
  for (const b of Array.isArray(raw) ? raw : []) {
    if (typeof b !== "object" || b === null) continue;
    const { id, place, vertical, slots } = b as Record<string, unknown>;
    if (typeof id !== "string" || !id.startsWith("bar:") || seen.has(id) || !Array.isArray(slots) || slots.length === 0) continue;
    const p: BarPlace = place === "beside" && !beside ? "beside" : "below";
    if (p === "below" && bars.filter((x) => x.place === "below").length >= MAX_BARS) continue;
    if (p === "beside") beside = true;
    seen.add(id);
    const shown = slots.slice(0, maxFor(p)).map(readSlot);
    bars.push({ id, place: p, vertical: p === "below" && vertical === true, slots: shown, ...readPages((b as Record<string, unknown>).pages, (b as Record<string, unknown>).page, shown) });
  }
  return bars;
}

/** A bar's stored pages: kept only when there are 2..MAX_PAGES of them and `page` names one; each the shown page's length. */
function readPages(raw: unknown, at: unknown, shown: (BarSlot | null)[]): Pick<Bar, "pages" | "page"> {
  if (!Array.isArray(raw) || raw.length < 2) return {};
  const pages = raw.slice(0, MAX_PAGES).map((pg) => fitPage(Array.isArray(pg) ? pg.map(readSlot) : [], shown.length));
  const page = typeof at === "number" && Number.isInteger(at) && at >= 0 && at < pages.length ? at : 0;
  pages[page] = [...shown];
  return { pages, page };
}

/** A page cut or padded to `n` slots (a page follows the bar's slot count). */
const fitPage = (pg: (BarSlot | null)[], n: number): (BarSlot | null)[] => [...pg.slice(0, n), ...emptySlots(Math.max(0, n - pg.length))];

const cloneBarList = (bars: Bar[]): Bar[] => bars.map((x) => ({ ...x, slots: [...x.slots], ...(x.pages ? { pages: x.pages.map((pg) => [...pg]) } : {}) }));

export const cloneBars = (b: Bars): Bars => ({
  locked: b.locked,
  bars: cloneBarList(b.bars),
  ...(b.sets ? { sets: b.sets.map((x) => ({ ...x, bars: cloneBarList(x.bars) })), set: b.set } : {}),
  ...(b.names === false ? { names: false as const } : {}),
  ...(b.ring === false ? { ring: false as const } : {}),
  ...(b.unplaced?.length ? { unplaced: [...b.unplaced] } : {}),
  ...(b.started ? { started: true as const } : {}),
});

/** The ring on spells that are on you, on or off (v15-slot-editor-redesign); the bars and lock stay. */
export function setRing(b: Bars, on: boolean): Bars {
  const next = cloneBars(b);
  if (on) delete next.ring;
  else next.ring = false;
  return next;
}

/** Names under the slots on or off (v15-spell-icons pick S); the bars and lock stay. */
export function setNames(b: Bars, on: boolean): Bars {
  const next = cloneBars(b);
  if (on) delete next.names;
  else next.names = false;
  return next;
}

/** How many pages a bar has (1 when it has none stored). */
export const pageCount = (bar: Bar): number => bar.pages?.length ?? 1;
/** The page shown, 0-based. */
export const pageShown = (bar: Bar): number => (bar.pages ? bar.page ?? 0 : 0);

/** Shows page `to` of bar `id` (the shown page is written back first). Only the player calls this (AB4 A). */
export function showPage(b: Bars, id: string, to: number): Bars {
  return {
    ...b,
    bars: b.bars.map((x) => {
      if (x.id !== id || !x.pages || to < 0 || to >= x.pages.length || to === pageShown(x)) return x;
      const pages = x.pages.map((pg, i) => (i === pageShown(x) ? [...x.slots] : pg));
      return { ...x, pages, page: to, slots: fitPage(pages[to]!, x.slots.length) };
    }),
  };
}

/** The page key's press: the next page, round to the first. */
export const turnPage = (b: Bars, id: string): Bars => {
  const bar = b.bars.find((x) => x.id === id);
  return bar && bar.pages ? showPage(b, id, (pageShown(bar) + 1) % bar.pages.length) : b;
};

/** Every page of a bar, the shown one as it is now. */
export const allPages = (bar: Bar): (BarSlot | null)[][] =>
  bar.pages ? bar.pages.map((pg, i) => (i === pageShown(bar) ? bar.slots : pg)) : [bar.slots];

/** One more (empty) page at the end, up to MAX_PAGES; the page shown stays. Only while unlocked. */
export function addPage(b: Bars, id: string): Bars {
  if (b.locked) return b;
  return {
    ...b,
    bars: b.bars.map((x) => {
      if (x.id !== id || pageCount(x) >= MAX_PAGES) return x;
      const pages = x.pages ? x.pages.map((pg, i) => (i === pageShown(x) ? [...x.slots] : pg)) : [[...x.slots]];
      return { ...x, pages: [...pages, emptySlots(x.slots.length)], page: pageShown(x) };
    }),
  };
}

/**
 * Removes the page shown if it is empty and not the only one; the page before it shows (one page left = no pages stored).
 * Only while unlocked.
 */
export function removePage(b: Bars, id: string): Bars {
  if (b.locked) return b;
  return {
    ...b,
    bars: b.bars.map((x) => {
      if (x.id !== id || !x.pages || x.slots.some((s) => s !== null)) return x;
      const at = pageShown(x);
      const pages = x.pages.filter((_, i) => i !== at);
      const to = Math.max(0, at - 1);
      const slots = fitPage(pages[to]!, x.slots.length);
      if (pages.length === 1) { const { pages: _p, page: _g, ...rest } = x; return { ...rest, slots }; }
      return { ...x, pages, page: to, slots };
    }),
  };
}

/** A set name tidied: one line, spaces collapsed, at most SET_NAME_MAX characters. */
export const cleanSetName = (name: string): string => cleanLine(name, SET_NAME_MAX);
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The sets in order (one, named FIRST_SET_NAME, when none are stored). */
export const setList = (b: Bars): { id: string; name: string }[] => (b.sets ?? [{ id: "set:1", name: FIRST_SET_NAME }]).map(({ id, name }) => ({ id, name }));
/** The id of the set shown. */
export const setShown = (b: Bars): string => (b.sets ? b.set ?? b.sets[0]!.id : "set:1");

/** The stored sets with the shown one's copy brought up to date. */
const setsNow = (b: Bars): BarSet[] => (b.sets ?? [{ id: "set:1", name: FIRST_SET_NAME, bars: b.bars }]).map((x) => (x.id === setShown(b) ? { ...x, bars: b.bars } : x));

/** Shows set `id` (the shown set is written back first); the lock stays. Only the player calls this (AB4 A), locked or not. */
export function showSet(b: Bars, id: string): Bars {
  if (!b.sets || id === setShown(b)) return b;
  const sets = setsNow(b);
  const to = sets.find((x) => x.id === id);
  return to ? { ...b, bars: cloneBarList(to.bars), sets, set: id } : b;
}

/** The name a new set starts with: "Set <n>" for the first n not taken. */
export function nextSetName(b: Bars): string {
  const names = setList(b).map((x) => x.name);
  for (let n = 2; ; n++) if (!names.some((x) => sameName(x, `Set ${n}`))) return `Set ${n}`;
}

/**
 * One more set at the end, up to MAX_SETS, shown at once: empty bars (two, as a new character's), a copy of the set shown
 * (`copy`), or the given bars (a pasted share code, never over a set). Only while unlocked.
 */
export function addSet(b: Bars, from: "empty" | "copy" | Bar[]): Bars {
  if (b.locked || setList(b).length >= MAX_SETS) return b;
  const sets = setsNow(b);
  const id = `set:${Math.max(...sets.map((x) => Number(x.id.slice(4)))) + 1}`;
  const bars = from === "empty" ? cloneBarList(DEFAULT_BARS.bars) : cloneBarList(from === "copy" ? b.bars : from);
  return { ...b, bars: cloneBarList(bars), sets: [...sets, { id, name: nextSetName(b), bars }], set: id };
}

/** Whether `name` can be set `id`'s name: not blank, and no other set has it (ignoring case). */
export function setNameFree(b: Bars, id: string, name: string): boolean {
  const n = cleanSetName(name);
  return !!n && !setList(b).some((x) => x.id !== id && sameName(x.name, n));
}

/** Renames set `id` (a lone first set is then stored, to keep its name). Only while unlocked. */
export function renameSet(b: Bars, id: string, name: string): Bars {
  if (b.locked || !setList(b).some((x) => x.id === id) || !setNameFree(b, id, name)) return b;
  return { ...b, sets: setsNow(b).map((x) => (x.id === id ? { ...x, name: cleanSetName(name) } : x)), set: setShown(b) };
}

/** Removes set `id` and its keys (the editor asks first; never the last set); the set before it shows if it was shown. */
export function removeSet(b: Bars, id: string): Bars {
  if (b.locked || !b.sets || b.sets.length < 2 || !b.sets.some((x) => x.id === id)) return b;
  const sets = setsNow(b);
  const at = sets.findIndex((x) => x.id === id);
  const left = sets.filter((x) => x.id !== id);
  const shown = setShown(b) === id ? left[Math.max(0, at - 1)]!.id : setShown(b);
  const bars = id === setShown(b) ? cloneBarList(left.find((x) => x.id === shown)!.bars) : b.bars;
  return { ...b, bars, sets: left, set: shown };
}

export const besideBar = (b: Bars): Bar | null => b.bars.find((x) => x.place === "beside") ?? null;
export const belowBars = (b: Bars): Bar[] => b.bars.filter((x) => x.place === "below");

export interface SlotAt {
  bar: string;
  index: number;
}

const mapBar = (b: Bars, id: string, f: (bar: Bar) => Bar): Bars => ({ ...b, bars: b.bars.map((x) => (x.id === id ? f(x) : x)) });
const slotOf = (b: Bars, at: SlotAt): BarSlot | null | undefined => b.bars.find((x) => x.id === at.bar)?.slots[at.index];

/**
 * The player moves a slot: it swaps with whatever is at the drop position (an empty slot leaves an empty one behind).
 * Only while unlocked; any other slot keeps its place.
 */
export function moveSlot(b: Bars, from: SlotAt, to: SlotAt): Bars {
  if (b.locked) return b;
  const a = slotOf(b, from);
  const c = slotOf(b, to);
  if (a === undefined || c === undefined || (from.bar === to.bar && from.index === to.index)) return b;
  return { ...b, bars: b.bars.map((x) => {
    if (x.id !== from.bar && x.id !== to.bar) return x;
    const slots = [...x.slots];
    if (x.id === from.bar) slots[from.index] = c;
    if (x.id === to.bar) slots[to.index] = a;
    return { ...x, slots };
  }) };
}

/** Puts a slot in place, or empties it (null). Only while unlocked. */
export function setSlot(b: Bars, at: SlotAt, slot: BarSlot | null): Bars {
  if (b.locked || slotOf(b, at) === undefined) return b;
  const clean = slot ? readSlot(slot) : null;
  if (slot && !clean) return b;
  return mapBar(b, at.bar, (x) => ({ ...x, slots: x.slots.map((s, i) => (i === at.index ? clean : s)) }));
}

/**
 * Sets a bar's slot count. Growing adds empty slots at the end; shrinking only takes empty slots off the end, so no
 * line is ever lost or moved by it. Only while unlocked.
 */
export function setSlotCount(b: Bars, id: string, n: number): Bars {
  const bar = b.bars.find((x) => x.id === id);
  if (b.locked || !bar) return b;
  const want = Math.max(1, Math.min(maxFor(bar.place), Math.floor(n)));
  if (want >= bar.slots.length) return mapBar(b, id, (x) => ({ ...x, slots: [...x.slots, ...emptySlots(want - x.slots.length)] }));
  if (allPages(bar).some((pg) => pg.slice(want).some((s) => s !== null))) return b;
  return mapBar(b, id, (x) => ({ ...x, slots: x.slots.slice(0, want), ...(x.pages ? { pages: x.pages.map((pg) => fitPage(pg, want)) } : {}) }));
}

/** Turns a bar across or upright (bars below the line only; the bar beside the line runs across). Only while unlocked. */
export function setVertical(b: Bars, id: string, vertical: boolean): Bars {
  const bar = b.bars.find((x) => x.id === id);
  if (b.locked || !bar || bar.place !== "below") return b;
  return mapBar(b, id, (x) => ({ ...x, vertical }));
}

/** The next free bar id. */
export function nextBarId(b: Bars): string {
  let n = 1;
  while (b.bars.some((x) => x.id === `bar:${n}`)) n++;
  return `bar:${n}`;
}

/** Adds an empty bar: below the line (up to MAX_BARS), or the one bar beside it. Only while unlocked. */
export function addBar(b: Bars, place: BarPlace): Bars {
  if (b.locked) return b;
  if (place === "beside" ? besideBar(b) : belowBars(b).length >= MAX_BARS) return b;
  return { ...b, bars: [...b.bars, { id: nextBarId(b), place, vertical: false, slots: emptySlots(place === "beside" ? BESIDE_MAX : MAX_SLOTS) }] };
}

/** Removes a bar; only an empty one, so no line is lost by a stray click. Only while unlocked. */
export function removeBar(b: Bars, id: string): Bars {
  const bar = b.bars.find((x) => x.id === id);
  if (b.locked || !bar || allPages(bar).some((pg) => pg.some((s) => s !== null))) return b;
  return { ...b, bars: b.bars.filter((x) => x.id !== id) };
}

export const setLocked = (b: Bars, locked: boolean): Bars => ({ ...b, locked });

/**
 * SYS-platform-beta/v15-bars-editor (AB7): Settings' Action Bars place edits the bars unlocked whatever the panel's lock says,
 * and saves every change with the panel's lock as the player left it (so editing there never unlocks the panel).
 */
export const editingCopy = (saved: Bars): Bars => (saved.locked ? { ...saved, locked: false } : saved);
export const keepLock = (saved: Bars, next: Bars): Bars => ({ ...next, locked: saved.locked });


/**
 * SYS-platform-beta/v15-bar-keys-k1 (AB2 K1, owner s699): the digit keys 1-9 and 0 on an empty command line fire slots 1-10
 * of the first bar below the line (Bar 1). Cleared by v15-k1-digits-prompts-check (engine fixture
 * `harness/fixtures/v15-checks/expected.md` Q2): in play a bare digit is only speech or the no-effect line, and the
 * one in-realm state that wants digits, the `train stats` editor, has its own dialog (the keys stand aside while it is open).
 * Only the top-row digits (`Digit0`-`Digit9`): the numpad keeps its own bindings and NumLock rule. An empty slot fires
 * nothing, so the digit types as it always did. A held key fires once (no auto-repeat into the game's command queue).
 */
export const K1_KEYS = 10;

/** The slot index a top-row digit key fires (Digit1 -> 0 ... Digit9 -> 8, Digit0 -> 9); null for any other key. */
export function k1Index(code: string): number | null {
  const d = code.length === 6 && code.startsWith("Digit") ? "1234567890".indexOf(code[5]) : -1;
  return d < 0 ? null : d;
}

/** The bar the digits fire: the first bar below the line. */
export const keyedBar = (b: Bars): Bar | null => belowBars(b)[0] ?? null;

/** The digit a slot answers to, or null (only the keyed bar's first ten slots have one). */
export function k1Label(b: Bars, at: SlotAt): string | null {
  if (keyedBar(b)?.id !== at.bar || at.index >= K1_KEYS) return null;
  return String((at.index + 1) % 10);
}

export interface K1Press {
  code: string;
  repeat: boolean;
  /** Any of Ctrl, Alt, Shift, Meta held. */
  modified: boolean;
  /** An IME is composing. */
  composing: boolean;
  /** The command line holds no text. */
  lineEmpty: boolean;
  /** Another text field has the keys, or a dialog does. */
  elsewhere: boolean;
}

/** Whether this key press fires a slot, and which: null leaves the key to the page (it types as before). */
export function k1Fires(b: Bars, p: K1Press): { at: SlotAt; slot: BarSlot } | null {
  if (p.repeat || p.modified || p.composing || !p.lineEmpty || p.elsewhere) return null;
  const index = k1Index(p.code);
  const bar = keyedBar(b);
  if (index === null || !bar) return null;
  const slot = bar.slots[index];
  return slot ? { at: { bar: bar.id, index }, slot } : null;
}

/**
 * SYS-platform-beta/v15-bar-action-mode-k4 (AB2 K4, owner picks s711 on the K4 pick page: Q1 a, Q2 d): opt-in Action Mode
 * (Settings → Look → Action Mode). While the command line is closed (unfocused), the plain keys 1-9, 0, -, = fire Bar 1's
 * slots 1-12 and Shift + the same keys fire Bar 2's; Enter opens the line, Enter there sends and closes it, Escape closes it
 * without sending (CommandInput). Other plain keys are left to Keyboard Shortcuts, which may bind plain letters in this mode
 * (keys.ts `refuseCombo`). Ctrl/Alt/Cmd keys, an IME, another field or a dialog leave every key alone.
 */
export const K4_CODES = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0", "Minus", "Equal"] as const;
const K4_FACES = "1234567890-=";

/** The slot index an Action Mode key fires (Digit1 -> 0 ... Digit0 -> 9, Minus -> 10, Equal -> 11); null for any other key. */
export function k4Index(code: string): number | null {
  const i = (K4_CODES as readonly string[]).indexOf(code);
  return i < 0 ? null : i;
}

/** The two bars Action Mode fires: the first bar below the line (plain keys), the second (Shift). */
const actionBar = (b: Bars, shift: boolean): Bar | null => belowBars(b)[shift ? 1 : 0] ?? null;

/** The key face an Action Mode slot answers to ("1", "-", "⇧1"), or null. */
export function k4Label(b: Bars, at: SlotAt): string | null {
  if (at.index >= K4_CODES.length) return null;
  const [one, two] = belowBars(b);
  if (one?.id === at.bar) return K4_FACES[at.index];
  if (two?.id === at.bar) return `⇧${K4_FACES[at.index]}`;
  return null;
}

export interface ActionPress {
  code: string;
  shift: boolean;
  /** Ctrl, Alt or Meta held. */
  command: boolean;
  repeat: boolean;
  composing: boolean;
  /** The command line has the keys (it types). */
  lineOpen: boolean;
  /** Another text field has the keys, or a dialog does. */
  elsewhere: boolean;
}

export type ActionKey = { kind: "fire"; at: SlotAt; slot: BarSlot } | { kind: "open" } | { kind: "swallow" };

/** What a key does in Action Mode while the line is closed: fire a slot, open the line, swallow it, or null (left alone). */
export function actionKey(b: Bars, p: ActionPress): ActionKey | null {
  if (p.lineOpen || p.command || p.composing || p.elsewhere) return null;
  if (p.code === "Enter" || p.code === "NumpadEnter") return { kind: "open" };
  const index = k4Index(p.code);
  if (index === null) return null;
  if (p.repeat) return { kind: "swallow" };
  const bar = actionBar(b, p.shift);
  const slot = bar?.slots[index];
  return bar && slot ? { kind: "fire", at: { bar: bar.id, index }, slot } : { kind: "swallow" };
}

// cap: source = the most keys short bars can hold: BESIDE_MAX slots x MAX_PAGES pages x MAX_SETS sets.
export const UNPLACED_MAX = BESIDE_MAX * MAX_PAGES * MAX_SETS;

/** What a key does, without its name or picture: two keys that send the same thing are the same key. */
const sameKey = (a: BarSlot, b: BarSlot): boolean => {
  const bare = ({ label: _l, icon: _i, labelSet: _s, ...rest }: BarSlot) => JSON.stringify(rest, Object.keys(rest).sort());
  return bare(a) === bare(b);
};

/** One bar list with its short bar retired (see `retireShortBar`); `left` collects keys with no room. */
function retireIn(list: Bar[], moved: string[], left: BarSlot[]): Bar[] {
  const short = list.find((x) => x.place === "beside");
  if (!short) return list;
  const rest = list.filter((x) => x !== short);
  let below = rest.filter((x) => x.place === "below");
  const keys = allPages(short).flat().filter((x): x is BarSlot => x !== null);
  if (keys.length === 0) return rest;
  // Bar 2, made if missing (and an empty Bar 1 first when the short bar was the only bar), so the keys never land on Bar 1.
  const make = (): Bar => {
    let n = 1;
    while (list.some((x) => x.id === `bar:${n}`) || rest.some((x) => x.id === `bar:${n}`)) n++;
    const bar: Bar = { id: `bar:${n}`, place: "below", vertical: false, slots: emptySlots(MAX_SLOTS) };
    rest.push(bar);
    below = [...below, bar];
    return bar;
  };
  if (!below[0]) make();
  const two = below[1] ?? make();
  const pages = allPages(two).map((pg) => [...pg]);
  const shown = pageShown(two);
  // The page shown first, then the others in order.
  const order = [shown, ...pages.map((_, i) => i).filter((i) => i !== shown)];
  for (const k of keys) {
    if (pages.some((pg) => pg.some((s) => s && sameKey(s, k))) || left.some((s) => sameKey(s, k))) continue;
    const pg = order.find((i) => pages[i]!.includes(null));
    if (pg === undefined) {
      if (left.length < UNPLACED_MAX) left.push(k);
      continue;
    }
    pages[pg]![pages[pg]!.indexOf(null)] = k;
    moved.push(k.label);
  }
  const done: Bar = { ...two, slots: pages[shown]!, ...(two.pages ? { pages } : {}) };
  return rest.map((x) => (x === two ? done : x));
}

/**
 * vellum-parity-leaves pick 3 A (owner s781): the book has no short bar beside the command line. Its keys move once to Bar 2
 * (made if the player has only Bar 1) into empty slots, the shown page first; a key Bar 2 already has is not copied; a key with
 * no room goes to `unplaced`. Every Bar Set is retired the same way. Null when there is no short bar to retire. Runs whatever the
 * lock says: it is the client's move, not the player's edit.
 */
export function retireShortBar(b: Bars): { bars: Bars; moved: string[]; unplaced: number } | null {
  if (!besideBar(b) && !b.sets?.some((x) => x.bars.some((y) => y.place === "beside"))) return null;
  const moved: string[] = [];
  const left: BarSlot[] = [...(b.unplaced ?? [])];
  const before = left.length;
  const bars = retireIn(b.bars, moved, left);
  const sets = b.sets?.map((x) => (x.id === setShown(b) ? { ...x, bars } : { ...x, bars: retireIn(x.bars, moved, left) }));
  const out: Bars = { ...b, bars, ...(sets ? { sets } : {}), ...(left.length ? { unplaced: left } : {}) };
  if (!left.length) delete out.unplaced;
  return { bars: out, moved, unplaced: left.length - before };
}

/** Drops unplaced key `index` onto a slot; a key already there takes its place under Unplaced Keys. Only while unlocked. */
export function placeUnplaced(b: Bars, index: number, at: SlotAt): Bars {
  const key = b.unplaced?.[index];
  const was = slotOf(b, at);
  if (b.locked || !key || was === undefined) return b;
  const left = b.unplaced!.filter((_, i) => i !== index);
  if (was) left.push(was);
  const out = { ...setSlot(b, at, key), unplaced: left };
  if (!left.length) delete (out as Bars).unplaced;
  return out;
}

/** Throws away unplaced key `index`. */
export function dropUnplaced(b: Bars, index: number): Bars {
  const left = (b.unplaced ?? []).filter((_, i) => i !== index);
  const out = { ...b, unplaced: left };
  if (!left.length) delete (out as Bars).unplaced;
  return out;
}
