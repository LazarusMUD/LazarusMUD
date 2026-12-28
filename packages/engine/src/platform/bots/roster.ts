/**
 * SYS-platform-beta/bots-accounts (ADR-0031 decisions 1, 5, 8, 10; D-035): the bot roster. `fill` keeps BOTLIMIT active bots
 * while the console's BOTS option is on. Each bot is an account the engine makes directly (no invite, e-mail, Turnstile or
 * per-IP gate sees it: they guard the sign-up form, which a bot never uses) and one character, made through the wizard's
 * own `createCharacter`, so its name, stats and CP follow the same rules as a player's.
 *
 * Off, `fill` does nothing. Lowering BOTLIMIT deletes no bot: the roster only stops replacing until it is under the limit.
 * A bot whose character is gone (out of lives, world/playerDeath.ts; or a sysop's wipe) is retired for good, and the next
 * fill makes a fresh level-1 bot with a new name in its slot. Sessions, the label, schedules and the planner are later
 * rows (ADR-0031 §Rows: bots-session-path, bots-label, bots-schedule).
 */
import type { BotAttackedResponse, PlayerDatabase } from "../../data/database.js";
import { sysopOptions } from "../../data/sysopOptions.js";
import { eyeColors, hairColors, hairLengths } from "../../player/appearance.js";
import { cpCostForStat } from "../../player/leveling.js";
import type { CreationFlow } from "../../net/creation.js";
import type { CreationSubmitMessage } from "@lazarus/protocol/messages";
import type { ClassTemplate, GameData, RaceTemplate } from "../../types/templates.js";
import type { PrimaryStats } from "../../types/common.js";
import type { Rng } from "../../util/rng.js";
import { log } from "@lazarus/protocol/log";
import { generateBotName } from "./names.js";

/**
 * The classes bots play (bots.md decision 10: "the melee classes plus priest and mage", what the planner plays best), read
 * from the class data, not from names: every class with no magic (castingType 0: Warrior, Witchunter, Ninja, Thief in the
 * shipped data), and in each of the two spell schools the planner casts from, mage (castingType 1) and priest (2), the class
 * that is most a caster (highest spellMultiplier, then lowest combatMultiplier: Mage and Priest). Hybrids (Paladin, Gypsy,
 * Bard, Ranger, Mystic, ...) are left out.
 */
export function botClasses(gameData: GameData): ClassTemplate[] {
  const all = [...gameData.classes.values()].sort((a, b) => a.id - b.id);
  const casterOf = (school: number): ClassTemplate | undefined =>
    all.filter((c) => c.castingType === school)
      .sort((a, b) => b.spellMultiplier - a.spellMultiplier || a.combatMultiplier - b.combatMultiplier || a.id - b.id)[0];
  const picked = [...all.filter((c) => c.castingType === 0), casterOf(1), casterOf(2)].filter((c): c is ClassTemplate => !!c);
  return picked.sort((a, b) => a.id - b.id);
}

type StatKey = keyof PrimaryStats;
const STAT_KEYS: readonly StatKey[] = ["str", "int", "wil", "agi", "hea", "chr"];

/**
 * Each role's spend order: one point at a time round this list, so the first stat rises about three times as fast as a
 * stat listed once. A fighter wants Strength, then Health and Agility; a mage Intellect; a priest Willpower.
 */
const SPEND_ORDER: Record<"melee" | "mage" | "priest", readonly StatKey[]> = {
  melee: ["str", "hea", "agi", "str", "hea", "str", "agi"],
  mage: ["int", "hea", "agi", "int", "wil", "int"],
  priest: ["wil", "hea", "int", "wil", "agi", "wil"],
};

const roleOf = (cls: ClassTemplate): "melee" | "mage" | "priest" =>
  cls.castingType === 1 ? "mage" : cls.castingType === 2 ? "priest" : "melee";

/**
 * Spend the race's creation points as the wizard allows (each stat from its race base to its race max, the total cost by
 * `cpCostForStat` within `statPointPool`): round the role's order first, then any stat, until no point fits. What is left
 * stays banked, as for a player who leaves points unspent.
 */
export function spendBotStats(race: RaceTemplate, cls: ClassTemplate): PrimaryStats {
  const stats: PrimaryStats = { ...race.baseStats };
  let left = race.statPointPool;
  const raise = (k: StatKey): boolean => {
    if (stats[k] >= race.maxStats[k]) return false;
    const step = cpCostForStat(race.baseStats[k], stats[k] + 1) - cpCostForStat(race.baseStats[k], stats[k]);
    if (step > left) return false;
    stats[k]++;
    left -= step;
    return true;
  };
  for (const order of [SPEND_ORDER[roleOf(cls)], STAT_KEYS]) {
    for (let moved = true; moved;) {
      moved = false;
      for (const k of order) moved = raise(k) || moved;
    }
  }
  return stats;
}

/**
 * Home time zones a bot draws (ADR-0031 d7: bots-schedule shapes its sessions by it). Weighted to the Americas and Europe,
 * where the beta's players are; bots-schedule may revise the list.
 */
