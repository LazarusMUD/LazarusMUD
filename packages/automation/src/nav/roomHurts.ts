/**
 * Which rooms hurt THIS character by their own spell (SYS-platform-beta/bots-hurting-rooms). The whole list is for bots only,
 * which run on the server, and is never sent to the browser. A player's rest reads `RoomNode.harm` (`specialCommands.ts`
 * roomHarm) and, for the desert, `RoomNode.burns` (`roomBurns`; owner s878, SYS-platform-beta/travel-desert-rest).
 *
 * Read from the data as the engine runs a room cast (`world/roomCast.ts` roomCastOnUser). On top of roomHarm it follows a
 * `checkspell` line's own block (the desert: hurt with no water drunk) and keeps what spares a character. A `testskill` trap
 * is not followed (the Great Pyramid counts for nobody: occasional, and a skill roll).
 */
import { atol, blockParts, opOf } from "@lazarus/engine/src/shared/scriptText.js";
import { castEffect, ROOM_CAST_ACTS, type CastSpell, type CommandLookups } from "./specialCommands.js";

/** One way a room's spell hurts, and what spares a character from it: any one of these is enough. Names are lower case. */
export interface HurtWay {
  max: number;
  /** What one cast takes on average. */
  avg: number;
  what: string;
  /** Items that spare the one who wears them. */
  worn?: string[];
  /** Items that spare the one who has them at all, worn or not (`failitem`). */
  carried?: string[];
  /** Spells that spare while they are up (`checkspell`: a drink from the waterskin), by id. */
  active?: number[];
  races?: string[];
}

/** What the build reads beyond the room scripts' lookups. */
export interface HurtLookups extends CommandLookups {
  /** Items whose Negate list names the spell (engine wornImmune). */
  negatedBy?: (spellId: number) => readonly string[];
  /** Items and races whose resist takes all of the spell's damage (engine randomModifier at 100 or more). */
  resistAll?: (spellId: number) => { worn: readonly string[]; races: readonly string[] };
}

/** What a character has against them. */
export interface HurtGuard {
  worn: ReadonlySet<string>;
  /** Everything it has, the worn items too. */
  carried: ReadonlySet<string>;
  active: ReadonlySet<number>;
  race?: string;
}

/** An instant damage spell's average: its fixed value, else the middle of its roll (`castEffect`). */
const mean = (s: CastSpell, top: number) => (s.abilities.find((a) => a.id === 1)?.value ? top : (s.min + s.max) / 2);

type Spares = { carried: string[]; active: number[] };

/** The ways the room's spell hurts; empty when it can't. */
export function roomHurts(spellId: number, look: HurtLookups): HurtWay[] {
  const spell = spellId ? look.spell?.(spellId) : undefined;
  if (!spell) return [];
  const ways: HurtWay[] = [];
  const low = (names: readonly string[] = []) => names.map((n) => n.toLowerCase());
  // A worn Negate stops the whole room cast, whatever it runs.
  const negated = low(look.negatedBy?.(spellId));
  const note = (cast: CastSpell, max: number, worn: string[], races: string[], by: Spares) => ways.push({
    max, avg: mean(cast, max), what: cast.name,
    ...(worn.length ? { worn } : {}), ...(races.length ? { races } : {}),
    ...(by.carried.length ? { carried: by.carried } : {}), ...(by.active.length ? { active: by.active } : {}),
  });
  const own = castEffect(spell).damage;
  if (own && ROOM_CAST_ACTS.has(spell.target ?? 0)) {
    const all = look.resistAll?.(spellId);
    note(spell, own, [...new Set([...negated, ...low(all?.worn)])], low(all?.races), { carried: [], active: [] });
  }
  const block = (id: number, by: Spares, path: readonly number[]) => {
    if (!id || path.includes(id) || path.length > 4) return; // cap: safety a block that runs itself, or a chain over 5 deep
    for (const part of blockParts(look.textBlock?.(id) as Parameters<typeof blockParts>[0])) {
      for (const line of part.split("\n")) {
        const here: Spares = { carried: [...by.carried], active: [...by.active] };
        for (const token of line.split(":")) {
          const op = opOf(token);
          const arg = (k: number) => atol(token.trim().split(/\s+/)[k + 1] ?? "");
          if (op === "failitem") {
            const item = look.itemName?.(arg(0));
            if (item) here.carried.push(item.toLowerCase());
          } else if (op === "checkspell") {
            // Up: the line goes on. Not up: its block runs and the line ends (engine quests/script.ts checkspell).
            block(arg(1), { ...here, active: [...here.active, arg(0)] }, [...path, id]);
          } else if (op === "random") block(arg(0), here, [...path, id]);
          else if (op === "cast") {
            const cast = look.spell?.(arg(0));
            const damage = cast && castEffect(cast).damage;
            if (cast && damage) note(cast, damage, negated, [], here);
          }
        }
      }
    }
  };
  for (const a of spell.abilities) {
    if (a.id !== 148) continue;
    const none: Spares = { carried: [], active: [] };
    if (a.value) block(a.value, none, []);
    else for (let id = Math.min(spell.min, spell.max); id <= spell.max && id - spell.min < 50; id++) block(id, none, []); // cap: safety as roomHarm
  }
  return ways;
}

/**
 * `LayoutRoom.burns`: the items that spare whoever has one, when the room's spell hurts through a drink check alone (the desert's
 * spells 683 and 684). A drink itself is left out: it wears off during a rest. Undefined when nothing hurts that way.
 */
export function roomBurns(spellId: number, look: CommandLookups): string[] | undefined {
  const ways = roomHurts(spellId, look).filter((w) => w.active);
  return ways.length ? [...new Set(ways.flatMap((w) => w.carried ?? []))] : undefined;
}

