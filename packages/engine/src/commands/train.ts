import { C } from "./colors.js";
import { tournamentOn } from "../data/sysopOptions.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import {
  xpNeededSplit,
  statPointsForLevel,
  rollHpGain,
  addHpGain,
  trainingCost,
} from "../player/leveling.js";
import { calculateSecondaryStats, userAbilityMap } from "../player/stats.js";
import { hasAbility } from "../player/abilities.js";
import { givenName } from "../player/names.js";
import { hearsEntrances } from "../player/prefs.js";
import { deductCopperTaken, formatCoinsTaken } from "./currency.js";
import { defaultRng, type Rng } from "../util/rng.js";
import type { Player } from "../types/player.js";
import type { ClassTemplate, GameData, RaceTemplate, ShopTemplate } from "../types/templates.js";
import { updateKaiPowers } from "../player/kaiPowers.js";
import { CastingType } from "../types/common.js";
import { shopSays } from "./shopSays.js";
import { LINE_CLEAR } from "./colors.js";
import { refreshTitle } from "../player/titles.js";
import { xpLexKey, xpPair } from "../player/xpPair.js";
import { metrics } from "@lazarus/protocol/metrics";
import { dll, dllLine } from "../originals/text.js";
import { s16 } from "../util/int16.js";

/** DLL : lives granted per trained level (shipped 5; nothing writes it). */
const TRAIN_LIVES_GRANT = 5;

/** Abilities 0x2c-0x31 (Intel/Wisdom/Strength/Health/Agility/Charm boosts) bar `train stats`. */
export const ALTERED_STAT_ABILITIES: readonly number[] = [0x2c, 0x2d, 0x2e, 0x2f, 0x30, 0x31];

/** A 16-bit DLL word read as a signed int (the `(int)` casts of the decompile). */

/**
 * `_TRAIN_LEVEL` on player[0x699] (LIVES): a 16-bit add of
 * then `if (9 < (int)lives) lives = 9` (SIGNED compare), then the additional-lives line iff the word moved, printing the 16-bit difference. Truth-table-proven
 * over every lives word the sweep drives (0..10, 20, 32767, 32768, 65532, 65535), SYS-xp-leveling/
 * train-lives; only 0..9 is reachable in play (the cap), the wrap rows are DLL facts we mirror.
 */
export function trainLivesStep(lives: number): { lives: number; delta: number } {
  let next = s16(lives + TRAIN_LIVES_GRANT);
  if (next > 9) next = 9;
  return { lives: next, delta: s16(next - lives) };
}

/**
 * `train_level` once the room and shop are known to be a training hall: the class gate, the Kai catch-up, the level
 * window, the experience and the fee. `train` and `buy t[raining]` (`buy_item`) both end here.
 */
