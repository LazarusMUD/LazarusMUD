import { C } from "./colors.js";
import { tournamentOn } from "../data/sysopOptions.js";
import { AttackType, DIRECTION_NAMES } from "../types/common.js";
import type { Direction, RoomCoords } from "../types/common.js";
import { ExitType, roomKey } from "../types/templates.js";
import type { RoomExit, GameMessage } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { updateEncumbrance } from "../player/encumbrance.js";
import { dragBitSet } from "../player/dragState.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import { displayRoom } from "./look.js";
import { deductCopperTaken, formatCoinsTaken } from "./currency.js";
import { substituteMessage } from "../data/messages.js";
import { toggleWord } from "../world/exitRelock.js";
import type { Room } from "../types/world.js";
import { giveMonstersAFreeAttack, moverDeleted } from "../combat/departureFreeAttack.js";
import { clearedPlayer } from "../combat/clearedPlayer.js";
import { defaultRng } from "../util/rng.js";
import { givenName } from "../player/names.js";
import { liveUserAbilities } from "../player/stats.js";
import { ROOM_LEVEL_MEDIUM } from "../player/prefs.js";
import { deductCharge } from "./consume.js";
import { partyIo, stopFollowing } from "./party.js";
import { displayEntryMovement, REVERSE_DIRECTION } from "../world/hearMovement.js";
import { arrivalRoomCast, roomCast } from "../quests/host.js";
import { arrivalLines, departureLines } from "./moveLines.js";
import { clearSearchFlags } from "../world/hiddenSearch.js";
import { dll, dllLine } from "../originals/text.js";
import { moveDelay } from "./moveDelay.js";
import { alignmentExitRefusal, alignmentExitRefusals, doorExitRefusal, exitRefusals, keyExitRefusal, restrictedExitRefusal, tollRefusal } from "./moveRefusals.js";
import { exitPassesMoveGate, checkRoomEntry, getTrapState, abilityExitPasses } from "./move/exitGate.js";
import type { FollowHop } from "./move/mover.js";
import { moverGate, dragPartner, rollSneakHop, sneakSpotCheck } from "./move/mover.js";
import { handleFollowingMonsters } from "./move/followingMonsters.js";
export { consecutiveMovesAfterTick, moveDelay, resolveMoveCommand, type CounterResetTick, type MoveCommandInput, type MoveCommandOutcome } from "./moveDelay.js";
export {
  alignmentExitRefusal, alignmentExitRefusals, doorExitRefusal, exitRefusals, keyExitRefusal, restrictedExitBars, restrictedExitRefusal,
  tollRefusal, trapExitRefusal,
} from "./moveRefusals.js";
// Moved to commands/move/ (same names, same text); re-exported so no caller changes.
export type { FollowHop } from "./move/mover.js";
export { exitPassesMoveGate, abilityExitPasses, isExitBlocked, getTrapState, roomLevelCapBars, checkRoomEntry } from "./move/exitGate.js";
export { followThrough } from "./move/followingMonsters.js";

export const PLAYER_TRAIL_MAX = 20;

/** 's history shift: `dest` goes to index 0 of the 20-room history. */
export function recordEnteredRoom(p: Player, dest: RoomCoords): void {
  p.roomHistory = [{ ...dest }, ...(p.roomHistory ?? [])].slice(0, PLAYER_TRAIL_MAX);
}



function makeDirectionCommand(dirIndex: Direction): CommandHandler {
  const name = DIRECTION_NAMES[dirIndex];

  return {
    name,
    priority: 5,
    queueable: true,
    execute(ctx: CommandContext) {
      // F-112: HIDE (player.hidden, DLL 0x5ec) is cleared UNCONDITIONALLY at the top of
      // movement — _CMD_MOVE (line 68668) / _MOVE_USER (line 2298) —
      // even when the move is blocked/invalid. Leave/arrive broadcast SUPPRESSION now
      // keys on the distinct SNEAK primer (player.sneaking, DLL 0x6e2&4), consumed after
      // one move below. This corrects the prior divergence where `player.hidden` both
      // survived a move AND drove broadcast suppression.
      ctx.player.hidden = false;

      // DLL `_CMD_MOVE` :68670 — HoldPerson (ability 74, player[0x7ae]&0x20) refuses the
      // move before the exit is even looked at: no delay, counter untouched, sneak kept.
      // String: DLL. Driven: move-delay.csv rows with flags7ae=0x20.
      if (ctx.player.held) {
        ctx.send(dllLine("1118:945"));
        return;
      }

      const room = ctx.world.getRoom(ctx.player.room);
      if (!room) return;

      const exit = room.template.exits.find((e) => e.direction === dirIndex);
      if (!exit || !exitPassesMoveGate(room, exit)) {
        ctx.send(`${C.white}${dllLine("1118:cd2")}`); // live n4a-move-refusals: 37;40
        if (!ctx.player.sneaking) {
          ctx.sendToRoom(dllLine("11e8:24ee", givenName(ctx.player), DIRECTION_NAMES[dirIndex]), true, ROOM_LEVEL_MEDIUM, true); // TRB_SIGHT; `_TELL_ROOM` level 10: Low listeners do not hear it
        }
        // F-112: a BLOCKED sneak-move disrupts the sneak. The DLL `_CMD_MOVE`
        //  prints an extra private line to the mover and clears the
        // sneak bit (0x6e2&4) when the exit check fails while sneaking — so the primer
        // does NOT linger past a wall-bump. Captured verbatim (hninjtmp, safe strings
        // capture 2026-08-30, fixture ninja/f112-sneak-goalA-goalB-summary.json,
        // byte-stable 3/3): the mover sees `line ` after the
        // no-exit refusal. Base color (`;37;40m`), no special SGR.
        if (ctx.player.sneaking) {
          ctx.send(dllLine("1128:2af"));
          ctx.player.sneaking = false;
        }
        return;
      }

      // DLL `_CMD_MOVE` step 4: the encumbrance gate (no delay, counter untouched).
      updateEncumbrance(ctx.player, ctx.gameData);
      if (ctx.player.encumbrance > 100) {
        ctx.send(`${C.bWhite}${dllLine("11e8:2499")}`); // after PRF(0x246f) (live 1;37;40)
        return;
      }

      // Step 5: the move is only QUEUED. `Sneaking...` (sneak primer 0x6e2&4) prints at the
      // keystroke; the counter (a BYTE, ++ before the delay) and `_ADD_DELAY` are charged now, and the
      // direction is stored at player[0x6e4]. `_FAST_UPDATE_CHARACTER` performs the
      // move (`_MOVE_USER`, below: performPendingMove) on the tick the delay reaches 0. Live 2026-10-09
      // (fixtures/combat/confusion-move-latency-b.json): arrival 0.2-1.1 s after the keystroke, a back-to-
      // back pair one tick apart, `Sneaking...` ~0.1 s and its arrival on the tick; no prompt at the keystroke.
      if (ctx.player.sneaking) ctx.send("Sneaking...");
      ctx.player.consecutiveMoves = (ctx.player.consecutiveMoves + 1) & 0xff;
      ctx.player.actionDelay = moveDelay(ctx.player, dragBitSet(ctx.player));
      ctx.player.pendingMove = dirIndex;
      return { noPrompt: true } as const;
    },
  };
}

