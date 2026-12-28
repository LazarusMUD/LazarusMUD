import { surelyEvil, type EvilBand } from "./alignment.js";
import { leavesAlone, type SpawnTable } from "./catalog.js";
import type { Traveller } from "./route.js";
import type { MonsterRule } from "./travel/types.js";

/**
 * Whether a run fights a monster (`SYS-platform-beta/loop-worth-counts-calm`): one the game marks hostile, unless the player's
 * rule leaves it be (Ignore, Avoid, Leave), or one ruled Attack. The one test for the runner (`Fight.fightFoes`) and a loop's
 * worth (`lapEarns`).
 */
export const runFights = (hostile: boolean, rule: MonsterRule | undefined): boolean => rule === "attack" || (hostile && rule === undefined);

/** Whether a run fights monster `i` of the spawn table. */
export type LapFoes = (i: number) => boolean;

/** Who walks the lap: the bands its reputation word allows (`whoEvilBands`; null or absent: not known) and its monster rules, by lower-cased name. */
export interface LapWalker {
  evilBands?: readonly EvilBand[] | null;
  rules?: Readonly<Record<string, MonsterRule>>;
}

/** The evil points a traveller surely or possibly has: the exact figure when known, else its word's bands. */
export const bandsOf = (who: Pick<Traveller, "evil" | "evilBands">): readonly EvilBand[] | null => (who.evil !== undefined ? [[who.evil, who.evil]] : who.evilBands ?? null);

/**
 * The monsters of `table` a run of this character fights: the ones that don't leave it alone (`leavesAlone`: the game's hostile
 * mark turns on 40 evil points), by the player's rules. Unknown is judged by what the answer is for (main s884): a danger counts
 * what may attack (`mayBeEvil`), a worth only what surely will, so a guard counts only for a word that says 40 or more. The
 * lawful word leaves it open and is left alone: it can hide 30 and up by its bands, but a lawful character starts at -51, is refused
 * every evil act (engine combat/evilPoints.ts, commands/rob.ts) and gains points by quest text only.
 */
export function lapFoes(table: SpawnTable, { evilBands = null, rules = {} }: LapWalker = {}): LapFoes {
  const who = surelyEvil(evilBands) ? { evil: true as const, spared: true as const } : {};
  return (i) => {
    const x = table.monsters[i];
    return !x || runFights(!leavesAlone(x, who), rules[x.name.toLowerCase()]);
  };
}
