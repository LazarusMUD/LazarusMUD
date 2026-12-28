/**
 * Which rooms a character can get to on foot, worked out from a world's records (SYS-platform-beta/editor-checklist-fails-vanilla).
 * Every exit is judged by the engine's own tests (commands/move.ts `performMove`: `exitPassesMoveGate`, then `checkExitType`'s
 * arms, then `checkRoomEntry`), in the state the boot pass leaves it (world/exitRelock.ts `resetExitAtBoot`). A shut door or a
 * hidden exit passes when the character's own BASH or SEARCH can open it, a typed exit when its words are there to type. Left out: keys,
 * levers (type 0xc) and room scripts. Shared by the World Checklist's hunting loop and the
 * bot playtest's unreachable rooms.
 */
import { roomId } from "@lazarus/game-model";
import { bashChance } from "../commands/doors.js";
import { alignmentExitRefusal, exitPassesMoveGate, restrictedExitBars, roomLevelCapBars } from "../commands/move.js";
import { followClaims } from "../commands/textExits.js";
import { classCreatable } from "../net/creation.js";
import { maxHp } from "../player/formulas.js";
import { ExitType, type Room, type RoomExit } from "../types/index.js";
import { rehideWord } from "../world/exitRelock.js";
import type { RecordsOf } from "./worldChecklist.js";

type Rec = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

/** What the exit tests read of a character. He carries no key and has charged no evil points. */
export interface Walker {
  level: number;
  classId: number;
  raceId: number;
  str: number;
  copper: number;
  /** Unset: a trap's damage is not weighed (the move goes through whatever it does: `trapExitMove`). */
  hp?: number;
}

export const roomKey = (r: Rec): string => roomId(num(r.mapNumber), num(r.roomNumber));

/** The world's rooms by id (`map/room`). */
export const roomsById = (records: RecordsOf): Map<string, Rec> => new Map(records("rooms").map((r) => [roomKey(r), r]));

/** A world's rooms, and the messages a typed exit's words are in. */
export interface WalkWorld {
  byId: ReadonlyMap<string, Rec>;
  messages: ReadonlyMap<number, Rec>;
}

export const walkWorld = (records: RecordsOf): WalkWorld =>
  ({ byId: roomsById(records), messages: new Map(records("messages").map((m) => [num(m.id), m])) });

/**
 * Every character the creation wizard can make, at level 1 with the race's own stats and an empty purse (player/factory.ts
 * `createPlayer`). A world with no race or class yet: one with nothing to his name.
 */
export function newCharacters(records: RecordsOf): Walker[] {
  const classes = records("classes").filter((c) => classCreatable({ id: num(c.id), ...(typeof c.creatable === "boolean" ? { creatable: c.creatable } : {}) }));
  const out = records("races").flatMap((r) => classes.map((c): Walker => {
    const base = (r.baseStats ?? {}) as Rec;
    return { level: 1, classId: num(c.id), raceId: num(r.id), str: num(base.str), copper: 0,
      hp: maxHp(num(base.hea), 1, num(c.hpPerLevel), num(r.hpPerLevel), 0, 0, 0) };
  }));
  return out.length ? out : [{ level: 1, classId: 0, raceId: 0, str: 0, copper: 0 }];
}

/** The exit record as the engine's tests take it, its para1 as the boot pass leaves it (type 6: a found exit is hidden again). */
function exitOf(e: Rec): RoomExit {
  const type = num(e.type), para2 = num(e.para2);
  const para1 = type === ExitType.Hidden ? rehideWord(num(e.para1), para2) ?? num(e.para1) : num(e.para1);
  return { ...e, type, para1, para2, para3: num(e.para3), para4: num(e.para4) } as RoomExit;
}

/** Can this character get through the exit after a fresh start of the game? */
export function passesExit(who: Walker, exit: RoomExit, messages: WalkWorld["messages"]): boolean {
  switch (exit.type) {
    // commands/search.ts: SEARCH finds only a para1 bit-2 exit, with a chance that is never below 3 in 100
    case ExitType.Hidden:
      return gateOpen(exit) || (exit.para1 & 0x02) !== 0;
    // the boot pass bolts every door (`resetExitAtBoot`). BASH opens a 7 / 0xb (commands/doors.ts); a type 2 needs its key or a pick
    case ExitType.WoodBolted:
    case ExitType.IronBolted:
      return bashChance(who.str, exit) > 0;
    case ExitType.Locked:
      return false;
    // checkExitType KeyItem: para1 0 asks for nothing; Toll: para1 gold off the purse
    case ExitType.KeyItem:
      return exit.para1 === 0;
    case ExitType.Toll:
      return exit.para1 * 100 <= who.copper;
    case ExitType.ClassRestricted:
    case ExitType.RaceRestricted:
    case ExitType.LevelRestricted:
      return restrictedExitBars(exit, who) === null;
    case ExitType.AlignmentRestricted:
      return alignmentExitRefusal(0, exit) === null;
    // abilityExitPasses: a new character has no quest ability; a race's or class's own is not looked up
    case ExitType.AbilityGated:
      return false;
    // checkExitType Trap / TrapSpell: states 0, 1, 3 and 4 carry the mover over; the damage is up to para1 (`trapExitMove`)
    case ExitType.Trap:
    case ExitType.TrapSpell:
      return [0, 1, 3, 4].includes(exit.para2) && (exit.type === ExitType.TrapSpell || who.hp === undefined || exit.para1 < who.hp);
    // commands/textExits.ts `tryTextExit`: the para1 message's three lines are the words; typing one moves anyone
    case ExitType.CompanionPortal: {
      const m = messages.get(exit.para1);
      return !!m && [m.line1, m.line2, m.line3].some((l) => typeof l === "string" && l !== "" && !followClaims(l));
    }
    // the rest: the command gate, and no test after it. A message guard (0x10) opens on its own timer (exitRelock.ts `toggleExit`);
    // 0x13 and the other types with no arm in `checkExitType` are an ordinary move
    default:
      return gateOpen(exit);
  }
}

/** `exitPassesMoveGate` on a room nobody has touched (no door record: the exit's own words). */
const gateOpen = (exit: RoomExit): boolean => exitPassesMoveGate({ doorStates: new Map() } as unknown as Room, exit);

/** The rooms `r`'s exits lead to that every one of `who` can enter. */
export function exitTargets({ byId, messages }: WalkWorld, r: Rec, who: readonly Walker[]): string[] {
  const out: string[] = [];
  for (const e of (r.exits as Rec[] | undefined) ?? []) {
    const d = e.destination as { map?: unknown; x?: unknown } | undefined;
    if (typeof d?.map !== "number" || typeof d.x !== "number" || d.x <= 0) continue;
    const to = roomId(d.map, d.x);
    const room = byId.get(to);
    if (!room) continue;
    if (num(e.type) === ExitType.Open && num(room.roomType) !== 2) { out.push(to); continue; } // nothing to test
    const exit = exitOf(e), dest = { roomType: num(room.roomType), maxIndex: num(room.maxIndex) };
    if (who.every((w) => passesExit(w, exit, messages) && !roomLevelCapBars(dest, w.level))) out.push(to);
  }
  return out;
}

/** Every room (`map/room`) that every one of `who` can get to from `from`, itself included, the nearest first. */
export function reachFrom(world: WalkWorld, from: string, who: readonly Walker[]): Set<string> {
  const reach = new Set<string>(world.byId.has(from) ? [from] : []);
  for (const id of reach) for (const t of exitTargets(world, world.byId.get(id)!, who)) reach.add(t); // a Set walk sees what is added
  return reach;
}