export function performPendingMove(ctx: CommandContext, follow?: FollowHop, afterPrompt?: { run?: () => void }): boolean {
  const dir = ctx.player.pendingMove;
  const moved = performMove(ctx, follow);
  // The caller's half, `_FAST_UPDATE_CHARACTER` : only the fast update's own call (the tick) moves the lower
  // followers, after the leader's prompt; it passes `afterPrompt` and runs `afterPrompt.run` once the prompt is out. Every other mode-0/4
  // caller (a typed text exit, a trap sweep) leaves the followers to their own poll (`pollFollower`).
  if (moved && !follow && afterPrompt && dir !== null && dir !== undefined) afterPrompt.run = () => moveFollowers(ctx, dir);
  return moved;
}

/**
 * `_MOVE_USER(usrnum, dir, how)` for a caller that is not the tick's pending move: `cmd_disarm`'s state-3 carry (how 7).
 * Returns the DLL's `moved`.
 */
export function moveUser(ctx: CommandContext, dir: Direction, how: number): boolean {
  ctx.player.pendingMove = dir;
  return performMove(ctx, undefined, how);
}

/**
 * `_MOVE_USER`'s EXIT_TRAP and EXIT_SPELLTRAP (:3370-3440) arms once the trap has sprung; returns `moved`.
 *
 * Trap: the damage `GENRDN(para1/2, para1+1)` comes off HP BEFORE the texts; message para3's line 2 goes to the room left and line 3 to the room
 * behind the exit (both clear-line + yellow, the name green), `_USER_ALLOWED_IN_ROOM` runs and its answer is ignored (its lair draws are not), the
 * mover is carried (the arrival cast, the history, the position), line 1 follows in green with the damage as its `%d`, then the room. With no
 * message record there is no line and no room display.
 *
 * Spell trap: message para4's line 2 and 3 go to the two rooms with NO colour prefix and a blank line after them (the name still green), line 1
 * to the mover (clear-line + green; its `%d` is stack garbage in the DLL: no shipped para4 message has one), the room cast of spell para1, then
 * the mover is carried only if the cast left him in the room he started in; the room is displayed either way.
 * The dragged partner (if any) is not moved by either arm. Driven: fixtures/driven/traps/trap-move.json (configs/trap_move.json).
 */
function trapExitMove(ctx: CommandContext, exit: RoomExit): boolean {
  const p = ctx.player;
  const from: RoomCoords = { ...p.room };
  const dir = exit.direction;
  const green = `\x1b[0;32m${givenName(p)}`; // SPR("%s%s", ANSI_GREEN, firstname)
  let arrivalLine = false; // the message's line 3 told the room behind the exit
  let departureLine = false; // its line 2 told the room left
  const commit = (): void => {
    arrivalRoomCast(ctx, exit.destination);
    ctx.world.enterRoom(p, exit.destination, !arrivalLine, !departureLine);
    p.movedSinceTick = true; // ST_JUSTARRIVED
  };
  p.resting = false;
  p.meditating = false;
  if (exit.type === ExitType.Trap) {
    const rng = ctx.rng ?? defaultRng;
    const dmg = rng.roll(Math.floor(exit.para1 / 2), exit.para1);
    p.hp -= dmg;
    p.dirty = true;
    const msg = exit.para3 > 0 ? ctx.gameData.messages.get(exit.para3) : undefined;
    if (msg) {
      if (msg.line2) ctx.sendToRoom(`${C.bYellowNb}${substituteMessage(msg.line2, [green])}`, true);
      if (msg.line3) ctx.sendToRoomAt?.(exit.destination, `${C.bYellowNb}${substituteMessage(msg.line3, [green])}`);
      arrivalLine = !!msg.line3;
      departureLine = !!msg.line2;
    }
    const dest = ctx.world.getRoom(exit.destination);
    if (dest) checkRoomEntry(ctx, dest); // (sic) the answer is not used; the lair draws are
    commit();
    if (msg) {
      if (msg.line1) ctx.send(`\x1b[0;32m${substituteMessage(msg.line1, [dmg])}`);
      displayRoom({ ...ctx, args: "" }, p.room, undefined, !p.brief);
    }
    return true;
  }
  const msg = exit.para4 > 0 ? ctx.gameData.messages.get(exit.para4) : undefined;
  if (msg) {
    if (msg.line2) ctx.sendToRoom(`${substituteMessage(msg.line2, [green])}\r`, true);
    if (msg.line3) ctx.sendToRoomAt?.(exit.destination, `${substituteMessage(msg.line3, [green])}\r`);
    if (msg.line1) ctx.send(`\x1b[0;32m${substituteMessage(msg.line1, [0])}`);
    arrivalLine = !!msg.line3;
    departureLine = !!msg.line2;
  }
  roomCast(ctx, exit.para1);
  if (roomKey(p.room) === roomKey(from)) commit();
  displayRoom({ ...ctx, args: "" }, p.room, undefined, !p.brief);
  return true;
}

