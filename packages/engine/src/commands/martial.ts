import { AttackType } from "../types/common.js";
import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import { anyAttackLookup, attackPlayer, bareAttack, breakForEngage, engageMonster, tooAfraid } from "./attack.js";
import { refuseMagicalTarget, userHasAbility } from "./specialAttack.js";
import { dropResidue } from "./colors.js";

// DLL: _CMD_PUNCH ability 0x1d (29), _CMD_KICK ability 0x1e (30), _CMD_JUMPKICK ability 0x23 (35)
const PUNCH_ABILITY = 29;
const KICK_ABILITY = 30;
const JUMPKICK_ABILITY = 35;


function initiateMartialCombat(
  ctx: CommandContext,
  attackType: AttackType,
  abilityId: number,
): void | CommandOutcome {
  // F-019 (oracle: fresh Human Mystic vs the Newhaven Arena filthbug):
  //  - lacking the martial-arts ability (Warrior/Thief) -> speech, EVEN with a
  //    present target (`punch small` -> `You say "punch small"`);
  //  - having the ability + absent target -> speech (`punch zzz`); bare `punch` restarts autocombat (below);
  //  - having the ability + present target -> (`punch fil`).
  // Both the invented and line
  // are replaced by the talk-mode-aware speech fallthrough.
  if (!userHasAbility(ctx, abilityId)) {
    return { fallthrough: true } as const;
  }
  // cmd_punch: a hidden or sneaking player with no weapon backstabs (atkmove 4) instead; armed, it is a punch
  const p = ctx.player;
  if (attackType === AttackType.Punch && (p.hidden || p.sneaking) && !p.weapon) attackType = AttackType.Backstab;

  // DLL: martial arts share _CMD_ANY_ATTACK: the afraid test, the target lookup, then the room test and *Combat Off* (`breakForEngage`)
  if (tooAfraid(ctx)) return;
  // MARGC < 2 restarts the autocombat record: nothing when there is none (live s121, refuting F-019's speech)
  if (!ctx.args.trim()) return bareAttack(ctx, attackType);
  const found = anyAttackLookup(ctx);
  if (found.kind === "none") return { fallthrough: true } as const;
  if (found.kind === "done") return;
  if (found.kind === "player") return attackPlayer(ctx, found.player, attackType);
  const target = found.monster;

  if (breakForEngage(ctx, target, attackType)) return;
  // `_CMD_PUNCH`/`_KICK`/`_JUMPKICK` reach the same `_ATTACK_USER_MONSTER` engage, room line included (type != 4).
  engageMonster(ctx, target, attackType); // the HitMagic gate (F-161) runs inside, after the pack alert
}

export const punchCommand: CommandHandler = {
  name: "punch",
  priority: 10,
  execute(ctx) {
    return initiateMartialCombat(ctx, AttackType.Punch, PUNCH_ABILITY);
  },
};

export const kickCommand: CommandHandler = {
  name: "kick",
  priority: 10,
  execute(ctx) {
    return initiateMartialCombat(ctx, AttackType.Kick, KICK_ABILITY);
  },
};

export const jumpkickCommand: CommandHandler = {
  name: "jumpkick",
  priority: 10,
  execute(ctx) {
    return initiateMartialCombat(ctx, AttackType.Jumpkick, JUMPKICK_ABILITY);
  },
};
