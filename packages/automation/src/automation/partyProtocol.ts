import { givenName, partyNames, type Party } from "../model/party.js";
import { tellOf, type PartyTell } from "../model/partySignal.js";
import type { KnownSpell } from "../model/stream/game-state.js";
import { healsMembers } from "./healList.js";
import { DEFAULT_PROFILE, type CombatProfile } from "./profile.js";

/**
 * SYS-platform-beta/client-party-protocol (owner 2026-10-25: both). The leader's runs hold their next move while a member is
 * below the leader's marks in the `party` push (what PARTY shows: H%, M%/K%, R/M), or has an outstanding `wait` on the party
 * channel (ADR-0032). A member's client sends those while it recovers; the information is what its player could say aloud.
 */
export type PartySettings = Partial<Pick<CombatProfile, "partyWaitHp" | "partyWaitMana" | "partyWaitResting" | "partySignal" | "partyWaitMinutes" | "partyHealBelow" | "healList" | "healListSeeded" | "healSpells" | "partyHeal">>;

export interface PartyView {
  party: Party | null;
  /** Party-channel `wait` signals not yet resumed, by lower-cased given name (`GameState.partyWaits`). */
  partyWaits: Readonly<Record<string, number>>;
  /** Each member's last party-channel `resume` (`GameState.partyResumes`). */
  partyResumes?: Readonly<Record<string, number>>;
  /** Members whose Resting/Meditating flag is a top-up that holds no one (`RestWatch`). */
  topUps?: ReadonlySet<string>;
  /** This character's spells: whether it can heal a member (party-auto-aid-downed). Absent = unknown (counts as a healer). */
  spells?: readonly KnownSpell[];
  /** Members' `buffs` reports (`GameState.partyBuffs`): `heals` says that member's client heals the party. */
  partyBuffs?: Readonly<Record<string, { up: readonly string[]; at: number; heals?: true }>>;
  /** Members seen down since they were last back at the HP mark (`DownWatch`). */
  downed?: ReadonlySet<string>;
  /** Members who dropped and left the party list (`DroppedMembers.down()`, lower-cased given names): the leader holds while they are down here. */
  dropped?: ReadonlySet<string>;
  /** The hold for a member our move dropped too heavy or held (`HeavyMembers.hold`, party-rejoin-after-drop; held, owner s648): "waiting for Mira: too heavy" / "waiting for Mira: held". */
  heavy?: string | null;
}

/**
 * SYS-platform-beta/party-auto-aid-downed: the members seen down (PARTY's H% at 0 or below) since they were last back at the
 * leader's HP mark. With no healer in the party, such a member holds the leader only while down (`partyHold`).
 */
export class DownWatch {
  private seen = new Set<string>();

  update(s: PartySettings, party: Party | null, dropped?: ReadonlySet<string>): ReadonlySet<string> {
    const mark = get(s, "partyWaitHp");
    const now = new Set<string>();
    for (const m of party?.members ?? []) {
      if (m.invited || typeof m.hpPct !== "number") continue;
      const key = givenName(m.name).toLowerCase();
      if (m.hpPct <= 0 || (this.seen.has(key) && m.hpPct < mark)) now.add(key);
    }
    // A dropped member out of the party list is down until they rejoin; back in it, their H% takes over (party-auto-aid-downed-leaves-party).
    for (const k of dropped ?? []) now.add(k);
    this.seen = now;
    return now;
  }
}

/** The party has a healer: this client heals members (a heal that reaches them, and the heal mark on), or a member says its client does. */
function hasHealer(s: PartySettings, v: PartyView): boolean {
  if (!v.spells) return true;
  if (healsMembers(s, v.spells, DEFAULT_PROFILE.partyHealBelow)) return true; // with a heal list, the list says
  return (v.party?.members ?? []).some((m) => !m.invited && v.partyBuffs?.[givenName(m.name).toLowerCase()]?.heals === true);
}

const get = <K extends keyof PartySettings>(s: PartySettings, k: K) => (s[k] ?? DEFAULT_PROFILE[k]) as NonNullable<PartySettings[K]>;

/**
 * SYS-platform-beta/party-hold-top-up-loop (tester #3, bugs #59): which members' Resting/Meditating flags (PARTY's
 * R/M) hold no one. A member tops up while the leader holds (party-wait-rests), so with "Wait While a Member Rests" on, the
 * leader held for the rest its own hold had started: a follower at full HP rested on to full mana, cast a song, rested again.
 * A rest counts only if it began while this leader did not hold, or held for that member itself (it rests because it is hurt),
 * and the member's client has not said `resume` since it began (its own marks are met; a protocol member that needs more says
 * `wait`). A player without the client is waited for as before.
 */
export class RestWatch {
  private started = new Map<string, { at: number; inHold: boolean }>();
  /** Whom the last hold was for (lower-cased given name), or "" for a hold for no member; null = not holding. */
  private heldFor: string | null = null;

  /** The members resting as a top-up now. `resumes`: `PartyView.partyResumes`. */
  update(party: Party | null, resumes: Readonly<Record<string, number>> | undefined, now: number): ReadonlySet<string> {
    const next = new Map<string, { at: number; inHold: boolean }>();
    const out = new Set<string>();
    for (const m of party?.members ?? []) {
      if (m.invited || !m.state) continue;
      const key = givenName(m.name).toLowerCase();
      const rest = this.started.get(key) ?? { at: now, inHold: this.heldFor !== null && this.heldFor !== key };
      next.set(key, rest);
      if (rest.inHold || (resumes?.[key] ?? -Infinity) >= rest.at) out.add(key);
    }
    this.started = next;
    return out;
  }

