/**
 * The account's stored Travel state (`useTravel.ts`): its shape, the key, reading it back with every bad value left out, and saving it.
 */

import { bankAtCap, currentSettings, healItemCap, readProfileFields, withoutUnknownSpells } from "../automation/profile.js";
import { PRESETS, type PresetId } from "@lazarus/automation/nav/settingsModel";
import { HEAVY_START } from "@lazarus/automation/nav/heavyRound";
import { STAT_KEYS, type StatGoal } from "@lazarus/automation/nav/stats";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { DEFAULT_TRAVEL_SETTINGS, type LootTrade, type MonsterRule, type KitItem, type TravelSettings } from "@lazarus/automation/nav/travel";
import type { Denomination } from "@lazarus/automation/model/currency";
import { LEARNED_CAP } from "@lazarus/automation/automation/useLearn";
import { loopIdNow, type RecentPick } from "@lazarus/automation/nav/overlay";
import { parsePlaces, type SavedPlace } from "./savedPlaces.js";

export const travelKey = (account: string) => `lazarusmud.travel.${account}`;

export interface Stored {
  settings: TravelSettings;
  monsters: Record<string, MonsterRule>;
  /** Items loops pick up (lower-case names; nav-loot-pickup). */
  loot: string[];
  /** The most of a listed item to carry, by lower-case name (nav-loot-limits); unlisted = no limit. */
  lootLimits: Record<string, number>;
  recent: RecentPick[];
  /** The overlay's expanded groups (`d:<area>`, `l:<level band>`); every group starts collapsed. */
  open: string[];
  /**
   * Pinned destinations and loops, in pin order, by lower-case character name (`SYS-platform-beta/nav-pins`, per character
   * by owner ruling 2026-11-01, so an account with several characters later needs no migration).
   */
  pins: Record<string, RecentPick[]>;
  /** Behaviour profiles by lower-case character name (nav-settings-redesign). The account-level fields above stay as a copy. */
  profiles: Record<string, CharacterProfile>;
  /**
   * Loops the generator made and the player saved (`SYS-platform-beta/nav-loop-generator`), newest first: ordinary loops
   * (`source: "generated"`) listed with the catalogue's, pinnable, renamable and deletable. The account's, like the world.
   */
  loops: LoopEntry[];
  /** Rooms the player saved with Save This Place, newest first (`savedPlaces.ts`). The account's, like the loops. */
  places: SavedPlace[];
  /**
   * The loop each character last started, by lower-case character name (`SYS-platform-beta/nav-loop-list-outline-current`,
   * owner s733 pick C): the Loops list marks it, "Looping" while it runs and "Last Loop" after. A trip to a place leaves it.
   */
  lastLoop?: Record<string, string>;
  /** Skip the Boss unticked, by loop id (`nav/skipBoss.ts`, owner s759: ticked by default, so only `false` is kept). */
  skipBoss?: Record<string, boolean>;
  /** Choose Bosses: the bosses to fight, by loop id (`nav/skipBoss.ts` fightsOf; loop-choose-bosses). No entry: the box skips them all. */
  bossFights?: Record<string, string[]>;
}

// cap: budget Travel's recent list shows 5 places, a short list beside the pins (storage is about 200 B); owner may raise
export const RECENT_MAX = 5;
// cap: internal 500 open tree groups remembered, a few KB of localStorage a player never counts
export const OPEN_MAX = 500;
// cap: budget 100 pins x ~40 B is 4 KB of the 2 MiB account settings blob (net/clientSettings.ts:26); owner may raise
export const PINS_MAX = 100;
// cap: budget 50 saved loops x ~2 KB is 100 KB of the 2 MiB account settings blob (net/clientSettings.ts:26); owner may raise
export const SAVED_LOOPS_MAX = 50;
/**
 * The saved loops with a new one first, in place of an earlier copy of it; or, for a full list, why it can't be added:
 * an older loop of the player's is never dropped without asking (client-my-paths-section).
 */
export function loopsWith(loops: readonly LoopEntry[], entry: LoopEntry): LoopEntry[] | string {
  const others = loops.filter((l) => l.id !== entry.id);
  if (others.length >= SAVED_LOOPS_MAX) return `Limit of ${SAVED_LOOPS_MAX} saved loops: delete one in My Loops.`;
  return [entry, ...others];
}
const MOVE_KINDS = new Set(["walk", "door", "search", "toll", "key", "text", "trap", "spell", "hidden"]);

