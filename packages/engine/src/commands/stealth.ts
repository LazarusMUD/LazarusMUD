import type { CommandContext } from "./dispatch.js";
import { defaultRng } from "../util/rng.js";

// F-112: shared stealth machinery for HIDE (_CMD_HIDE) and SNEAK (_CMD_SNEAK
// ). Both verbs derive their success chance from ONE DLL routine
// and both roll it the same way. The producer flags they
// set are DISTINCT: HIDE sets player.hidden (DLL 0x5ec), SNEAK sets player.sneaking
// (DLL 0x6e2&4). Fidelity: Unverified (formula confirmed byte-exact from the decompile
// + two oracle captures 2026-08-25; end-to-end oracle diff pending — ADR-0004 slice).

/**
 * DLL — the stealth success chance shared by hide, sneak, and the
 * per-hop sneak-MOVE continuation roll. Returns an integer 0..cap.
 *
 * F-112: the DLL caps the result to the caller's `param_3` — `_CMD_HIDE`/`_CMD_SNEAK`
 * pass 0x5f (95), but `_MOVE_USER`'s per-hop continuation roll passes 100.
 * Same base/penalty math, different ceiling — so the cap is a parameter (default 95).
 */
export function computeStealthChance(ctx: CommandContext, cap = 95): number {
  const player = ctx.player;

  // base = stealth (player[0x5ef])
  let base = player.stealth;

  // F-112 Class B: the −5/−10 tier keys on ENCUMBRANCE-PERCENT (DLL player[0x6f5] =
  // `_GET_ENCUMBRANCE_PERCENT`, = (carriedWeight*100)/maxWeight), NOT level (the
  // old "player[0x6f5] level" comment was mislabeled). `player.encumbrance` IS that
  // percentage (F-081: updateEncumbrance stores floor(weight*100/max)), the same field the
  // dodge/combat code thresholds at 33/67. DLL : `<0x22`→0, `0x22..0x42`→−5
  // `≥0x43`→−10, i.e. <34→0, 34..66→−5, ≥67→−10.
  if (player.encumbrance >= 67) base -= 10;
  else if (player.encumbrance >= 34) base -= 5;

  // F-112 Class A: the two-thirds multiplier is gated on the off-guard latch player[0x6e3]&0x80
  // . The latch is the WORD write field_0x6e2|0x8000 — set by
  // `_BACKGROUND_ENERGY` (:18971) after any ENERGY round the player fought in, held for the
  // next 5s interval, cleared (:18968) one interval after the fighting stops — modelled in
  // combat/offGuard.ts (the 2026-09-04 "no writer found" was a byte-vs-word alias miss,
  // reversed 2026-09-06). It is not a "player in combat" flag (the DLL has none; gates read
  // `_IS_INSIDE_AUTOCOMBAT`). The spotted-while-hidden
  // producer (:36845) is not wired — F-112 residual. The same latch gates the backstab −10
  // (F-128, fighter.ts).
  // Applied AFTER the −5/−10 tier, BEFORE the 100-clamp, integer floor via (x*2)/3.
  if (player.offGuard) base = Math.floor((base * 2) / 3);

  if (base > 100) base = 100;

  // -1 per OTHER player in the room
  const room = ctx.world.getRoom(player.room);
  if (room) {
    for (const pid of room.players) {
      if (pid !== player.id) base -= 1;
    }
  }

  // F-112 Class C: −1 per occupied monster slot (DLL — up to 15 slots
  // subtracted UNCONDITIONALLY). The hide/sneak verbs (cap 95) hard-refuse before this ever
  // runs when a monster could attack (`_MONSTER_COULD_ATTACK`, combat/beingAttacked.ts), so the
  // term is dead on that path — but the per-hop sneak-MOVE continuation (cap 100, move.ts)
  // runs WITH monsters in the room, and there the term is live. Ordering per the DLL: applied
  // after the 100-clamp and the [−1/other-player] loop, before the final cap+floor. (The
  // [−1/other-player] multiplayer term stays as above; the DLL monster term is here.)
  // Session 60 (SYS-spells/blind-user-hide-item, driven hide_cmd.json edge-mon-*): the term applies at EVERY cap. The refusal that was thought to
  // make it dead for HIDE / SNEAK only covers monsters that could attack (`_MONSTER_COULD_ATTACK`, +0x114 == 0); a friendly or healed one
  // (+0x114 != 0) stands in the room and still costs a point (calc_hide_sneak_chance).
  {
    let slots = 0;
    for (const _m of ctx.world.monstersInRoom(player.room)) {
      if (slots >= 15) break;
      base -= 1;
      slots += 1;
    }
  }

  if (base > cap) base = cap; // hard cap: 0x5f (95) for hide/sneak, 100 for the sneak-move continuation
  if (base < 0) base = 0;

  return base;
}

export interface StealthRoll {
  success: boolean;
  /** Only meaningful when !success. Gates the line near-miss line. */
  nearMiss: boolean;
}

/**
 * DLL roll: `GENRDN(0,100) < chance` for success; on failure a second
 * `GENRDN(0,100) < perception` (player[0x5ed]) gates the near-miss message.
 * roll(0,99) is the faithful mirror of GENRDN(0,100) (cf. disarm.ts / track.ts).
 */
export function rollStealth(ctx: CommandContext, chance: number): StealthRoll {
  const rng = ctx.rng ?? defaultRng;
  const roll1 = rng.roll(0, 99);
  if (roll1 < chance) return { success: true, nearMiss: false };
  const roll2 = rng.roll(0, 99);
  return { success: false, nearMiss: roll2 < ctx.player.perception };
}
