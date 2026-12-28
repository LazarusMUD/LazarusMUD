/**
 * SYS-platform-beta/bots-monster-round-damage-bound: the heavy round, the damage one monster goes over in 1 round of 20 against this
 * character's own armour. For bots only: a bot starts a fight over `HEAVY_START` heavy rounds of the room and leaves it at
 * `HEAVY_LEAVE`. It reads what a player can: the names in the room, the monsters' records, its own HP and armour. Never
 * a monster's HP or energy, an unseen room or a coming roll. Design: mmud/docs/ideas/bots-human-play-design.md §11.
 */
import { knockOutChance, type LethalWho, type RoundDeals, type SpawnTable, topRoundAgainst } from "./catalog.js";
import { listedRooms } from "./listedRooms.js";
import { lairName } from "./keyDetour.js";

// cap: policy, starting value s877 (1 round in 20); lower it if bots still die inside fights they started over the mark
export const HEAVY_ODDS = 0.05;
// cap: policy, starting value s877 (heavy rounds of HP to start a fight on); 3 if bots die in the round after the start, 1 if experience an hour falls over 10%
export const HEAVY_START = 2;
// cap: policy, starting value s877 (heavy rounds of HP to leave a fight at); 2 if bots still die inside fights
export const HEAVY_LEAVE = 1;

/** What of the character the sum reads. */
export type HeavyWho = Omit<LethalWho, "maxHp" | "deathHp">;

/** The most damage this round reaches with at least `HEAVY_ODDS`; undefined when the record gives no odds. */
export function heavyRound(x: RoundDeals, who: HeavyWho): number | undefined {
  if (!x.o) return undefined;
  // `knockOutChance` = the chance a round deals `maxHp` or more, and falls as `maxHp` grows: the last HP still at the odds.
  let lo = 0, hi = topRoundAgainst(x, who);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (knockOutChance(x, { ...who, maxHp: mid }) >= HEAVY_ODDS) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The records by name, one list a table: every bot of a worker reads the same. */
const names = new WeakMap<object, Map<string, RoundDeals[]>>();
function namesOf(table: Pick<SpawnTable, "monsters">): ReadonlyMap<string, RoundDeals[]> {
  const known = names.get(table);
  if (known) return known;
  const out = new Map<string, RoundDeals[]>();
  for (const m of table.monsters) {
    const name = m.name.toLowerCase();
    const had = out.get(name) ?? out.set(name, []).get(name)!;
    if (m.deals) had.push(m.deals);
  }
  names.set(table, out);
  return out;
}

/** Heavy rounds by the name a room shows, each worked out once per monster and armour. */
export class HeavyRounds {
  private readonly byName: ReadonlyMap<string, RoundDeals[]>;
  private armour = "";
  private known = new Map<string, number | undefined>();

  constructor(table: Pick<SpawnTable, "monsters">) {
    this.byName = namesOf(table);
  }

  /** `learned`: the hardest hit seen from a monster shown so, for one whose record gives nothing. */
  of(shown: string, who: HeavyWho, learned: (shown: string) => number | undefined): number {
    const armour = JSON.stringify(who);
    if (armour !== this.armour) {
      this.armour = armour;
      this.known = new Map();
    }
    const name = shown.toLowerCase();
    if (!this.known.has(name)) {
      // Two records of one name: the harder one, for the room doesn't say which it is.
      const all = (this.byName.get(lairName(name, this.byName)) ?? []).flatMap((d) => heavyRound(d, who) ?? []);
      this.known.set(name, all.length ? Math.max(...all) : undefined);
    }
    return this.known.get(name) ?? learned(name) ?? 0;
  }

  /** The heavy rounds of everything in the room, added. */
  room(shown: readonly string[], who: HeavyWho, learned: (shown: string) => number | undefined): number {
    return shown.reduce((sum, m) => sum + this.of(m, who, learned), 0);
  }
}

/** Monsters that attack on sight and that even full HP is not over `rounds` heavy rounds of, as indexes into the table. */
export function tooHeavy(table: Pick<SpawnTable, "monsters">, who: HeavyWho, maxHp: number, rounds: number): number[] {
  if (!(maxHp > 0) || !(rounds > 0)) return [];
  const need = Math.ceil(maxHp / rounds);
  return table.monsters.flatMap((m, i) =>
    !m.calm && m.deals && topRoundAgainst(m.deals, who) >= need && knockOutChance(m.deals, { ...who, maxHp: need }) >= HEAVY_ODDS ? [i] : []);
}

/** The rooms that make or list one of these monsters (as `hardRooms` reads them). */
export function roomsOfMonsters(table: SpawnTable, monsters: readonly number[]): Set<string> {
  const them = new Set(monsters);
  const out = new Set<string>();
  if (them.size) for (const [key, si] of listedRooms(table)) if (table.sets[si]!.m.some((i) => them.has(i))) out.add(key);
  return out;
}

/** Why a bot doesn't start this fight, or null: its HP is not over the start mark. */
export function heavySkip(v: { hp: number; heavyRound?: number }, start: number): string | null {
  return start > 0 && (v.heavyRound ?? 0) > 0 && v.hp <= start * v.heavyRound! ? "skipped: they hit too hard for the HP left" : null;
}