/**
 * A stored loop, if it still has the shape the runner needs (steps of from/to/command/kind); else null. `gen:` ids are the
 * generator's, `rec:` ids recorded paths added to Loops (`nav/recordedLoop.ts`, SYS-platform-beta/nav-path-banking).
 */
export function parseSavedLoop(raw: unknown): LoopEntry | null {
  const l = raw as Partial<LoopEntry> | null;
  if (!l || typeof l !== "object" || typeof l.id !== "string" || typeof l.name !== "string") return null;
  const source = l.id.startsWith("gen:") ? "generated" : l.id.startsWith("rec:") ? "recorded" : null;
  if (!source) return null;
  if (!Array.isArray(l.steps) || l.steps.length === 0) return null;
  const stepOk = (s: unknown) => {
    const x = s as Record<string, unknown> | null;
    return !!x && typeof x.from === "string" && typeof x.to === "string" && typeof x.command === "string" && MOVE_KINDS.has(x.kind as string)
      && (x.retry === undefined || (Array.isArray(x.retry) && x.retry.every((r) => typeof r === "string")));
  };
  if (!l.steps.every(stepOk)) return null;
  const level = l.level && typeof l.level.min === "number" ? { min: l.level.min, ...(typeof l.level.max === "number" ? { max: l.level.max } : {}) } : null;
  return {
    id: l.id, name: l.name, file: "", area: typeof l.area === "string" ? l.area : "", level,
    monsters: Array.isArray(l.monsters) ? l.monsters.filter((m): m is string => typeof m === "string") : [],
    steps: l.steps, source, ...(source === "generated" && l.why && typeof l.why === "object" ? { why: l.why } : {}),
  };
}
const RULES = new Set<MonsterRule>(["attack", "avoid", "ignore", "leave"]);

/**
 * One character's behaviour profile (`SYS-platform-beta/nav-settings-redesign`): every loop and travel setting, its monster
 * rules and item list, and the preset it was started from. Keyed by lower-case character name in the travel store, beside
 * the pins, so a companion (ideas/companions.md) can later run from it.
 */
export interface CharacterProfile {
  settings: TravelSettings;
  monsters: Record<string, MonsterRule>;
  loot: string[];
  lootLimits: Record<string, number>;
  /** The Loot rows' Sell Over / Restock To / Restock At, by lower-case name (automation-item-economy); absent = none. */
  lootTrade?: Record<string, LootTrade>;
  /** The preset last started from (the cards' "Start from" chips); absent = none. */
  preset?: PresetId;
  /**
   * Items this character used and the game didn't refuse (SYS-platform-beta/automation-item-use-learned-items, owner pick L-A,
   * s688), the game's spelling, oldest first: any weapon or armour among them is offered in the Heal Items and Cure
   * Items Add lists. Not a setting: no control, kept over a preset or a "Copy from". Absent = none.
   */
  learnedItems?: string[];
  /**
   * The last light this character carried on a run (`TravelStatus.light`, SYS-platform-beta/loop-replaces-its-light): a loop started fresh
   * after it burnt out still buys one back. Not a setting: kept like `learnedItems`. Absent = never carried one.
   */
  lastLight?: string;
}

/** The coin types, copper .. runic, a `leaveCoins` list may hold (in this order). */
const COIN_KEYS: readonly Denomination[] = ["copper", "silver", "gold", "platinum", "runic"];

