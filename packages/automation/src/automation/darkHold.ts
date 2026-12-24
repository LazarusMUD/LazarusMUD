import type { LightRuleState } from "./buffs.js";
import { lampDue } from "./carriedLight.js";
import { READ_ROOM } from "./readPack.js";

/**
 * SYS-platform-beta/runner-dark-light-retry (owner s650: an L10 Ranger's starlight fizzled three times and the run walked on in
 * the dark). The light step of the runner's priority order (`mmud/docs/ideas/runner-defend-first.md`: defend, light, recover,
 * search, move): standing in a room too dark to see in, with a light rule of its own that is down, the run never moves. It casts
 * the light again each round until it takes (a fizzle is and spends half the mana, engine
 * commands/castNoTarget.ts, driven), and when the mana is short of a cast it lights a carried light once, else leaves the rest to
 * the player's rest settings (the recovery step), else stops with a plain reason. It yields to a fight (defend comes first).
 *
 * Pure: the caller (nav/travel.ts) passes what it knows and sends what this returns. A character with no light rule is not held
 * (an unlit character goes round a dark room, `nav-route-dark-search-exit`) unless it has a party (below) or a carried light:
 * SYS-platform-beta/automation-carried-light (owner s870) lights that once (`carriedLight.ts` `lampDue`), then walks on.
 *
 * SYS-platform-beta/party-light-request (owner s650): a character in a party with no light of its own to cast (no light rule, or
 * one short of mana with no carried light) asks the party (`BuffKeeper.askLight`, the `light` signal) and holds where it stands.
 * A cast light counts for every player in the room (engine commands/light.ts `playerRoomLight`; get_light_level sums
 * every player's light), so a member answers by casting its own light here (its `BuffKeeper.lightNow`), not "on" the asker. The
 * hold reads the room silently (`READ_ROOM`, automation-look-silent) every PARTY_LIGHT_LOOK_MS: once it can be seen, the stream types
 * the one real `look` (`lookAgain`), the room is shown with its name and the walk goes on; a still-dark one counts as a new too-dark
 * line, which asks again. No light by PARTY_LIGHT_WAIT_MS: the hold lapses (`PartyLightWait`) and
 * the solo answer stands; a lapse ends party holds for the rest of the run, so a party with no light caster costs one wait.
 */
export interface DarkHoldView {
  /** The room you stand in printed the too-dark line, and no named room since (`GameState.roomDark`); absent = not known. */
  roomDark?: boolean;
  /** A fight is on here (engaged, or struck): defend first, so the hold yields. */
  engaged: boolean;
  /** `BuffKeeper.lightRule`: null = no light rule this character can cast. */
  rule: LightRuleState | null;
  /** What `BuffKeeper.lightNow` answered this round: a cast to send, a note only (the round's cast is spent), or null. */
  cast: { command: string | null; note: string } | null;
  /** The strongest light carried (`TravellerOf.lamp`), or null. */
  lamp: string | null;
  /** A carried light is already lit (`carriedLight.ts` `lampLitOf`): never lit again; still dark with it, it is not enough. */
  lampLit?: boolean;
  /** This room's `light <lamp>` was already sent (a carried light is tried once per room). */
  lampTried: boolean;
  /** The recovery step wants a rest by the player's own Rest Until marks. */
  restDue: boolean;
  /** `PartyLightWait.view`: the party was asked for light in this room and the wait is on; null/absent = no party wait. */
  partyLight?: PartyLightView | null;
}

/** The leader's wait for a party member's light in this room. */
export interface PartyLightView {
  /** A fresh look is due (PARTY_LIGHT_LOOK_MS since the last, or the first in this room after a wait). */
  lookDue: boolean;
}

export type DarkHoldStep =
  | { kind: "cast"; command: string; note: string }
  | { kind: "light-item"; command: string; note: string }
  | { kind: "wait"; note: string }
  | { kind: "look"; command: string; note: string }
  | { kind: "stop"; why: string };

/** What the party-light hold shows. */
export const PARTY_LIGHT_NOTE = "waiting for a party member's light";

/**
 * Whether this character's own light can't answer this dark room, so the party is asked and waited for (party-light-request):
 * no light rule at all, or one that is down and short of mana with no carried light (a carried light is lit first: it costs
 * nothing). A cast still to come or held for the next round is the character's own answer.
 */
export function wantsPartyLight(v: Omit<DarkHoldView, "engaged" | "restDue" | "partyLight">): boolean {
  if (v.roomDark !== true) return false;
  if (lampUnlit(v)) return false;
  if (!v.rule) return true;
  if (v.rule.up || v.cast) return false;
  return v.rule.manaShort;
}

