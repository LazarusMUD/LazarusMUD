import type { CommandHandler } from "./dispatch.js";
import type { Player } from "../types/player.js";
import type { EvilTimers } from "../combat/evilTimers.js";
import { recheckWornItems, type EvilPointsDeps } from "../combat/evilPoints.js";
import { C, dropResidue } from "./colors.js";
import { ambiguityLines } from "./items.js";
import { findTarget, MASK_USER_ONLY } from "./party.js";
import { dllLine } from "../originals/text.js";
import { s16 } from "../util/int16.js";

const objectPronoun = (p: Player): string => (p.gender === 1 ? "her" : "him"); // get_object_pronoun
const possessivePronoun = (p: Player): string => (p.gender === 1 ? "her" : "his"); // get_possessive_pronoun

/**
 * `attempt_to_forgive(attacker, victim)`: the (attacker, victim) timer is cancelled, the points it charged come
 * off the ATTACKER's evil, and the attacker's worn items are checked again (`update_allowed_worn_items`, its lines to the
 * attacker). Returns 1 when a timer was forgiven, 0 when there was none. Head and later nodes behave the same; (sic) a later
 * node's branch frees its predecessor instead of the node, a heap fault the engine doesn't reproduce (BF-013).
 */
export function attemptToForgive(
  timers: EvilTimers,
  attacker: Player,
  victim: Player,
  deps: EvilPointsDeps,
): 0 | 1 {
  const i = timers.nodes.findIndex((t) => t.victim === victim.id && t.actor === attacker.id);
  if (i === -1) return 0;
  const node = timers.nodes[i]!;
  attacker.evilPoints = s16(attacker.evilPoints - node.points); // plr->evil is an int
  node.points = 0;
  recheckWornItems(attacker, deps);
  timers.nodes.splice(i, 1);
  attacker.dirty = true;
  return 1;
}

/**
 * FORGIVE {user name}, `cmd_forgive`: the player forgives another player in the room who attacked him
 * (`find_action_target`, SRCH_USERS|SRCH_NOTSELF, after `rstrin`, so the name is the rest of the line). No name returns 0
 * (speech: the live `forg`, F-218). An ambiguous name keeps the "which one?" list; no match is the red line
 * line. A forgiven timer tells the attacker (with a prompt) and then the forgiver; no timer is the refusal line.
 * The sysop debug trace (`uflags.debug`) is not built: no-finding: the engine has no sysop debug flag (SYS-sysop/surface-strings).
 */
export const forgiveCommand: CommandHandler = {
  name: "forgive",
  priority: 10,
  execute(ctx) {
    const text = ctx.args.trim();
    if (text === "") return { fallthrough: true };
    const t = findTarget(ctx, text, MASK_USER_ONLY);
    if (t.kind === "ambiguous") return void ctx.send(ambiguityLines(t.names).join("\n"));
    dropResidue(ctx); // `terminate_multiple_matches(1)`
    if (t.kind === "none") return void ctx.send(`${C.bRed}${dllLine("11b8:555", text)}`);
    if (t.kind !== "player") return { fallthrough: true };
    const attacker = t.p;
    const toAttacker = (line: string) => (ctx.sendToPlayerNoPrompt ?? ctx.sendToPlayer)(attacker.id, line);
    const forgiven = attemptToForgive(ctx.world.evilTimers, attacker, ctx.player, { gameData: ctx.gameData, send: toAttacker });
    if (forgiven === 1) {
      ctx.sendToPlayer(attacker.id, dllLine("11b8:205d"));
      ctx.send(dllLine("11b8:208a", objectPronoun(attacker), possessivePronoun(attacker)));
    } else {
      ctx.send(dllLine("11b8:20b4", objectPronoun(attacker), possessivePronoun(attacker)));
    }
  },
};
