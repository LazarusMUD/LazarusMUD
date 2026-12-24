/**
 * SYS-platform-beta/client-runner-pure-modules slice 9: the open phase's choices (whether to open a fight, with which verb,
 * what the attack step means for the run, and backing off from a crowd) as pure functions over a plain input. `TravelRunner`
 * keeps the attacked flag, the blind watch, the stealth and weapon state and the party wait, and carries the step out.
 */

import type { AttackStep } from "../automation/combat.js";

export interface OpenFightIn {
  /** A foe here (seen, or an unseen striker named by its line). */
  foe: boolean;
  /** The crowd note when the room holds more than the crowd cap, else null. */
  crowd: string | null;
  /** The character is blind (automation-cure-blind-held, owner s648): the room it knows is stale. */
  blind: boolean;
  /** Something struck the run in this room. */
  attacked: boolean;
  /** The player's rules fight back here. */
  fightBack: boolean;
  /** The player's rules open on this foe. */
  opens: boolean;
  /** The foe is the one the run hunts (a key fight). */
  hunted: boolean;
}

/** Open a fight: a foe, no crowd; blind, only one striking it is answered; else the rules open it, it's hunted, or it struck. */
export function opensFight(i: OpenFightIn): boolean {
  if (!i.foe || i.crowd) return false;
  if (i.blind) return i.attacked && i.fightBack;
  return i.opens || i.hunted || (i.attacked && i.fightBack);
}

/** The opening verb: a backstab when stealth allows one and the player hasn't ruled it out for this foe. */
export function openVerb(i: { backstabs: boolean; noBackstab: boolean }): "a" | "bs" {
  return i.backstabs && !i.noBackstab ? "bs" : "a";
}

export type OpenStep =
  /** Stop the run with `why`. */
  | { kind: "stop"; why: string }
  /** Send nothing this decision; show `note`. */
  | { kind: "hold"; note: string }
  /** Nothing we fight with hurts it: walk on past it, showing `note`. */
  | { kind: "leave"; note: string }
  /** Send `command`, showing `note`. */
  | { kind: "send"; command: string; note: string };

/** What the combat layer's attack step means for the run against `foe`. */
export function openStep(a: AttackStep, foe: string): OpenStep {
  if (a.kind === "stop") return { kind: "stop", why: a.why };
  // live-noeffect-leave-stall: left by walking on, never by standing: a hold here had no end while the monster stayed.
  if (a.kind === "leave") return { kind: "leave", note: a.why };
  if (a.kind === "again") return { kind: "hold", note: `attacking ${foe} again next round` };
  return { kind: "send", command: a.command, note: `attacking ${foe}` };
}

/**
 * SYS-platform-beta/live-noeffect-leave-stall: how long the opening may hold in one room with no line sent and no fight on.
 * A hold is for the next round (`again`); one that outlasts three is not a wait, whatever made it.
 */
// cap: derived three combat rounds (CAST_ROUND_MS, automation/combat.ts)
export const OPEN_HOLD_MS = 15_000;

export interface OpenHold {
  room: string;
  /** When the hold began. */
  since: number;
  /** The run's last line number when it began: a line sent since starts the count again. */
  line: number;
}

export interface OpenHeldIn {
  hold: OpenHold | null;
  room: string;
  line: number;
  inCombat: boolean;
  now: number;
}

export type OpenHeld =
  /** Keep holding; `hold` is the count to keep (begun now, or carried). */
  | { kind: "hold"; hold: OpenHold }
  /** Held too long with nothing sent: walk on. */
  | { kind: "walkOn" };

/** The opening holds again this decision: wait on, or walk on once it has stood `OPEN_HOLD_MS` with nothing sent. */
export function openHeld(i: OpenHeldIn): OpenHeld {
  const h = i.hold;
  // A fight under way is not a stall: the count starts when it ends.
  if (!h || h.room !== i.room || h.line !== i.line || i.inCombat) return { kind: "hold", hold: { room: i.room, since: i.now, line: i.line } };
  return i.now - h.since >= OPEN_HOLD_MS ? { kind: "walkOn" } : { kind: "hold", hold: h };
}

export interface CrowdIn {
  crowd: string | null;
  blind: boolean;
  /** The combat layer says a rest or heal is due now. */
  recoveryNeeded: boolean;
}

export type CrowdStep =
  /** Not outnumbered (or blind, or a heal is due: recovery below handles it): on to the ground. */
  | { kind: "go" }
  /** Outnumbered and not fighting: show `note` (and keep it as the skip note), walk on away from them. */
  | { kind: "escape"; note: string };

export function crowdStep(i: CrowdIn): CrowdStep {
  if (i.crowd && !i.blind && !i.recoveryNeeded) return { kind: "escape", note: i.crowd };
  return { kind: "go" };
}