export function trainLevel(ctx: CommandContext, shop: ShopTemplate): void {
  const p = ctx.player;
  const targetLevel = p.level + 1;

  if (shop.classLimit > 0 && shop.classLimit !== p.classId) {
    ctx.send(`${C.white}${dllLine("1118:1f1b")}`); // (live n4b-train-wrongclass: 37;40)
    return;
  }

  // `train_level` brings a Kai class's powers up to date HERE: after the shop and class gates, BEFORE the level range
  // experience and money gates, so every later refusal still follows the lines it printed. Each name is its own `_TELL_USER`.
  // SYS-spells/kai-learn-on-train.
  const kaiClass = ctx.gameData.classes.get(p.classId)?.castingType === CastingType.Kai;
  let kaiSent = false;
  if (kaiClass) {
    for (const text of updateKaiPowers(p, ctx.gameData)) {
      ctx.send(text);
      kaiSent = true;
    }
  }
  // The lines after a Kai line carry the cyan the last name left on (no colour code of their own); otherwise the engine's explicit white.
  const lead = kaiSent ? "" : C.white;

  if (targetLevel < shop.minLevel || targetLevel > shop.maxLevel) {
    ctx.send(
      lead + // live 37;40 (n4c-train-level-low/-high)
      (targetLevel < shop.minLevel
        ? dllLine("1118:1f49")
        : dllLine("1118:1f90")),
    );
    return;
  }

  const race = ctx.gameData.races.get(p.raceId);
  const cls = ctx.gameData.classes.get(p.classId);
  if (!race || !cls) {
    ctx.send("Error: missing race or class data.");
    return;
  }

  const expTable = cls.expModifier + 100 + race.expModifier;
  // (expbil, exprem) against the need, lexicographically (a split pair is not its total, player/xpPair.ts).
  if (xpLexKey(xpPair(p)) < xpLexKey(xpNeededSplit(targetLevel, expTable))) {
    // F-089 capture 2026-07-28: vanilla prints this terse line, not the XP tally.
    ctx.send(`${lead}${LINE_CLEAR}${dllLine("1118:218d")}`); // (live 37;40); `prf(ANSI_CLRLINE)` first
    return;
  }

  const cost = trainingCost(p.level, shop.markup);
  // DLL `_TRAIN_LEVEL` : refusal 0x20d6; paid line = `line ` + the
  // `_DEDUCT_CURRENCY` coins-taken print + ` line `
  const taken = deductCopperTaken(p, cost);
  if (taken === null) {
    ctx.send(`${lead}${dllLine("1118:20d6")}`); // (live 37;40)
    return;
  }

  const { points, livesDelta } = applyTrainedLevel(p, targetLevel, race, cls, ctx.gameData, ctx.rng ?? defaultRng);
  metrics.count("levelups"); // SYS-platform-beta/metrics-collect
  const livesStep = { delta: livesDelta };

  const lines: string[] = [];
  lines.push(
    `${dll("1118:1387")}${formatCoinsTaken(taken)}${dllLine("1118:210d", targetLevel)}`,
  );
  lines.push(dllLine("1118:213c"));
  lines.push(dllLine("1118:2158", points));
  if (livesStep.delta !== 0) lines.push(dllLine("1118:2178", livesStep.delta));
  // No title-change line: the DLL has no such string and the oracle prints none (n4c-train-success).
  // Kai: the second `update_kai_powers` runs with the lines still in the PRF buffer, so its first `_TELL_USER` flushes them with the heading.
  const learned = kaiClass ? updateKaiPowers(p, ctx.gameData) : [];
  if (learned.length > 0) lines.push(learned.shift()!);
  ctx.send(lead + lines.join("\n")); // live 37;40 (n4c-train-success)
  for (const text of learned) ctx.send(text);
}

