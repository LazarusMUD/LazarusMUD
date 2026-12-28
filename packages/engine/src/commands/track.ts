import { dropResidue, C } from "./colors.js";
import { findActionTarget, findAnyActionTarget } from "./actionTarget.js";
import { ambiguityLines } from "./items.js";
import { DIRECTION_NAMES, type Direction } from "../types/common.js";
import type { CommandHandler, CommandContext } from "./dispatch.js";
import type { Player } from "../types/player.js";
import { givenName } from "../player/names.js";
import { PLAYER_TRAIL_MAX } from "./move.js";
import { defaultRng } from "../util/rng.js";
import type { MonsterInstance } from "../types/world.js";
import { monsterTrailSlots, NAMTRAIL } from "../world/hunting.js";
import { dllLine } from "../originals/text.js";

// F-111: sourced against `_CMD_TRACK` + `_TRACK_MONSTER` and oracle captures
// (2026-08-25, hninjtmp). CONFIRMED: the bare-verb syntax line, the ABSENCE of any tracking-skill gate
// (a 0-tracking char simply always fails the roll), the ABSENCE of an "is here" same-room branch (the
// DLL trail-walk excludes the current room, so a same-room target falls to the generic failure — the
// invented "{name} is here!" line is REMOVED), the single generic failure line, the SUCCESS line
// line (captured cross-room 2026-08-25), and the roll
// `GENRDN(0,100) < tracking` (roll(0,99) is its faithful mirror, cf. disarm.ts).
// WRITER LANDED (F-111, Source-Confirmed): monster instances now record a push-on-move breadcrumb
// trail via the shared `moveMonster` primitive (state.ts), exactly as the DLL bakes the push into
// `_MOVE_MONSTER`. The monster reader is `trackMonster` (driven clean 2026-10-26): the DLL trail holds the
// rooms ENTERED, so a tracker in the monster's birth room fails (SYS-monster-ai/track-trail-birth-room).
// LOOP-BACK REGIME (F-111, oracle-CONFIRMED 2026-08-27, fixtures/ninja/track-capture.json): the DLL
// `_TRACK_MONSTER`/`_TRACK_PLAYER` walk has NO break/return — it rolls
// `GENRDN(0,100) < tracking` INDEPENDENTLY for every trail slot equal to the tracker's room and
// `_TELL_USER`s once per success, so a target that looped back through your room prints MULTIPLE
// "went {dir}" lines (NEWEST exit first), each independently gated. CAPTURE: a mover entered the
// tracker's room twice (leaving south, then west) and a Tracking-120 tracker read TWO separate lines,
// newest-first, uncoalesced: "Hwardwarf went west from here.\nHwardwarf went south from here.".
// `trackPlayer` below loops every matching slot newest-first with an independent per-match roll
// and emits one line per success; the generic failure prints only if NOTHING matched (bVar1==false).
const NO_PROMPT = { noPrompt: true } as const;

export const trackCommand: CommandHandler = {
  name: "track",
  priority: 10,
  execute(ctx: CommandContext) {
    const target = ctx.args.trim();
    if (!target) {
      // _CMD_TRACK bare verb (_MARGC==1): PRF 0x1290:0x603 — captured 2026-08-25.
      ctx.send(`${C.bRed}${dllLine("11b8:603")}`);
      return;
    }

    // _CMD_TRACK: the room first (`find_action_target`, monsters and players, not self), several players = the
    // which-one list (rc 1: no delay, the prompt shows); then the whole realm (`find_any_action_target`). Every attempt after
    // that costs a delay and returns RC_NOPROMPT: the delay-end prompt is the only one
    // (live rob-live-branches.json delayVerbs).
    const found = lookupTrackTarget(ctx, target);
    if (found.options) return void ctx.send(ambiguityLines(found.options).join("\n")); // `_TERMINATE_MULTIPLE_MATCHES(0)`
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    ctx.player.actionDelay += 1;

    if (found.player) {
      trackPlayer(ctx, found.player);
      return NO_PROMPT;
    }

    if (found.monster) {
      trackMonster(ctx, found.monster.name, found.monster); // the line names `mon->name` (a random name too)
      return NO_PROMPT;
    }

    // No target found → DLL default case (0x1090:0x37d + 0x1290:0x61c), which the capture showed
    // renders the same generic failure as a missed roll — captured 2026-08-25.
    ctx.send(`${C.bRedNb}${dllLine("1118:1b8a")}`); // live n4a-track: 1;31 (no bg)
    return NO_PROMPT;
  },
};

