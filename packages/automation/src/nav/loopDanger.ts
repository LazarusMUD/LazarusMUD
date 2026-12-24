import { type LethalWho, type SpawnTable, leavesAlone } from "./catalog.js";

/** Who the pips are judged for: an evil-reading character counts the guards (`foe`) that attack it, a surely evil one skips the monsters that spare it. */
export type DangerWho = Pick<LethalWho, "evil" | "spared">;
import type { RouteStep } from "./route.js";

/**
 * SYS-platform-beta/nav-band-darkwood-check (owner s532 pick: candidate C, five pips, "Danger level", no sentence under it):
 * how hard a lap's worst monster can hit this character, from the game data alone (owner s531: no test run per loop, "the
 * bots' measure if that fits"). The bots' measure: a monster's hardest single blow (`SpawnTable` monsters' `hit`) against the
 * character's most HP; a bot skips a monster whose blow is over 40% of it (`BOT_HIT_SHARE`). A monster that never attacks
 * first (`calm`) counts for nothing, unless it is a guard (`foe`) and the character's word may be evil; one that spares an evil
 * character (`spare`) counts for nothing when the word says so for sure (`DangerWho`, SYS-platform-beta/guard-warning-evil-gaps). Top rolls only: this ranks laps, it doesn't predict a fight.
 *
 * Crowds (`SYS-platform-beta/nav-loop-danger-room-crowds`, owner s720 pick C): a lair (room type 3) fills to its most at once
 * (`SpawnTable.crowd`, maxRegen), so it counts its top blow and the room's usual blow for each further one (`crowdBlow`); any other room makes a monster only while it holds fewer
 * than the players there (engine world/respawn.ts), so one. The lap reads as the room nine in ten of its spawn rooms are under
 * (`lapBlow`), so one boss or crowded room doesn't set the whole lap. Like-for-like on 18 replayed loop paths at their own
 * suggested level: 4 of 18 reach five pips (the worst room would put 9 there).
 */
export interface LoopDanger {
  /** 1 (easy) to 5 (risky). */
  pips: 1 | 2 | 3 | 4 | 5;
  /** The lap's blow (`lapBlow`: a room's hardest single blow with its crowd, `crowdBlow`), and that share of the character's most HP. */
  hit: number;
  share: number;
}

/** The share of max HP each pip starts at: under 10% one pip, under 20% two, under 30% three, under 40% four; five past the bots' line. */
export const DANGER_STEPS = [0.1, 0.2, 0.3, 0.4] as const;

/** The lap's blow on `steps` (`lapBlow`) against `maxHp`; null with no HP read yet or no monster that fights. */
export function loopDanger(table: SpawnTable | undefined, steps: readonly Pick<RouteStep, "from" | "to">[], maxHp: number, who: DangerWho = {}): LoopDanger | null {
  if (!table || !(maxHp > 0)) return null;
  const hit = lapBlow(table, steps, who);
  if (hit <= 0) return null;
  const share = hit / maxHp;
  const pips = (DANGER_STEPS.findIndex((x) => share < x) + 1 || 5) as LoopDanger["pips"];
  return { pips, hit, share };
}

/**
 * The lap's blow: each spawn room's `crowdBlow`, read at the room nine in ten are under (sorted, index floor(0.9 n), so a lap
 * of fewer than ten spawn rooms reads its worst). 0 with no spawn room.
 */
export function lapBlow(table: SpawnTable, steps: readonly Pick<RouteStep, "from" | "to">[], who: DangerWho = {}): number {
  const vals = [...new Set(steps.flatMap((s) => [s.from, s.to]))].filter((k) => table.sets[table.rooms[k] ?? -1]).map((k) => crowdBlow(table, k, who)).sort((a, b) => a - b);
  return vals.length ? vals[Math.min(vals.length - 1, Math.floor(0.9 * vals.length))] : 0;
}

/**
 * One room's blow with its crowd: its top blow (`roomBlow`) and, for each further monster a lair holds at once
 * (`SpawnTable.crowd`), the room's usual blow (`usualBlow`). Any other room: its top blow alone.
 */
export function crowdBlow(table: SpawnTable, key: string, who: DangerWho = {}): number {
  const fill = Math.max(1, table.crowd?.[key] ?? 1);
  const top = roomBlow(table, key, who);
  return fill > 1 ? top + (fill - 1) * usualBlow(table, key, who) : top;
}

/** A room's usual blow: each monster's hardest single blow (0 for one that leaves the character alone) by its share of the room's spawns (`w`, else even). */
export function usualBlow(table: SpawnTable, key: string, who: DangerWho = {}): number {
  const set = table.sets[table.rooms[key] ?? -1];
  if (!set || set.m.length === 0) return 0;
  return set.m.reduce((sum, i, k) => sum + (blowOf(table, i, who)) * (set.w ? set.w[k] : 1 / set.m.length), 0);
}

/** One room's top blow: the hardest single hit of a monster there that attacks first. */
export function roomBlow(table: SpawnTable, key: string, who: DangerWho = {}): number {
  const set = table.sets[table.rooms[key] ?? -1];
  if (!set) return 0;
  return Math.max(0, ...set.m.map((i) => blowOf(table, i, who)));
}

/** A monster's hardest single blow at this character: 0 when it leaves the character alone (`leavesAlone`: calm, unless a guard and the word may be evil; or it spares a surely evil one). */
function blowOf(table: SpawnTable, i: number, who: DangerWho): number {
  const x = table.monsters[i];
  return leavesAlone(x, who) ? 0 : x.hit ?? 0;
}
