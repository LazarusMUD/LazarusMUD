/**
 * Which rooms a monster can be in, from the world's data (SYS-platform-beta/warning-capped-rooms): where the game makes it, where
 * it can walk from there, and where another monster that can be there brings it. Read by the round warning (catalog `roundRisk`), to
 * leave out a monster its room lists but can never hold, and by the loop list, to drop a loop no room of which makes one. Every rule errs towards "it can be here".
 */
import { atol, opOf } from "@lazarus/engine/src/shared/scriptText.js";
import { CHARM_NEVER } from "./loops.js";
import type { LoopData, SpawnIndex, SpawnMonster, SpawnRoom, SpawnSpell } from "./loops.js";

/** Room types the game makes a room's own monsters in: normal, shop (at the boot), arena, lair (engine `world/respawn.ts`, `world/bootFill.ts`). */
const MAKING_TYPES: ReadonlySet<number> = new Set([0, 1, 2, 3]);
/** Monster groups let into rooms of another group, each by its own rule (engine `world/roomAttributes.ts` `mayEnterMismatchedRoom`). */
const PATROL = 5;
const ANGEL = 37;
const QUEST = 38;
const PATROLLABLE = 2;
/** Set while the room's own monster lives, so the data's copy says nothing. */
const SPECIFIC_ALIVE = 8;
const NO_WANDERER_TYPE = 5;
const PATROL_FORBIDDEN_EXIT = 0x13;
/** Exit types no monster passes: companion, key item, toll, hidden, add-on gated, blocked (engine `world/moveMonster.ts`). */
const REFUSED_EXITS: ReadonlySet<number> = new Set([1, 3, 4, 6, 8, 12]);
/** A monster's Type, and its ability, that never moves (engine `world/wander.ts` `moveRefused`, `world/moveMonster.ts`). */
const NEVER_MOVES = 3;
const ABILITY_NO_MOVE = 0x4a;
const ABILITY_SUMMON = 12;
/** Abilities that hand on another spell: link to spell, one time cast, cast on ending, give spell. */
const GIVE_SPELL = 160;
const SPELL_LINKS: ReadonlySet<number> = new Set([42, 43, 151, GIVE_SPELL]);

const keyOf = (r: SpawnRoom) => `${r.mapNumber}:${r.roomNumber}`;

/**
 * Whether `r` makes monsters from its group range or its Spawn Monster (engine `world/generate.ts`): not with no room for one
 * (`maxRegen` 0), not in a room type no pass fills, and not under a control room whose area may hold none (`areaMax` 0). The
 * room's own permNpc passes all three. A control room that doesn't exist caps nothing.
 */
export function makesSpawns(r: SpawnRoom, roomAt: (key: string) => SpawnRoom | undefined): boolean {
  if (r.maxRegen !== undefined && r.maxRegen <= 0) return false;
  if (!MAKING_TYPES.has(r.roomType ?? 0)) return false;
  const control = r.controlRoom ? roomAt(`${r.mapNumber}:${r.controlRoom}`) : undefined;
  return control?.areaMax === undefined || control.areaMax > 0;
}

/**
 * `(key)`: whether the game ever makes a monster in the room itself: its permNpc or spawn list, its range or Spawn Monster when
 * `makesSpawns`, a room spell that summons, or a script line that summons there. Walkers-in don't count.
 */
export function makesMonsters(data: LoopData, index: SpawnIndex): (key: string) => boolean {
  const rooms = new Map(data.rooms.map((r) => [keyOf(r), r]));
  const monsters = new Set(data.monsters.map((x) => x.id));
  const spawned = new Map(data.spawns.map((s) => [s.id, s.monsterTemplateId]));
  const summons = new Set((data.spells ?? []).filter((s) => s.abilities.some((a) => a.id === ABILITY_SUMMON)).map((s) => s.id));
  const called = new Set([...(data.scripted?.monsters.values() ?? [])].flatMap((at) => [...(at ?? [])]));
  return (key) => {
    const r = rooms.get(key);
    if (!r) return false;
    if (r.permNpc && monsters.has(r.permNpc)) return true;
    if (r.spawnMonsters.some((s) => monsters.has(spawned.get(s) ?? -1))) return true;
    if (called.has(key) || (r.roomSpell !== undefined && summons.has(r.roomSpell))) return true;
    return makesSpawns(r, (k) => rooms.get(k)) && index.at(key).length > 0;
  };
}

