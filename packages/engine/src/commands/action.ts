import type { CommandContext } from "./dispatch.js";
import type { ActionTemplate } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { sprStrings } from "../data/messages.js";
import { substituteStatline } from "./statline.js";
import { dropResidue, C } from "./colors.js";
import { givenName } from "../player/names.js";
import { ljnsame } from "./items.js";
import { findActionTarget } from "./actionTarget.js";

/**
 * The social actions (WCCACTS): `_HANDLE_LJN_ACTIONS`, reached from the unparsed-input
 * route before speech. SYS-actions-emotes/observers, SYS-command-parsing/action-target. Live: aplus3.json (2026-10-14).
 *
 * - The action is the FIRST word, `SAMEAS` (exact, no abbreviation: F-022 `smi` is speech) against the action table
 *   (`_FIND_MUD_ACTION`). Its record's flags word (+0x38e) says which forms exist: 1 single, 2 a player, 4 a monster,
 *   8 a carried item, 0x10 a room item. A form the action lacks falls to speech.
 * - The bare form's room line takes the actor's name and possessive (: "his"/"her" by the gender
 *   letter at +0x7b9) (driven: configs/ljn_actions.json, all 64 rows).
 * - Every text goes through `_SUBSTITUTE_STRING` for the ACTOR (the stat-line codes: %i the actor's name, %p/%P, %h,
 *   colours, ...; %t = the target's name, "nothing" bare), then `spr()` fills each %s with the names in the slot's
 *   order (`sprStrings`). The bare form's own line skips spr(): its %s and %% print as typed. Driven:
 *   SYS-actions-emotes/action-text-codes-engine-differs (configs/action_text_codes.json, every code x all 11 slots).
 * - Every form first clears the actor's hide and sneak (+0x5ec, +0x6e2 & 4). Each line is green (the viewer's palette
 *   slot), the actor's then the target's own (`userToOtherUser`, with its prompt), then the room minus both.
 * - A self-target: no other match and the text names the actor (`_H_LJNSAME`), so the actor reads both lines.
 * - A hidden or sneaking player is no target (the DLL's 0x6e2 & 4 sneak bit; the actor's own name excepted).
 * - Not modelled: player+0x6ee & 2 (the actor's actions off): no-finding: no SET option or command writes it (only
 *   `_HANDLE_LJN_ACTIONS` reads it); the spellbook category (flag 0x20 -> mask 0xf017) is no shipped action's.
 */