function performMove(ctx: CommandContext, follow?: FollowHop, how = 0): boolean {
  const dirIndex = ctx.player.pendingMove;
  ctx.player.pendingMove = null; // resets 0x6e4 to 0xffff
  if (dirIndex === null || dirIndex === undefined) return false;
  // `clear_backstab_attack_type`, first thing, refusals included: the record survives the move (it ends at
  // the ENERGY tick unless the monster comes along), so a pending backstab must not.
  if (ctx.player.attackType === AttackType.Backstab) ctx.player.attackType = AttackType.Normal;
  const room = moverGate(ctx, follow);
  if (!room) return false;
  // the drag partner. Over 100% encumbered: to the partner and the drag ends; back above
  // 0 HP: the drag ends silently; else it is carried, and both room lines name it.
  const left: { partner?: Player } = {};
  // `drag_user` (the tick calls it for a walk whose dragger has a partner in the game) sets dragvictim, and the
  // preamble below never clears it, even when it lets the partner go: a drag call is refused at the drag-barred exits.
  const dragCall = how === 0 && !follow && ctx.player.dragging != null && ctx.world.getPlayer(ctx.player.dragging) != null;
  // movedrag is set only by `drag_user` (how 2; the tick's walk is the engine's how 0): a typed text exit (how 4), a spell move (how 5) or a
  // trap carry (how 7) drags no one.
  const dragged = how === 0 || how === 2 ? dragPartner(ctx, left) : null;
  const { wasSneakingThisHop, quiet } = rollSneakHop(ctx, how, follow);
  let quietSneak = quiet;

  const exit = room.template.exits.find((e) => e.direction === dirIndex);
  if (!exit) {
    ctx.send(`${C.white}${dllLine("1118:cd2")}`); // _MOVE_USER
    return false;
  }
  // An exit that way: the mover stops counting as a searcher here, before the exit type decides whether he passes
  // (`clear_search_flags`). SYS-traps-picklock/search-hidden-items.
  clearSearchFlags(ctx.player, room);

  // Mode 3 prints the exit refusals too (driven follow_mode3.json: closed door, lock, key, toll, class, level cap,
  // no exit); the return 0 then makes the caller (`_FAST_UPDATE_CHARACTER`, -20803) clear
  // the follower's +0x69c without a word. Only held / stunned / too heavy also call `_STOP_FOLLOWING` here.
  const exitResult = checkExitType(ctx, room, exit, follow ? 3 : how, dragCall);
  if (typeof exitResult === "string") {
    if (exitResult) ctx.send(exitResult);
    return false;
  }
  if (exitResult?.trapMoved !== undefined) return exitResult.trapMoved; // the trap's own commit, then `finish:` (no departure / arrival lines, no follow-through)
  const special = exitTypeMove(ctx, exit, dirIndex, exitResult, follow, dragged, quietSneak);
  if (special !== null) return special;

  const destRoom = ctx.world.getRoom(exit.destination);
  if (!destRoom) {
    ctx.send(`${C.white}${dllLine("1118:cd2")}`); // live n4a-move-refusals: 37;40
    return false;
  }

  const entryBlocked = checkRoomEntry(ctx, destRoom);
  if (entryBlocked) {
    ctx.send(entryBlocked);
    spellExitAfter(ctx, exit); // falls into the post-switch part
    return false;
  }

  ctx.player.resting = false;
  ctx.player.meditating = false;

  // A paid toll zeroes `local_1f` after the roll: the bit set above stays, but
  // every `local_1f` reader (broadcasts, follow-through, free-attack, spot-check) sees a
  // noisy hop.
  if (exitResult?.forceNoisy) quietSneak = false;

  let wiped = false;
  if (!quietSneak) {
    const attacked = freeAttackOnLeaving(ctx, exit, follow);
    if (attacked === "stop") return false;
    wiped = attacked === "wiped";
  }
  const dropWiped = () => { if (wiped) ctx.world.getRoom(ctx.player.room)?.players.delete(ctx.player.id); };

  // `move_user` leaves the autocombat record alone (it only turns a pending backstab into a plain attack): the next
  // ENERGY tick's `_VALIDATE_AUTO_COMBAT` finds the monster elsewhere and prints *Combat Off* + the
  // prompt after the new room (live s198 s198-stealth-relog.json, f102-clean-venue-regime-a.json; SYS-melee-combat/combat-state).
  // A monster's lock (+0x1a) on the mover is left as it is: `_MOVE_USER` never writes it (the
  // writers are the 3F17/48D3/63A5 draws, the round's kill/knock-down clears and the FAST-tick
  // stale clear; SYS-monster-ai/target-lock-persistence). The FAST tick chases or ages it out.
  commitArrivalCasts(ctx, exit, dragged);
  dropWiped();

  // `_DISPLAY_ENTRY_MOVEMENT(reverse of the move, arrival room)` for every move that is not a party follow (mode 3)
  // each room behind the arrival room's exits tells its players line (world/hearMovement.ts). Skipped only
  // for a hop that started as a sneak and held quiet (!= 0 && local_1f != 0). Driven (follow_mode3.json, mode 0 controls
  // the room next to the arrival room hears it, the room moved from does not) - found by the follow-refusals diff, 2026-10-18.
  if (!follow && !(wasSneakingThisHop && quietSneak)) {
    displayEntryMovement(ctx.world, exit.destination, REVERSE_DIRECTION[dirIndex], (at, text) => ctx.sendToRoomAt?.(at, text));
  }

  // F-112: the departure broadcast fires unless the sneak is holding quiet this hop (moveLines.ts).
  if (!quietSneak) departureLines(ctx, dirIndex, wasSneakingThisHop, dragged, left.partner);

  // F-121: the DEPARTURE room = the player's room BEFORE enterRoom. Captured
  // here so the same-tick follow-through (below) can find the monsters left
  // behind and announce their departure to the room the player just left.
  const departureCoords: RoomCoords = { ...ctx.player.room };

  ctx.world.enterRoom(ctx.player, exit.destination, quietSneak, quietSneak); // a quiet sneak prints no arrival or departure line
  if (dragged) ctx.world.enterRoom(dragged, exit.destination, quietSneak, quietSneak);
  dropWiped(); // the wiped tile is in no room's player list (its position is written, nobody lists it)
  ctx.player.movedSinceTick = true; // player+0x6e2 |= 0x40 at the commit

  // F-112: the arrival broadcast fires unless the sneak is holding quiet this hop (moveLines.ts).
  if (!quietSneak) arrivalLines(ctx, dirIndex, wasSneakingThisHop, dragged, exitResult?.arrivalMessage);

  // F-112: the mover sees `Sneaking...` on EVERY sneak-move attempt — quiet OR broken.
  // Captured verbatim (no trailing space); on a broken hop the fixture shows it printed
  // immediately BEFORE the red spotted line (ninja/f112-sneak-spotcheck-and-blocked-
  // move-v2.json: the sneak line with its escape prefix). Shown to the MOVER only (a
  // `_TELL_USER`, not a room broadcast); it replaces the suppressed departure/arrival lines
  // on a quiet hop and precedes the spot-check line on a broken one.
  // (`Sneaking...` itself printed at the keystroke — `_CMD_MOVE`, above.)

  // F-121 / F-112: the follow-through and the sneak spot-check run only when the move is
  // NOT a quiet sneak (`local_1f == 0`). A quiet sneak-success skips both — the DLL never
  // reaches :3291/:3199 on that branch. (The DEPARTURE free-attack, :3295, already ran
  // PRE-move above; on a connect it cancelled the whole move before this point — F-125.)
  if (!quietSneak && wasSneakingThisHop) sneakSpotCheck(ctx);

  showArrival(ctx, follow, dragged, dirIndex);
  // F-121: same-tick monster follow-through-door, for a mover who was seen. `move_user` calls handle_following_monsters
  // AFTER the mover's (the dragged player's) room display, before the `finish:` cast-exit work
  // live s221 (1/302 east, a free-attack strike, then the room view, then line).
  if (!quietSneak) handleFollowingMonsters(ctx, departureCoords, exit, dirIndex, wiped);
  spellExitAfter(ctx, exit);
  return true;
}