/** Every setting of `raw` that holds a valid value, over the defaults (the movement fields here, the profile's in profile.ts). */
export function parseSettings(raw: Record<string, unknown> | null | undefined): TravelSettings {
  const out: TravelSettings = { ...DEFAULT_TRAVEL_SETTINGS };
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  // Settings saved before SETTINGS_V (automation-healing-redesign, owner s620) are not read: every field is the default but
  // the kit, which is an item list (the design: monster rules, item lists, paths and loops are not settings and stay).
  if (!currentSettings(s)) {
    out.kit = parseKit(s.kit);
    return out;
  }
  readProfileFields(out, s);
  for (const k of ["restBelow", "restUntil", "runBelow", "laps", "pickupLimit", "bankAt", "bankWithin", "bankKeep"] as const) {
    if (Number.isFinite(s[k]) && s[k] >= 0) out[k] = s[k];
  }
  out.bankAt = bankAtCap(out.bankAt, out.pickupLimit);
  out.healItemBelow = healItemCap(out.healItemBelow, out.runBelow);
  if (typeof s.stealth === "boolean") out.stealth = s.stealth;
  if (typeof s.aroundDeadly === "boolean") out.aroundDeadly = s.aroundDeadly;
  if (s.overLimit === "skip" || s.overLimit === "stop") out.overLimit = s.overLimit;
  // Absent (saved before loop-coin-pickup-leave-coins) = the default: every coin is taken.
  if (Array.isArray(s.leaveCoins)) out.leaveCoins = COIN_KEYS.filter((k) => s.leaveCoins.includes(k));
  if (s.playerAttacked === "stop" || s.playerAttacked === "fight") out.playerAttacked = s.playerAttacked;
  if (typeof s.trainOnLevel === "boolean") out.trainOnLevel = s.trainOnLevel;
  if (s.runBeforeHardestHit === true) out.runBeforeHardestHit = true;
  // Never more than the rule's own mark: every round of it can cost a refused search (`HeadlessClient` lowers it one at a time).
  if (Number.isInteger(s.heavyStart) && s.heavyStart > 0) out.heavyStart = Math.min(s.heavyStart, HEAVY_START);
  if (Number.isInteger(s.trainCap) && s.trainCap >= 0) out.trainCap = s.trainCap;
  out.kit = parseKit(s.kit);
  if (Array.isArray(s.statGoals)) {
    out.statGoals = s.statGoals
      .filter((g: StatGoal) => STAT_KEYS.includes(g?.stat) && Number.isInteger(g.target) && g.target >= 0)
      .map((g: StatGoal) => ({
        stat: g.stat, target: g.target,
        ...(Number.isInteger(g.above) && g.above! >= 0 ? { above: g.above } : {}),
        ...(g.stat === "str" && Number.isInteger(g.carry) && g.carry! >= 0 ? { carry: g.carry } : {}),
      }))
      // One plain mark per stat (the settings card's list); steps above the base and the carry floor may repeat (a bot's rotation).
      .filter((g: StatGoal, i: number, all: StatGoal[]) => g.above !== undefined || g.carry !== undefined ||
        all.findIndex((o) => o.stat === g.stat && o.above === undefined && o.carry === undefined) === i);
  }
  return out;
}

/** The kit rows of `raw` that are valid (travel-kit). */
function parseKit(raw: unknown): KitItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((k: KitItem) => typeof k?.item === "string" && k.item.trim() && Number.isFinite(k.copper) && k.copper >= 0 &&
      Array.isArray(k.rooms) && k.rooms.every((r) => typeof r === "string") && ["wield", "wear", "read", "light"].includes(k.verb))
    .map((k: KitItem) => ({ item: k.item.trim(), copper: k.copper, rooms: [...k.rooms], verb: k.verb, ...(k.dark === true ? { dark: true as const } : {}) }));;
}

export function parseMonsters(raw: unknown): Record<string, MonsterRule> {
  const out: Record<string, MonsterRule> = {};
  for (const [name, rule] of Object.entries(raw && typeof raw === "object" ? raw : {})) {
    if (RULES.has(rule as MonsterRule)) out[name.toLowerCase()] = rule as MonsterRule;
  }
  return out;
}

export function parseLoot(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((n: unknown) => typeof n === "string" && n.trim()).map((n: string) => n.trim().toLowerCase()))];
}

export function parseLimits(raw: unknown, loot: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, n] of Object.entries(raw && typeof raw === "object" ? raw : {})) {
    if (Number.isInteger(n) && (n as number) >= 0 && loot.includes(name.toLowerCase())) out[name.toLowerCase()] = n as number;
  }
  return out;
}

/** Stored Sell Over / Restock To / Restock At: whole numbers of 0 or more, on a listed item; a row with none is dropped. */
export function parseTrade(raw: unknown, loot: readonly string[]): Record<string, LootTrade> {
  const out: Record<string, LootTrade> = {};
  const ok = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
  for (const [name, t] of Object.entries(raw && typeof raw === "object" ? raw : {})) {
    if (!loot.includes(name.toLowerCase()) || !t || typeof t !== "object") continue;
    const { sellOver, restockTo, restockAt } = t as Record<string, unknown>;
    const row: LootTrade = { ...(ok(sellOver) ? { sellOver } : {}), ...(ok(restockTo) ? { restockTo } : {}), ...(ok(restockAt) ? { restockAt } : {}) };
    if (Object.keys(row).length) out[name.toLowerCase()] = row;
  }
  return out;
}

/** The profile's `lootTrade` field: left out when empty. */
export function withTrade(trade: Record<string, LootTrade>): { lootTrade?: Record<string, LootTrade> } {
  return Object.keys(trade).length ? { lootTrade: trade } : {};
}

