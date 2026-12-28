/** The mover's side of one hop: the hop type, `_MOVE_USER`'s gate, the sneak roll and its spot check, and the dragged partner. Moved whole from commands/move.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { C } from "../colors.js";
import type { Player } from "../../types/player.js";
import { updateEncumbrance } from "../../player/encumbrance.js";
import type { CommandContext } from "../dispatch.js";
import type { Room } from "../../types/world.js";
import { computeStealthChance } from "../stealth.js";
import { defaultRng } from "../../util/rng.js";
import { partyIo, stopFollowing } from "../party.js";
import { dllLine } from "../../originals/text.js";

/**
 * DLL `_MOVE_USER(u, dir, 0)` — the tick half of a move, run by the FAST tick
 * (`_FAST_UPDATE_CHARACTER`) once the delay `_CMD_MOVE` charged reaches 0. Every
 * refusal here is reached AFTER the delay was charged and the counter bumped. The caller sends
 * the prompt, then runs the next pending command.
 */
/**
 * `_MOVE_USER`. `follow` = mode 3, a party follower moved behind its leader (`_FAST_UPDATE_CHARACTER`):
 * before the room, the held/stunned/too-heavy refusals also
 * stop the follow, and the follower's own followers are not moved. Returns true when the move committed.
 */
/** A party-follow hop (mode 3). `noPrompt` comes back set when the move left by, past the mode-3 prompt. */
export interface FollowHop { leader: Player; noPrompt?: boolean }

/**
 * `_MOVE_USER`'s gate before the exit lookup: held, stunned, the mode-3 preamble, the room fetch and the
 * encumbrance gate. Returns the room the mover stands in, or null when the move is refused (the refusal printed).
 */
export function moverGate(ctx: CommandContext, follow?: FollowHop): Room | null {
  // Mode 3: these three refusals print, then `_STOP_FOLLOWING(leader, me)`.
  const stopFollow = (): null => {
    // the hop's own prompt follows the line, so the line carries none
    if (follow) stopFollowing(partyIo(ctx), follow.leader, ctx.player, false);
    return null;
  };
  // _MOVE_USER : held again at the tick (— the _CMD_MOVE twin is).
  // Held and stunned return before the room fetch: nothing is cleared, no encumbrance, no draw
  // (driven: move-tick-refusals.csv).
  if (ctx.player.held) {
    ctx.send(dllLine("1118:945"));
    return stopFollow();
  }
  // stunned (player[0x7af]&2, i.e. word 0x7ae|0x200) ->, at the tick only (`_CMD_MOVE` never
  // reads it). Its one producer is the PvP smash knockdown in `_ATTACK_USER_USER`, which the engine
  // does not have yet (F-090); live proof of this refusal waits on it (SYS-movement/stun-block).
  if (ctx.player.stunned) {
    ctx.send(dllLine("1118:967"));
    return stopFollow();
  }

  // mode 3 with the drag slot +0x6e6 != 0xffff prints PRF 9c5 +, clears
  // 0x6e2&2 and the slot, and the move goes on. The slot is a saved record field that `_CREATE_PLAYER` leaves 0, so
  // a character never cleared since creation (or saved mid-drag) prints it on its next mode-3 move (F-194, live
  // partyhangup.json; social.json's followers, already 0xffff on disk, did not). `undefined` = not 0xffff.
  // a mode-3 hop of a player with the sneak bit (+0x6e2 & 4) sets (the sneak-this-hop flag, so the roll below
  // applies to the follower) and tells it "Sneaking..." (+ 9b8) first. Driven follow_mode3.json sneak-m3.
  if (follow && ctx.player.sneaking) ctx.send("\x1b[0;37mSneaking...");
  if (follow && ctx.player.dragging !== null) {
    ctx.send(`${C.bWhite}${dllLine("1118:9ef")}`);
    ctx.player.dragging = null;
  }

  const room = ctx.world.getRoom(ctx.player.room);
  if (!room) return null;
  // (`move_user`): past the room fetch every path ends hiding, resting and meditating, a refused one too
  ctx.player.hidden = false;
  ctx.player.resting = false;
  ctx.player.meditating = false;

  // the encumbrance gate precedes the drag check, the sneak roll and the exit lookup
  // so a too-heavy mover gets this line even at a missing or refusing exit. PRF
  // is the line clear + ESC[1;37m, the same prefix as the keystroke twin (live 1;37;40).
  updateEncumbrance(ctx.player, ctx.gameData);
  if (ctx.player.encumbrance > 100) {
    ctx.send(`${C.bWhite}${dllLine("1118:a1b")}`);
    return stopFollow();
  }
  return room;
}

