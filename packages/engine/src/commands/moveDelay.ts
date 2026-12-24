/**
 * The `_CMD_MOVE` delay and the consecutive-move counter: resolveMoveCommand, its formula, the counter's per-tick resets
 * (split from commands/move.ts, SYS-platform-beta/file-splits, review R2).
 */

import type { Player } from "../types/player.js";

/**
 * DLL `_CMD_MOVE` (disassembly transcribed
 * 2026-09-27) — the command-time half of a move, as a pure function. Order is the DLL's:
 *   1. held (player[0x7ae]&0x20, ability 74 HoldPerson) -> line
 *      , nothing else happens (no delay, counter untouched);
 *   2. exit gate fails -> (no delay)
 *   3. encumbrance (`_GET_ENCUMBRANCE_PERCENT`, a SIGNED word) > 100 -> line
 *       (no delay, counter untouched);
 *   4. otherwise: consecutive-move counter (player[0x7ab], a BYTE: 255 wraps to 0) is
 *      incremented FIRST, then the delay is computed from the post-increment value and
 *      handed to `_ADD_DELAY`.
 * Delay: `d = drag ? 2 : 1; if (enc > 66) d += drag ? 2 : 1; if (slow) d *= 2;
 * if (quick) d /= 2 (signed, toward zero); if (d < 1) d = 1; if (counter > 2) d += 1`.
 * NB the doubled term is DRAG (player[0x6e2]&2, set by `_CMD_DRAG` 55209 and consumed by
 * the FAST tick's `_DRAG_USER` branch, 20796) — NOT the sneak primer (0x6e2&4), which
 * `_CMD_MOVE` reads only to print "Sneaking...". Sneak-moves are normal speed.
 * Truth table: fixtures/truth-tables/move-delay.csv (configs/move_delay.json), diffed in
 * move.delay.truthTable.test.ts.
 */
export interface MoveCommandInput {
  held: boolean;
  exitOk: boolean;
  encumbrance: number;
  dragging: boolean;
  slowness: boolean;
  quickness: boolean;
  consecutiveMoves: number;
}
export type MoveCommandOutcome =
  | { kind: "held" | "noExit" | "tooHeavy"; consecutiveMoves: number }
  | { kind: "queued"; delay: number; consecutiveMoves: number };

export function resolveMoveCommand(i: MoveCommandInput): MoveCommandOutcome {
  if (i.held) return { kind: "held", consecutiveMoves: i.consecutiveMoves };
  if (!i.exitOk) return { kind: "noExit", consecutiveMoves: i.consecutiveMoves };
  if (i.encumbrance > 100) return { kind: "tooHeavy", consecutiveMoves: i.consecutiveMoves };
  const consecutiveMoves = (i.consecutiveMoves + 1) & 0xff;
  return { kind: "queued", delay: moveDelayFormula({ ...i, consecutiveMoves }), consecutiveMoves };
}

function moveDelayFormula(i: Omit<MoveCommandInput, "held" | "exitOk">): number {
  let delay = i.dragging ? 2 : 1;
  if (i.encumbrance > 66) delay += i.dragging ? 2 : 1;
  if (i.slowness) delay *= 2;
  if (i.quickness) delay = Math.trunc(delay / 2);
  if (delay < 1) delay = 1;
  if ((i.consecutiveMoves & 0xff) > 2) delay += 1;
  return delay;
}

/**
 * The consecutive-move counter's resets (player[0x7ab]), one per background tick — the
 * split is on the STORED encumbrance word (player[0x6f5]) and covers every load:
 *   MEDIUM (3s, `_MEDIUM_UPDATE_CHARACTER` :20446): reset when enc < 67;
 *   ENERGY (5s, `_ENERGY_UPDATE_CHARACTER` :19009): reset when enc > 66;
 *   SLOW  (30s, `_SLOW_UPDATE_CHARACTER`  :20165): reset unconditionally.
 * So a heavy (>66%) mover is NOT penalised forever — the counter clears every ENERGY tick.
 * Driven per tick: fixtures/truth-tables/move-counter-reset-{medium,energy,slow}.csv
 * (configs/move_counter_reset_*.json via run-slots.py).
 */
export type CounterResetTick = "medium" | "energy" | "slow";
export function consecutiveMovesAfterTick(tick: CounterResetTick, encumbrance: number, counter: number): number {
  if (tick === "slow") return 0;
  if (tick === "medium") return encumbrance < 67 ? 0 : counter;
  return encumbrance > 66 ? 0 : counter;
}

/**
 * The `_CMD_MOVE` delay for a player whose consecutive-move counter has ALREADY been
 * incremented for this move. `dragging` is the DLL's 0x6e2&2 bit (`dragBitSet`).
 */
export function moveDelay(player: Player, dragging = false): number {
  return moveDelayFormula({
    dragging,
    encumbrance: player.encumbrance,
    slowness: player.hasSlowness,
    quickness: player.hasQuickness,
    consecutiveMoves: player.consecutiveMoves,
  });
}