/**
 * The exit types with their own arm of `_MOVE_USER`'s switch, once `checkExitType` let the mover through: the key exit, a
 * text exit behind a leader, the message portal, and the spell-cast exit's opening (which falls through to the walk).
 * Returns the move's answer when the arm ended the move, or null when the walk goes on.
 */
function exitTypeMove(
  ctx: CommandContext, exit: RoomExit, dirIndex: Direction, exitResult: ExitPassResult | null,
  follow: FollowHop | undefined, dragged: Player | null, quietSneak: boolean,
): boolean | null {
  if (exitResult?.keySlot !== undefined) {
    const done = keyExitMove(ctx, exit, dirIndex, exitResult.keySlot);
    if (follow && done !== null) follow.noPrompt = true; // no `_PRF_PROMPT` (is skipped)
    if (done !== null) return done;
  }
  // Type 0xa (`move_user` case EXIT_TEXT): a hop behind a leader who typed the exit's words takes the
  // case's message branch, as the typed line does (how 4, `textExits.ts`): no follow line, departure attack or walk lines.
  // `finish:` then adds the mode-3 prompt (followOneHop). SYS-doors/exit-mode-bypass.
  if (follow && exit.type === ExitType.CompanionPortal && exit.para3) {
    const text = ctx.gameData.messages.get(exit.para3);
    if (text) {
      const moved = textExitMessageMove(ctx, exit, dirIndex, text);
      if (!moved) return false;
      ctx.sendPrompt?.(); // the branch's own `prf_prompt` after the room
      return true;
    }
  }
  // Type 5: a non-zero para1 on a hop that is not a quiet sneak teleports with the message record.
  if (exit.type === ExitType.Portal && exit.para1 && !quietSneak) {
    const done = messagePortal(ctx, exit, dirIndex, dragged);
    if (done !== null) return done;
  }
  // Type 0x16: para1's room spell first; dead below 0, held or stunned after it ends the move
  // (the post-switch part below still runs); then para3's line 1 to the mover and line 2 to the room.
  if (exit.type === ExitType.SpellCast && exit.para1) {
    roomCast(ctx, exit.para1);
    if (ctx.player.hp < 0 || ctx.player.held || ctx.player.stunned) return spellExitAfter(ctx, exit), false;
    const text = exit.para3 ? ctx.gameData.messages.get(exit.para3) : undefined;
    if (text?.line1) ctx.send(`${C.white}${text.line1}`); // PRF 768 + b87 "%s\r", its own _TELL_USER
    if (text?.line2) ctx.sendToRoom(`${C.white}${substituteMessage(text.line2, [givenName(ctx.player)])}`, true); // 768 + b45
  }
  return null;
}

/**
 * F-125: the free attack (`give_monsters_a_free_attack`) on every move the room sees, over the room
 * being left (combat/departureFreeAttack.ts). Its follow roll is the move's first draw (0008:6378, driven
 * move-departure-draw.csv). A lost life ends the move at `finish:` (the Cast exit's tail); a mover left held or knocked
 * down stays put at `out:` (a party hop also stops following, and gets no prompt). Both return "stop".
 * The mover the round deleted with no life left to lose (a 0-lives character; `check_kill_user` wipes the record, whose lives then read
 * 0 == the saved 0, so the call returns 0 and the move goes on): the rest of the move runs over the WIPED record (empty name, level 0,
 * nothing held), as the DLL's does over the cleared tile ("wiped"). Driven: free-attack-move.json (freeAttackMove.drivenTrace.test.ts).
 */