const PRESET_IDS = new Set<string>(PRESETS.map((p) => p.id));

function parseProfile(raw: Record<string, unknown>): CharacterProfile {
  const loot = parseLoot(raw.loot);
  const settings = parseSettings(raw.settings as Record<string, unknown>);
  // A save from before `attackSpellsSet`: only Solo Melee shows that an empty attack list was chosen.
  if (raw.preset === "solo" && (raw.settings as Record<string, unknown> | undefined)?.attackSpellsSet === undefined) settings.attackSpellsSet = true;
  // Nor did one from before `runBelowSet` say the player chose a value equal to the default: a preset shows it did.
  const old = raw.settings as Record<string, unknown> | undefined;
  if (old && old.runBelowSet === undefined && typeof raw.preset === "string" && PRESET_IDS.has(raw.preset)) {
    settings.runBelowSet = settings.manaRestSet = true;
    if (raw.preset === "caster") settings.buffsSet = true;
  }
  return {
    settings,
    monsters: parseMonsters(raw.monsters),
    loot,
    lootLimits: parseLimits(raw.lootLimits, loot),
    ...withTrade(parseTrade(raw.lootTrade, loot)),
    ...(typeof raw.preset === "string" && PRESET_IDS.has(raw.preset) ? { preset: raw.preset as PresetId } : {}),
    ...(Array.isArray(raw.learnedItems)
      ? { learnedItems: raw.learnedItems.filter((n): n is string => typeof n === "string" && n.trim() !== "").map((n) => n.trim()).slice(-LEARNED_CAP) }
      : {}),
    ...(typeof raw.lastLight === "string" && raw.lastLight ? { lastLight: raw.lastLight } : {}),
  };
}

/** The account's stored travel state; defaults when storage is missing, blocked or holds something else. */
export function loadTravel(account: string | null, storage: () => Storage = () => localStorage): Stored {
  const out: Stored = { settings: { ...DEFAULT_TRAVEL_SETTINGS }, monsters: {}, loot: [], lootLimits: {}, recent: [], open: [], pins: {}, profiles: {}, loops: [], places: [] };
  if (!account) return out;
  try {
    const raw = JSON.parse(storage().getItem(travelKey(account)) ?? "{}");
    out.settings = parseSettings(raw.settings);
    out.monsters = parseMonsters(raw.monsters);
    out.loot = parseLoot(raw.loot);
    out.lootLimits = parseLimits(raw.lootLimits, out.loot);
    if (Array.isArray(raw.recent)) {
      out.recent = raw.recent
        .filter((r: RecentPick) => (r?.kind === "destination" || r?.kind === "loop") && typeof r.id === "string")
        .slice(0, RECENT_MAX);
    }
    if (Array.isArray(raw.open)) out.open = raw.open.filter((k: unknown) => typeof k === "string").slice(0, OPEN_MAX);
    for (const [who, list] of Object.entries(raw.pins ?? {})) {
      if (!Array.isArray(list) || !who) continue;
      const picks = list
        .filter((r: RecentPick) => (r?.kind === "destination" || r?.kind === "loop") && typeof r.id === "string")
        .filter((r: RecentPick, i: number, all: RecentPick[]) => all.findIndex((o) => o.kind === r.kind && o.id === r.id) === i)
        .slice(0, PINS_MAX)
        .map((r: RecentPick) => ({ kind: r.kind, id: r.id }));
      if (picks.length) out.pins[who.toLowerCase()] = picks;
    }
    for (const [who, p] of Object.entries(raw.profiles ?? {})) {
      if (who.trim() && p && typeof p === "object") out.profiles[who.trim().toLowerCase()] = parseProfile(p as Record<string, unknown>);
    }
    if (raw.lastLoop && typeof raw.lastLoop === "object") {
      const last: Record<string, string> = {};
      for (const [who, id] of Object.entries(raw.lastLoop as Record<string, unknown>)) if (who.trim() && typeof id === "string" && id) last[who.trim().toLowerCase()] = id;
      if (Object.keys(last).length) out.lastLoop = last;
    }
    if (raw.skipBoss && typeof raw.skipBoss === "object") {
      const off: Record<string, boolean> = {};
      for (const [id, on] of Object.entries(raw.skipBoss as Record<string, unknown>)) if (id && on === false) off[id] = false;
      if (Object.keys(off).length) out.skipBoss = off;
    }
    if (raw.bossFights && typeof raw.bossFights === "object") {
      const fights: Record<string, string[]> = {};
      for (const [id, names] of Object.entries(raw.bossFights as Record<string, unknown>)) {
        const kept = Array.isArray(names) ? [...new Set(names.filter((n): n is string => typeof n === "string" && !!n.trim()))] : [];
        if (id && kept.length) fights[id] = kept;
      }
      if (Object.keys(fights).length) out.bossFights = fights;
    }
    out.places = parsePlaces(raw.places);
    if (Array.isArray(raw.loops)) {
      const ids = new Set<string>();
      out.loops = raw.loops.map(parseSavedLoop).filter((l: LoopEntry | null): l is LoopEntry => !!l && !ids.has(l.id) && !!ids.add(l.id)).slice(0, SAVED_LOOPS_MAX);
    }
  } catch {
    // Storage blocked or garbled: the defaults.
  }
  return out;
}

