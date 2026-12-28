/**
 * SYS-platform-beta/console-test-tools: the operator's move, give, teach and set on one character, for testers. Vanilla's own forms are
 * SYSOP GOTO / EXPRESS_TRAIN, SUMMON and TWEAK (cmd_sysop), which act on the operator only; these act on any character (D-016)
 * and keep vanilla's limits. Decisions: mmud/docs/ideas/console-test-tools.md.
 *
 * This file holds the argument checks and what is the same online and offline: the refusals of a give, a teach and a set, and the edited
 * mark, set by one of those that worked and never by a move. The fields of `admin set` (exp, level, lives, hp, coins) stay in
 * admin/setCharacter.ts: no field is in both. The target, and a move's game side, are in net/server/testTools.ts.
 * A refusal is a whole sentence and changes nothing.
 */
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import { MAX_INVENTORY_SLOTS } from "../types/common.js";
import { loadedStatRange, MAX_LOADED_EVIL } from "../player/loadValidation.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import { hasSlotFor, isKey, placeItem } from "../commands/items.js";
import { carriedItemWeight, coinWeight, updateEncumbrance } from "../player/encumbrance.js";
import { calculateSecondaryStats } from "../player/stats.js";
import { givenName } from "../player/names.js";

/** The most copies one give places: the pack's slots. */
// cap: input give quantity, the pack's slots
export const MAX_GIVE = MAX_INVENTORY_SLOTS;

export type TestToolSpec =
  | { op: "move"; character: string; map: number; room: number }
  | { op: "give"; character: string; item: number; count: number }
  | { op: "teach"; character: string; spell: number }
  | { op: "set"; character: string; values: SetValues }
  | { op: "show"; character: string }
  | { op: "find"; character: string; kind: FindKind; text: string };

/** The fields a set takes, in the page's order: the six stats, then mana and evil points. */
const STATS = [
  { field: "strength", label: "Strength", key: "str" }, { field: "intellect", label: "Intellect", key: "int" },
  { field: "willpower", label: "Willpower", key: "wil" }, { field: "agility", label: "Agility", key: "agi" },
  { field: "health", label: "Health", key: "hea" }, { field: "charm", label: "Charm", key: "chr" },
] as const;
export const SET_FIELDS = [...STATS.map((s) => s.field), "mana", "evil"] as const;
export type SetField = (typeof SET_FIELDS)[number];
export type SetValues = Partial<Record<SetField, number>>;

export const FIND_KINDS = ["item", "spell", "room", "monster"] as const;
export type FindKind = (typeof FIND_KINDS)[number];
/** The longest search text: longer than any item, spell or room name. */
// cap: input a typed part of a name
const MAX_FIND_TEXT = 60;

/** What a move, give, teach, set, spawn or refused read answers, as the admin row's result. `text` is a whole sentence for the sysop. */
export interface TestToolAnswer { ok: boolean; text: string }

const USAGE = "test-tools move <character> <map> <room> | give <character> <item id> [count] | teach <character> <spell id>"
  + ` | set <character> <${SET_FIELDS.join("|")}> <number> ... | show <character> | find <character> ${FIND_KINDS.join("|")} <text>`;

/** The CLI words (`move <character> <map> <room>`, `give <character> <item id> [count]`, `teach <character> <spell id>`,
 *  `set <character> <field> <value> ...`, and the page's reads `show <character>`, `find <character> item|spell|room|monster <text>`),
 *  or an error message. A set's ranges depend on the character: `setValues` refuses them. */