/**
 * The room's own monster (permNpc) when the game makes it again when someone next enters or looks in, with no wait
 * after its death and past the room's cap: engine `world/generate.ts` `onUserAllowedInRoom`
 * `user_allowed_in_room` over `check_kill_monster`. Not one held to one with hours to wait
 * (`world/respawn.ts` `uniqueRespawnRefused`: 304 of the 1.11p data's 375 with experience, the bosses), nor one with no
 * charm level: the guild's 1-experience resident is remade too, and is nobody's prey.
 */
export function ownRemade(r: Pick<SpawnRoom, "permNpc">, byId: ReadonlyMap<number, SpawnMonster>): SpawnMonster | undefined {
  const own = r.permNpc ? byId.get(r.permNpc) : undefined;
  if (!own || !own.experience || own.charmLvl <= 0 || own.charmLvl >= CHARM_NEVER) return undefined;
  return own.gameLimit === 1 && (own.regenTime ?? 0) > 0 ? undefined : own;
}

/** The monsters a spell's Summon brings: the ability's value, or any number of its roll when that is 0. */
function summonedBy(s: SpawnSpell): (id: number) => boolean {
  const named = new Set(s.abilities.filter((a) => a.id === ABILITY_SUMMON).map((a) => a.value));
  // A roll that grows with the caster's level has no top here.
  const top = s.maxIncrease ? Infinity : s.max;
  return (id) => named.has(id) || (named.has(0) && id >= (s.min ?? 0) && id <= top);
}

/** Every spell a monster casts: between rounds, from a slot, on a hit, as it is made, as it dies. */
function castsOf(x: SpawnMonster): number[] {
  const slots = (x.actionTypes ?? []).flatMap((t, i) => (t === 2 ? [x.accuracy?.[i] ?? 0] : []));
  return [...(x.spells ?? []), ...slots, ...(x.attackHitSpell ?? []), x.createSpellNumber ?? 0, x.deathSpellNumber ?? 0];
}

/**
 * The summoning spells something other than a monster's own slots can cast, so no data says where: an item, another spell, a
 * room, a script. With the monsters scripts bring (`scriptBrought`), the ones that can turn up anywhere.
 */
function looseSpells(data: LoopData, summoning: ReadonlyMap<number, unknown>): Set<number> {
  const out = new Set<number>(data.scripted?.spells);
  const links = (abilities: readonly { id: number; value?: number }[] | undefined) => {
    for (const a of abilities ?? []) if (SPELL_LINKS.has(a.id) && a.value) out.add(a.value);
  };
  for (const i of data.items ?? []) links(i.abilities);
  for (const s of data.spells ?? []) links(s.abilities);
  for (const x of data.monsters) links(x.abilities);
  for (const r of data.rooms) if (r.roomSpell) out.add(r.roomSpell);
  for (const id of [...out]) if (!summoning.has(id)) out.delete(id);
  return out;
}

/**
 * What the text blocks bring (engine `quests/script.ts`, read as it reads them): the monsters they `summon`, and the spells they
 * cast or teach. A summon lands in the typist's room: the one an earlier `teleport` of its line moved them to, else any (null).
 */
export function scriptBrought(texts: Iterable<string>): NonNullable<LoopData["scripted"]> {
  const monsters = new Map<number, Set<string> | null>(), spells = new Set<number>();
  for (const text of texts) for (const line of text.split("\n")) {
    let at: string | null = null;
    for (const token of line.split(":")) {
      const words = token.trim().split(/\s+/);
      const arg = (k: number) => atol(words[k + 1] ?? "");
      switch (opOf(token)) {
        case "teleport":
          // `teleport_<area>` draws its room; a 0 moves nobody, so the place is still whatever it was.
          if (words[0]!.toLowerCase() !== "teleport") at = null;
          else if (arg(0) && arg(1)) at = `${arg(1)}:${arg(0)}`;
          break;
        case "summon":
          if (at === null) monsters.set(arg(0), null);
          else if (!monsters.has(arg(0))) monsters.set(arg(0), new Set([at]));
          else monsters.get(arg(0))?.add(at);
          break;
        case "cast": case "learnspell": spells.add(arg(0)); break;
        case "giveability": if (arg(0) === GIVE_SPELL) spells.add(arg(1)); break;
      }
    }
  }
  return { monsters, spells };
}