  /** The hold `partyHold` just gave ("waiting for Alda: H 30%"), or null: a rest that begins from here on during a hold for someone else is a top-up. */
  held(hold: string | null): void {
    this.heldFor = hold === null ? null : (hold.match(/^waiting for ([^:]+):/)?.[1].toLowerCase() ?? "");
  }
}

/** Why the leader should hold its next move ("waiting for Alda: H 32%"), or null to go on. Fighting is never held. */
export function partyHold(s: PartySettings, v: PartyView, now: number): string | null {
  const hp = get(s, "partyWaitHp");
  // A member who dropped and left the list holds the leader while down here, a fight excepted (it is never held).
  for (const k of v.dropped ?? []) if (hp > 0) return `waiting for ${k.charAt(0).toUpperCase()}${k.slice(1)}: down`;
  // A member too heavy (or held) to follow can't come at all, whatever the marks: the leader holds while it says so (`heavy` route).
  if (v.heavy) return v.heavy;
  const party = v.party;
  if (!party) return null;
  const mana = get(s, "partyWaitMana");
  // party-auto-aid-downed (owner s531): with no healer, a member who went down holds the leader only while down; above 0 HP
  // its own rest rules take over (auto-combat rests and asks the leader to wait).
  const healer = v.downed?.size ? hasHealer(s, v) : true;
  for (const m of party.members) {
    if (m.invited) continue;
    const who = givenName(m.name);
    if (hp > 0 && m.hpPct !== null && m.hpPct <= 0) return `waiting for ${who}: down`;
    const selfRest = !healer && v.downed!.has(who.toLowerCase());
    if (hp > 0 && m.hpPct !== null && m.hpPct < hp && !selfRest) return `waiting for ${who}: H ${m.hpPct}%`;
    if (mana > 0 && m.mana && m.mana.pct < mana) return `waiting for ${who}: ${m.mana.kind} ${m.mana.pct}%`;
    // A member left resting at full HP and mana isn't recovering: the game keeps the (Resting) flag until it acts, and auto-
    // combat stands still (SYS-platform-beta/party-wait-resume-stall: the leader waited ~2 min on a full member).
    const full = m.hpPct !== null && m.hpPct >= 100 && (!m.mana || m.mana.pct >= 100);
    // A top-up holds no one (party-hold-top-up-loop): the rest began while this leader held, or the member's client said `resume`.
    if (get(s, "partyWaitResting") && m.state && !full && !v.topUps?.has(who.toLowerCase())) return `waiting for ${who}: ${m.state === "R" ? "resting" : "meditating"}`;
  }
  const members = partyNames(party);
  const lapse = get(s, "partyWaitMinutes") * 60_000;
  for (const [who, at] of Object.entries(v.partyWaits)) {
    if (members.has(who) && now - at < lapse) {
      const named = party.members.find((m) => givenName(m.name).toLowerCase() === who);
      return `waiting for ${named ? givenName(named.name) : who}: asked to wait`;
    }
  }
  return null;
}

/** The member's side: `wait` to the leader when recovery starts, `resume` when it ends (party channel, ADR-0032). */
export class WaitSignal {
  /** What the leader was last told, and to whom. */
  private told: { leader: string; kind: "wait" | "resume" } | null = null;
  /** Out of that leader's party since (knocked down, say): a `wait` it still holds for is said again or taken back on rejoining. */
  private away = false;

  /** The signal to send now, or null. `recovering`: the runner is resting, meditating or healing. */
  next(s: PartySettings, party: Party | null, recovering: boolean): PartyTell | null {
    const leader = party?.following ?? null;
    if (!get(s, "partySignal")) {
      this.told = null;
      return null;
    }
    if (!leader) {
      this.away = true;
      return null;
    }
    const back = this.away;
    this.away = false;
    if (this.told && this.told.leader !== leader) this.told = null;
    if (recovering && (back || this.told?.kind !== "wait")) {
      this.told = { leader, kind: "wait" };
      return tellOf(leader, "wait");
    }
    if (!recovering && this.told?.kind === "wait") {
      this.told = { leader, kind: "resume" };
      return tellOf(leader, "resume");
    }
    return null;
  }
}

/**
 * The leader's side of a hold (SYS-platform-beta/party-wait-rests): `wait` to the whole party when the hold starts, so the
 * members rest too, and `resume` when it ends. Once per edge, not every tick.
 */
export class HoldSignal {
  private held = false;

  next(s: PartySettings, party: Party | null, holding: boolean): PartyTell | null {
    if (!get(s, "partySignal") || !party) {
      this.held = false;
      return null;
    }
    if (holding === this.held) return null;
    this.held = holding;
    return tellOf(null, holding ? "wait" : "resume");
  }
}

/** A member's side: its leader (the one it follows) asked the party to wait, and the ask hasn't lapsed or been resumed. */
export function leaderWaits(s: PartySettings, v: PartyView, now: number): boolean {
  const leader = v.party?.following;
  if (!leader || !get(s, "partySignal")) return false;
  const at = v.partyWaits[givenName(leader).toLowerCase()];
  return at !== undefined && now - at < get(s, "partyWaitMinutes") * 60_000;
}
