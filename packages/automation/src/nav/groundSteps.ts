/**
 * SYS-platform-beta/client-runner-pure-modules slice 8: the ground phase's steps (a stale coin pile, the pickups, a route key,
 * party support) as pure functions over a plain input. `TravelRunner` keeps the pickup memory, the tries count, the party
 * support state and the heavy mark, makes the stateful reads in their old order, and carries the step out.
 */

import { READ_PACK } from "../automation/readPack.js";
import { LOOK_NOTE } from "../automation/partySupport.js";

export interface CoinRecheckIn {
  /** The not-here line named a coin pile on this ground list: someone took it first. */
  refused: boolean;
  /** The ground was already looked at again in this room. */
  relookedHere: boolean;
}

export type CoinRecheckStep =
  /** Nothing refused: on to the pickups. */
  | { kind: "go" }
  /** Forget the stale list and send a bare Enter once (automation-ground-refresh-enter: no `look` fallback). */
  | { kind: "recheck"; command: ""; note: string }
  /** A second refusal after the recheck: forget the list and leave this room's pickups. */
  | { kind: "giveUp" };

export function coinRecheckStep(i: CoinRecheckIn): CoinRecheckStep {
  if (!i.refused) return { kind: "go" };
  if (!i.relookedHere) return { kind: "recheck", command: "", note: "checking the ground again: someone took those" };
  return { kind: "giveUp" };
}

export interface PickupIn {
  /** The pickup plan's lines (get ..., in order). */
  commands: readonly string[];
  /** Something here won't fit under the carry limit. */
  overLimit: boolean;
  /** The player's Over the Limit setting. */
  rule: "skip" | "stop";
  /** The carry limit, % of the most the character can carry. */
  limit: number;
}

export type PickupStep =
  /** Nothing to pick up: on to the route key. */
  | { kind: "go" }
  /** Stop the run with `why`. */
  | { kind: "stop"; why: string }
  /** Send `lines` at once, then `command` as the step's own line. */
  | { kind: "pick"; lines: string[]; command: string; note: string };

export function pickupStep(i: PickupIn): PickupStep {
  if (i.overLimit && i.rule === "stop") {
    return { kind: "stop", why: `Stopped: what's here won't fit under your ${i.limit}% carry limit.` };
  }
  if (i.commands.length === 0) return { kind: "go" };
  return { kind: "pick", lines: i.commands.slice(0, -1), command: i.commands.at(-1)!, note: "picking up" };
}

export type RouteKeyStep =
  /** No key on the route here: on to party support. */
  | { kind: "go" }
  /** travel-route-keys: `get` the key, then the pack is read, so the door ahead is judged with it (`use <key> <dir>`). */
  | { kind: "key"; line: string; command: typeof READ_PACK; note: string };

export function routeKeyStep(doorKey: string | null): RouteKeyStep {
  if (!doorKey) return { kind: "go" };
  return { kind: "key", line: `get ${doorKey}`, command: READ_PACK, note: `picking up the ${doorKey} for a door ahead` };
}

export interface AidIn {
  /** Party support's look line, when it asked for one. */
  look: string | null;
  /** Party support's next aid (heal, cure, a note with no line). */
  help: { note: string; command?: string | null } | null;
}

export type AidStep =
  /** Nothing from party support: the phase is done. */
  | { kind: "go" }
  /** Send party support's look. */
  | { kind: "look"; command: string; note: string }
  /** Show `note`; send `command` when there is one, else the decision ends with no line. */
  | { kind: "help"; note: string; command: string | null };

export function aidStep(i: AidIn): AidStep {
  if (i.look !== null) return { kind: "look", command: i.look, note: LOOK_NOTE };
  if (i.help) return { kind: "help", note: i.help.note, command: i.help.command || null };
  return { kind: "go" };
}