function freeAttackOnLeaving(ctx: CommandContext, exit: RoomExit, follow?: FollowHop): "stop" | "wiped" | "go" {
  if (giveMonstersAFreeAttack(ctx.player, ctx.world, ctx.gameData, ctx.rng ?? defaultRng)) {
    spellExitAfter(ctx, exit);
    return "stop";
  }
  if (moverDeleted(ctx.world, ctx.player)) {
    const at = { ...ctx.player.room };
    Object.assign(ctx.player, clearedPlayer(ctx.player), { room: at });
    delete ctx.player.visited; // the wiped record keeps no rooms (clearedPlayer); Object.assign leaves the old set
    return "wiped";
  }
  if (ctx.player.held || ctx.player.stunned) {
    if (follow) {
      stopFollowing(partyIo(ctx), follow.leader, ctx.player, false);
      follow.noPrompt = true;
    }
    return "stop";
  }
  return "go";
}

/**
 * The commit's: the arrival room cast on the mover, then on the dragged partner
 * before the departure lines (quests/host.ts `arrivalRoomCast`, SYS-teleport-portals/room-cast-on-move). It runs
 * in the room being left, and a teleport it makes is overwritten by the move's own position write, so the mover
 * stands back in that room for the departure lines (the DLL tells them to the saved room).
 */
function commitArrivalCasts(ctx: CommandContext, exit: RoomExit, dragged: Player | null): void {
  for (const [who, wctx] of [[ctx.player, ctx], [dragged, dragged && ctx.contextFor?.(dragged.id)]] as const) {
    if (!who || !wctx) continue;
    const leaving: RoomCoords = { ...who.room };
    arrivalRoomCast(wctx, exit.destination);
    if (roomKey(who.room) !== roomKey(leaving)) ctx.world.enterRoom(who, leaving);
  }
}

/**
 * What the mover (and the dragged partner) read after the commit: the follow line, the drag line, the room display.
 * Arrival shows the room WITHOUT the line broadcast —
 * only an explicit `look` announces itself. Oracle 2026-09-26 (bystander capture,
 * broadcasts.oracle.test.ts): the watcher saw only the arrival line line 3 (arriving
 * from the north), not the look broadcast. This also retires the F-112 residual where a sneaking arrival announced
 * its auto-look.
 */
function showArrival(ctx: CommandContext, follow: FollowHop | undefined, dragged: Player | null, dirIndex: Direction): void {
  if (follow) ctx.send(`\x1b[0;37m${dllLine("1118:ea8", DIRECTION_NAMES[dirIndex])}`);
  // SET FOLLOW BLIND (the mover's 6ed&1, `_MOVE_USER`): only a mode-3 party-follow move skips the
  // follower's own room display; line above and the prompt still come.
  // The room lines the others see are unchanged. (SYS-preferences/toggles)
  // the dragger reads before its room; then the dragged player
  // reads (c5b), its own room display and a prompt.
  if (dragged) ctx.send(`${C.bWhite}${dllLine("1118:10f7", givenName(dragged))}`);
  if (!(follow && ctx.player.followBlind)) {
    // The display mode (player+0x5e7) picks the long description after a move (QUIET/BRIEF clear it).
    displayRoom({ ...ctx, args: "" }, ctx.player.room, undefined, !ctx.player.brief);
  }
  if (dragged) {
    const dctx = ctx.contextFor?.(dragged.id);
    if (dctx) {
      dctx.send(`${C.bWhite}${dllLine("1118:c5b", givenName(ctx.player))}`);
      displayRoom({ ...dctx, args: "" }, dragged.room, undefined, !dragged.brief);
      dctx.sendPrompt?.();
    }
  }
}

/**
 * `_MOVE_USER`'s post-switch part for a type-0x16 exit, after the move or a refusal: para2's room
 * spell, then para3's line 3 (PRF 768, %s = the mover) to the room the mover now stands in. Live 2026-10-18
 * (portalexits.json, 1/288 west): line line 1 / line 3 after the room display
 * line line 3 after the arrival line.
 */
function spellExitAfter(ctx: CommandContext, exit: RoomExit): void {
  if (exit.type !== ExitType.SpellCast) return;
  if (exit.para2) roomCast(ctx, exit.para2);
  const text = exit.para3 ? ctx.gameData.messages.get(exit.para3) : undefined;
  if (text?.line3) ctx.sendToRoom(`${C.white}${substituteMessage(text.line3, [givenName(ctx.player)])}`, true);
}

/**
 * `_MOVE_USER` case 3 with the key held: its own commit, then (the return). The para3
 * record's line 2 goes to the room left and line 3 to the room entered (PRF b19 + %s = SPR(b43, b48 ESC[0;32m, name)),
 * both before the move and not sneak-gated; the moved bit, (the arrival room cast, the history, the
 * position); line 1 to the mover (b5d ESC[0;32m + b87); the room display; then `_DEDUCT_ITEM_CHARGE` on the key. No
 * `_USER_ALLOWED_IN_ROOM`, no departure / arrival lines, no hear-movement, no follow-through, no departure draw.
 * Driven: fixtures/driven/doors/door-key-exit.json (configs/door_key_exit.json, SYS-doors/key-exit-messages).
 */
function keyExitMove(ctx: CommandContext, exit: RoomExit, dirIndex: Direction, slot: number): boolean | null {
  if (!ctx.world.getRoom(exit.destination)) return null;
  const text = exit.para3 ? ctx.gameData.messages.get(exit.para3) : undefined;
  const from: RoomCoords = { ...ctx.player.room };
  const who = `\x1b[0;32m${givenName(ctx.player)}`;
  if (text?.line2) ctx.sendToRoom(`${C.bYellowNb}${substituteMessage(text.line2, [who])}`, true);
  if (text?.line3) ctx.sendToRoomAt?.(exit.destination, `${C.bYellowNb}${substituteMessage(text.line3, [who])}`);
  ctx.player.movedSinceTick = true;
  // resting (+0x6e2 & 0x400) and meditating (+0x7ae & 0x100) end at the top of `_MOVE_USER`, every path
  ctx.player.resting = false;
  ctx.player.meditating = false;
  arrivalRoomCast(ctx, exit.destination);
  ctx.world.enterRoom(ctx.player, exit.destination, !text?.line3, !text?.line2);
  if (text?.line1) ctx.send(`\x1b[0;32m${text.line1}`);
  displayRoom({ ...ctx, args: "" }, ctx.player.room, undefined, !ctx.player.brief);
  const key = ctx.player.inventory[slot];
  const template = key && ctx.gameData.items.get(key.templateId);
  if (key && template) deductCharge(ctx.player, "inventory", slot, key, template, ctx.gameData, ctx);
  return true;
}