/**
 * The sneak roll of one hop; resolves the sneak bit. Returns whether the hop started as a sneak and whether it held quiet.
 *
 * F-112 PERSISTENT-REROLL sneak model. Sourced directly off `_MOVE_USER`'s control
 * flow (re-analyst read 2026-08-30, DIRECTLY-READABLE —
 * not inferred from the aggregate rate). A sneak is NOT a one-move primer: every hop
 * re-rolls a stealth continuation BEFORE the leave/arrive broadcasts.
 *   `local_28 = (player, 100, exit)` — the SAME stealth-score helper HIDE
 *   and SNEAK use, but capped at 100 (the caller passes param_3=100, not the 95 of
 *   _CMD_SNEAK); `uVar14 = GENRDN(0,101)`. roll < score ⇒ QUIET SUCCESS (`local_1f=1`):
 *   the sneak bit (0x6e2&4) PERSISTS to the next hop and the departure/arrival
 *   broadcasts, follow-through (:3291), free-attack (:3295) and spot-check (:3199) are
 *   ALL SKIPPED. roll >= score ⇒ BREAK: the bit is cleared at detection (:2357) and the
 *   move proceeds NOISY — broadcasts fire, follow-through + free-attack run, and a
 *   sneak-only spot-check may flag the mover. Ability 186 (perfectStealth) bypasses the
 *   roll and is always quiet (`_USER_HAS_ABILITY(0xba)` skip at :2349).
 *   Fidelity: the STRUCTURE + the player-facing strings are Source-CONFIRMED off the
 *   decompile + the safe strings capture (fixture ninja/f112-sneak-spotcheck-and-
 *   blocked-move-v2.json). The coefficients are driven (SYS-stealth/score-coefficients); the
 *   bound GENRDN(0,101) and the keep/break split were diffed live over 90 hops on 2026-10-24
 *   (harness/sneakHop.oracle.test.ts). The roll = chance-1 / chance edge is SYS-stealth/hide-gate.
 * How 7 (`cmd_disarm`'s walk into a trap, `run_room_exit_action`) never sets movesneak: a sneaker rolls nothing and keeps the +0x6e2 & 4 bit
 * (driven, trap-move-ext.json sneakbit-*-m7, F-271). The tick's sneaker reaches `_MOVE_USER` through `_SNEAK` (how 1, movesneak set).
 */
export function rollSneakHop(ctx: CommandContext, how: number, follow?: FollowHop): { wasSneakingThisHop: boolean; quiet: boolean } {
  const bitOnly = how === 7 && !follow;
  const wasSneakingThisHop = ctx.player.sneaking && !bitOnly;
  let quiet = false;
  if (wasSneakingThisHop) {
    const rng = ctx.rng ?? defaultRng;
    const stealthScore = computeStealthChance(ctx, 100);
    quiet = ctx.player.perfectStealth || rng.roll(0, 100) < stealthScore;
  }
  // Resolve the sneak bit now: QUIET leaves it SET (persists → the next hop re-rolls);
  // a BREAK (or any normal move) clears it at detection (DLL :2357). The move delay does
  // NOT read this bit — `_CMD_MOVE`'s doubled delay term is DRAG (0x6e2&2), see moveDelay.
  if (!bitOnly) ctx.player.sneaking = quiet;
  return { wasSneakingThisHop, quiet };
}

/**
 * F-112: on a BROKEN sneak (a sneak attempt whose continuation roll failed this hop),
 * a spot-check may flag the mover with the single red line
 * enter the room!` (PRF, plain `\x1b[31m` — NOT the bold 1;31;40 death
 * family; the DLL's leading `0xecf`/`0xed3` `\x1b[31m` prefix folds into this one
 * emit, byte-matching fixture f112-sneak-spotcheck-and-blocked-move-v2.json). Placement
 * VERIFIED against the decompile (re-analyst 2026-08-30): `_MOVE_USER`
 * sits doubly-nested — inside `if (local_1f==0)` (the BREAK branch) AND the
 * `else` of `if (==0)` (→3198, the sneak-mode-this-hop flag) — so
 * it fires ONLY on a broken hop that STARTED as a sneak. `!quietSneak && wasSneakingThisHop`
 * (the caller's gate) reproduces both gates. The roll is `GENRDN(0,100) < player.perception` (0x5ed,
 * ) — GENRDN's exclusive upper mirrors to roll(0,99) (cf. the identical
 * GENRDN(0,100) near-miss in stealth.ts rollStealth), a DIFFERENT bound from the
 * continuation roll above (GENRDN(0,0x65=101) → roll(0,100)).
 */
export function sneakSpotCheck(ctx: CommandContext): void {
  const rng = ctx.rng ?? defaultRng;
  if (rng.roll(0, 99) < ctx.player.perception) {
    ctx.send(`\x1b[31m${dllLine("1118:ee0")}`);
  }
}

/**
 * `_MOVE_USER` : the player this move drags along, or null (the drag ends in both refusals). Both
 * refusals clear +0x6e6 and but leave naming the partner, so the departure `_TELL_ROOM`
 * still skips it (live sneakdrag.json: the too-heavy partner never sees "Tdeathc just left"): `left` is set then.
 * No room test: a downed partner who was moved away (a `sysop goto`, a teleport) is
 * pulled into the destination from wherever he lies (live 2026-10-26, dragOtherRoom.oracle.test.ts).
 */
export function dragPartner(ctx: CommandContext, left: { partner?: Player }): Player | null {
  const p = ctx.player;
  if (p.dragging == null) return null;
  const d = ctx.world.getPlayer(p.dragging);
  if (!d) {
    p.dragging = null;
    return null;
  }
  updateEncumbrance(d, ctx.gameData);
  if (d.encumbrance > 100) {
    ctx.contextFor?.(d.id)?.send(`${C.bWhite}${dllLine("1118:a37")}`);
    p.dragging = null;
    left.partner = d;
    return null;
  }
  if (d.hp >= 1) {
    p.dragging = null;
    left.partner = d;
    return null;
  }
  return d;
}