/** A carried light is this room's answer and not sent yet (automation-carried-light): lit before the party is asked. */
function lampUnlit(v: Omit<DarkHoldView, "engaged" | "restDue" | "partyLight">): boolean {
  return !v.lampTried && lampDue({ roomDark: v.roomDark, rule: v.rule, cast: v.cast, lamp: v.lamp, lampLit: !!v.lampLit });
}

export function darkHold(v: DarkHoldView): DarkHoldStep | null {
  if (v.roomDark !== true || v.engaged) return null;
  if (v.partyLight && wantsPartyLight(v)) {
    return v.partyLight.lookDue ? { kind: "look", command: READ_ROOM, note: PARTY_LIGHT_NOTE } : { kind: "wait", note: PARTY_LIGHT_NOTE };
  }
  if (!v.rule && lampUnlit(v)) return { kind: "light-item", command: `light ${v.lamp}`, note: `lighting your ${v.lamp}` };
  if (!v.rule || v.rule.up) return null;
  if (v.cast?.command) return { kind: "cast", command: v.cast.command, note: v.cast.note };
  if (v.cast) return { kind: "wait", note: v.cast.note };
  // The keeper answers nothing with the mana there only for a too-dark line it already spent with no fade since in this room (a
  // light that wears off here is cast again: runner-light-fade-in-room): no hold for ever on it; the next room's too-dark line
  // brings the cast back (automation-light-late-recast).
  if (!v.rule.manaShort) return null;
  if (v.lampTried) return null; // the carried light is lit: the room is seen again on the next move's room text
  if (lampUnlit(v)) return { kind: "light-item", command: `light ${v.lamp}`, note: `lighting your ${v.lamp}: not enough mana for ${v.rule.name}` };
  if (v.restDue) return null; // the recovery step rests by the player's settings, then the light is cast
  return { kind: "stop", why: `Stopped: this room is too dark to go on, and your mana is too low to cast ${v.rule.name}.` };
}

/**
 * Whether the light step holds the run in place (tier 2 of `stepOrder`): `darkHold` answers a step, or would but for a rest the
 * player's marks call for (the rest is then taken in place, never on a walk back: runner-defend-first-foundation). The fight is
 * not read here: tier 1 outranks it.
 */
export function darkHeld(v: Omit<DarkHoldView, "engaged" | "restDue">): boolean {
  if (v.partyLight && wantsPartyLight(v)) return true;
  if (!v.rule && lampUnlit(v)) return true;
  if (v.roomDark !== true || !v.rule || v.rule.up) return false;
  if (v.cast) return true;
  return v.rule.manaShort && !v.lampTried;
}

/** How long the leader waits in a dark room for a member's light before the solo answer stands (a follower is there at once; a
 * cast that fizzles is tried again each round). */
// cap: safety wait for a party member's light cast, a few rounds and a fizzle or two
export const PARTY_LIGHT_WAIT_MS = 30_000;
/** How often the waiting leader looks again to see whether the room is lit (the cast's light shows only on a fresh room view). */
// cap: engineering poll interval for re-viewing the room while held for a party light
export const PARTY_LIGHT_LOOK_MS = 5_000;

/**
 * The clock of the party-light hold (party-light-request). `view` is called only when the hold is wanted (`wantsPartyLight`) and
 * the party has members: it starts the wait in a new room, says when to look again, and lapses it after PARTY_LIGHT_WAIT_MS.
 * A lapse is kept for the run: the party had no light to give, so later dark rooms get the solo answer at once.
 */
export class PartyLightWait {
  private room: string | null = null;
  private since = 0;
  private lookedAt = 0;
  private lapsed = false;

  view(room: string | null, members: number, now: number, lampLit = false): PartyLightView | null {
    if (this.lapsed || members === 0 || room === null) return null;
    if (room !== this.room) {
      this.room = room;
      this.since = now;
      // The room's own too-dark line is the first look; after a carried light was lit here (automation-carried-light) the room
      // is looked at once: lit, the walk goes on; still dark, the party is asked.
      this.lookedAt = lampLit ? -Infinity : now;
    }
    if (now - this.since >= PARTY_LIGHT_WAIT_MS) {
      this.lapsed = true;
      return null;
    }
    return { lookDue: now - this.lookedAt >= PARTY_LIGHT_LOOK_MS };
  }

  /** No wait wanted this decision (lit, the own light answers, or a fight): the next dark room starts a fresh wait. */
  idle(): void {
    this.room = null;
  }

  /** The look `darkHold` asked for was sent. */
  looked(now: number): void {
    this.lookedAt = now;
  }

  /** Whether the wait lapsed this run. */
  get gaveUp(): boolean {
    return this.lapsed;
  }
}