export function tryAction(cmd: string, args: string, ctx: CommandContext): boolean {
  const matched: ActionTemplate | undefined = ctx.gameData.actions.get(cmd.toLowerCase());
  if (!matched) return false;
  const p = ctx.player;
  const flags = matched.flags ?? 0xffff; // no flags word extracted: every form allowed (older data)
  const me = givenName(p);
  const race = ctx.gameData.races.get(p.raceId);
  const cls = ctx.gameData.classes.get(p.classId);
  const expSum = race && cls ? race.expModifier + cls.expModifier : undefined; // %X, as the custom statline
  /** substitute_string(text, actor, title) then, unless the slot skips it, spr(text, ...names, ""). */
  const say = (text: string, title: string | undefined, names: string[] | null): string => {
    const expanded = substituteStatline(text, p, { expSum, title });
    return `${C.greenReset}${names ? sprStrings(expanded, names) : expanded}`;
  };

  if (!args) {
    if (!(flags & 1)) return false;
    unhide(p);
    ctx.send(say(matched.singleToUser, undefined, null));
    if (matched.singleToRoom) ctx.sendToRoom(say(matched.singleToRoom, undefined, [me, possessive(p)]), true, undefined, true); // TRB_SIGHT
    return true;
  }

  const mask = (flags & 2 ? 2 : 0) | (flags & 4 ? 1 : 0) | (flags & 8 ? 4 : 0) | (flags & 0x10 ? 0x10 : 0);
  // The lookup text is the parsed MARGV[1]: the FIRST word after the action, not the rest of the line (driven X-spiked-iron-*:
  // "smile iron staff" looks up "iron", which answers two floor items, so the line is speech).
  const word = args.trim().split(/\s+/)[0];
  const target = findTarget(ctx, word, mask);
  dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
  if (target.ambiguous) return false;

  switch (target.kind) {
    case "none":
    case "player": {
      if (!(flags & 2)) return false;
      const t = target.kind === "player" ? target.player : ljnsame(word, me) ? p : null;
      if (!t) return false;
      if (t !== p && (t.hidden || t.sneaking)) return false;
      unhide(p);
      const them = givenName(t);
      ctx.send(say(matched.userToUser, them, [them]));
      const line = say(matched.userToOtherUser, them, [me]);
      if (t === p) {
        ctx.sendPrompt?.();
        ctx.send(line);
      } else {
        ctx.sendToPlayer(t.id, line);
        ctx.heardActing?.(t.id, [p.id]); // party-sneak-member-seen-acting
      }
      tellRoomExcept(ctx, say(matched.userToRoom, them, [me, them]), t);
      return true;
    }
    case "monster": {
      if (!(flags & 4)) return false;
      unhide(p);
      const name = target.name;
      ctx.send(say(matched.monsterToUser, name, [name]));
      ctx.sendToRoom(say(matched.monsterToRoom, name, [me, name]), true, undefined, true); // TRB_SIGHT
      return true;
    }
    case "inventory": {
      if (!(flags & 8)) return false;
      unhide(p);
      const name = target.name;
      ctx.send(say(matched.inventoryToUser, name, [name]));
      // the actor's possessive between the actor and the item (action `smile`, its inventoryToRoom line)
      ctx.sendToRoom(say(matched.inventoryToRoom, name, [me, possessive(p), name]), true, undefined, true); // TRB_SIGHT
      return true;
    }
    case "floor": {
      if (!(flags & 0x10)) return false;
      unhide(p);
      const name = target.name;
      ctx.send(say(matched.floorItemToUser, name, [name]));
      ctx.sendToRoom(say(matched.floorItemToRoom, name, [me, name]), true, undefined, true); // TRB_SIGHT
      return true;
    }
  }
  return false;
}

function unhide(p: Player): void {
  p.hidden = false;
  p.sneaking = false;
}

/** `(usrnum,...)`: his / her by the player's gender (the engine's 1 = female). */
function possessive(p: Player): string {
  return p.gender === 1 ? "her" : "his";
}

/** `_TELL_ROOM(..., actor, target,..., TRB_SIGHT)`: everyone in the actor's room but the actor and the target, blinded players skipped. */
function tellRoomExcept(ctx: CommandContext, text: string, target: Player): void {
  const room = ctx.world.getRoom(ctx.player.room);
  if (!room) return;
  const blind = new Set(ctx.world.allPlayers().filter((o) => o.blind).map((o) => o.id));
  for (const pid of room.players) {
    if (pid === ctx.player.id || pid === target.id) continue;
    if (blind.has(pid)) continue; // ST_BLIND skipped: TRB_SIGHT
    ctx.sendToPlayer(pid, text);
    ctx.heardActing?.(pid, [ctx.player.id, target.id]); // party-sneak-member-seen-acting: "X <verb>s at Y" prints both
  }
}

type ActionTarget =
  | { kind: "none"; ambiguous: boolean }
  | { kind: "player"; player: Player; ambiguous: boolean }
  | { kind: "monster" | "inventory" | "floor"; name: string; ambiguous: boolean };

/**
 * `_FIND_ACTION_TARGET` over the action's category mask (monsters 0x01, players 0x02, carried 0x04, room items 0x10): the shared
 * finder (`actionTarget.ts`), so ONE match counter runs across every category and an exact name zeroes it. Two or more counted
 * hits that did not end on a monster are the "multiple matches" bit (0x20), which the action caller treats as no action at all.
 * Driven: action.drivenTrace.test.ts X-* (SYS-command-parsing/action-target-shared-count).
 */
function findTarget(ctx: CommandContext, text: string, mask: number): ActionTarget {
  const t = findActionTarget(ctx, text, mask);
  const ambiguous = (t.code & 0x20) !== 0;
  switch (t.code & ~0x20) {
    case 1:
      return { kind: "player", player: t.player!, ambiguous };
    case 2:
      return { kind: "monster", name: t.monster!.name, ambiguous };
    case 8:
      return { kind: "inventory", name: t.itemName!, ambiguous };
    case 4:
      return { kind: "floor", name: t.itemName!, ambiguous };
  }
  return { kind: "none", ambiguous };
}