export function parseTestTool(op: string | undefined, character: string | undefined, words: string[]): TestToolSpec | string {
  const named = character !== undefined && character.trim() !== "";
  if (op === "show" && named && !words.length) return { op, character: character! };
  if (op === "find" && named) {
    const kind = FIND_KINDS.find((k) => k === words[0]);
    const text = words.slice(1).join(" ").trim();
    if (kind && text && text.length <= MAX_FIND_TEXT) return { op, character: character!, kind, text };
  }
  if (op === "set" && named && words.length && words.length % 2 === 0) {
    const values: SetValues = {};
    for (let i = 0; i < words.length; i += 2) {
      const field = SET_FIELDS.find((f) => f === words[i]);
      if (!field || values[field] !== undefined || !/^-?\d{1,9}$/.test(words[i + 1]!)) return USAGE;
      values[field] = Number(words[i + 1]);
    }
    return { op, character: character!, values };
  }
  const n = words.map((w) => (/^\d{1,9}$/.test(w) ? Number(w) : NaN));
  const whole = named && n.every((v) => v >= 1);
  if (op === "move" && whole && n.length === 2) return { op, character: character!, map: n[0], room: n[1] };
  if (op === "give" && whole && (n.length === 1 || n.length === 2)) {
    const count = n[1] ?? 1;
    return count > MAX_GIVE ? `Quantity must be a whole number from 1 to ${MAX_GIVE}.` : { op, character: character!, item: n[0], count };
  }
  if (op === "teach" && whole && n.length === 1) return { op, character: character!, spell: n[0] };
  return USAGE;
}

