import { C } from "./colors.js";
import type { CommandHandler } from "./dispatch.js";
import { givenName } from "../player/names.js";
import { insideAutocombat } from "../player/autocombat.js";
import { dragBitSet } from "../player/dragState.js";
import { dllLine } from "../originals/text.js";

export const restCommand: CommandHandler = {
  name: "rest",
  priority: 10,
  execute(ctx) {
    // Capture: rest in combat disengages combat and starts resting
    // capture-23 lines 1228-1231: rest → *Combat Off* +
    // `_IS_INSIDE_AUTOCOMBAT` only: a monster swinging at a resting player is no refusal and no *Combat Off*
    // (live lockchase).
    if (insideAutocombat(ctx.player)) {
      ctx.player.combatTarget = null;
      ctx.player.autocombatMonster = null;
      ctx.player.autocombatPlayer = null;
      ctx.send(`\x1b[0;33m${dllLine("1188:484")}`);
      // _DISPLAY_AUTOCOMBAT_BROKEN ends with _PRF_PROMPT: the rest line then prints on
      // that prompt's row (oracle n4c-rest-in-combat).
      ctx.sendPrompt?.();
    }
    // F-142, `_HANDLE_COMMANDS` case 0x46: an already-resting player (0x6e3&4) skips only the
    // room broadcast; the flags are re-set and prints every
    // time (oracle 2026-09-26: three `rest`s → three lines).
    // `_HANDLE_COMMANDS` case 0x46: poison (player[0xbe], signed) of 1 or more refuses after the
    // autocombat break, with nothing set.
    if ((ctx.player.poison ?? 0) >= 1) {
      ctx.send(dllLine("1128:35c"));
      return;
    }
    const wasResting = ctx.player.resting;
    if (!wasResting) {
      ctx.sendToRoom(dllLine("1128:377", givenName(ctx.player)), true);
    }
    ctx.player.resting = true;
    ctx.player.restTick = 0; // every REST restarts the 21-cycle count, even when already resting
    ctx.player.meditating = false;
    ctx.player.hidden = false;
    ctx.player.sneaking = false; // `status&=~ST_SNEAKING` (driven G-rest-sneaking)
    ctx.player.autocombatMonster = null;
    ctx.player.autocombatPlayer = null;
    // . Live colour: plain on a fresh rest (n4a-rest-refusals #1, n4c-statline-off), 37;40
    // when already resting (n4a-rest-refusals #2) — an artefact of the resting prompt's in-place
    // redraw, whose sequence is not reproduced yet (SYS-statline/tag-placement).
    ctx.send(wasResting ? `${C.white}${dllLine("1128:38a")}` : dllLine("1128:38a"));
  },
};

/**
 * BREAK — `_HANDLE_COMMANDS` case 0x53
 *   - clears resting (0x6e3&4) and meditating (0x7ae&0x100) with no line (F-017, oracle-verified);
 *   - inside autocombat, `_DISPLAY_AUTOCOMBAT_BROKEN(user, 1)`: and the prompt to the user
 *      (yellow) to the room, the user excluded; then `_KILL_AUTOCOMBAT`. Live: the
 *     reselect capture (harness/reselectIntegration.oracle.test.ts) and bystander2/3, lockchase;
 *   - dragging (0x6e2&2): and the drag ends
 *   - sneaking (0x6e2&4): and the sneak ends.
 * The drag and sneak legs are desk-read (SYS-melee-combat/break-legs). `break` while idle prints nothing.
 *
 * NOTE: `stop`/`stand` are NOT vanilla commands — typing them falls through to
 * unrecognised-input handling (spoken in talk-FAST mode, line
 *  in talk-SLOW mode). The old `stopCommand` was a misattribution: the
 * in capture-2026-05-17 (line 1602-1603, `stop`
 * while resting) came from a talk-SLOW character treating `stop` as unknown
 * input — confirmed by re-capture where `stop` did NOT end the rest.
 */
export const breakCommand: CommandHandler = {
  name: "break",
  priority: 10,
  execute(ctx) {
    const p = ctx.player;
    p.resting = false;
    p.meditating = false;
    if (insideAutocombat(p)) {
      ctx.send(`\x1b[0;33m${dllLine("1188:484")}`);
      ctx.sendPrompt?.();
      ctx.sendToRoom(`\x1b[0;33m${dllLine("1188:492", givenName(p))}`, true);
    }
    p.combatTarget = null; // `_KILL_AUTOCOMBAT`
    p.autocombatMonster = null;
    p.autocombatPlayer = null;
    // keys on the bit (`status & ST_DRAGGING`), not the slot: a spell teleport leaves the bit with the slot at -1 (F-260), and
    // the line then names get_user_name(-1) = NULL (driven: break_cmd.json, SYS-traps-picklock/break-stale-drag).
    if (dragBitSet(p)) {
      const d = p.dragging != null ? ctx.world.getPlayer(p.dragging) : undefined;
      ctx.send(dllLine("1128:290", d ? givenName(d) : ""));
      p.dragging = null;
      p.dragBitOnly = false;
    }
    if (p.sneaking) {
      ctx.send(dllLine("1128:2af"));
      p.sneaking = false;
    }
  },
};
