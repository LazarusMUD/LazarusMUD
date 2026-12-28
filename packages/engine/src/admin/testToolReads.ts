/**
 * SYS-platform-beta/console-test-tools: what the console's Test tools section reads: one character as it is now, and the items, spells
 * monsters or room a typed text matches. Nothing here changes the character. A note is a hint, never a refusal: vanilla's SUMMON checks no class,
 * race or level, so neither do the give and the teach (admin/testTools.ts).
 */
import { ENUM_TABLES } from "@lazarus/game-model";
import { userCanUse } from "../commands/equip.js";
import { worldAnchors } from "../data/worldData.js";
import { carriedItemWeight, coinWeight } from "../player/encumbrance.js";
import { givenName } from "../player/names.js";
import { liveUserAbilities } from "../player/stats.js";
import { userCanUseSpell } from "../quests/script.js";
import type { RoomCoords } from "../types/common.js";
import type { ItemInstance, Player } from "../types/player.js";
import { roomKey, type GameData, type ItemTemplate } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import { setRows, type FindKind, type SetRow } from "./testTools.js";

export interface ShownThing { name: string; count: number; note: "" | "in hand" | "worn" | "key" }
export interface ShownPlace { map: number; room: number; title: string; name: string; hint: string }
export interface ShownCharacter {
  ok: true;
  online: boolean;
  /** Already marked as edited (the immortal byte). */
  marked: boolean;
  map: number;
  room: number;
  /** "" when the saved room is not in this world. */
  roomName: string;
  weight: number;
  maxWeight: number;
  carried: ShownThing[];
  spells: { name: string; level: number }[];
  /** The stats, mana and evil points now, each with the range a set accepts. */
  stats: SetRow[];
  maxMana: number;
  /** Every ability in force (race, class, items, spells and its own grants), each with the engine's own total. */
  abilities: { id: number; name: string; value: number }[];
  places: ShownPlace[];
}
export interface FoundThing { id: number; name: string; line: string; note: string }
export interface FoundThings { ok: true; hits: FoundThing[]; /** More matched than are listed. */ more: boolean }

/** The vanilla sysop training room: shop 39 (levels 1 to 999, no markup), which no room leads into. */
const SYSOP_TRAINING = { room: { map: 1, x: 289, y: 0, z: 0 }, shop: 39 };
/** The most matches one search lists. */
// cap: screen a list the sysop reads; typing more of the name narrows it
const MAX_HITS = 30;

const roomAt = (gd: GameData, c: RoomCoords) => gd.rooms.get(roomKey(c));

function places(gd: GameData): ShownPlace[] {
  const start = worldAnchors(gd).startRoom;
  const out: ShownPlace[] = [];
  const s = roomAt(gd, start);
  if (s) out.push({ map: start.map, room: start.x, title: "Start room", name: s.name, hint: "" });
  const t = roomAt(gd, SYSOP_TRAINING.room);
  if (t?.shopNum === SYSOP_TRAINING.shop) {
    const out1 = t.exits.length === 1 ? roomAt(gd, t.exits[0].destination) : undefined;
    out.push({
      map: SYSOP_TRAINING.room.map, room: SYSOP_TRAINING.room.x, title: "Sysop training room", name: t.name,
      hint: `Nobody can walk into this room.${out1 ? ` Its one exit leads to ${out1.name}.` : ""} To put a character back where it was, move it again.`,
    });
  }
  return out;
}

export function showForTestTools(p: Player, online: boolean, world: WorldState, gd: GameData): ShownCharacter {
  const things = new Map<string, ShownThing>();
  const add = (i: ItemInstance | null | undefined, note: ShownThing["note"]): void => {
    if (!i) return;
    const key = `${note}:${i.templateId}`;
    const had = things.get(key);
    if (had) had.count++;
    else things.set(key, { name: gd.items.get(i.templateId)?.name ?? `Item ${i.templateId}`, count: 1, note });
  };
  add(p.weapon, "in hand");
  for (const i of p.equipment) add(i, "worn");
  for (const i of p.inventory) add(i, "");
  for (const i of p.keyRing ?? []) add(i, "key");
  return {
    ok: true, online, marked: !!p.immortal,
    map: p.room.map, room: p.room.x, roomName: world.getRoom(p.room)?.template.name ?? "",
    weight: carriedItemWeight(p, gd) + coinWeight(p), maxWeight: p.maxEncumbrance,
    carried: [...things.values()],
    spells: p.spellbook.filter((id): id is number => id !== null && id !== 0)
      .map((id) => ({ name: gd.spells.get(id)?.name ?? `Spell ${id}`, level: gd.spells.get(id)?.level ?? 0 })),
    stats: setRows(p, gd),
    maxMana: p.maxSp,
    abilities: [...liveUserAbilities(p, gd)].sort(([a], [b]) => a - b)
      .map(([id, value]) => ({ id, name: gd.abilityNames?.[id] || `Ability ${id}`, value })),
    places: places(gd),
  };
}