/**
 * The character's profile: its own, else the defaults (`SYS-platform-beta/automation-settings-scope`, owner s314). It is
 * never moved over from the account-level copy any more: that copy held whichever character saved last, which is how a
 * Ranger's Starlight reached a Bard. Every character played since nav-settings-redesign already has its own.
 */
export function profileOf(stored: Stored, characterName: string): CharacterProfile {
  return stored.profiles[pinOwner(characterName)] ?? { settings: { ...DEFAULT_TRAVEL_SETTINGS }, monsters: {}, loot: [], lootLimits: {} };
}

/**
 * Another character's profile for this one ("Copy from", owner s314): its settings without the spells this character
 * cannot cast (all of them kept while its spellbook is unknown; the prune on sight drops them later), plus its monster
 * rules and item list. The preset mark stays behind, as the settings are no longer that preset's.
 */
export function copiedProfile(from: CharacterProfile, book: readonly { short: string }[] | null, own?: CharacterProfile): CharacterProfile {
  return {
    settings: book ? withoutUnknownSpells(from.settings, book) : from.settings,
    monsters: { ...from.monsters },
    loot: [...from.loot],
    lootLimits: { ...from.lootLimits },
    ...(from.lootTrade ? { lootTrade: { ...from.lootTrade } } : {}),
    // What this character used stays its own (automation-item-use-learned-items): never the other's.
    ...(own?.learnedItems ? { learnedItems: own.learnedItems } : {}),
    ...(own?.lastLight ? { lastLight: own.lastLight } : {}),
  };
}

export const pinOwner = (characterName: string) => characterName.trim().toLowerCase();

/** Pins with a loop saved under an old id as the catalogue names it now (`loopIdNow`, nav-family-parts-coverage), once each. */
export function pinsNow(pins: readonly RecentPick[], loopIds: ReadonlySet<string>): RecentPick[] {
  const seen = new Set<string>();
  return pins.flatMap((p) => {
    const id = p.kind === "loop" ? loopIdNow(p.id, loopIds) : p.id;
    const key = `${p.kind}:${id}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ ...p, id }];
  });
}

/** The loop the Loops list marks (nav-loop-list-outline-current): the character's last-started loop; looping while a run of it is on the go. */
export function loopMarkOf(stored: Stored, characterName: string, status: { running: boolean } | null, runningLoopId: string | undefined): { id: string; looping: boolean } | null {
  const who = pinOwner(characterName);
  const id = who ? stored.lastLoop?.[who] : undefined;
  if (!id) return null;
  return { id, looping: !!status?.running && runningLoopId === id };
}

/** Every character's pins and the recent list without a pick that was deleted. */
export function withoutPick(stored: Pick<Stored, "pins" | "recent">, pick: RecentPick): Pick<Stored, "pins" | "recent"> {
  const kept = (p: RecentPick) => p.kind !== pick.kind || p.id !== pick.id;
  return {
    recent: stored.recent.filter(kept),
    pins: Object.fromEntries(Object.entries(stored.pins).map(([who, list]) => [who, list.filter(kept)] as const).filter(([, list]) => list.length)),
  };
}

/** The character's pins, in pin order. */
export function pinsFor(stored: Pick<Stored, "pins">, characterName: string): RecentPick[] {
  const who = pinOwner(characterName);
  return who ? stored.pins[who] ?? [] : [];
}

export function saveTravel(account: string | null, stored: Stored, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(travelKey(account), JSON.stringify(stored));
  } catch {
    // Private mode or a full quota: lasts for this page only.
  }
}