export const BOT_TIME_ZONES = [
  "America/New_York", "America/New_York", "America/Chicago", "America/Chicago", "America/Denver", "America/Los_Angeles",
  "America/Los_Angeles", "America/Toronto", "Europe/London", "Europe/Berlin", "Europe/Stockholm", "Australia/Sydney",
] as const;

/**
 * ADR-0031 d10: fight back and leave when hurt 54%, leave at once 23%, hang up 13%, fight to the death 10% (owner s494:
 * rare; the first three keep their 60/25/15 shares of the rest). Drawn once, when the bot is made.
 */
export function drawAttackedResponse(rng: Rng): BotAttackedResponse {
  const r = rng.roll(1, 100);
  return r <= 54 ? "fight" : r <= 77 ? "leave" : r <= 90 ? "hangup" : "death";
}

export interface BotRosterDeps {
  db: PlayerDatabase;
  gameData: GameData;
  rng: Rng;
  /** The game clock (ms): a pending sign-up's held name counts as taken until it expires. */
  now: () => number;
  creation: Pick<CreationFlow, "createCharacter" | "givenNameTaken" | "classOpen">;
  /** BOTS and BOTLIMIT; the console's live options unless a test passes its own. */
  options?: () => { BOTS: boolean; BOTLIMIT: number };
}

export interface BotFillResult {
  /** Bots retired this pass because their character was gone. */
  retired: number;
  /** The new bots' character names. */
  created: string[];
  /** Why the pass stopped short of the limit, when it did. */
  error?: string;
}

export class BotRoster {
  constructor(private deps: BotRosterDeps) {}

  /** Top the active roster up to BOTLIMIT while BOTS is on. Never deletes a bot (see the module note). */
  fill(): BotFillResult {
    const { BOTS, BOTLIMIT } = (this.deps.options ?? (() => sysopOptions))();
    if (!BOTS) return { retired: 0, created: [] };
    const db = this.deps.db;
    const retired = db.bots.retireOrphanBots();
    const created: string[] = [];
    for (let n = db.bots.countActiveBots(); n < BOTLIMIT; n++) {
      const made = this.makeBot();
      if (!made.ok) {
        log("warn", "bot_create_failed", { error: made.error });
        return { retired, created, error: made.error };
      }
      created.push(made.name);
    }
    return { retired, created };
  }

  /** One bot: its class (the least played of `botClasses`), a race, a name, its draws, then the account and character. */
  private makeBot(): { ok: true; name: string } | { ok: false; error: string } {
    const { db, gameData, rng, creation } = this.deps;
    const classes = botClasses(gameData).filter((c) => creation.classOpen(c.id));
    const races = [...gameData.races.values()].sort((a, b) => a.id - b.id);
    if (classes.length === 0 || races.length === 0) return { ok: false, error: "no race or class to play" };
    const playing = new Map<number, number>();
    for (const b of db.bots.listActiveBots()) if (b.class_id !== null) playing.set(b.class_id, (playing.get(b.class_id) ?? 0) + 1);
    const fewest = Math.min(...classes.map((c) => playing.get(c.id) ?? 0));
    const open = classes.filter((c) => (playing.get(c.id) ?? 0) === fewest);
    const cls = open[rng.roll(0, open.length - 1)];
    const race = races[rng.roll(0, races.length - 1)];

    const now = this.deps.now();
    const taken = (given: string): boolean =>
      !!db.findAccount(given) || db.emailCodes.nameHeldBySignup(given, now) || creation.givenNameTaken(given);
    const name = generateBotName(rng, taken);
    if (!name) return { ok: false, error: "no free name" };
    const tz = BOT_TIME_ZONES[rng.roll(0, BOT_TIME_ZONES.length - 1)];
    const attacked = drawAttackedResponse(rng);
    const account = db.bots.createBotAccount(name.given, tz, attacked);
    if (!account) return { ok: false, error: `account name ${name.given} taken` };

    const msg: CreationSubmitMessage = {
      type: "creationSubmit",
      raceId: race.id,
      classId: cls.id,
      lawful: false,
      givenName: name.given,
      familyName: name.family,
      gender: rng.roll(0, 1),
      stats: spendBotStats(race, cls),
      hairLength: hairLengths(gameData)[rng.roll(0, hairLengths(gameData).length - 1)],
      hairColor: hairColors(gameData)[rng.roll(0, hairColors(gameData).length - 1)],
      eyeColor: eyeColors(gameData)[rng.roll(0, eyeColors(gameData).length - 1)],
    };
    const made = creation.createCharacter(msg, account.id, db.ensureSlot(account.id, 1));
    if (!made.ok) {
      db.deleteAccountCompletely(account.id); // nothing half-made stays behind
      return { ok: false, error: made.error };
    }
    log("info", "bot_created", {
      account: account.account_name, name: made.player.name, race: race.name, class: cls.name, tz, attacked,
    });
    return { ok: true, name: made.player.name };
  }
}