// "Armor" as the rest of the console spells it; the other words are the editor's.
const typeWord = (t: ItemTemplate): string => (t.type === 0 ? "Armor" : ENUM_TABLES.itemType!.entries.find((e) => e.value === t.type)?.label ?? "Item");
const useVerb = (t: ItemTemplate): string => (t.type === 0 ? "wear" : t.type === 1 ? "wield" : "use");

/** Matches with the typed text first in the name come first, then by name, then by id. */
function ranked<T extends { id: number; name: string }>(from: Iterable<T>, text: string, first: (t: T) => boolean): T[] {
  const want = text.toLowerCase();
  const rank = (t: T): number => (first(t) ? 0 : 2) + (t.name.toLowerCase().startsWith(want) ? 0 : 1);
  return [...from].filter((t) => t.name.trim() && t.name.toLowerCase().includes(want))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.id - b.id);
}

export function findForTestTools(p: Player, kind: FindKind, text: string, gd: GameData): FoundThings {
  const who = givenName(p);
  if (kind === "room") {
    const m = /^(\d{1,9})\/(\d{1,9})$/.exec(text);
    const r = m && roomAt(gd, { map: Number(m[1]), x: Number(m[2]), y: 0, z: 0 });
    return { ok: true, hits: r ? [{ id: r.coords.x, name: r.name, line: `Map ${r.coords.map} room ${r.coords.x}`, note: "" }] : [], more: false };
  }
  // Names repeat (76 item names do), so a repeated name shows its number.
  const numbered = (all: { name: string; id: number }[], t: { name: string; id: number }): string[] => (all.filter((o) => o.name === t.name).length > 1 ? [`number ${t.id}`] : []);
  if (kind === "item") {
    const all = ranked(gd.items.values(), text, () => true);
    const hits = all.slice(0, MAX_HITS).map((t) => ({
      id: t.id, name: t.name,
      line: [typeWord(t), `weight ${t.weight}`, ...(t.gameLimit > 0 ? [`only ${t.gameLimit} allowed in the game`] : []), ...numbered(all, t)].join(" · "),
      note: userCanUse(p, t, gd).ok ? "" : `${who} can't ${useVerb(t)} this now. You can still give it.`,
    }));
    return { ok: true, hits, more: all.length > MAX_HITS };
  }
  if (kind === "monster") {
    const all = ranked(gd.monsters.values(), text, () => true);
    const hits = all.slice(0, MAX_HITS).map((t) => ({
      id: t.id, name: t.name,
      line: [`${t.maxHp} hit points`, ...(t.gameLimit > 0 ? [`only ${t.gameLimit} allowed in the game`] : []), ...numbered(all, t)].join(" · "),
      note: "",
    }));
    return { ok: true, hits, more: all.length > MAX_HITS };
  }
  // A spell with no class school (`mageryA` 0) is mostly a monster's, a room's or an item's: listed last.
  const all = ranked(gd.spells.values(), text, (s) => s.mageryA > 0);
  const hits = all.slice(0, MAX_HITS).map((s) => {
    const can = userCanUseSpell(gd, p, s);
    return {
      id: s.id, name: s.name,
      line: [`Level ${s.level}`, ...(s.mageryA > 0 ? [] : ["not a class spell"]), ...numbered(all, s)].join(" · "),
      note: can === true ? "" : can === "no" ? `${who} can't cast this. You can still teach it.`
        : `${who} is level ${p.level}, and this spell is for level ${s.level} and up. You can still teach it.`,
    };
  });
  return { ok: true, hits, more: all.length > MAX_HITS };
}
