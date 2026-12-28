/**
 * SYS-platform-beta/party-auto-accept-invite-list (owner s613; AFK owner s631): a character's own list of given names whose
 * invite it joins by itself. The game's invite is the has-invited-you line (party.ts `inviteCommand`
 * captured live in multisession/aplus3.json) and the accept is the game's own `join <Name>` (`_CMD_FOLLOW`, party.ts
 * `followCommand`: the now-following line), the same line a player types. Every accept and every listed invite
 * left alone puts a client line in the terminal that names the inviter: a name is not a lasting identity (owner s613).
 *
 * Never accepted (owner s613/s631):
 * - in a fight (`GameState.inCombat`);
 * - on a trip (Travel's run) or on a loop or path (the automation runner);
 * - away: no key press or tap in this tab for 10 minutes. The headless autopilot (ADR-0027) never runs this at all: only the
 *   tab's `CharacterView` does, so a character on autopilot accepts nothing;
 * - already in a party: `join` drops this character's own invitees and leaves its leader (party.ts `followCommand`);
 * - while down (HP at 0 or below).
 *
 * Join Immediately (owner 2026-12-16, SYS-platform-beta/party-join-immediately): a name with its switch on (`partyJoinNow`) is
 * joined in a fight, idle, or on a trip, loop or path. The run is stopped first, or it would walk this character away from its
 * new leader. Two blocks stay: in a party (joining leaves it; invitees of one's own who haven't joined are no party), and down.
 * The autopilot still never joins anyone.
 * The decision is made when the invite arrives. An invite left alone stays open in the game (`_ADD_TO_GROUP` has no expiry), so
 * the player can still type `join <Name>`.
 */
import { useEffect, useRef } from "react";
import { inParty, type Party } from "@lazarus/automation/model/party";

/** No input for this long is away (owner s631). */
// cap: owner s631 away after ten minutes
export const AWAY_MS = 10 * 60_000;

export interface AcceptView {
  /** `GameState.invitesReceived`: invites seen, by the inviter's lower-cased given name. */
  invitesReceived: Readonly<Record<string, number>>;
  /** The profile's `partyAcceptFrom`. */
  list: readonly string[];
  /** The profile's `partyJoinNow`: the listed names joined at once. */
  joinNow: readonly string[];
  party: Party | null;
  inCombat: boolean;
  hp: number;
  /** Travel's run is going. */
  trip: boolean;
  /** A loop or path is running. */
  loop: boolean;
  /** When the player last pressed a key or tapped in this tab. */
  lastInputAt: number;
}

export interface AcceptStep {
  /** The `join` to send, or null when the invite is left alone. */
  command: string | null;
  /** The terminal line naming the inviter. */
  notice: string;
  /** A trip, loop or path to stop before the join is sent. */
  stopRun?: true;
}

const display = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

/** Why a listed invite is left alone now, as the end of a sentence; null = accept it. */
export function acceptBlock(v: AcceptView, now: number): string | null {
  if (v.inCombat) return "you're in a fight";
  if (v.trip) return "you're on a trip";
  if (v.loop) return "you're running a loop or path";
  if (now - v.lastInputAt >= AWAY_MS) return "you've been idle for 10 minutes";
  if (v.party && (v.party.following !== null || v.party.members.length > 0)) return "you're in a party";
  if (v.hp <= 0) return "your HP is 0 or below";
  return null;
}

/** As `acceptBlock`, for a name set to Join Immediately: only a party of one's own, or being down, is in the way. */
export function joinNowBlock(v: AcceptView): string | null {
  if (inParty(v.party)) return "you're in a party";
  if (v.hp <= 0) return "your HP is 0 or below";
  return null;
}

export class AutoAccept {
  /** Invite counts already answered, by lower-cased inviter; null until the first view (older invites are never taken). */
  private seen: Map<string, number> | null = null;

  next(v: AcceptView, now: number): AcceptStep[] {
    const fresh: string[] = [];
    if (this.seen === null) this.seen = new Map();
    else {
      for (const [k, c] of Object.entries(v.invitesReceived)) if (c > (this.seen.get(k) ?? 0)) fresh.push(k);
    }
    // A new connection starts the counts again; a count below the one seen is taken as the new base.
    this.seen = new Map(Object.entries(v.invitesReceived));
    const listed = new Set(v.list.map((n) => n.toLowerCase()));
    const atOnce = new Set(v.joinNow.map((n) => n.toLowerCase()));
    fresh.sort((a, b) => Number(atOnce.has(b)) - Number(atOnce.has(a))); // of two invites together, Join Immediately goes first
    const out: AcceptStep[] = [];
    let joined = false;
    for (const k of fresh) {
      if (!listed.has(k)) continue;
      const who = display(k);
      const block = joined ? "you've accepted another invite" : atOnce.has(k) ? joinNowBlock(v) : acceptBlock(v, now);
      if (block) {
        out.push({ command: null, notice: `Didn't auto-join ${who}'s party: ${block}.` });
        continue;
      }
      joined = true;
      if (v.trip || v.loop) {
        const run = v.trip ? "trip or loop" : "loop or path";
        out.push({ command: `join ${who}`, stopRun: true, notice: `Stopped your ${run} to auto-join ${who}'s party.` });
        continue;
      }
      out.push({ command: `join ${who}`, notice: `Auto-joined ${who}'s party.` });
    }
    return out;
  }
}

/**
 * The tab's auto-accept: steps `AutoAccept` on each new invite, sends its `join` through the runners' sender and puts its line in
 * the terminal. Key presses and taps anywhere in the tab count as input.
 */
export function useAutoAccept(
  v: Omit<AcceptView, "lastInputAt">,
  send: (command: string) => unknown,
  notice: (text: string) => void,
  now: () => number,
  stopRun: (why: string) => void,
): void {
  const accept = useRef(new AutoAccept());
  const lastInput = useRef(now());
  useEffect(() => {
    const touch = () => void (lastInput.current = now());
    window.addEventListener("keydown", touch, true);
    window.addEventListener("pointerdown", touch, true);
    return () => {
      window.removeEventListener("keydown", touch, true);
      window.removeEventListener("pointerdown", touch, true);
    };
  }, [now]);
  const view = useRef(v);
  view.current = v;
  useEffect(() => {
    for (const step of accept.current.next({ ...view.current, lastInputAt: lastInput.current }, now())) {
      notice(step.notice);
      if (step.stopRun) stopRun("Stopped: you joined a party.");
      if (step.command) send(step.command);
    }
  }, [v.invitesReceived]); // eslint-disable-line react-hooks/exhaustive-deps
}