/**
 * `_MOVE_USER` case 5, the message portal. `_USER_ALLOWED_IN_ROOM` refuses with; a para1
 * with no message record falls back to the open move (null). Else moves the mover (arrival hook, trail)
 * and the drag partner (its search flag cleared first), para1's line 2 goes to the room left (PRF b19) and line 3 to the room entered (b19), both
 * past the mover and the partner, line 1 (b5d) and the room to the mover; the partner reads line
 *  (PRF aaa + c5b) and its room. No departure / arrival lines, no follow-through. Live 2026-10-18
 * (portalexits.json): Small Pier north (line 1, then its lines 2 and 3, the
 * later two with the Hdisp marker), Park Plaza south (record 1, all lines empty: a
 * silent teleport); the drag partner (residuals2.json: its line and room, no prompt); the refusal and the quiet-sneak
 * bypass (portalresiduals.json).
 */
function messagePortal(ctx: CommandContext, exit: RoomExit, dirIndex: Direction, dragged: Player | null): boolean | null {
  const destRoom = ctx.world.getRoom(exit.destination);
  if (!destRoom) return null;
  const refused = checkRoomEntry(ctx, destRoom);
  if (refused) {
    ctx.send(refused);
    return false;
  }
  const text = ctx.gameData.messages.get(exit.para1);
  if (!text) return null;
  const from: RoomCoords = { ...ctx.player.room };
  const dctx = dragged ? ctx.contextFor?.(dragged.id) : undefined;
  const room = ctx.world.getRoom(from);
  for (const [who, wctx] of [[ctx.player, ctx], [dragged, dctx]] as const) {
    if (!who || !wctx) continue;
    // the partner stops counting as a searcher of the mover's room before his own move (driven drag_portal_legs.json).
    if (who !== ctx.player) clearSearchFlags(who, room);
    arrivalRoomCast(wctx, exit.destination);
    ctx.world.enterRoom(who, exit.destination, !text.line3, !text.line2);
  }
  ctx.player.movedSinceTick = true;
  // %s = SPR(b43 "%s%s", b48 ESC[0;32m, name): the same build as the type-3 key-exit room line (keyExitRefusal, driven).
  const who = `\x1b[0;32m${givenName(ctx.player)}`;
  const past = (coords: RoomCoords, line: string) => {
    for (const id of ctx.world.getRoom(coords)?.players ?? []) {
      if (id !== ctx.player.id && id !== dragged?.id) ctx.sendToPlayer(id, line);
    }
  };
  if (text.line2) past(from, `${C.bYellowNb}${substituteMessage(text.line2, [who])}`);
  if (text.line3) past(exit.destination, `${C.bYellowNb}${substituteMessage(text.line3, [who])}`);
  if (text.line1) ctx.send(`\x1b[0;32m${text.line1}`);
  displayRoom({ ...ctx, args: "" }, ctx.player.room, undefined, !ctx.player.brief);
  if (dragged && dctx) {
    dctx.send(`${C.bRed}${dllLine("1118:c5b", givenName(ctx.player))}`);
    displayRoom({ ...dctx, args: "" }, dragged.room, undefined, !dragged.brief);
  }
  return true;
}


/**
 * The party follow (`_FAST_UPDATE_CHARACTER`), the leader's half (driven as the real function
 * follow_fast_update.json, 2026-10-18, SYS-party/follow-refusals): after the leader's move succeeds and its prompt is out,
 * the DLL walks usrnum 0..leader-1 and moves each player whose +0x69c is the leader in mode 3 in the LEADER's queued direction
 * (+0x6e4), with no history lookup and no same-room test; an HP < 1 follower or a move that returns 0 silently stops following
 * (+0x69c = 0xffff). A follower numbered above the leader is not touched here: it takes the exit on its own fast update
 * (`pollFollower`, history-based, the same tick when the leader's update ran first). Ascending user number throughout, lower
 * group first = plain ascending order. A follower that is not in the game is skipped. The follower's own queued move (+0x6e4) is
 * neither read nor cleared by mode 3.
 */
function moveFollowers(ctx: CommandContext, leaderDir: Direction): void {
  if (!ctx.contextFor) return;
  const channel = (p: Player) => ctx.world.channelOf(p.id) ?? p.id;
  const leaderChannel = channel(ctx.player);
  const followers = ctx.world.allPlayers()
    .filter((p) => p.leaderId === ctx.player.id && !p.hungUp && channel(p) < leaderChannel)
    .sort((a, b) => channel(a) - channel(b) || a.id - b.id);
  for (const f of followers) {
    const fctx = ctx.contextFor(f.id);
    if (!fctx) continue;
    if (f.hp < 1) {
      f.leaderId = null;
      continue;
    }
    followOneHop(fctx, ctx.player, leaderDir);
  }
}

/** One mode-3 hop for follower `fctx.player` toward `leader`: failure drops the follow silently; the prompt follows. */
export function followOneHop(fctx: CommandContext, leader: Player, dir: Direction): void {
  const f = fctx.player;
  const own = f.pendingMove; // mode 3 never touches the follower's own queued move
  f.pendingMove = dir;
  const hop: FollowHop = { leader };
  const moved = performPendingMove(fctx, hop);
  f.pendingMove = own;
  if (!moved) f.leaderId = null;
  if (!hop.noPrompt) fctx.sendPrompt?.();
}

