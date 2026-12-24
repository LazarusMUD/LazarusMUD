// Fixture data and helpers (worlds, characters, sample bars, 1.5 screens, Realm lists) split out of FixturePage.tsx (row SYS-platform-beta/fixture-page-split).

import { BankScreenView } from "../interface/BankScreen.js";
import { SpellBookView } from "../interface/SpellBook.js";
import { StatSheetView } from "../interface/StatSheet.js";
import type { ScreenEnv } from "../interface/screen.js";
import { DEFAULT_LAYOUT, MODULE_IDS, ZONES, type ZoneLayout } from "../layout/registry.js";
import { VMAP_HERE, VMAP_LAYOUT, VMAP_WALKED, VTOWN_HERE, VTOWN_LAYOUT, VTOWN_ROUTE, VTOWN_VISITED, VTOWN_WALKED } from "./vellumMapWorld.js";
import { FIXTURE_REALM_ROWS } from "./screens.js";
import type { RealmView, RealmViewReply } from "../hooks/useGameConnection.js";
import { fixtureTravelOf } from "./travelStub.js";
import type { GlyphId } from "../interface/spellIcons/glyphIds.js";
import { setNames, addBar, addPage, addSet, renameSet, showSet, besideBar, DEFAULT_BARS, setLocked, setSlot, setSlotCount, setVertical, turnPage, type Bars, type BarSlot } from "../interface/bars.js";
import type { CharacterStatus } from "../companions/companions.js";
import { starterKey } from "../interface/vellum/vellum.js";
import { loadStore, ownerOf, readLayout, saveStore } from "../actions/layout.js";
import { moveOverBars } from "../interface/moveOver.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { ACTIONS, type Capability } from "@lazarus/automation/model/actions/catalog";

/** `vmap=1` the Map leaf's small world; `vmap=town` the large-map pick page's quarter on three floors, with a running route. */
export function fixtureWorld(v: string | null) {
  if (v === "town") return { layout: VTOWN_LAYOUT, here: VTOWN_HERE, walked: VTOWN_WALKED, visited: VTOWN_VISITED, route: VTOWN_ROUTE };
  if (v === "1") return { layout: VMAP_LAYOUT, here: VMAP_HERE, walked: VMAP_WALKED, visited: VMAP_WALKED, route: null };
  return null;
}
export function fixtureTravel(v: string | null) {
  const w = fixtureWorld(v);
  return w ? fixtureTravelOf({ walked: w.walked, status: w.route ? { running: true, path: w.route, loop: [] } : null }) : null;
}
export const fixtureChar = (name: string, hp: number, inCombat = false) => ({ name, hp, maxHp: 88, ma: 20, maxMa: 40, poolLabel: "MA", room: "", inCombat, connected: true, order: null, roomId: null, dead: false, following: null, partyKnown: true, stuck: null, members: [] }) as unknown as CharacterStatus;
export const FIXTURE_CHARS: Record<number, CharacterStatus> = { 1: fixtureChar("Wilhelmina Thistledown", 61), 2: fixtureChar("Brannoc", 80, true), 3: fixtureChar("Ysolde", 12) };

/** `pack=state`: the state's inventory, wealth and encumbrance as a pack (A4); coins split from the wealth line ("3 gold, 41 silver"). */
export function packOfState(s: GameState): NonNullable<GameState["pack"]> {
  const coins = (s.wealth ?? "").split(",").map((c) => c.trim().match(/^(\d+)\s+(.+)$/)).flatMap((m) => (m ? [{ count: Number(m[1]), name: m[2] }] : []));
  const e = s.encumbrance;
  return {
    coins,
    items: (s.inventory ?? []).map((i) => ({ name: i.name, slot: i.slot, count: i.quantity })),
    keys: [],
    wealth: 0,
    burden: { carried: e?.current ?? 0, max: e?.max ?? 0, tier: e?.label ?? "None", percent: e?.percent ?? 0 },
  } as unknown as NonNullable<GameState["pack"]>;
}