/** `canBe(key, x)`: whether monster `x` can ever be in the room. */
export function monsterReach(data: LoopData, index: SpawnIndex): { canBe(key: string, x: SpawnMonster): boolean } {
  const rooms = new Map(data.rooms.map((r) => [keyOf(r), r]));
  const mapped = data.rooms.every((r) => r.exits);
  const spawned = new Map(data.spawns.map((s) => [s.id, s.monsterTemplateId]));
  const byId = new Map(data.monsters.map((x) => [x.id, x]));

  // Where each monster is made.
  const made = new Map<number, string[]>();
  for (const r of data.rooms) {
    const key = keyOf(r);
    const ids = new Set<number>(r.spawnMonsters.map((s) => spawned.get(s) ?? -1));
    if (r.permNpc) ids.add(r.permNpc);
    if (makesSpawns(r, (k) => rooms.get(k))) {
      if (r.byNumber) ids.add(r.byNumber);
      else for (const x of index.at(key)) ids.add(x.id);
    }
    for (const id of ids) {
      const at = made.get(id);
      if (at) at.push(key);
      else made.set(id, [key]);
    }
  }

  // Who brings whom.
  const summoning = new Map((data.spells ?? []).filter((s) => s.abilities.some((a) => a.id === ABILITY_SUMMON)).map((s) => [s.id, summonedBy(s)]));
  const bringers = new Map<number, number[]>();
  const loose = new Set<number>();
  for (const [id, where] of data.scripted?.monsters ?? []) {
    if (where === null || [...where].some((key) => !rooms.has(key))) loose.add(id);
    else made.set(id, [...(made.get(id) ?? []), ...where]);
  }
  const brings = (spell: number) => {
    const is = summoning.get(spell);
    return is ? data.monsters.filter((x) => is(x.id)).map((x) => x.id) : [];
  };
  for (const id of looseSpells(data, summoning)) for (const x of brings(id)) loose.add(x);
  for (const by of data.monsters) for (const spell of new Set(castsOf(by))) for (const id of brings(spell)) {
    const had = bringers.get(id);
    if (had) had.push(by.id);
    else bringers.set(id, [by.id]);
  }

  const enters = (x: SpawnMonster, to: SpawnRoom, exitType: number): boolean => {
    if (REFUSED_EXITS.has(exitType)) return false;
    if (to.monsterType === x.group || x.group === QUEST) return true;
    const flags = (to.attributes ?? 0) & ~SPECIFIC_ALIVE;
    if (x.group === ANGEL) return flags === 0 && to.roomType !== NO_WANDERER_TYPE;
    return x.group === PATROL && (flags & PATROLLABLE) !== 0 && exitType !== PATROL_FORBIDDEN_EXIT;
  };
  const stays = (x: SpawnMonster) => x.monsterType === NEVER_MOVES || !!x.abilities?.some((a) => a.id === ABILITY_NO_MOVE);

  /** The rooms `x` can be in; null: it can't be settled. */
  const places = (x: SpawnMonster): ReadonlySet<string> | null => {
    const at = new Map<number, Set<string>>([[x.id, new Set()]]);
    for (const id of at.keys()) {
      if (loose.has(id) || !mapped || byId.get(id)?.monsterType === undefined) return null;
      for (const by of bringers.get(id) ?? []) if (!at.has(by)) at.set(by, new Set());
    }
    const brought = new Map<number, number[]>();
    for (const id of at.keys()) for (const by of bringers.get(id) ?? []) brought.set(by, [...(brought.get(by) ?? []), id]);
    const todo: [number, string][] = [];
    const add = (id: number, key: string) => {
      if (at.get(id)!.has(key)) return;
      at.get(id)!.add(key);
      todo.push([id, key]);
    };
    for (const id of at.keys()) for (const key of made.get(id) ?? []) add(id, key);
    for (let next = todo.pop(); next; next = todo.pop()) {
      const [id, key] = next;
      for (const z of brought.get(id) ?? []) add(z, key);
      const y = byId.get(id)!;
      if (stays(y)) continue;
      for (const e of rooms.get(key)!.exits!) {
        const to = `${e.destination.map}:${e.destination.x}`;
        const room = rooms.get(to);
        if (room && enters(y, room, e.type ?? 0)) add(id, to);
      }
    }
    return at.get(x.id)!;
  };
  const known = new Map<number, ReadonlySet<string> | null>();
  return {
    canBe(key, x) {
      if (!known.has(x.id)) known.set(x.id, places(x));
      const at = known.get(x.id)!;
      return at === null || at.has(key);
    },
  };
}