export const trainCommand: CommandHandler = {
  name: "train",
  priority: 10,
  execute(ctx) {
    const p = ctx.player;
    // Tournament play refuses any TRAIN line first, before the rest/meditate clear and the argument
    if (tournamentOn()) {
      ctx.send(`${C.bRedNb}${dllLine("11b8:19a9")}`);
      return;
    }
    const arg = ctx.args.trim().toLowerCase();
    // `_CMD_TRAIN` : +0x6e2 &= 0xfbff (resting) and +0x7ae &= 0xfeff (meditating) on every
    // call, before the argument is examined (so a speech fall-through clears them too).
    p.resting = false;
    p.meditating = false;

    // Vanilla recognises exactly two forms: bare `train` (buy the next level) and
    // `train stats` (open the allocation editor). Any other argument is NOT a train
    // command — vanilla routes the raw line to speech (F-089 capture 2026-07-28:
    // line line 1).
    // F-089 (2026-08-27, decompile): `_CMD_TRAIN` matches the sub-arg with the host
    // API `SAMEAS()` (case-insensitive EXACT equality, mbbs-api.md:245) against the
    // literal "stats" — NOT the abbreviation-capable `SAMEIN`/`SAMETO`. So the full
    // word is required: `train stat`/`train sta` do NOT open the editor, they fall
    // through to speech like any other non-command argument. `arg` is already lowercased.
    const isStats = arg === "stats";
    if (arg.length > 0 && !isStats) {
      return { fallthrough: true };
    }

    // `_TRAIN_LEVEL`: a shop room (room+0x43c == 1) whose shop is type 8.
    const room = ctx.world.getRoom(p.room);
    const shopId = room?.template.roomType === 1 ? room.template.shopNum : 0;
    const shop = shopId > 0 ? ctx.gameData.shops.get(shopId) : undefined;

    // `train stats`, `_CMD_TRAIN`. Gate order (live 2026-10-12, multisession/eventsaves.json +
    // trainability.json): room+0x43c != 1 -> 1a42; any of abilities 0x2c-0x31 -> 19e6 (ahead of the shop
    // checks: a General Store and a wrong-class trainer both answer 19e6); shop type != 8 -> 1a42; shop class
    // (+0xd5) set and not the player's -> 1a42. All bold red (PRF / : clear-line + 1;31).
    // SYS-platform-beta/lazarus-training-panel: in a training hall every line `train` and `train stats` print to the player is
    // also framed as `shopSaid` (the Training page's Trainer Said), as buy and sell are; the printed text is unchanged.
    const inHall = shop?.shopType === 8;
    const trainStats = (ctx: CommandContext): void => {
      const refuse = (text: string) => ctx.send(`${C.bRedNb}${text}`);
      const notHere = dllLine("11b8:1a42");
      if (room?.template.roomType !== 1) return refuse(notHere);
      const race = ctx.gameData.races.get(p.raceId);
      const cls = ctx.gameData.classes.get(p.classId);
      if (race && cls) {
        const abilities = userAbilityMap(p, race, cls, ctx.gameData);
        if (ALTERED_STAT_ABILITIES.some((id) => hasAbility(abilities, id))) {
          return refuse(dllLine("11b8:19e6"));
        }
      }
      if (!shop || shop.shopType !== 8) return refuse(notHere);
      if (shop.classLimit !== 0 && shop.classLimit !== p.classId) return refuse(notHere);
      // SYS-persistence/event-saves: `_SAVE_PLAYER(_USRNUM)` after every gate and BEFORE
      // `_EDIT_CHARACTER_STATS` opens; actor only. Live 2026-10-12 (eventsaves.json run 4, WCCUSERS read
      // mid-session): the refusals and bare `train` do not save, `train stats` does.
      ctx.saveNow?.(p);
      // (plain) through `_TELL_GAME` to every other
      // in-game user (live 2026-10-12 healer.json: two sessions in another room both saw it). The
      // USER+0x15 & 0x40 skip is the host's invisible-sysop bit (no-finding: the engine has no such users).
      for (const o of ctx.world.allPlayers()) {
        if (o.id !== p.id && hearsEntrances(o)) ctx.sendToPlayer(o.id, dllLine("11b8:1a29", givenName(p))); // mask 1: SET ENTRANCES OFF skips
      }
      // F-089: the D-002 stat editor (web modal; the server validates and applies on submit).
      if (ctx.openStatEditor) {
        ctx.openStatEditor();
      } else {
        refuse(notHere);
      }
    };
    if (isStats) {
      if (inHall) shopSays(ctx, trainStats);
      else trainStats(ctx);
      return;
    }

    if (!shop || shop.shopType !== 8) {
      ctx.send(`${C.white}${dllLine("1118:1ee4")}`); // (live 37;40)
      return;
    }

    shopSays(ctx, (said) => trainLevel(said, shop));
  },
};

/**
 * The gains of one trained level (`_TRAIN_LEVEL`, after the payment): the HP roll, the level, the character points, the lives
 * step and the secondary stats. Shared with the operator's `admin set <account> level` (SYS-platform-beta/admin-set-character).
 */
export function applyTrainedLevel(
  p: Player, targetLevel: number, race: RaceTemplate, cls: ClassTemplate, gameData: GameData, rng: Rng,
): { points: number; livesDelta: number } {
  // IS-1: per-level HP is a random genrnd(0, MaxHP+1) = [0, maxHpPerLevel] roll
  // (NOT roll(minHp, maxHp)). The guaranteed level*MinHP HP is in the maxHp formula.
  // The stored modifier is an unsigned byte in vanilla (player+0x70d): the add wraps mod 256.
  const hpGain = rollHpGain(cls.maxHpPerLevel, rng);
  p.initialHpModifier = addHpGain(p.initialHpModifier, hpGain);
  p.level = targetLevel;
  refreshTitle(p, gameData); // (train_level), set right after the level
  const points = statPointsForLevel(targetLevel);
  p.statPointsRemaining += points;
  // DLL `_TRAIN_LEVEL` : lives += (data-segment 5, no writer)
  // then capped at 9; the line prints the net change only when the count moved.
  const livesStep = trainLivesStep(p.lives);
  p.lives = livesStep.lives;
  calculateSecondaryStats(p, race, cls, gameData);
  p.dirty = true;
  return { points, livesDelta: livesStep.delta };
}