/** Sample bars for the fixture (invented labels and plain verbs, no game text): Bar 1 and Bar 2 partly filled, gaps kept. */
export function seedFixtureBars(account: string, characterName: string, mode: string, caps: readonly Capability[]): void {
  let b: Bars = setLocked(DEFAULT_BARS, false);
  // `bars=moveover|moveover-arranged` (parity-matrix-rig-followups A2): the bars the client makes on a character's first Lazarus
  // visit, by its own path: the move-over (`moveOverBars`, v15-bars-move-over-own-only) from the Actions layout, saved, then the
  // book's own pass (`bookBars`: the starter keys on an empty Bar 1). `moveover`: a player who set nothing up (catalog order, no
  // key bindings of their own). `moveover-arranged`: one who put the Actions panel in an order of their own (its first two
  // buttons swapped), so the panel's buttons move over. The same layout is saved for Original's Actions panel.
  if (mode === "moveover" || mode === "moveover-arranged") {
    localStorage.removeItem(starterKey(account, characterName));
    const store = loadStore(account);
    const owner = ownerOf(characterName);
    const layout = readLayout(store.characters[owner] ?? {});
    const ids = ACTIONS.map((a) => a.id);
    const order = mode === "moveover-arranged" ? [ids[1], ids[0], ...ids.slice(2)] : layout.order;
    const arranged = { ...layout, order };
    const bars = moveOverBars({ layout: arranged, bindings: [], caps, spells: [] });
    saveStore(account, { v: 1, characters: { ...store.characters, [owner]: { ...arranged, bars } } });
    return;
  }
  // `bars=empty` (v15-phone-bars-empty-state): saved bars with no key, as a new character's first bars.
  if (mode === "empty") {
    localStorage.removeItem(starterKey(account, characterName)); // vellum-shell: the book's starter keys fill these once
    const store = loadStore(account);
    const owner = ownerOf(characterName);
    saveStore(account, { v: 1, characters: { ...store.characters, [owner]: { ...readLayout(store.characters[owner] ?? {}), bars: setLocked(b, true) } } });
    return;
  }
  const put = (bar: string, index: number, label: string, line: string) => { b = setSlot(b, { bar, index }, { label, line }); };
  ["Attack:a {target}", "Backstab:bs {target}", "Hide:hide", "Sneak:sneak", "Search:search", "Rest:rest", "Look:look", "Stats:st", "Pack:i"]
    .forEach((x, i) => { const [l, c] = x.split(":"); put("bar:1", i === 6 ? 7 : i === 7 ? 8 : i === 8 ? 9 : i, l, c); });
  // `help=<name>` (v15-help-target): a Mend spell key on Bar 1 (a spell that can go on another player), aimed at the Help Target.
  if (new URLSearchParams(window.location.search).get("help")) b = setSlot(b, { bar: "bar:1", index: 1 }, { kind: "spell", label: "Mend", spell: "mend" });
  ["Who:who", "Exp:exp", "Spells:spells", "Time:time"].forEach((x, i) => { const [l, c] = x.split(":"); put("bar:2", i, l, c); });
  if (mode === "beside") {
    b = addBar(b, "beside");
    const id = besideBar(b)!.id;
    ["Rest:rest", "Exp:exp", "Who:who"].forEach((x, i) => { const [l, c] = x.split(":"); put(id, i, l, c); });
  }
  if (mode === "upright") {
    b = addBar(b, "below");
    const id = b.bars[b.bars.length - 1].id;
    b = setSlotCount(setVertical(b, id, true), id, 6);
    ["Exp:exp", "Stats:st", "Spells:spells", "Who:who", "Time:time"].forEach((x, i) => { const [l, c] = x.split(":"); put(id, i, l, c); });
  }
  if (mode === "kinds") {
    // v15-bar-slot-kinds (AB3): one slot of each kind on Bar 2 (a spell, an item verb, a screen, a client switch, a sequence, a trip).
    const kinds: BarSlot[] = [
      { kind: "spell", label: "Heal", spell: "heal" }, { kind: "item", label: "Drink Potion", verb: "drink", item: "potion" },
      { kind: "screen", label: "Pack", screen: "pack" }, { kind: "client", label: "Step Back", action: "stepback" },
      { kind: "sequence", label: "Look Around", lines: ["l n", "l s"] },
      { kind: "travel", label: "Bank", trip: "destination", id: "bank", name: "the Bank" },
    ];
    kinds.forEach((k, i) => { b = setSlot(b, { bar: "bar:2", index: 5 + i }, k); });
  }
  if (mode === "painted") {
    // vellum-painted-keys: every glyph's painting on Bar 1, twelve at a time (`pgroup=1|2|3`), grouped so V's same-ground sets sit
    // side by side (line/lines, sneak/hide/backstab, coins/travel/rain, flask/fire/stats). Labels are the glyph ids.
    const groups: GlyphId[][] = [
      ["attack", "bolt", "hammer", "shift", "frost", "shock", "drain", "claw", "bind", "heal", "book", "cure"],
      ["bless", "self", "spark", "song", "backstab", "sight", "fire", "flask", "stats", "sneak", "hide", "stepback"],
      ["rest", "look", "search", "line", "lines", "rain", "coins", "travel", "inventory", "who", "pack", "shop"],
    ];
    const g = groups[Math.max(0, Math.min(2, Number(new URLSearchParams(window.location.search).get("pgroup") ?? "1") - 1))];
    b = setSlotCount(b, "bar:1", g.length);
    g.forEach((icon, i) => { b = setSlot(b, { bar: "bar:1", index: i }, { label: icon[0].toUpperCase() + icon.slice(1), line: icon, icon }); });
  }
  if (mode === "icons") {
    // v15-spell-icons: one key per effect colour (invented labels; picked icons, since fixture spells are not in the reviewed
    // table), a Typed Line that casts, a spell key, and a names-off check with `names=0`.
    const picks: [string, string, BarSlot["icon"]][] = [["Mend", "c mend", "heal"], ["Ward", "c ward", "bless"], ["Purge", "c purg", "cure"],
      ["Lance", "c fxbl {target}", "fire"], ["Chill", "c chil", "frost"], ["Bind", "c lbon", "bind"], ["Hymn", "c hymn", "song"],
      ["Tiger", "invo tige", "claw"], ["Sight", "c clsi", "sight"]];
    picks.forEach(([label, line, icon], i) => { b = setSlot(b, { bar: "bar:1", index: i }, { label, line, icon }); });
    b = setSlot(b, { bar: "bar:1", index: 9 }, { kind: "spell", label: "Mend", spell: "mend" });
    if (new URLSearchParams(window.location.search).get("names") === "0") b = setNames(b, false);
  }
  if (mode === "pages") {
    // v15-bar-sets-pages: Bar 1 gets a second page of keys; page 1 shows.
    b = addPage(b, "bar:1");
    b = turnPage(b, "bar:1");
    ["Heal:heal", "Shield:shield", "Bless:bless", "Light:light"].forEach((x, i) => { const [l, c] = x.split(":"); put("bar:1", i, l, c); });
    b = turnPage(b, "bar:1");
  }
  if (mode === "live") {
    // v15-bar-live-states (style 1): the four states on Bar 1's first keys (invented spells; `state` seeds them, see below).
    const live: BarSlot[] = [
      { kind: "spell", label: "Ward", spell: "ward" }, { kind: "spell", label: "Mend", spell: "mend" },
      { kind: "spell", label: "Hymn", spell: "hymn" }, { kind: "spell", label: "Lance", spell: "lanc" },
      { kind: "spell", label: "Ward", spell: "ward" },
    ];
    live.forEach((k, i) => { b = setSlot(b, { bar: "bar:1", index: i }, k); });
  }
  if (mode === "songs") {
    // live-keys-shared-line-names: two songs behind one `st` line (`state` seeds them, see below).
    const songs: BarSlot[] = [
      { kind: "spell", label: "Hymn", spell: "hymn" }, { kind: "spell", label: "Brace", spell: "brac" },
    ];
    songs.forEach((k, i) => { b = setSlot(b, { bar: "bar:1", index: i }, k); });
  }
  if (mode === "sets") {
    // v15-bar-sets-pages slice 2: the keys above as "Solo", a "Boss" set with its own keys, and a Set key for Boss on Bar 1.
    b = renameSet(b, "set:1", "Solo");
    b = addSet(b, "empty");
    b = renameSet(b, "set:2", "Boss");
    ["Shield:c shie", "Heal:c heal"].forEach((x, i) => { const [l, c] = x.split(":"); put("bar:1", i, l, c); });
    b = setSlot(b, { bar: "bar:1", index: 2 }, { kind: "set", label: "Solo", set: "set:1" });
    b = showSet(b, "set:1");
    b = setSlot(b, { bar: "bar:1", index: 10 }, { kind: "set", label: "Boss", set: "set:2" });
  }
  b = setLocked(b, mode !== "open");
  const store = loadStore(account);
  const owner = ownerOf(characterName);
  saveStore(account, { v: 1, characters: { ...store.characters, [owner]: { ...readLayout(store.characters[owner] ?? {}), bars: b } } });
}

