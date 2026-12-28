import type { Player } from "../types/player.js";

// F-128 / F-116(a) / F-112: the DLL "off-guard" combat latch, player[0x6e3]&0x80 (the high
// byte of the WORD field_0x6e2, bit 15). Source-Confidence CONFIRMED (desk, 2026-09-06);
// Fidelity Unverified (the −10 backstab term is strict tier and still owes its byte-exact
// capture — F-128).
//
// Two-stage lifecycle, both halves of which the engine mirrors here:
//   1. ENGAGE bit player[0x7ae]&8 — set whenever melee is resolved with this player on either
//      side: `_ATTACK_USER_MONSTER` (the player swings), `_ATTACK_MONSTER_USER`
//       (a monster swings at the player — also reached from the departure free
//      attack, `_GIVE_MONSTERS_A_FREE_ATTACK` :24317), `_ATTACK_USER_USER` :26462/26497/26548
//      (PvP, both sides — no PvP path exists in the engine).
//   2. RELAY in `_BACKGROUND_ENERGY`, AFTER that tick's autocombat: the
//      latch becomes the engage bit (set :18971 / cleared :18968) and the engage bit is
//      consumed (:18972). So the latch is held for the whole next ENERGY interval (5s) after
//      any round the player fought in, and drops one interval after the fighting stops.
//
// Second producer: `_DISPLAY_USERS_HIDDEN_IN_ROOM` sets the latch on a hidden player another player SPOTS (a bare
// `search`: the see-hidden flag, or a roll against the searcher's perception 0x5ed) - wired in `player/hiddenSearch.ts`
// (driven, commands/seeHidden.drivenTrace.test.ts). The ENERGY relay below overwrites it at the next tick, as in the DLL.
//
// Readers: the backstab to-hit −10 (`_MOVE_PLAYER_TO_FIGHTER` :25576, fighter.ts) and the
// stealth ×2/3 (:71121, commands/stealth.ts).

/** DLL player[0x7ae] |= 8 — this player took part in a melee exchange this round. */
export function markEngaged(player: Player): void {
  player.engagedThisRound = true;
}

/**
 * `background_energy`'s closing loop, after both passes of the round, fight or no fight: every player may cast again
 * (PS_CANCAST, +0x6ed & 4), and the engage bit is relayed into the latch and consumed. The grant comes last, so a cast typed before the
 * round is still spent through it: the round's own General spell is refused, and each swing costs 10% more.
 * Driven: combat/backgroundEnergyRound.drivenTrace.test.ts.
 */
export function closeRound(players: Iterable<Player>): void {
  for (const p of players) {
    p.castAvailableThisRound = true;
    p.offGuard = p.engagedThisRound === true;
    p.engagedThisRound = false;
  }
}