const DRAG_BARRED_EXITS: ReadonlySet<ExitType> = new Set([
  ExitType.Locked, ExitType.KeyItem, ExitType.Toll, ExitType.ClassRestricted, ExitType.RaceRestricted, ExitType.LevelRestricted,
  ExitType.AlignmentRestricted,
]);

export interface ExitPassResult {
  arrivalMessage?: string;
  /** Type 3 with the key held: the inventory slot `keyExitMove` charges. */
  keySlot?: number;
  /** The hop broadcasts even when the sneak roll held quiet (DLL clears `local_1f`). */
  forceNoisy?: boolean;
  /** A trap exit sprang and carried (or not) the mover itself (`trapExitMove`): the move is over, `finish:` of `_MOVE_USER`. */
  trapMoved?: boolean;
}

/** the tournament leg of exit types 0xd, 0xe, 0xf and 0x14 (SYS-death-respawn/tournament-mode). */
export const tournamentExitRefusal = (): string => dllLine("1118:cfa");

/**
 * `_MOVE_USER`'s exit-type switch for the types the engine models: a refusal string
 * (sent by the caller), a pass (`null`, or an {@link ExitPassResult}), with the type's own side effects
 * (toll payment, key charge, key-refusal room line) done here. Exported for the DLL-driven diff
 * (exitRefusals.truthTable.test.ts, SYS-doors/exit-refusals).
 */
export function checkExitType(ctx: CommandContext, room: Room, exit: RoomExit, how = 0, dragCall = false): string | ExitPassResult | null {
  // The drag leg of cases 2, 3, 4, 0xd-0xf and 0x14 (-3590), ahead of each type's own test and the
  // tournament leg. Driven: drag_exit_legs.json (SYS-doors/drag-tournament-exit-legs). Case 1's leg is unreachable (`exitPassesMoveGate`).
  if (dragCall && DRAG_BARRED_EXITS.has(exit.type)) return `${C.white}${dllLine("1118:a7e")}`; // PRF 768 +
  switch (exit.type) {
    case ExitType.Open:
      return null;

    case ExitType.CompanionPortal:
      // EXIT_TEXT: only the typed line (how 4) and the party hop (how 3) pass; the walk and the tick's drag read
      // bare, as case 0xc does (driven drag_portal_legs.json). The command path never gets here (`exitPassesMoveGate`).
      return how === 3 || how === 4 ? null : exitRefusals().noExit;

    case ExitType.Blocked:
      // `_MOVE_USER` case 0xc -> with NO line-clear prefix (driven
      // exit-refusals.csv). The command path never gets here (`exitPassesMoveGate` refuses type 0xc
      // first, with the 768 prefix); this is the tick-time / other-caller text.
      return exitRefusals().noExit;

    case ExitType.Locked:
    case ExitType.WoodBolted:
    case ExitType.IronBolted:
      return doorExitRefusal(exit, room.doorStates.get(exit.direction));

    case ExitType.KeyItem: {
      const requiredItemId = exit.para1;
      if (requiredItemId === 0) return null;

      let foundSlot = -1;
      for (let i = 0; i < ctx.player.inventory.length; i++) {
        const item = ctx.player.inventory[i];
        if (item && item.templateId === requiredItemId) {
          foundSlot = i;
          break;
        }
      }

      if (foundSlot === -1) {
        // no item. Message record `para2` found -> its mover line (+4, bold yellow, only
        // if non-empty) and its room line (+0x56, to the room the mover is in, only if non-empty); no
        // record ->. Driven over every shipped key exit's para2 plus an empty and an absent record.
        const refusal = keyExitRefusal(exit.para2, (id) => ctx.gameData.messages.get(id));
        if (refusal.room !== undefined) {
          ctx.sendToRoom(substituteMessage(refusal.room, [givenName(ctx.player)]), true); // `plr->firstname`
        }
        return refusal.user ?? ""; // "" = refused with nothing said to the mover
      }

      return { keySlot: foundSlot }; // the move itself is `keyExitMove` (its own commit)
    }

    case ExitType.Toll: {
      // DLL `_MOVE_USER` case 4: para1 sits in the GOLD argument pair of
      // `_CHECK_CURRENCY`/`_DEDUCT_CURRENCY` (args 6-7), so the toll is para1 gold, and
      // the refusal names denomination index 2 via `_PROPER_CURRENCY_NAME` (no prefix).
      // Paying prints (`ESC[0;37;40m`) + `line ` + the deducted coins (` %s %s`
      // `,`-joined) + ` line ` (bef) and clears the hop's quiet-sneak flag
      // (`local_1f = 0`). The paid line lists the coins actually taken from the purse, not the cost.
      // Driven: exit-refusals.csv (wallet after, refusal text, paid line).
      const gold = exit.para1;
      const taken = deductCopperTaken(ctx.player, gold * 100);
      if (taken === null) return tollRefusal(gold);
      ctx.send(`${C.white}${dll("1118:be1")}${formatCoinsTaken(taken)}${dllLine("1118:bef")}`);
      ctx.player.dirty = true;
      return { forceNoisy: true };
    }

    case ExitType.ClassRestricted:
    case ExitType.RaceRestricted:
    case ExitType.LevelRestricted:
      // The tournament leg, after the drag leg: PRF 768 +
      if (tournamentOn()) return `${C.white}${tournamentExitRefusal()}`;
      return restrictedExitRefusal(exit, ctx.player);

    case ExitType.AlignmentRestricted: {
      // DLL `_MOVE_USER` case 0x14: signed evil points player[0x53c] vs
      // para1 (+0x374, min) and para2 (+0x39c, max) with no zero-means-off guard. The drag leg (a7e) is at the top; then the
      // tournament leg (cfa).
      if (tournamentOn()) return `${C.white}${tournamentExitRefusal()}`;
      const refusal = alignmentExitRefusal(ctx.player.evilPoints, exit);
      // PRF (line clear) precedes the text, as for no-exit (live 37;40).
      return refusal ? `${C.white}${alignmentExitRefusals()[refusal]}` : null;
    }

    case ExitType.Trap:
    case ExitType.TrapSpell: {
      // `_MOVE_USER` EXIT_TRAP / EXIT_SPELLTRAP (:3370): states 1 and 4 are an ordinary exit; 2 is "no exit" unless the move is
      // on purpose (how 7, `disarm`'s state-3 carry); 0, 3 and a 2 on purpose spring; any other state leaves the mover where he is, silently.
      const ts = getTrapState(room, exit);
      if (ts.trapState === 1 || ts.trapState === 4) return null;
      if (ts.trapState === 2 && how !== 7) return exitRefusals().noExit;
      if (ts.trapState !== 0 && ts.trapState !== 2 && ts.trapState !== 3) return "";
      return { trapMoved: trapExitMove(ctx, exit) };
    }

    case ExitType.MessageGuard: {
      // `_MOVE_USER` case 0x10: the live para3 (the relock kick's toggle) non-zero refuses with PRF 768
      // + the para1 message's line 3 (%s = the direction), else; every mode (driven: exit-refusals.csv)
      if (toggleWord(exit, room.doorStates.get(exit.direction)) === 0) return null;
      const line3 = ctx.gameData.messages.get(exit.para1)?.line3;
      return `${C.white}${line3 ? substituteMessage(line3, [DIRECTION_NAMES[exit.direction]]) : exitRefusals().notNow}`;
    }

    case ExitType.AbilityGated: {
      // EXIT_ABILITY (move_user): in range passes; else message record para4 (line 1 to the mover, line 2 with
      // %s = the given name to the room, each behind PRF 768) and no move. Driven: exit_ability_gate.json (SYS-doors/exit-ability-gate).
      if (abilityExitPasses(exit, liveUserAbilities(ctx.player, ctx.gameData))) return null;
      const msg = exit.para4 !== 0 ? ctx.gameData.messages.get(exit.para4) : undefined;
      if (msg?.line2) ctx.sendToRoom(`${C.white}${substituteMessage(msg.line2, [givenName(ctx.player)])}`, true);
      return msg?.line1 ? `${C.white}${msg.line1}` : "";
    }

    case ExitType.AddOnGated:
      // `_MOVE_USER` case 8: (para1, para2) asks whether the sysop "purchased" that
      // add-on and refuses with e20 (line) when not. The oracle
      // install has none of them (live walk 2026-10-09). The engine ships every add-on unlocked,
      // a registered divergence: D-007 / ADR-0008 (SYS-doors/addon-gated-exits).
      return null;

    default:
      return null;
  }
}