/** `?layout=` as JSON zone lists; anything that doesn't parse falls back to the default. */
export function parseLayout(raw: string | null): ZoneLayout {
  if (!raw) return DEFAULT_LAYOUT;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const ok = ZONES.every(
      (z) => Array.isArray(v[z]) && (v[z] as unknown[]).every((id) => (MODULE_IDS as readonly unknown[]).includes(id)),
    );
    return ok ? (v as unknown as ZoneLayout) : DEFAULT_LAYOUT;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

/** `lzscreen=1` (with `interface=lazarus`): a stand-in 1.5 screen in its frame (v15-screen-frame-desktop / -sheet-phone). */
export const FIXTURE_SCREEN = {
  id: "fixture",
  title: "Screen",
  body: <p>A 1.5 screen opens here, beside the terminal.</p>,
};

/** `lzscreen=pack`: the Pack screen (v15-pack-screen) on an invented pack (no game names), its numbers shown. */
export const FIXTURE_PACK = {
  coins: [{ count: 12, name: "fixture crowns" }, { count: 40, name: "fixture pennies" }],
  items: [
    { name: "felt hood", slot: "Head", count: 1 },
    { name: "quilted vest", slot: "Torso", count: 1 },
    { name: "brass band", slot: "Finger", count: 1 },
    { name: "tin band", slot: "Finger", count: 1 },
    { name: "walking boots", slot: "Feet", count: 1 },
    { name: "short staff", slot: "Weapon Hand", count: 1 },
    { name: "oil lamp", slot: "Readied/60", count: 1 },
    { name: "hempen rope", slot: null, count: 1 },
    { name: "travel bread", slot: null, count: 3 },
    { name: "cloth gloves", slot: null, count: 1 },
  ],
  keys: [{ name: "fixture key", count: 1 }],
  wealth: 1240,
  burden: { carried: 186, max: 960, tier: "None", percent: 19 },
};
export const FIXTURE_PACK_NUMBERS = [
  { name: "hempen rope", weight: 10 },
  { name: "travel bread", weight: 1, refused: "" },
  { name: "cloth gloves", weight: 4, changes: { ac: [6, 7] as [number, number] } },
];

/** `lzscreen=stats`: the Stat Sheet (v15-statsheet-screen) on an invented sheet (owner s709: two by two, key line on). */
export const FIXTURE_STAT_SHEET = {
  name: "Fixturename", race: "Human", cls: "Mage", lives: 9, cp: 12, exp: "48210", level: 7,
  hp: 61, maxHp: 88, ac: 14, dr: 2, magic: "mana" as const, manaMarked: true, sp: 17, maxSp: 40, spellcasting: 61,
  perception: 52, stealth: 0, thievery: 0, traps: 0, picklocks: 0, tracking: 0, martialArts: 18, magicRes: 55,
  stats: { str: 45, int: 62, wil: 50, agi: 44, hea: 40, chr: 41 },
  marked: { str: false, int: true, wil: false, agi: false, hea: false, chr: false },
  lines: ["You feel a fixture glow about you."],
};
export const FIXTURE_STAT_SCREEN = {
  id: "stats",
  title: "Stat Sheet",
  body: (env: ScreenEnv) => <StatSheetView sheet={env.state.statSheet} send={env.send} {...(env.state.serverOptions.kindNames ? { kindNames: env.state.serverOptions.kindNames } : {})} />,
};

/** `lzscreen=shop`: the Shop tab's list on invented goods, a mark, a Free row and one appraisal (the tab draws it: `leaf=shop`). */
export const FIXTURE_SHOP_ROWS = [
  { name: "fixture shortblade", quantity: 4, price: 40, currency: "silver shillings", mark: null },
  { name: "fixture padded vest", quantity: 2, price: 22, currency: "silver shillings", mark: null },
  { name: "fixture chain hood", quantity: 1, price: 90, currency: "silver shillings", mark: "cantUse" as const },
  { name: "fixture greatmaul", quantity: 1, price: 12, currency: "gold marks", mark: "tooPowerful" as const },
  { name: "fixture tinder", quantity: 9, price: null, currency: null, mark: null },
];

/**
 * `lzscreen=bank` (v15-bank-screen): the Bank on an invented bank. `bankaway=1` away from a bank (the books `bankbook` listed;
 * `bankaway=empty` none), `bankbook=none` before the answer, `bankleft=1` after walking out. With `run=terminal`, `bankterm=1` draws
 * the terminal after Deposit 500: the game's deposit line, then the `bankbook` lines the press sent.
 */
export const FIXTURE_BANK_LINE = (c: number) => `On deposit: ${c} copper bits [${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")} gold marks]`;
export const FIXTURE_BANK_BOOK = { inBank: true, books: [{ bank: "Lantern Vault", id: 8, copper: 12845, line: FIXTURE_BANK_LINE(12845) }] };
export const FIXTURE_BANK_AWAY = {
  inBank: false,
  books: [FIXTURE_BANK_BOOK.books[0]!, { bank: "Mill Counting House", id: 83, copper: 500, line: FIXTURE_BANK_LINE(500) }],
};
export const FIXTURE_BANK_SCREEN = {
  id: "bank",
  title: "Bank",
  body: (env: ScreenEnv) => {
    const q = new URLSearchParams(window.location.search);
    const away = q.get("bankaway");
    const book =
      q.get("bankbook") === "none" ? null : away === "empty" ? { inBank: false, books: [] } : away === "1" ? FIXTURE_BANK_AWAY : FIXTURE_BANK_BOOK;
    return <BankScreenView book={book} left={q.get("bankleft") === "1"} send={env.send} phone={env.phone === true} />;
  },
};

/** `lzscreen=spells` (try `state=` with known spells for lit Cast buttons; `spellbook=empty` for an empty book): the Spell Book (v15-spellbook-screen) on invented rows. */
export const FIXTURE_SPELL_BOOK = {
  kind: "spells" as const,
  rows: [
    { level: 1, cost: 8, short: "mend", name: "Mending Touch" },
    { level: 2, cost: 8, short: "purg", name: "Purge Venom" },
    { level: 4, cost: 8, short: "lbon", name: "Loosen Bonds" },
    { level: 6, cost: 8, short: "clsi", name: "Clear Sight" },
    { level: 12, cost: 40, short: "fxbl", name: "fixture ember lance" },
  ],
};
export const FIXTURE_SPELL_SCREEN = {
  id: "spells",
  title: "Spell Book",
  body: (env: ScreenEnv) => <SpellBookView book={env.state.spellBook} state={env.state} send={env.send} phone={env.phone === true} />,
};

/** `lazarus=1` offers Interface: Original / Lazarus (v15-opt-in-switch, before the 1.5 ship gate); `interface=lazarus` starts in Lazarus. */
/** The Realm lists for the character-list screens (SYS-platform-beta/lobby-hub: open beside the characters on a computer). */
/** `realm=empty` (each list's one line, invented words), `realm=loading` (never answers), `realm=error` (a failed load): owner s802's states. */
export const FIXTURE_REALM_EMPTY: Record<"who" | "topten" | "gangs", string> = { who: "\x1b[35mNo one walks the realm just now.\n", topten: "\x1b[33mNo heroes are named yet.\n", gangs: "\x1b[36mNo bands have formed yet.\n" };
export async function fixtureRealm(view: RealmView): Promise<RealmViewReply> {
  const mode = new URLSearchParams(window.location.search).get("realm");
  if (mode === "loading") return new Promise(() => {});
  if (mode === "error") return { ok: false, error: "The Realm's lists could not be loaded. They will try again in a minute." };
  if (mode === "empty" && (view === "who" || view === "topten" || view === "gangs")) return { ok: true, text: FIXTURE_REALM_EMPTY[view] };
  if (view === "who" || view === "topten" || view === "gangs") return { ok: true, text: "", rows: FIXTURE_REALM_ROWS[view] };
  return { ok: false, error: "Not available here." };
}