/**
 * The target lookup of `cmd_track`, driven clean (fixtures/driven/track/track-lookup.json, commands/track.drivenTrace.test.ts)
 * the ROOM first (`find_action_target` with SRCH_MONSTERS|SRCH_USERS|SRCH_NOTSELF: monsters, then players; several players = the which-one list,
 * `options`, rc 1, no delay), then, only when the room found nothing, the REALM (`find_any_action_target`, : players in channel
 * order, then the monsters `find_monster_in_memory` answers). `{}` = nothing found (the failure line).
 * Driven clean over all 53 typed lines: the realm monster scan walks the DLL cache's slot order (world/monsterCache.ts). The DLL finds only
 * cached monsters; the engine keeps every monster resident (D-018, owner 2026-10-27).
 */
export function lookupTrackTarget(ctx: CommandContext, text: string): { player?: Player; monster?: MonsterInstance; options?: string[] } {
  const hit = findActionTarget(ctx, text, 0x83);
  if (hit.code & 0x20) return { options: hit.options };
  return hit.player || hit.monster ? { player: hit.player, monster: hit.monster } : findAnyActionTarget(ctx, text);
}

/**
 * `track_monster(monster, usrnum)`, driven clean (fixtures/driven/monster-trail/track-monster.json
 * commands/track.drivenTrace.test.ts): for each slot 1..9 of the monster's trail (`monsterTrailSlots`: the rooms it ENTERED, so the
 * room it was born in is not on it, F-111) whose room NUMBER is the tracker's room (no map compare), every exit of the tracker's room
 * whose destination number is the slot before it rolls `GENRDN(0,100) < tracking` (the draw only for such an exit) and prints one line
 * per success. There is no same-room test: a monster standing here that also passed through here earlier is tracked. Nothing found:
 * the failure line.
 */
function trackMonster(ctx: CommandContext, name: string, m: MonsterInstance): void {
  const rng = ctx.rng ?? defaultRng;
  const slots = monsterTrailSlots(m);
  const here = ctx.player.room;
  const exits = ctx.world.getRoom(here)?.template.exits;
  let found = false;
  for (let i = 1; i < NAMTRAIL; i++) {
    if (slots[i] !== here.x || !exits) continue;
    for (let j = 0; j < 10; j++) {
      const e = exits.find((x) => x.direction === j);
      if (!e || e.destination.x === 0 || e.destination.x !== slots[i - 1]) continue;
      if (rng.roll(0, 99) < ctx.player.tracking) {
        found = true;
        ctx.send(dllLine("1118:1bb4", name, DIRECTION_NAMES[j as Direction])); // DLL _TRACK_MONSTER PRF 0x1290:0x1bb4
      }
    }
  }
  if (!found) ctx.send(`${C.bRedNb}${dllLine("1118:1b8a")}`); // live n4a-track: 1;31 (no bg)
}

/**
 * `track_player(target, usrnum)`: for each slot 1..19 of the target's saved 20-room history (`Player.roomHistory`
 * +0x547 maps / +0x597 rooms, newest first, [0] = where it stands; `set_user_location` pushes every move that records history, so a
 * teleport or a text exit is on it too) whose room AND map are the tracker's, every exit of the tracker's room whose destination
 * NUMBER is the slot before it rolls `GENRDN(0,100) < tracking` (the draw only for such an exit; two exits to that room roll twice)
 * and prints one line per success. There is no same-room test: a target standing here that passed through here before is
 * tracked. Nothing found: the failure line. The history is saved with the character, so it survives a logoff.
 */
function trackPlayer(ctx: CommandContext, target: Player): void {
  const rng = ctx.rng ?? defaultRng;
  const history = target.roomHistory ?? [];
  const here = ctx.player.room;
  const exits = ctx.world.getRoom(here)?.template.exits;
  let found = false;
  for (let i = 1; i < Math.min(history.length, PLAYER_TRAIL_MAX); i++) {
    if (history[i].x !== here.x || history[i].map !== here.map || !exits) continue;
    for (let j = 0; j < 10; j++) {
      const e = exits.find((x) => x.direction === j);
      if (!e || e.destination.x === 0 || e.destination.x !== history[i - 1].x) continue;
      if (rng.roll(0, 99) < ctx.player.tracking) {
        found = true;
        ctx.send(dllLine("1118:1bb4", givenName(target), DIRECTION_NAMES[j as Direction])); // `tplr->firstname`
      }
    }
  }
  if (!found) ctx.send(`${C.bRedNb}${dllLine("1118:1b8a")}`); // live n4a-track: 1;31 (no bg)
}