/**
 * `move_user`'s EXIT_TEXT message branch for a para3 message, reached by the typed words (how 4
 * `moveByTextExit`) and by a follower behind a leader who typed them (how 3, `performMove`): the room-entry check, the move, para3's
 * lines and the room. The caller sends the prompts. Returns false on the entry refusal (sent here).
 */
export function textExitMessageMove(ctx: CommandContext, exit: RoomExit, dir: Direction, text: GameMessage): boolean {
  const destRoom = ctx.world.getRoom(exit.destination);
  if (!destRoom) return false;
  // `_USER_ALLOWED_IN_ROOM` failure ->, then the 5cc8 prompt.
  const refused = checkRoomEntry(ctx, destRoom);
  if (refused) {
    ctx.send(refused);
    return false;
  }

  const from = { ...ctx.player.room };
  // Case 10's: the history shift and the arrival room cast (`arrivalRoomCast`, run while the
  // mover still stands in the room being left), then the position write. It comes BEFORE every line below (driven:
  // text_exit_arrival.json, the cast's text reaches the mover ahead of para3's line 1). The case's drag-partner move
  //  is dead code: only `drag_user` (how 2) sets movedrag, and how 2 is refused at a text exit (driven drag_portal_legs.json). A teleport the cast makes is overwritten by
  // the position write. SYS-teleport-portals/room-cast-text-exits.
  arrivalRoomCast(ctx, exit.destination);
  ctx.world.enterRoom(ctx.player, exit.destination, !text.line3, !text.line2);

  // %s = SPR('%s%s%s', ESC[1;33m, the name, ESC[0;32m). New room: PRF b5d (ESC[0;32m); mover: PRF b19
  // (ESC[1;33m). The old room's line is the first flush: it carries the PRF residue of a parsed command that returned 0
  // (`line line 1`; raw: ESC[0;37;40m before the host's line clear, no colour of its own), none for an unparsed line.
  const who = `\x1b[1;33m${givenName(ctx.player)}\x1b[0;32m`;
  if (text.line2) ctx.sendToRoomAt?.(from, substituteMessage(text.line2, [who]));
  if (text.line3) ctx.sendToRoom(`\x1b[0;32m${substituteMessage(text.line3, [who])}`, true);
  if (text.line1) ctx.send(`${C.bYellowNb}${text.line1}`);
  displayRoom({ ...ctx, args: "" });
  return true;
}

// F-021 (DLL): there is NO `flee` command in WCCMMUD 1.11p — no `_CMD_FLEE`
// function and no "flee" string anywhere in the DLL (FLEE was a confidence-J
// guess in the command table, now removed). `flee` always → speech. Fleeing is
// done by typing a DIRECTION during combat: a non-sneak directional move, so the
// free attack (F-125, combat/departureFreeAttack.ts) applies; it stops the move only when it kills
// the mover or leaves him held or knocked down, and otherwise the move commits and combat disengages.

export const directionCommands: CommandHandler[] = [
  makeDirectionCommand(0),
  makeDirectionCommand(1),
  makeDirectionCommand(2),
  makeDirectionCommand(3),
  makeDirectionCommand(4 as Direction),
  makeDirectionCommand(5 as Direction),
  makeDirectionCommand(6 as Direction),
  makeDirectionCommand(7 as Direction),
  makeDirectionCommand(8 as Direction),
  makeDirectionCommand(9 as Direction),
];