/** The queued row back to a spec, through the same checks as the CLI's words. Null = malformed. */
export function decodeTestTool(arg: string): TestToolSpec | null {
  let o: Record<string, unknown> | null;
  try {
    o = JSON.parse(arg) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (typeof o !== "object" || o === null || typeof o.op !== "string" || typeof o.character !== "string") return null;
  const words = o.op === "move" ? [o.map, o.room] : o.op === "give" ? [o.item, o.count] : o.op === "show" ? [] : o.op === "set" ? Object.entries(o.values ?? {}).flat() : o.op === "find" ? [o.kind, o.text] : [o.spell];
  const spec = parseTestTool(o.op, o.character, words.map(String));
  return typeof spec === "string" ? null : spec;
}

/** The mark SUMMON sets, here only once the change worked. */
function edited(player: Player): void {
  player.immortal = true;
  player.dirty = true;
}

/** The derived values after a change of what is carried or known, as GET's closing recalculation does (a carried item's abilities count). */
function recalc(player: Player, gameData: GameData): void {
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  if (race && cls) calculateSecondaryStats(player, race, cls, gameData);
  updateEncumbrance(player, gameData);
}

/**
 * Give `count` copies, all or none: the game limit, the slot and the weight gates of `add_item_to_inventory` in its
 * order, for each copy in turn. Every copy counts toward the game limit at once, for an offline character too.
 */
export function giveItem(player: Player, itemId: number, count: number, world: WorldState, gameData: GameData): TestToolAnswer {
  const t = gameData.items.get(itemId);
  if (!t) return { ok: false, text: `The game has no item ${itemId}.` };
  const who = givenName(player);
  const before = { inventory: [...player.inventory], keyRing: player.keyRing ? [...player.keyRing] : player.keyRing };
  for (let given = 0; given < count; given++) {
    let refuse: string | null = null;
    const admitted = admitItem(world, gameData, itemId);
    if (!admitted) refuse = `The game allows only ${t.gameLimit} of ${t.name}.`;
    else if (!hasSlotFor(player, t)) refuse = isKey(t) ? `${who}'s key ring is full.` : `${who}'s pack is full.`;
    else {
      const room = player.maxEncumbrance - carriedItemWeight(player, gameData) - coinWeight(player);
      if (t.weight > room) refuse = `${who} can't carry that much. ${count > 1 ? "Each " : ""}${t.name} weighs ${t.weight}, and ${who} has room for ${Math.max(0, room)}.`;
    }
    if (refuse) {
      for (let k = 0; k < given + (admitted ? 1 : 0); k++) releaseItem(world, gameData, itemId);
      player.inventory = before.inventory;
      player.keyRing = before.keyRing;
      return { ok: false, text: refuse };
    }
    placeItem(player, { templateId: t.id, charges: t.uses }, t);
  }
  recalc(player, gameData);
  edited(player);
  return { ok: true, text: `${who} now has ${count > 1 ? `${count} × ` : ""}${t.name}.` };
}

/** Teach one spell: `add_spell_to_spellbook`'s two refusals, said (vanilla's SUMMON is silent). No class, race or level check, as SUMMON. */
export function teachSpell(player: Player, spellId: number, gameData: GameData): TestToolAnswer {
  const s = gameData.spells.get(spellId);
  if (!s) return { ok: false, text: `The game has no spell ${spellId}.` };
  const who = givenName(player);
  if (player.spellbook.includes(spellId)) return { ok: false, text: `${who} already knows ${s.name}.` };
  const k = player.spellbook.indexOf(null);
  if (k < 0) return { ok: false, text: `${who}'s spellbook is full.` };
  player.spellbook[k] = spellId;
  edited(player);
  return { ok: true, text: `${who} now knows ${s.name}.` };
}

/** The least evil points forgiveness leaves (world/nightlyCleanup.ts, `_LJNMCU`): the best a character can be in play. */
// cap: source packages/engine/src/world/nightlyCleanup.ts forgiveEvilPoints, -0xdc
const MIN_SET_EVIL = -220;
/** TWEAK's number is a 16-bit int. */
// cap: source TWEAK MANA, an int field
const MAX_SET_MANA = 32767;

export interface SetRow { field: SetField; label: string; value: number; min: number; max: number }

/**
 * Each field a set takes: its value now and the range a set accepts. TWEAK takes any stat above 0, any mana and any evil points
 * but the next sign-in (`load_player`) resets every stat when one is outside its race's range, and cuts evil
 * points to 312, so a value that would not last is refused here. A stat is the natural one: a spell's bonus is not in it.
 */
export function setRows(player: Player, gameData: GameData): SetRow[] {
  const race = gameData.races.get(player.raceId);
  const stats = !race ? [] : STATS.map(({ field, label, key }) => {
    // A running spell's part stays on top of the new value, so the range leaves room for it.
    const { min, max } = loadedStatRange(race, key);
    const spell = player.stats[key] - player.naturalStats[key];
    return { field, label, value: player.naturalStats[key], min: Math.max(min, min - spell), max: Math.min(max, max - spell) };
  });
  return [
    ...stats,
    { field: "mana", label: "Mana", value: player.sp, min: 0, max: MAX_SET_MANA },
    { field: "evil", label: "Evil points", value: player.evilPoints, min: MIN_SET_EVIL, max: MAX_LOADED_EVIL },
  ];
}

/**
 * Set the fields, all or none. A stat is set as the natural value, and the current one moves with it: with no stat spell on, both are
 * the value, as TWEAK sets them; a running spell's part stays, since its end takes it off again. Then the derived values follow. Mana is the current value; as TWEAK's recalculation (mode 1
 * `calculate_secondary_stats`), a maximum below it is raised to it until the next recalculation.
 */
export function setValues(player: Player, values: SetValues, gameData: GameData): TestToolAnswer {
  const who = givenName(player);
  const rows = setRows(player, gameData).filter((r) => values[r.field] !== undefined);
  if (rows.length !== Object.keys(values).length) return { ok: false, text: `${who}'s race is not in this world, so stats can't be set.` };
  for (const r of rows) {
    const v = values[r.field]!;
    if (v >= r.min && v <= r.max) continue;
    const why = r.field === "mana" ? "" : r.field === "evil" ? " The game keeps no more than that at the next sign-in."
      : " Outside that range, the game resets all six stats at the next sign-in.";
    return { ok: false, text: `${r.label} must be from ${r.min} to ${r.max}${r.field === "mana" || r.field === "evil" ? "" : ` for ${who}'s race`}.${r.field === "evil" && v < r.min ? "" : why}` };
  }
  for (const { field, key } of STATS) {
    const v = values[field];
    if (v === undefined) continue;
    player.stats[key] += v - player.naturalStats[key];
    player.naturalStats[key] = v;
  }
  if (values.mana !== undefined) player.sp = values.mana;
  if (values.evil !== undefined) player.evilPoints = values.evil;
  recalc(player, gameData);
  if (player.sp > player.maxSp) player.maxSp = player.sp;
  edited(player);
  return { ok: true, text: `${who} now has ${rows.map((r) => `${r.label.toLowerCase()} ${values[r.field]}`).join(", ")}.` };
}
