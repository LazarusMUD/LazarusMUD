/** After a round: whether the kill check ran on a target already down. Moved whole from combat/autocombat.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { AttackResult } from "../../types/common.js";
import type { AttackResultData, Player } from "../../types/player.js";

/**
 * Whether a round's casts reached `check_kill_user` for `q`: an area cast's damage entry for it (+0 included; a heal, negative or -0, has
 * none:..2746), or, for the round's own target, a single-target cast's damage handler (..3942).
 */
/**
 * Did a `check_kill_user` on the round's target run while its HP was at or below 0? Walked in the round's order: a landed swing calls it
 * after the blow and its hit spell (:3731), a cast only from a damage handler at the HP it left (`checkedKillDown`
 * ..3942; a spell that hurts and then runs a block, 954 / 991 / 1159, calls it before the block). A
 * cast's text block downs with `knock_out_user` alone (:500 / :532 / :552) and a cast entry is a
 * `Miss` carrying the block's damage, so it reaches nothing: the followers stay until the next call (a later blow, the slow tick's bleed).
 * SYS-death-respawn/textblock-knockdown-disband.
 */
export function checkKillReachedDown(attacks: AttackResultData[], q: Player, hpBefore: number): boolean {
  let hp = hpBefore;
  for (const a of attacks) {
    hp -= a.damage + (a.cast ? 0 : a.hitSpell?.damage ?? 0);
    if (a.cast) {
      // a cast: each damage handler's own call, at the HP it left (`checkedKillDown`), or an area cast's call on its target
      if (a.cast.checkedKillDown || (hp <= 0 && a.cast.area !== undefined && reachedCheckKill([a], q, true))) return true;
      continue;
    }
    const reached = a.damage > 0 || a.result === AttackResult.Hit || a.result === AttackResult.Critical || reachedCheckKill([a], q, true);
    if (reached && hp <= 0) return true;
  }
  return false;
}

export function reachedCheckKill(attacks: AttackResultData[], q: Player, isTarget: boolean): boolean {
  return attacks.some((a) => {
    const o = a.cast ?? a.hitSpell;
    if (!o) return false;
    if (o.area) return o.area.hurt.some((h) => h.player === q && (h.damage > 0 || Object.is(h.damage, 0)));
    return isTarget && o.checkedKill === true;
  });
}
