import { AttackType } from "../types/common.js";
import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import { hitMagicRefusal } from "../combat/hitMagic.js";
import { reqToHitRefusal, reqToHitRefused } from "../combat/reqToHit.js";
import { markEngaged } from "../combat/offGuard.js";
import { anyAttackLookup, attackPlayer, bareAttack, breakForEngage, engageMonster, tooAfraid } from "./attack.js";
import type { MonsterTemplate, RaceTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import { dropResidue, C } from "./colors.js";
import { hasAbility } from "../player/abilities.js";
import { liveUserAbilities, userAbilityMap } from "../player/stats.js";
import { dllLine } from "../originals/text.js";

/**
 * F-101 — BASH (type 6), SMASH (type 7) and BACKSTAB (type 4).
 *
 * All three attack types were consumed by `combat/` and set by nothing, so their
 * code paths were unreachable. The blocker on fixing it was doctrinal: the
 * command surface may not be invented. It is now derived — `_PARSE_COMMAND`'s
 * character trie was disassembled (scripts/extract-command-table.py) and the
 * spellings below were confirmed against the running game
 * (`_cmdsurface.probe.ts`, `_cmdsurface4.probe.ts`).
 *
 * The gates come from the DLL and are individually oracle-confirmed:
 *
 *   _CMD_SMASH ability 0x20 (32) or refuse; then type 7.
 *   _CMD_BASH ability 0x1f (31) AND a wielded weapon, or refuse
 *                              with two DIFFERENT strings; then type 6.
 *   _CMD_BACKSTAB NOT hidden -> a plain type-5 attack, silently.
 *                              Hidden + weapon -> the weapon needs ability 0x74
 *                              (116) or it says so and drops to type 5.
 *                              Hidden + unarmed -> type 4.
 *
 * Oracle (hwarriorc, Warrior L1, arena 2519, passive dummy 193):
 *   unarmed `bash dummy`
 *   unarmed `smash dummy`
 *   unarmed  `backstab dummy`  -> *Combat Engaged*        (not hidden -> type 5)
 *   longsword `bash dummy`     -> *Combat Engaged* + hits  (type 6)
 *   longsword `allout dummy`   -> identical
 *   longsword `force dummy`    -> identical
 *   longsword `smash dummy`    -> still refused (no class grants ability 32)
 */

// DLL ability ids checked by the three commands.
const BASH_ABILITY = 0x1f; // 31
const SMASH_ABILITY = 0x20; // 32
const BACKSTAB_WEAPON_ABILITY = 0x74; // 116 — on the WEAPON, not the player

// DLL string table (segment 11b8 / 1188). Never paraphrased.
// both behind PRF = bold red without the background (driven: fixtures/driven/doors/door-bash.json)
const NO_BASH_ABILITY = (): string => `${C.bRedNb}${dllLine("11b8:3c8")}`;
const NO_BASH_WEAPON = (): string => `${C.bRedNb}${dllLine("11b8:3a7")}`;
// behind PRF = line clear + ESC[1m + ESC[31m (DLL bytes; live aplus3.json step 58)
const NO_SMASH_ABILITY = (): string => `${C.boldThenRed}${dllLine("11b8:15e")}`;
const NO_BACKSTAB_WEAPON = (): string => dllLine("11b8:102");

/**
 * `user_has_ability`: the spells cast on the player, its race, its class, its own grant slots (+0x722), the worn items, the wielded
 * weapon and the non-weapon items it only carries. The gate of cmd_smash, cmd_jumpkick (873), cmd_kick (899), cmd_punch (927) and
 * cmd_attack's martial branch (457) - not the class alone (Smash, 32, is in no class record: only a grant slot or an item gives it; driven
 * validArgClears.drivenTrace.test.ts AB-* cases, SYS-stealth/combat-clears-ability-arms).
 */
export function userHasAbility(ctx: CommandContext, abilityId: number): boolean {
  const { player, gameData } = ctx;
  const cls = gameData.classes.get(player.classId);
  if (!cls) return false;
  // a race with no record is skipped by the DLL walk (`rac != NULL`); liveUserAbilities would return nothing at all for it
  if (!gameData.races?.get(player.raceId)) return hasAbility(userAbilityMap(player, NO_RACE, cls, gameData, true), abilityId);
  return hasAbility(liveUserAbilities(player, gameData), abilityId);
}
const NO_RACE = { abilities: [] } as unknown as RaceTemplate;


/**
 * F-161: `_ATTACK_USER_MONSTER`'s HitMagic gate (combat/hitMagic.ts) at command time. On a refusal the
 * DLL has already set the engage bit (0x7ae|8) — mirrored — and the monster's +0x90|2
 * (no-finding: the engine has no reader of that monster bit). Returns true when the attack is refused.
 */
export function refuseMagicalTarget(ctx: CommandContext, template: MonsterTemplate | undefined, attackType: AttackType): boolean {
  const refusal = hitMagicRefusal(ctx.player, template, attackType, ctx.gameData);
  if (!refusal) return false;
  markEngaged(ctx.player);
  ctx.send(refusal);
  return true;
}

/**
 * SYS-melee-combat/required-to-hit-weapon-gate: `user_can_hit_monster` (combat/reqToHit.ts) at command time, on the STRUCK monster
 * before the 146 guard redirect and the HitMagic gate (after the evil gate). The engage bit is already set (+0x7ae|8
 * mirrored as for F-161); the monster's AMF_FOUGHT (+0x90|2) has no engine reader (no-finding: as refuseMagicalTarget). No draw, no
 * combat state. Driven: attack-user-monster-reqtohit.json (reqToHit.drivenTrace.test.ts). True when the attack is refused.
 */
export function refuseRequiredWeapon(ctx: CommandContext, target: MonsterInstance): boolean {
  const template = ctx.gameData.monsters?.get(target.templateId);
  if (!template || !reqToHitRefused(ctx.player, target, template, ctx.gameData)) return false;
  markEngaged(ctx.player);
  ctx.send(reqToHitRefusal());
  return true;
}

/**
 * Engage autocombat with an explicit attack type.
 *
 * Mirrors `_CMD_ANY_ATTACK`: the previous engagement is dropped first (so a
 * second attack command re-targets rather than stacking), and an unfindable
 * target falls through to the speech path (F-019) instead of printing an
 * invented line line 1.
 */
export function engageWithType(ctx: CommandContext, attackType: AttackType): void | CommandOutcome {
  if (tooAfraid(ctx)) return; // cmd_any_attack's first test
  // `_CMD_ANY_ATTACK` MARGC < 2 restarts the autocombat record; with an argument the lookup comes first
  if (!ctx.args.trim()) return bareAttack(ctx, attackType);

  const found = anyAttackLookup(ctx);
  if (found.kind === "none") return { fallthrough: true } as const;
  if (found.kind === "done") return;
  if (found.kind === "player") return attackPlayer(ctx, found.player, attackType);
  const target = found.monster;

  if (breakForEngage(ctx, target, attackType)) return;
  engageMonster(ctx, target, attackType); // the HitMagic gate (F-161) runs inside, after the pack alert
}

/**
 * The creature half of `bash` — reached from `bashCommand` when the argument is
 * not a direction, or is a direction with no exit (the DLL falls through to the
 * attack path in both cases rather than reporting a missing exit).
 *
 * Order matters and is DLL-ordered: ability, THEN weapon. Both refusals are
 * terminal — neither engages combat.
 */
export function combatBash(ctx: CommandContext): void | CommandOutcome {
  if (!userHasAbility(ctx, BASH_ABILITY)) {
    ctx.send(NO_BASH_ABILITY());
    return;
  }
  if (!ctx.player.weapon) {
    ctx.send(NO_BASH_WEAPON());
    return;
  }
  return engageWithType(ctx, AttackType.Bash);
}

export const smashCommand: CommandHandler = {
  name: "smash",
  priority: 10,
  execute(ctx) {
    if (!userHasAbility(ctx, SMASH_ABILITY)) {
      ctx.send(NO_SMASH_ABILITY());
      return;
    }
    return engageWithType(ctx, AttackType.Smash);
  },
};

export const backstabCommand: CommandHandler = {
  name: "backstab",
  priority: 10,
  execute(ctx) {
    // Not hidden AND not sneaking (F-112: SNEAK's distinct primer also arms the
    // type-4 path per `_CMD_BACKSTAB`): the DLL does NOT refuse — it runs a
    // perfectly ordinary type-5 attack and says nothing about stealth. Oracle:
    // `backstab dummy` in the open answered only.
    if (!ctx.player.hidden && !ctx.player.sneaking) {
      return engageWithType(ctx, AttackType.Normal);
    }

    // Hidden and unarmed: type 4 outright — no weapon test to fail.
    const weapon = ctx.player.weapon;
    if (!weapon) {
      return engageWithType(ctx, AttackType.Backstab);
    }

    const template = ctx.gameData.items.get(weapon.templateId);
    const capable = template?.abilities.some((a) => a.id === BACKSTAB_WEAPON_ABILITY) ?? false;
    if (!capable) {
      // The DLL prints, then attacks anyway at type 5 — it does not abort.
      ctx.send(NO_BACKSTAB_WEAPON());
      return engageWithType(ctx, AttackType.Normal);
    }
    return engageWithType(ctx, AttackType.Backstab);
  },
};
