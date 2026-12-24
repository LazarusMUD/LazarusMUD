import { givenName, type Party } from "../model/party.js";
import { tellHeavy, type PartyTell } from "../model/partySignal.js";

/**
 * SYS-platform-beta/follower-left-behind-other-causes, the member's side (ADR-0032 amendments, owner s847 and s849): whatever ended
 * its follow or took it away from its leader, unless it asked to leave, its client says `lost` to that leader and takes that
 * leader's next invite. No cause is looked for: the server knows whether somebody chose the end, and then passes nothing on
 * (net/partySignal.ts); it never says so here, and neither does this.
 *
 * Two ways in: the follow is over (`LOST_AFTER_MS`), or it still follows but the leader has not been here for `APART_AFTER_MS` (a
 * teleport takes a member off the leader's list, not the leader off the member). A drop at 0 HP, for weight or held is said by its own
 * watch (`Rejoin`, `HeavyRejoin`), which comes first (`taken`). Following someone else, or a death, ends it.
 */
export interface LostView {
  party: Party | null;
  roomPlayers: readonly string[];
  hp: number;
  /** `GameState.invitesReceived`: invites seen, by the inviter's lower-cased given name. */
  invitesReceived?: Readonly<Record<string, number>>;
  /** `GameState.sessionDeaths`; absent = not known. */
  deaths?: number;
}

/** A follow that ended is said this long after, so a drop's own line or a death arrives first. */
// cap: safety settle time for the drop, heavy and death lines of the same end
const LOST_AFTER_MS = 3000;
/** Still following, the leader not here for this long: more than a step's lag. */
// cap: safety longer than a follower's own move takes
const APART_AFTER_MS = 5000;
/** A `leave` this soon before the follow ended is what ended it. */
// cap: safety window to tie a typed leave to the end of the follow
const ASKED_MS = 10_000;
/** `lost` is said again this often, for a leader whose client started later or who went past. */
// cap: safety one signal a minute, as a downed member's
const SAY_EVERY_MS = 60_000;
/** Not said, and no invite taken, after this long. */
// cap: safety three times the leader's ten-minute wait for an answer
const LOST_FOR_MS = 30 * 60_000;
/** Still following, with the leader here again: its invite is waited for this long. */
// cap: safety the leader's own wait for a join
const MET_MS = 60_000;

const key = (name: string): string => givenName(name).toLowerCase();

export class LostFollow {
  private leader: string | null = null;
  private endedAt: number | null = null;
  private awayAt: number | null = null;
  private askedAt = -Infinity;
  private deaths: number | null = null;
  private lost: { leader: string; at: number; saidAt: number | null; metAt: number | null; partedAt: number | null; joined: boolean } | null = null;
  private invites = new Map<string, number>();
  private invitedAt = new Map<string, number>();

  /** A command this character sent: LEAVE, or FOLLOW alone, is an end it asked for. (A shorter form missed here is dropped by the server.) */
  sent(command: string, now: number): void {
    if (/^\s*(?:lea(?:ve?)?|foll?(?:ow?)?)\s*$/i.test(command)) this.askedAt = now;
  }

  /** It asked to leave just now. */
  asked(now: number): boolean {
    return this.askedAt >= now - ASKED_MS;
  }

  /** The `join` due now, or null. `taken`: another watch has this drop. */
  next(v: LostView, taken: boolean, now: number): string | null {
    if (v.deaths !== undefined) {
      if (this.deaths !== null && v.deaths > this.deaths) this.forget();
      this.deaths = v.deaths;
    }
    const following = v.party?.following ?? null;
    if (following) this.follows(following, v, now);
    else if (this.leader) this.alone(now);
    const l = this.lost;
    for (const [k, c] of Object.entries(v.invitesReceived ?? {})) {
      if (c > (this.invites.get(k) ?? 0)) {
        this.invitedAt.set(k, now);
        // A join the leader's list had no place for never took: its fresh invite lets one go again.
        if (l && k === key(l.leader)) l.joined = false;
      }
      this.invites.set(k, c);
    }
    if (!l || taken || l.joined || v.hp <= 0 || !this.live(l, now)) return null;
    if ((this.invitedAt.get(key(l.leader)) ?? -Infinity) < l.at) return null;
    l.joined = true;
    return `join ${givenName(l.leader)}`;
  }

  /** The `lost` to that leader, when one is due. */
  tell(taken: boolean, now: number): PartyTell | null {
    const l = this.lost;
    if (!l || taken || l.metAt !== null || !this.live(l, now)) return null;
    // Met since it was last said, and parted again: a new loss, said as soon as a first one is.
    const again = l.partedAt !== null && l.saidAt !== null && l.partedAt > l.saidAt && now - l.partedAt >= APART_AFTER_MS;
    if (l.saidAt !== null && now - l.saidAt < SAY_EVERY_MS && !again) return null;
    l.saidAt = now;
    return tellHeavy(givenName(l.leader), "lost");
  }

  private follows(following: string, v: LostView, now: number): void {
    // Following again: the join took, or it follows someone else.
    if (this.endedAt !== null || !this.leader || key(following) !== key(this.leader)) this.forget();
    this.leader = following;
    if (v.roomPlayers.some((p) => key(p) === key(following))) {
      this.awayAt = null;
      if (!this.lost) return;
      this.lost.metAt ??= now;
      if (now - this.lost.metAt > MET_MS) this.lost = null;
      return;
    }
    this.awayAt ??= now;
    if (this.lost) this.part(this.lost, now);
    else if (now - this.awayAt >= APART_AFTER_MS) this.lost = lostFrom(following, this.awayAt);
  }

  private alone(now: number): void {
    this.endedAt ??= now;
    if (this.askedAt >= this.endedAt - ASKED_MS) return this.forget();
    if (this.lost) this.part(this.lost, now);
    else if (now - this.endedAt >= LOST_AFTER_MS) this.lost = lostFrom(this.leader!, this.endedAt);
  }

  /** With its leader no longer, after it was. */
  private part(l: NonNullable<LostFollow["lost"]>, now: number): void {
    if (l.metAt !== null) l.partedAt = now;
    l.metAt = null;
  }

  private forget(): void {
    this.leader = this.endedAt = this.awayAt = this.lost = null;
  }

  private live(l: { at: number }, now: number): boolean {
    return now - l.at <= LOST_FOR_MS;
  }
}

const lostFrom = (leader: string, at: number) => ({ leader, at, saidAt: null, metAt: null, partedAt: null, joined: false });