/** The hurting rooms as the build writes them (`room-hurts.json`, for the bots' runner only): each room spell once, with its rooms. */
export interface RoomHurtsFile {
  spells: { spell: number; ways: HurtWay[]; rooms: string[] }[];
}

type WithAbilities = { name: string; abilities?: { id: number; value: number }[] };

/** The ability that scales a spell's roll by its attack type, spell types 0-2 only (engine `world/roomCast.ts` randomModifier). */
const RESIST_ABILITY: Readonly<Record<number, number>> = { 0: 3, 1: 5, 2: 65, 3: 66, 5: 147, 6: 21 };

export function buildRoomHurts(world: {
  rooms: readonly { mapNumber: number; roomNumber: number; roomSpell?: number }[];
  spells: readonly { id: number; spellType?: number; typeOfAttack?: number }[];
  items: readonly (WithAbilities & { type?: number; negate?: readonly number[] })[];
  races: readonly WithAbilities[];
}, look: CommandLookups): RoomHurtsFile {
  const kinds = new Map(world.spells.map((s) => [s.id, s]));
  const full: HurtLookups = {
    ...look,
    // Ten (spell, 0) pairs, as the engine's wornImmune reads them; it never looks at the wielded weapon (type 1).
    negatedBy: (id) => world.items.filter((i) => i.type !== 1 && i.negate?.some((n, k) => k % 2 === 0 && n === id && i.negate![k + 1] === 0)).map((i) => i.name),
    resistAll: (id) => {
      const s = kinds.get(id);
      const ability = s?.spellType !== undefined && s.spellType >= 0 && s.spellType <= 2 ? RESIST_ABILITY[s.typeOfAttack ?? -1] : undefined;
      const all = (of: readonly WithAbilities[]) => ability === undefined ? [] : of
        .filter((x) => (x.abilities ?? []).reduce((sum, a) => sum + (a.id === ability ? a.value : 0), 0) >= 100).map((x) => x.name);
      return { worn: all(world.items), races: all(world.races) };
    },
  };
  const rooms = new Map<number, string[]>();
  for (const r of world.rooms) if (r.roomSpell) rooms.set(r.roomSpell, [...(rooms.get(r.roomSpell) ?? []), `${r.mapNumber}:${r.roomNumber}`]);
  return {
    spells: [...rooms].map(([spell, refs]) => ({ spell, ways: roomHurts(spell, full), rooms: refs })).filter((s) => s.ways.length > 0),
  };
}

/** The worst way these hurt this character, or undefined when it is spared from every one. */
export function hurtsMe(ways: readonly HurtWay[], me: HurtGuard): HurtWay | undefined {
  const spared = (w: HurtWay) => !!w.worn?.some((n) => me.worn.has(n)) || !!w.carried?.some((n) => me.carried.has(n))
    || !!w.active?.some((id) => me.active.has(id)) || (!!me.race && !!w.races?.includes(me.race.toLowerCase()));
  return ways.reduce<HurtWay | undefined>((worst, w) => (!spared(w) && (!worst || w.max > worst.max) ? w : worst), undefined);
}

/** The spells whose rooms hurt this character, by id: what a bot's plan is asked with (15 at most, for 1,813 rooms). */
export const hurtingSpells = (file: RoomHurtsFile, me: HurtGuard): number[] => file.spells.filter((s) => hurtsMe(s.ways, me)).map((s) => s.spell);

const sets = new WeakMap<RoomHurtsFile, Map<string, ReadonlySet<string>>>();

/**
 * The rooms of those spells: one set for each group of spells, shared by every bot it hurts, so the same group is the same
 * object (what `Flight` keys its safe rooms on) and a hundred bots don't hold a hundred copies.
 */
export function roomsOfSpells(file: RoomHurtsFile, ids: readonly number[]): ReadonlySet<string> {
  const known = sets.get(file) ?? new Map<string, ReadonlySet<string>>();
  sets.set(file, known);
  const key = ids.join(",");
  const rooms = known.get(key) ?? new Set(file.spells.filter((s) => ids.includes(s.spell)).flatMap((s) => s.rooms));
  known.set(key, rooms);
  return rooms;
}

/**
 * How many rooms a walk enters for each cast it takes. The game casts a room's spell every 6 seconds and bots walk a room in about 1.3.
 */
// cap: safety: measured, 723 rooms walked through by bots (seeds 881-882, s877h) took 2.5 to 3.2 HP a room where a cast takes 11 to 15
export const ROOMS_A_CAST = 4;

/** The HP a walk into these rooms is likely to cost whoever these spells hurt. */
export function crossingHp(file: RoomHurtsFile, spells: readonly number[], entered: readonly string[]): number {
  let hp = 0;
  for (const s of file.spells) {
    if (!spells.includes(s.spell)) continue;
    const rooms = roomsOfSpells(file, [s.spell]);
    hp += entered.filter((r) => rooms.has(r)).length * Math.max(...s.ways.map((w) => w.avg));
  }
  return hp / ROOMS_A_CAST;
}

/** A bot's own hurting rooms for its rests (`TravelState.hurting`); a player's run has none and rests by `RoomNode.harm` and `burns`. */
export interface HurtingRooms {
  /** The rooms that hurt it now: judged on what it wears and carries at the call. */
  rooms(): ReadonlySet<string>;
  /** Those with no other danger: a walk with no way round every danger crosses these before it crosses any other. */
  crossable(): ReadonlySet<string>;
  /** It rests in this one after all: no room that doesn't hurt was in reach. */
  gaveUp(room: string): void;
}
