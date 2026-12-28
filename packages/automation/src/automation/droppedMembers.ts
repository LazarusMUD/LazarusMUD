import { givenName, type Party } from "../model/party.js";
import { tellHeavy, tellLeader, type HeavyState, type LeaderState, type PartyTell } from "../model/partySignal.js";
import { LostFollow } from "./lostFollow.js";
import { BankHost, BankRequest, type StoreOf } from "./partyBank.js";
import { TypedLines } from "./typedLines.js";

/**
 * SYS-platform-beta/party-auto-aid-downed-leaves-party: the game removes a member from the group when they drop (check_kill_user
 * at HP < 1, engine `killIfDead` -> `stopFollowing`), so a downed member vanishes from every `party` push and
 * only the room's drop line (`GameState.playerDrops`) says so. This remembers who was in the last party
 * view and marks the ones that dropped as "down here" until they are back in the list above 0 HP or gone from the room.
 *
 * A room too dark to see in lists no players, yet the drop line still reaches everyone in it (party-auto-aid-live-setup, s539:
 * the leader on Main Road's dark rooms never held). There the line itself says the member is here: the mark holds until they are
 * back in the list, this character is in another room, or the rejoin window has passed (nothing in the dark says they left).
 *
 * party-auto-aid-dark-mark-lapse (s541 live run 1: M deep below 0 in the dark, the leader's mark lapsed at ten minutes and it
 * fought on): aid climbs one HP a slow tick from any depth, so no fixed bound is right. The downed member's client says it is
 * still down on the party channel (`down`, ADR-0032 amendment owner s541; `Rejoin.downPing`), and in the dark the mark holds
 * while those come: past the ten minutes it lapses `PING_LAPSE_MS` after the last one. A member missing from the game's online
 * list is gone, dark or not. The lapse is checked on the runners' poll too (`down(now)`), not only on a state change.
 *
 * party-auto-aid-reinvite-after-long-down (s542 live: after a long down M's `join` found no invite): while M is down each check at
 * HP <= 0 runs `_REMOVE_FROM_GROUP` and wipes the leader's invite, and in the dark the leader can't see M get up. M's client says
 * `up` once on getting up (ADR-0032 amendment owner 2026-11-22; `Rejoin.upPing`); a new `up` from a marked member invites it once
 * more, and keeps a dark mark from lapsing as a `down` would.
 */
export interface DropsView {
  party: Party | null;
  roomPlayers: readonly string[];
  /** `GameState.playerDrops`: the drop lines seen, by lower-cased given name. */
  playerDrops?: Readonly<Record<string, number>>;
  /** `GameState.roomDark`: the room you stand in is too dark to see who is in it; absent = not known. */
  roomDark?: boolean;
  /** The room you stand in; absent or null = not known (a mark made then is never tied to a room, and none is cleared). */
  room?: string | null;
  /** `GameState.downPings`: the last `down` signal from each member who dropped from us (lower-cased given name). */
  downPings?: Readonly<Record<string, number>>;
  /** `GameState.upPings`: the last `up` signal from each member who dropped from us (lower-cased given name). */
  upPings?: Readonly<Record<string, number>>;
  /** DEATHHP in force (`ServerOptions.deathHp`); absent = not known. */
  deathHp?: number;
  /** Lower-cased given names in the game's online list; null or absent = not known (nothing is cleared by it). */
  online?: readonly string[] | null;
  /** `GameState.kicked`: UNINVITE's done line seen, by the member's lower-cased given name (left-party-invited-back). */
  kicked?: Readonly<Record<string, number>>;
  /** `GameState.heavyCalls`: the `heavy` route's last state from each member our move dropped for weight (lower-cased given name). */
  heavyCalls?: Readonly<Record<string, { state: HeavyState; at: number; count: number; room?: string }>>;
}

/**
 * How long a follow's end and a drop line still go together: a member gone from the list is remembered this long (`wasLed`),
 * and a member's own follow ending this soon before its or its leader's drop line is taken as broken by that drop (`Rejoin`).
 * It no longer tells a leave from a drop on the leader's side (SYS-platform-beta/left-party-invited-back): order does that.
 */
// cap: safety window to pair a follow's end with a drop line
const DROP_WINDOW_MS = 10_000;
/** Rejoin only within this long of getting back up (of the drop, if never seen down); a mark made in the dark lapses this long after the drop. */
// cap: safety how long a dropped member may rejoin
const REJOIN_MS = 10 * 60_000;
/** A downed member's client says `down` this often while it waits to rejoin (owner s541: about every 60 s). */
// cap: owner s541 ping about every 60 s
const PING_EVERY_MS = 60_000;
/** Past `REJOIN_MS`, a dark mark lapses this long after the member's last `down` (owner s541: about three minutes). */
// cap: owner s541 about three minutes without a reply
const PING_LAPSE_MS = 3 * 60_000;

export class DroppedMembers {
  /** Non-invited names (lower-cased given) in the last party view, and the spelling the party gave. */
  private members = new Map<string, string>();
  /** Remembered members now missing from the list, and when they left. */
  private left = new Map<string, { at: number; display: string }>();
  /** Drop counts already processed. */
  private counts = new Map<string, number>();
  /** UNINVITE lines already processed (`DropsView.kicked`). */
  private kicks = new Map<string, number>();
  private marks = new Map<string, { count: number; display: string; gone: boolean; room: string | null | undefined; at: number }>();
  private invited = new Map<string, number>();
  /** This character led the last party it saw (nobody to follow, others in it). */
  private led = false;
  /** The room at the last update was too dark to list players (the time lapse applies only then). */
  private dark = false;
  private pings: Readonly<Record<string, number>> = {};
  private ups: Readonly<Record<string, number>> = {};
  /**
   * Marks the dark lapse took, still not seen up or gone (SYS-platform-beta/long-wait-hung-up-inactive): only a dropped member's
   * leader gets its `down` pings, so a fellow member's mark lapses while the party still waits. The inactivity alert alone reads it.
   */
  private lapsed = new Map<string, string>();
  /** Members this character led who were marked down in a room it has just left (its own move was already on its way). */
  private behind: { name: string; display: string; room: string }[] = [];
  /** Marked members just gone from the room's list: a new room's list comes before its room push, so the next room says which it was. */
  private unseen = new Map<string, { display: string; room: string; at: number }>();
  /** The lowest HP a live character can have here (the server's death HP), or null = not known (heal-knocked-out-member). */
  deepest: number | null = null;
  /** The `up` each marked member's last invite answered (an `up` newer than this invites again). */
  private upInvited = new Map<string, number>();

  update(v: DropsView, now: number): void {
    const names = new Set(v.roomPlayers.map((p) => p.toLowerCase()));
    const dark = v.roomDark === true;
    this.dark = dark;
    if (v.downPings) this.pings = v.downPings;
    if (v.upPings) this.ups = v.upPings;
    if (v.deathHp !== undefined) this.deepest = v.deathHp;
    const online = v.online && v.online.length ? new Set(v.online) : null;
    const here = (k: string) => (names.has(k) || dark) && (!online || online.has(k));
    const cur = new Map<string, string>();
    /** Listed above 0 HP (or H% unknown): really back. A downed member keeps its leader, so the leader's own `invite` lists it
     *  again at H 0% until the next bleed tick breaks it off once more (s539 live): that echo is not a return. */
    const up = new Set<string>();
    for (const m of v.party?.members ?? []) {
      if (m.invited) continue;
      const k = givenName(m.name).toLowerCase();
      cur.set(k, givenName(m.name));
      if (m.hpPct === null || m.hpPct > 0) up.add(k);
    }
    if (v.party) {
      if (v.party.following !== null) this.led = false;
      else if (cur.size > 0) this.led = true;
    }
    for (const [k, display] of this.members) if (!cur.has(k) && !this.left.has(k)) this.left.set(k, { at: now, display });
    for (const k of cur.keys()) this.left.delete(k);
    this.members = cur;

    for (const [k, mark] of this.marks) {
      const away = !!v.room && !!mark.room && mark.room !== v.room;
      if (mark.room && this.led && (!online || online.has(k))) {
        if (away) this.behind.push({ name: k, display: mark.display, room: mark.room });
        else if (!here(k)) this.unseen.set(k, { display: mark.display, room: mark.room, at: now });
      }
      if (!here(k) || away) this.marks.delete(k);
      else if (!cur.has(k)) mark.gone = true;
      else if (mark.gone && up.has(k)) this.marks.delete(k);
    }
    for (const k of this.lapsed.keys()) if (!here(k) || up.has(k) || this.marks.has(k)) this.lapsed.delete(k);
    for (const [k, u] of this.unseen) {
      if (v.room && v.room !== u.room) this.behind.push({ name: k, display: u.display, room: u.room });
      if ((v.room && v.room !== u.room) || now - u.at > PUSH_SKEW_MS) this.unseen.delete(k);
    }
    // A kick (the leader's own UNINVITE line) puts the member out for good: no mark, no invite, not led.
    for (const [k, c] of Object.entries(v.kicked ?? {})) {
      if (c <= (this.kicks.get(k) ?? 0)) continue;
      this.kicks.set(k, c);
      for (const m of [this.marks, this.left, this.lapsed, this.unseen, this.upInvited, this.invited]) m.delete(k);
      this.behind = this.behind.filter((b) => b.name !== k);
    }
    for (const [k, c] of Object.entries(v.playerDrops ?? {})) {
      const prev = this.counts.get(k) ?? 0;
      this.counts.set(k, c);
      if (c <= prev || !here(k)) continue;
      const out = this.left.get(k);
      if (cur.has(k)) this.marks.set(k, { count: c, display: cur.get(k)!, gone: false, room: v.room, at: now });
      // SYS-platform-beta/left-party-invited-back: the engine sends a drop line as it happens and the party push only at the
      // sweep after (net/server/occupants.ts), so a member the drop took leaves the list in the drop line's step or a later one.
      // One gone in an earlier step left by itself (typed LEAVE, a kick, following someone else): never marked, whatever the timing.
      else if (out && out.at === now) this.marks.set(k, { count: c, display: out.display, gone: true, room: v.room, at: now });
      // Down again while still marked here (aided up, hit before rejoining; s542 live): the game's check at HP <= 0 took them off
      // the invite list again (`_REMOVE_FROM_GROUP`), so the mark takes the new count and the leader invites once more.
      else if (this.marks.has(k)) Object.assign(this.marks.get(k)!, { count: c, at: now });
    }
    for (const [k, out] of this.left) if (now - out.at > DROP_WINDOW_MS && !this.marks.has(k)) this.left.delete(k);
    this.lapse(now);
  }

  /** In the dark: a mark past the rejoin window lapses once its member's `down` signals have stopped for `PING_LAPSE_MS`. */
  private lapse(now: number): void {
    if (!this.dark) return;
    for (const [k, mark] of this.marks) {
      if (now - mark.at <= REJOIN_MS) continue;
      const ping = Math.max(this.pings[k] ?? -Infinity, this.ups[k] ?? -Infinity);
      if (ping === -Infinity || ping < mark.at || now - ping > PING_LAPSE_MS) { this.marks.delete(k); this.lapsed.set(k, mark.display); }
    }
  }

  /** The members left down in another room since the last call (`HeavyMembers.leftDown` goes back for them). */
  takeBehind(): { name: string; display: string; room: string }[] {
    const b = this.behind;
    this.behind = [];
    return b;
  }

  /** Back in the room of a member left down there: marked again as if it dropped now, so it is aided and invited as any other. */
  found(name: string, display: string, room: string, now: number): void {
    // A half: newer than every drop line counted so far, and still older than the next one.
    this.marks.set(name, { count: (this.counts.get(name) ?? 0) + 0.5, display, gone: true, room, at: now });
  }

  /** Whether this character led `name` until lately (it left the list by its drop, not yet joined back). */
  wasLed(name: string): boolean {
    return this.led && (this.members.has(name) || this.left.has(name)) && !this.marks.has(name);
  }

  /**
   * This character led a party until now: its members' names (lower-cased given, and as the party gave them). Read in the step
   * its own drop line is counted, which comes before the push that empties its list; so the ones still listed, or gone in this
   * same step, are the ones its drop took, and the ones down from a drop of their own (marked). A member gone from the list in an
   * earlier step left by itself (SYS-platform-beta/left-party-invited-back): not invited back, however soon after it left.
   */
  ledNow(now: number): Map<string, string> {
    if (!this.led) return new Map();
    return new Map([...this.members, ...[...this.left].filter(([k, o]) => o.at === now || this.marks.has(k)).map(([k, o]) => [k, o.display] as const)]);
  }

  /** Lower-cased given names down in the room; `now` (a runner's poll) lets a dark mark lapse with nothing changing. */
  down(now?: number): ReadonlySet<string> {
    if (now !== undefined) this.lapse(now);
    return new Set(this.marks.keys());
  }

  /** Members still down by what this client saw, the dark lapse aside (the inactivity alert's `downWait`): given name -> display. */
  stillDown(now: number): ReadonlyMap<string, string> {
    this.lapse(now);
    return new Map([...[...this.marks].map(([k, m]) => [k, m.display] as const), ...this.lapsed]);
  }

  /** A marked member's client said `up` since it dropped (only the leader it dropped from hears that). */
  gotUp(name: string): boolean {
    const m = this.marks.get(name);
    return m !== undefined && (this.ups[name] ?? -Infinity) >= m.at;
  }

  /** The drop count a name was marked at (0 = not down). */
  dropCount(name: string): number {
    return this.marks.get(name.toLowerCase())?.count ?? 0;
  }

  /** The name as the party gave it, for a command. */
  displayName(name: string): string {
    return this.marks.get(name.toLowerCase())?.display ?? name;
  }

  /** `invite <Name>` once per drop, and once more per `up` from that member after it, when this character led the party. */
  takeInvite(): string | null {
    if (!this.led) return null;
    for (const [k, m] of this.marks) {
      const up = this.ups[k];
      const again = up !== undefined && up >= m.at && up > (this.upInvited.get(k) ?? -Infinity);
      if (this.invited.get(k) === m.count && !again) continue;
      this.invited.set(k, m.count);
      if (up !== undefined) this.upInvited.set(k, up);
      return `invite ${m.display}`;
    }
    return null;
  }
}

export interface RejoinView {
  party: Party | null;
  self?: string;
  hp: number;
  playerDrops?: Readonly<Record<string, number>>;
  /** `GameState.invitesReceived`: invites seen, by the inviter's lower-cased given name. */
  invitesReceived?: Readonly<Record<string, number>>;
  /** `GameState.leaderCalls`: the `leader` route's last state from each leader whose knock-down ended its party (lower-cased given name). */
  leaderCalls?: Readonly<Record<string, { state: LeaderState; count: number }>>;
  /** `GameState.sessionDeaths`: a death while down ends the drop (the respawn's HP above 0 is no getting up); absent = not known. */
  deaths?: number;
}

/**
 * The downed member's side: remember the leader at the drop, and `join <Leader>` once when that same leader invites back, at HP
 * above 0, within ten minutes of being back up. Nobody else's invite is ever taken. The window runs from getting up, not from the
 * drop (party-auto-aid-live-member-autocombat-off, s541 live): blows that land while down take HP well below 0 (to -22), and an
 * aided member climbs back one HP a slow tick (`bleedStep`), so being down can outlast ten minutes; the game's invite has no
 * expiry (`_ADD_TO_GROUP` slot). A second drop before the join keeps the same leader. The leader's client invites as soon as it sees the drop line, so
 * the invite usually lands while this character is still down (s539 live): it is kept, and the join goes once HP is above 0. (The downed member's own `following` may stay set after the
 * break, so a join does not wait for it to clear.)
 *
 * The leader knocked down (`leaders`): its drop breaks the party up, so its next invite is taken too, within ten minutes of the drop.
 * A member in its room reads the drop line (run-cannot-move-hold). One in another room hears it from the leader's client (the
 * `leader` route, ADR-0032 amendment owner s842: party-leader-down-member-behind): it waits where it is (`hold`), and its terminal
 * gets one notice. Following anyone, or a death, ends the wait.
 */
export class Rejoin {
  private leader: string | null = null;
  private lostAt: number | null = null;
  private drops = 0;
  private deaths: number | null = null;
  private invites = new Map<string, number>();
  /** When each inviter's latest invite arrived (lower-cased given name). */
  private invitedAt = new Map<string, number>();
  /** `down`: HP at or below 0 seen since the drop. The drop line comes before the prompt that shows it, so until then the HP is
   *  the one from before the blow, and is no sign of being back up (s539: a join went out while still down). */
  /** `took`: the party view showed this character following again after the join (s542 live: a join decided while up briefly, then a blow before it went out or took, left a drop marked joined that the next drop then dropped). */
  private drop: { leader: string; at: number; joined: boolean; took: boolean; down: boolean; upAt: number | null; leaders?: true; told?: LeaderState } | null = null;
  /** The drop lines seen of the leader followed (`leaders`: its knock-down broke the party up, run-cannot-move-hold). */
  private leaderDrops: { leader: string; count: number } | null = null;
  /** The `leader` signals already read, by sender; one read while still following waits for the follow to break. */
  private calls = new Map<string, number>();
  private early: { leader: string; at: number; state: LeaderState } | null = null;
  /** The player-facing line when the leader's signal starts a wait. */
  onNotice: ((text: string) => void) | null = null;
  /** When the last `down` went out for this drop (party-auto-aid-dark-mark-lapse). */
  private pingAt: number | null = null;
  /** The getting-up (`upAt`) the last `up` went out for (party-auto-aid-reinvite-after-long-down). */
  private upFor: number | null = null;

  /**
   * A drop that remembered a leader, not yet joined back: while still down (no time limit: aid or the bleed ends it), then for the
   * window after getting up; or a leader just lost from the party view: the prompt that shows HP <= 0 can be read before the drop
   * line, so the party may already be gone when the drop is not yet counted.
   */
  active(now: number): boolean {
    if (this.drop) return !this.drop.took && this.live(this.drop, now);
    return !!this.leader && this.lostAt !== null && now - this.lostAt <= DROP_WINDOW_MS;
  }

  /** A drop of its own, not yet joined back: `LostFollow` leaves it to this. */
  has(now: number): boolean {
    return !!this.drop && !this.drop.took && this.live(this.drop, now);
  }

  next(v: RejoinView, now: number): string | null {
    const following = v.party?.following ?? null;
    if (following) {
      // Following again, whoever it is, ends the wait for a knocked-down leader.
      if (this.drop?.leaders && (this.lostAt !== null || !sameName(following, this.drop.leader))) this.drop = null;
      this.leader = following;
      this.lostAt = null;
      if (this.drop?.joined) this.drop.took = true;
    } else if (this.leader && this.lostAt === null) this.lostAt = now;
    const me = givenName(v.self ?? "").toLowerCase();
    const drops = me ? (v.playerDrops?.[me] ?? 0) : 0;
    if (drops > this.drops) {
      // Downed again before the join took (aided up to 1 HP, then hit in the same fight): the party was already broken, same leader.
      const pending = this.drop && !this.drop.took && this.live(this.drop, now) ? this.drop.leader : null;
      const leader = pending ?? (this.leader && (this.lostAt === null || now - this.lostAt <= DROP_WINDOW_MS) ? this.leader : null);
      this.drop = leader ? { leader, at: now, joined: false, took: false, down: false, upAt: null } : null;
      if (!pending) this.pingAt = null;
    }
    this.drops = drops;
    // The leader went down: the game breaks its party up, so its invite once it is up again is taken too.
    if (this.leader) {
      const key = givenName(this.leader).toLowerCase();
      const count = v.playerDrops?.[key] ?? 0;
      if (this.leaderDrops?.leader === key && count > this.leaderDrops.count && !this.drop && (this.lostAt === null || now - this.lostAt <= DROP_WINDOW_MS)) {
        this.drop = { leader: this.leader, at: now, joined: false, took: false, down: true, upAt: now, leaders: true };
        this.invitedAt.delete(key); // the one it joined by: the drop wiped it
      }
      this.leaderDrops = { leader: key, count };
    }
    this.hearLeader(v, now);
    if (v.deaths !== undefined) {
      if (this.deaths !== null && v.deaths > this.deaths) {
        this.drop = null;
        this.leader = null;
        this.lostAt = null;
      }
      this.deaths = v.deaths;
    }
    const d = this.drop;
    for (const [k, c] of Object.entries(v.invitesReceived ?? {})) {
      if (c > (this.invites.get(k) ?? 0)) {
        this.invitedAt.set(k, now);
        // party-auto-aid-reinvite-after-long-down: a join that went out on a wiped invite never took (the not-invited refusal); the leader's invite after our `up` is a fresh one, so the join goes once more.
        if (d && d.joined && !d.took && k === givenName(d.leader).toLowerCase()) d.joined = false;
      }
      this.invites.set(k, c);
    }
    let cmd: string | null = null;
    if (d && v.hp <= 0) {
      d.down = true;
      d.upAt = null;
    } else if (d && d.down && d.upAt === null) d.upAt = now;
    if (d && d.down && !d.joined && v.hp > 0 && this.live(d, now)) {
      const key = givenName(d.leader).toLowerCase();
      // An invite since just before the drop (the leader's prompt can be read before this character's drop line).
      if ((this.invitedAt.get(key) ?? -Infinity) >= d.at - DROP_WINDOW_MS) {
        d.joined = true;
        this.invitedAt.delete(key);
        cmd = `join ${givenName(d.leader)}`;
      }
    }
    if (d && !this.live(d, now)) this.drop = null;
    return cmd;
  }

  /** The `leader` route (ADR-0032 amendments, owner s842, s854): only the leader just lost, or the one already waited for, is heard.
   *  The server sends it only to a member that was in the leader's room, so `early` is that member's signal read before its drop line. */
  private hearLeader(v: RejoinView, now: number): void {
    for (const [k, c] of Object.entries(v.leaderCalls ?? {})) {
      if (c.count <= (this.calls.get(k) ?? 0)) continue;
      this.calls.set(k, c.count);
      const d = this.drop;
      if (d) {
        // Knocked down again before the invite took: the ten minutes start over.
        if (!d.leaders || !sameName(d.leader, k)) continue;
        Object.assign(d, c.state === "down" ? { at: now, upAt: now, joined: false, told: "down" } : { told: "up" });
        if (c.state === "down") this.invitedAt.delete(k);
      } else if (this.leader && sameName(this.leader, k)) this.early = { leader: this.leader, at: now, state: c.state };
    }
    const e = this.early;
    if (!e) return;
    if (now - e.at > DROP_WINDOW_MS || this.drop || !this.leader || !sameName(this.leader, e.leader)) this.early = null;
    else if (this.lostAt !== null) {
      this.early = null;
      if (now - this.lostAt > DROP_WINDOW_MS) return;
      this.drop = { leader: e.leader, at: now, joined: false, took: false, down: true, upAt: now, leaders: true, told: e.state };
      this.invitedAt.delete(givenName(e.leader).toLowerCase()); // the one it joined by: the drop wiped it
      this.onNotice?.(`${givenName(e.leader)} was knocked down. Waiting here for an invite.`);
    }
  }

  /** Why this member stays where it is: the leader's client said it was knocked down, and its invite hasn't come; else null. */
  hold(now: number): string | null {
    const d = this.drop;
    if (!d?.told || d.joined || !this.live(d, now)) return null;
    return d.told === "down" ? `waiting for ${givenName(d.leader)}: down` : `waiting for ${givenName(d.leader)} to invite you`;
  }

  /**
   * party-auto-aid-dark-mark-lapse: while this character is down from a drop it waits to rejoin, `down` to the leader it dropped
   * from, about once a minute (the server routes it there only while HP is below 1). Null when none is due.
   */
  downPing(now: number, hp: number): PartyTell | null {
    const d = this.drop;
    if (!d || d.took || !d.down || hp > 0 || !this.live(d, now)) return null;
    if (this.pingAt !== null && now - this.pingAt < PING_EVERY_MS) return null;
    this.pingAt = now;
    return { to: givenName(d.leader), signal: { v: 1, kind: "down" } };
  }

  /**
   * party-auto-aid-reinvite-after-long-down (ADR-0032 amendment owner 2026-11-22): once on each getting up from a drop not yet
   * joined back, `up` to the leader it dropped from, whose invite the checks at HP <= 0 wiped (the server routes it only from a
   * member who dropped, is up, and follows nobody). Null when none is due.
   */
  upPing(now: number, hp: number): PartyTell | null {
    const d = this.drop;
    if (!d || d.leaders || d.took || !d.down || d.upAt === null || hp <= 0 || this.upFor === d.upAt || !this.live(d, now)) return null;
    this.upFor = d.upAt;
    return { to: givenName(d.leader), signal: { v: 1, kind: "up" } };
  }

  /** The followed leader whose client said it is knocked down, while this member waits for its invite; else null. */
  leaderKnockedDown(now: number): string | null {
    const d = this.drop;
    return d?.told === "down" && !d.joined && this.live(d, now) ? givenName(d.leader) : null;
  }

  /** Inside the window: never seen down yet (the drop line comes first), lapsing ten minutes after the drop; down, always; back
   *  up, ten minutes after getting up. */
  private live(d: { at: number; down: boolean; upAt: number | null }, now: number): boolean {
    if (!d.down) return now - d.at <= REJOIN_MS;
    return d.upAt === null || now - d.upAt <= REJOIN_MS;
  }
}

export interface HeavyView {
  party: Party | null;
  hp: number;
  /** `GameState.invitesReceived`: invites seen, by the inviter's lower-cased given name. */
  invitesReceived?: Readonly<Record<string, number>>;
  /** `GameState.heavyMoves`: lines seen this session. */
  heavyMoves?: number;
  /** `GameState.heldMoves` / `freedLines`: lines and a hold's wear-off lines seen (owner s648). */
  heldMoves?: number;
  freedLines?: number;
  /** A hold shows among this character's status lines (`holdUp`); null or absent = not known. */
  holdUp?: boolean | null;
  /** The carried weight as the `i` line's percent (`modules/burden.ts` burdenOf); null or absent = not known. */
  burden?: number | null;
  /** The carried weight itself (burdenOf `current`): a shed is answered once it changes. */
  carriedWeight?: number | null;
  /** Copper carried (`GameState.purse`); null or absent = not known (nothing is shed). */
  copper?: number | null;
  /** `GameState.sessionDeaths`; absent = not known. */
  deaths?: number;
}

/**
 * SYS-platform-beta/party-rejoin-after-drop (owner s613, guarded rejoin), the member's side. At the leader's move a follower over
 * 100% encumbered gets and the stopped-following line and is out of the group
 * (`_MOVE_USER` mode 3, engine `move.ts` stopFollow -> `stopFollowing`); the leader hears nothing. Only that line
 * arms this, so an uninvite, a disband or the member's own leave (no heavy line) never rejoins. The leader can't be followed
 * while still too heavy (the next move drops it again: "else it loops"), so the join waits until the weight is back at or under
 * 100% (the game drops only above 100, truncated: `encumbrancePercent`), and takes only that leader's invite, sent since just
 * before the drop. While still over it waits with no limit (shedding weight or a buff cast back is up to the player); once at
 * or under, ten minutes. A death, or following anyone (the join took, or a new party), ends it. The battle row goes with every
 * join (party-join-sends-battle-row: TerminalPage `joinedBetween`, HeadlessClient).
 *
 * The `heavy` route (ADR-0032 amendment, owner s629) tells that leader: `over` at the drop, `ready` once at or under 100%, `stuck`
 * once the copper is gone and it is still over. Owner s629: it sheds copper 100 at a time (`drop 100 copper`, `_CMD_DROP`, its amount-and-currency form) until it can move or the copper runs out, and nothing else; then the player sorts out the rest. One shed
 * per drop: back over after `ready`, it says `over` and `stuck` again but drops no more. Each drop waits for the weight (or the
 * copper) to change, or `SHED_WAIT_MS` (a refused drop changes neither). `onNotice` gets one line per drop for the player.
 *
 * Held (SYS-platform-beta/automation-cure-blind-held, owner s648: "silently send the state and ask for a wait until the effect
 * wears off"): a held follower gets the cannot-move line at the leader's move and is dropped the same way
 * (engine move.ts mode 3; the server opens the same route). That line arms a held drop: `held` to the leader at once, nothing
 * shed and no notice, then `ready` on the hold's wear-off line (`HOLD_END_LINES`: expiry, or a freedom or dispel cure), or
 * `HELD_READY_MS` after the drop when no such line came (missed, or a hold with another line: a member still held just falls
 * out again at the next move and says `held` again). The join then goes as for weight.
 *
 * A hold the status lines show (`holdUp`) as the follow ends is a held drop too, whatever ended it (follower-left-behind-other-causes:
 * knocked down by a parting blow, it took the invite still down and fell out again). It lasts while the line shows.
 */
export class HeavyRejoin {
  private leader: string | null = null;
  private lostAt: number | null = null;
  private heavy = 0;
  private held = 0;
  private deaths: number | null = null;
  /** A heavy or held line while still following: a drop if the follow breaks within `DROP_WINDOW_MS`. */
  private pending: { leader: string; at: number; cause: DropCause; freed: number } | null = null;
  private drop: HeavyDrop | null = null;
  private tells: PartyTell[] = [];
  /** The player-facing line when a shed ends (CharacterView writes it to the terminal, dimmed). */
  onNotice: ((text: string) => void) | null = null;
  private invites = new Map<string, number>();
  private invitedAt = new Map<string, number>();

  /** A too-heavy drop from a leader, not yet joined back and inside its window. */
  active(now: number): boolean {
    return !!this.drop && this.live(this.drop, now);
  }

  next(v: HeavyView, now: number): string | null {
    const following = v.party?.following ?? null;
    if (following) {
      this.leader = following;
      this.lostAt = null;
      // The join took, or the player followed someone (a new party): either way this drop is over.
      this.end();
    } else if (this.leader && this.lostAt === null) {
      this.lostAt = now;
      const p = this.pending;
      if (p && now - p.at <= DROP_WINDOW_MS) this.drop = newDrop(p.leader, p.at, p.cause, p.freed);
      this.pending = null;
    }
    const heavy = v.heavyMoves ?? 0;
    const held = v.heldMoves ?? 0;
    // The game checks held before weight (`_MOVE_USER`), so one move prints one of the two lines.
    const cause: DropCause | null = held > this.held ? "held" : heavy > this.heavy ? "over" : null;
    if (cause) {
      const freed = v.freedLines ?? 0;
      if (following) this.pending = { leader: following, at: now, cause, freed };
      // The party push that dropped us was read before the line.
      else if (this.leader && this.lostAt !== null && now - this.lostAt <= DROP_WINDOW_MS && !this.drop) {
        this.drop = newDrop(this.leader, now, cause, freed);
      }
    }
    this.heavy = heavy;
    this.held = held;
    if (v.holdUp && !following && this.leader && this.lostAt !== null && now - this.lostAt <= DROP_WINDOW_MS && !this.drop) {
      this.drop = newDrop(this.leader, now, "held", v.freedLines ?? 0);
    }
    if (this.drop && v.holdUp) this.drop.shown = true;
    if (v.deaths !== undefined) {
      if (this.deaths !== null && v.deaths > this.deaths) {
        this.end();
        this.pending = null;
        this.leader = null;
        this.lostAt = null;
      }
      this.deaths = v.deaths;
    }
    const d = this.drop;
    for (const [k, c] of Object.entries(v.invitesReceived ?? {})) {
      if (c > (this.invites.get(k) ?? 0)) {
        this.invitedAt.set(k, now);
        // A join that found no invite (the not-invited refusal) never took: a fresh invite from that leader lets it go again.
        if (d && d.joined && k === givenName(d.leader).toLowerCase()) d.joined = false;
      }
      this.invites.set(k, c);
    }
    if (!d) return null;
    const fixed = d.cause === "held"
      ? !v.holdUp && (d.shown || (v.freedLines ?? 0) > d.freed || now - d.at >= HELD_READY_MS)
      : v.burden !== null && v.burden !== undefined && v.burden <= 100;
    if (!fixed) d.fixedAt = null;
    else if (d.fixedAt === null) d.fixedAt = now;
    if (!this.live(d, now)) {
      this.end();
      return null;
    }
    const shed = this.shed(d, v, fixed, now);
    if (shed) return shed;
    if (d.joined || !fixed || v.hp <= 0) return null;
    const key = givenName(d.leader).toLowerCase();
    if ((this.invitedAt.get(key) ?? -Infinity) < d.at - DROP_WINDOW_MS) return null;
    d.joined = true;
    this.invitedAt.delete(key);
    return `join ${givenName(d.leader)}`;
  }

  /** The next `heavy` tell to the leader it fell out of, once each. */
  tell(): PartyTell | null {
    return this.tells.shift() ?? null;
  }

  private say(d: HeavyDrop, state: HeavyState): void {
    d.said = state;
    this.tells.push(tellHeavy(givenName(d.leader), state));
  }

  private notice(d: HeavyDrop, text: string): void {
    if (d.noted) return;
    d.noted = true;
    this.onNotice?.(text);
  }

  /** The copper shed and the route's states (owner s629); the `drop` due now, if any. */
  private shed(d: HeavyDrop, v: HeavyView, fixed: boolean, now: number): string | null {
    if (d.cause === "held") {
      // Nothing to shed: the hold wears off by itself (owner s648).
      if (fixed && d.said !== "ready") this.say(d, "ready");
      else if (!fixed && d.said === null) this.say(d, "held");
      return null;
    }
    const carried = v.carriedWeight ?? null;
    const copper = v.copper ?? 0;
    const p = d.pending;
    if (p) {
      if (carried === p.carried && copper === p.copper && now - p.at < SHED_WAIT_MS) return null;
      if (copper < p.copper) d.shed += p.copper - copper;
      d.pending = null;
    }
    const leader = givenName(d.leader);
    if (fixed) {
      if (d.said !== "ready") this.say(d, "ready");
      d.shedDone = true;
      if (d.shed > 0) this.notice(d, `Dropped ${d.shed} copper to move again.`);
      return null;
    }
    if (d.said === null || d.said === "ready") this.say(d, "over");
    if (!d.shedDone && v.hp > 0 && copper > 0) {
      const n = Math.min(SHED_COPPER, copper);
      d.pending = { carried, copper, at: now };
      return `drop ${n} copper`;
    }
    d.shedDone = true;
    if (d.said !== "stuck") {
      this.say(d, "stuck");
      this.notice(d, d.shed > 0
        ? `Dropped ${d.shed} copper, but you still carry too much to move. Drop something else to follow ${leader} again.`
        : `You carry too much to move and have no copper to drop. Drop something else to follow ${leader} again.`);
    }
    return null;
  }

  private end(): void {
    this.drop = null;
    this.tells = [];
  }

  private live(d: { fixedAt: number | null }, now: number): boolean {
    return d.fixedAt === null || now - d.fixedAt <= REJOIN_MS;
  }
}

/** Why the leader's move dropped this follower: over 100% encumbered, or held (owner s648). */
type DropCause = "over" | "held";

interface HeavyDrop {
  leader: string;
  at: number;
  cause: DropCause;
  /** `HeavyView.freedLines` when the held line came: a later wear-off line frees it. */
  freed: number;
  /** Its hold was among the status lines (`HeavyView.holdUp`): it is over when they no longer show one. */
  shown: boolean;
  joined: boolean;
  fixedAt: number | null;
  /** The last state told the leader. */
  said: HeavyState | null;
  /** Copper dropped so far (counted from the purse going down). */
  shed: number;
  /** The shed is over (it reached 100%, or the copper ran out): no more drops for this drop. */
  shedDone: boolean;
  /** The last `drop`, until the weight or copper changes or `SHED_WAIT_MS` passes. */
  pending: { carried: number | null; copper: number; at: number } | null;
  /** The player's notice went out for this drop. */
  noted: boolean;
}

const newDrop = (leader: string, at: number, cause: DropCause = "over", freed = 0): HeavyDrop =>
  ({ leader, at, cause, freed, shown: false, joined: false, fixedAt: null, said: null, shed: 0, shedDone: false, pending: null, noted: false });

/**
 * A held drop counts as free this long after it with no wear-off line seen. A host bound, not a game rule.
 */
// cap: safety bound (180 s) on a held drop with no wear-off line seen
const HELD_READY_MS = 180_000;

/** Owner s629: copper is shed 100 at a time. */
const SHED_COPPER = 100;
/** A shed `drop` that changed nothing (refused) is tried again after this long. */
// cap: safety wait for a shed item to land
const SHED_WAIT_MS = 3000;

/**
 * SYS-platform-beta/party-rejoin-after-drop, the leader's side (and party-member-dropped-heavy-signal: the leader is told why).
 * The game says nothing to the leader when its move drops a follower over 100% (`_MOVE_USER` mode 3; engine move.ts:423): the
 * member stays in the room the leader just left. Its client says so on the `heavy` route (`HeavyRejoin`, ADR-0032 amendment
 * owner s629), which reaches only that leader, so every call here is from a member this character led.
 *
 * A first call (any state) remembers where the member fell out: the room the leader left by the move that dropped it. The game
 * moves followers inside the leader's move, so the member leaves this character's party list with that move's room push, while
 * the call comes a round trip later, maybe after the next move (a runner moves on at once). So the room is the one before the
 * room entered nearest the member's leaving the list; with no such leave seen, the room before the current one. While it says `over` or `stuck` the leader holds ("waiting for Mira: too heavy"; `held`, owner s648: "waiting for Mira: held"), lapsing
 * `HEAVY_LAPSE_MS` after its last call (a `stuck` member's player has to sort out the rest by hand). On `ready` the runner walks
 * back to that room (`back`), then `invite <Name>` goes once (`takeInvite`), and the leader holds again until the member is in
 * the party list, or `JOIN_WAIT_MS` has passed. A `ready` after that wait invites once more. The member back in the list ends it.
 *
 * `lost` (SYS-platform-beta/follower-left-behind-other-causes, ADR-0032 amendments, owner s847 and s849): left behind for any other
 * cause, and each call names the member's own room, so nothing is guessed (`updateLost`). The runner goes back when that is near and
 * safe, else says so (`forget`) and holds. The party goes on without the member (`given`) after `HEAVY_LAPSE_MS`, or when it can't be
 * met or doesn't join; the call is kept, so that its next `lost` doesn't start the wait again, and it is invited when it turns up.
 */
export class HeavyMembers {
  private counts = new Map<string, number>();
  private calls = new Map<string, HeavyCall>();
  private room: string | null = null;
  /** This update entered `room`: the player list, which comes before the room push, is already the new room's. */
  private arrived = false;
  /** The rooms entered, oldest first, and when. */
  private entered: { room: string; at: number }[] = [];
  private members = new Set<string>();
  /** Listed as invited only: the game's `invite` tells one of these nothing, so a lost one is taken off the list first. */
  private listed = new Set<string>();
  /** When each member last left the party list. */
  private left = new Map<string, number>();

  update(v: DropsView, now: number): void {
    const here = v.room ?? null;
    this.arrived = here !== null && here !== this.room;
    if (here !== null && this.arrived) {
      this.room = here;
      this.entered.push({ room: here, at: now });
      if (this.entered.length > ROOMS_KEPT) this.entered.shift();
    }
    const inParty = new Set((v.party?.members ?? []).filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase()));
    if (v.party) {
      for (const k of this.members) if (!inParty.has(k)) this.left.set(k, now);
      this.members = inParty;
      this.listed = new Set(v.party.members.filter((m) => m.invited).map((m) => givenName(m.name).toLowerCase()));
    }
    for (const [k, c] of Object.entries(v.heavyCalls ?? {})) {
      if (c.count <= (this.counts.get(k) ?? 0)) continue;
      this.counts.set(k, c.count);
      const call = this.calls.get(k);
      if (c.state === "lost") {
        if (call?.state === "lost") Object.assign(call, { at: now, room: c.room ?? call.room });
        // An invite already out still counts: the member may be taking it.
        else this.calls.set(k, { state: "lost", at: now, room: c.room ?? null, invitedAt: call?.invitedAt ?? null, since: now, ...(call?.sought ? { sought: true } : {}), ...(call?.go ? { go: call.go } : {}) });
        continue;
      }
      if (call?.declined) {
        call.at = now;
        continue;
      }
      if (!call) {
        this.calls.set(k, { state: c.state, at: now, room: this.fellIn(k, now), invitedAt: null });
        continue;
      }
      if (call.state !== c.state) call.stranded = call.given = false;
      call.state = c.state;
      call.at = now;
      if (c.state === "ready") call.invitedAt = null;
    }
    // A member looked for and met in any room on the way is where the leader stands (live s842: it walked past one). Only on the way
    // in: before a room's push, the player list is already that room's while `room` is still the last one. `down`: `findDown`.
    if (this.arrived) {
      const seen = new Set(v.roomPlayers.map((p) => p.toLowerCase()));
      for (const [k, call] of this.calls) if (call.state !== "down" && call.state !== "lost" && call.invitedAt === null && seen.has(k)) call.room = this.room;
    }
    for (const [k, call] of this.calls) {
      if (call.state === "lost") {
        if (this.updateLost(k, call, v, inParty.has(k), now)) this.calls.delete(k);
      } else if (inParty.has(k)) this.calls.delete(k);
      else if (call.invitedAt !== null && now - call.invitedAt > JOIN_WAIT_MS) {
        // Invited in the dark and it never came: it stands further back.
        if (call.guess && this.nextRoom(call)) Object.assign(call, { state: "behind", invitedAt: null });
        else this.calls.delete(k);
      }
      // Still over with no call since, or `ready` and never walked back to (the run was stopped).
      else if (call.invitedAt === null && now - call.at > HEAVY_LAPSE_MS) this.calls.delete(k);
    }
  }

  /**
   * A `lost` member's call; true = over. Being in the party list is not enough: one moved away from its leader still follows it. Seen
   * here, its room is this one, whatever it last said (no `arrived` needed: its own call names the room again if it goes on).
   */
  private updateLost(k: string, c: HeavyCall, v: DropsView, inParty: boolean, now: number): boolean {
    const seen = v.roomPlayers.some((p) => givenName(p).toLowerCase() === k);
    if (seen && this.room !== null) c.room = this.room;
    const atRoom = c.room !== null && c.room === this.room;
    const here = seen || (atRoom && v.roomDark === true);
    if (inParty && here) return true;
    if ((v.online && !v.online.includes(k)) || now - c.at > LOST_KEPT_MS) return true;
    // Let go, and here again: one more invite.
    c.due = here && (!c.given || !c.here || c.due === true);
    c.here = here;
    if (!atRoom || here) c.missingAt = undefined;
    else c.missingAt ??= now;
    const unmet = c.missingAt !== undefined && now - c.missingAt > LOST_UNMET_MS;
    const unanswered = c.invitedAt !== null && now - c.invitedAt > JOIN_WAIT_MS;
    if (unmet || unanswered || (c.invitedAt === null && !c.go && now - (c.since ?? c.at) > HEAVY_LAPSE_MS)) {
      if (unanswered) c.due = false;
      Object.assign(c, { given: true, invitedAt: null, go: undefined });
    }
    return false;
  }

  /** A member this character led went down in `room`, which it has since left: the leader goes back (`back`) and aids it there. */
  leftDown(b: { name: string; room: string }, now: number): void {
    this.calls.set(b.name, { state: "down", at: now, room: b.room, invitedAt: null });
  }

  /**
   * A new `down` from a member this character led (`led`) who isn't here: it was still a room or two behind as it fell, so the
   * leader goes back through the rooms it came by, newest first, until it stands there. Returns the ones found here (their aid
   * and invite are `DroppedMembers`' business: `found`).
   */
  findDown(v: DropsView, led: (name: string) => boolean, now: number): string[] {
    const here = new Set(v.roomPlayers.map((p) => p.toLowerCase()));
    for (const [k, at] of Object.entries(v.downPings ?? {})) {
      if (at <= (this.pings.get(k) ?? -Infinity)) continue;
      this.pings.set(k, at);
      const call = this.calls.get(k);
      if (call) call.at = now;
      else if (led(k) && !here.has(k) && v.roomDark !== true) {
        const trail = [...new Set(this.entered.map((e) => e.room).reverse())].filter((r) => r !== this.room);
        this.calls.set(k, { state: "down", at: now, room: trail[0] ?? null, trail: trail.slice(1), invitedAt: null });
      }
    }
    const found: string[] = [];
    for (const [k, c] of this.calls) {
      if (c.state !== "down" || this.room === null) continue;
      if (here.has(k) || (v.roomDark === true && c.room === this.room)) {
        this.calls.delete(k);
        found.push(k);
      } else if (c.room === this.room) {
        // Not here: the next room back, or, with none left, it got up and went, or died.
        if (!this.nextRoom(c)) this.calls.delete(k);
      }
    }
    return found;
  }
  /**
   * Members who were elsewhere when this character was knocked down, now that it is up (party-leader-down-member-behind, ADR-0032
   * amendment owner s842): it goes back through the rooms it came by, newest first, until it stands by each one.
   */
  leftBehind(names: Iterable<string>, now: number): void {
    const trail = [...new Set(this.entered.map((e) => e.room).reverse())].filter((r) => r !== this.room);
    if (trail.length) for (const k of names) this.calls.set(k, { state: "behind", at: now, room: trail[0], trail: trail.slice(1), invitedAt: null, sought: true });
  }

  /** Each `behind` member: here, it is `ready` for its `invite` (in the dark, the room guessed is taken for it); not here, the next room back. */
  findBehind(v: DropsView): void {
    const here = new Set(v.roomPlayers.map((p) => p.toLowerCase()));
    for (const [k, c] of this.calls) {
      if (c.state !== "behind") continue;
      if (c.room !== this.room) continue;
      if (here.has(k) || v.roomDark === true) Object.assign(c, { state: "ready", guess: !here.has(k) });
      else if (!this.nextRoom(c)) this.calls.delete(k);
    }
  }

  /** Puts a guessed call at the next room back; false with none left. */
  private nextRoom(c: HeavyCall): boolean {
    const next = c.trail?.shift();
    if (next) c.room = next;
    return next !== undefined;
  }

  /** The members being gone back for after this character's knock-down, not back yet: a second one takes them along (`forgetSought`). */
  sought(): string[] {
    return [...this.calls].filter(([, c]) => c.sought).map(([k]) => k);
  }

  /** Lost or held in another room: it may still be in the party list, but it can't come through an exit with the party. */
  elsewhere(name: string): boolean {
    const c = this.calls.get(name.toLowerCase());
    return !!c && (c.state === "lost" || c.state === "held") && !c.here && c.room !== this.room;
  }

  forgetSought(): void {
    for (const k of this.sought()) this.calls.delete(k);
  }

  /** Each member's last `down` already read. */
  private pings = new Map<string, number>();

  /** The room a member fell behind in (see the class note); null = not known. */
  private fellIn(k: string, now: number): string | null {
    const e = this.entered;
    const left = this.left.get(k);
    if (left !== undefined && now - left <= LEAVE_WINDOW_MS) {
      let best = -1;
      for (let i = 0; i < e.length; i++) if (best < 0 || Math.abs(e[i].at - left) < Math.abs(e[best].at - left)) best = i;
      if (best >= 1 && Math.abs(e[best].at - left) <= PUSH_SKEW_MS) return e[best - 1].room;
    }
    return e.length >= 2 ? e[e.length - 2].room : null;
  }

  /** Why the leader holds its next move, or null: a member still too heavy or held, or one invited back and not yet in the list. */
  hold(downs = true): string | null {
    const here = this.joining();
    if (here) return `waiting for ${cap(here)} to join`;
    for (const [k, call] of this.calls) {
      if (call.state === "down" && !downs) continue;
      if (call.state === "down") return `waiting for ${cap(k)}: down`;
      if (call.state === "behind") return `going back for ${cap(k)}`;
      if (call.state === "held") return `waiting for ${cap(k)}: held`;
      if (call.state === "lost") {
        if (call.given) continue;
        return call.invitedAt === null ? `waiting for ${cap(k)}: left behind` : `waiting for ${cap(k)} to join`;
      }
      if (call.state !== "ready") return `waiting for ${cap(k)}: too heavy`;
      if (call.invitedAt !== null) return `waiting for ${cap(k)} to join`; // invited, and this character has left the room since
    }
    return null;
  }

  /** A member invited in this room and not yet in the party: the next one is fetched once it has joined, or its wait is over. */
  private joining(): string | null {
    for (const [k, call] of this.calls) if ((call.state === "ready" || call.state === "lost") && call.room === this.room && call.invitedAt !== null) return k;
    return null;
  }

  /**
   * A `ready` member in another room: the room to walk back to (null = not known), and its name. With `cureHeld`
   * (automation-cures-beyond-poison-review, owner s686: "Cure Held and Blind" on and someone in the party frees members), a
   * `held` member too (`held`), first: the leader goes back so a curer can free it, then invites it once it is `ready`. A member
   * left knocked down comes before both, unless the settings hold for no HP (`downs` false: the party HP wait at 0). A `lost` one
   * comes last, after a `held` one nobody can free (`near`: the leader waits beside it, owner s849), and once the runner has said no (`forget`) not again until it or this character is in another room.
   */
  back(cureHeld = false, downs = true): WayBack | null {
    for (const [k, call] of this.calls) {
      if (downs && call.state === "down" && !call.stranded && call.room !== this.room) return { name: cap(k), room: call.room, held: true };
    }
    // One here to invite, or invited, comes first: the next is fetched once it has joined.
    for (const call of this.calls.values()) {
      if (this.room === null || call.room !== this.room) continue;
      if (call.state === "ready" || (call.state === "lost" && (!call.given || call.invitedAt !== null))) return null;
    }
    for (const [k, call] of this.calls) {
      if (call.state === "behind" && call.room !== this.room) return { name: cap(k), room: call.room, held: true };
    }
    if (cureHeld) {
      for (const [k, call] of this.calls) {
        if (call.state === "held" && !call.stranded && call.room !== this.room) return { name: cap(k), room: call.room, held: true };
      }
    }
    for (const [k, call] of this.calls) {
      if (call.state === "ready" && call.invitedAt === null && call.room !== this.room) return { name: cap(k), room: call.room, ...(call.go ? { yes: call.go } : {}) };
    }
    for (const [k, call] of this.calls) {
      if (call.state !== "held" || cureHeld || call.stranded || call.room === this.room) continue;
      if (call.asked && call.asked.from === this.room && call.asked.to === call.room) continue;
      call.near = true;
      return { name: cap(k), room: call.room, held: true, near: true, ...(call.go ? { yes: call.go } : {}) };
    }
    for (const [k, call] of this.calls) {
      if (call.state !== "lost" || call.given || call.invitedAt !== null || call.room === this.room) continue;
      if (call.asked && call.asked.from === this.room && call.asked.to === call.room) continue;
      return { name: cap(k), room: call.room, held: true, lost: true, ...(call.go ? { yes: call.go } : {}) };
    }
    return null;
  }

  /** Members our move dropped held, in this room now (lower-cased given names): the leader's pick frees them (`CurePicker`). */
  heldHere(): string[] {
    if (this.room === null) return [];
    return [...this.calls].filter(([, c]) => c.state === "held" && c.room === this.room).map(([k]) => k);
  }

  /**
   * A member the runner can't walk back to (no way, or the room isn't known). A `ready` one is given up on (the call is
   * dropped); a `held` one stays held for (`hold` as before), only not walked back to again; a `behind` one is looked for a room further back;
   * a `lost` one is held for, until its wait is over; with the `way` to it the player is asked (`question`).
   */
  forget(name: string, way?: LostWay): void {
    const k = name.toLowerCase();
    const call = this.calls.get(k);
    if (call?.state === "behind" && this.nextRoom(call)) return;
    if (call?.state === "lost" || (call?.state === "held" && call.near)) Object.assign(call, { asked: { from: this.room, to: call.room, way }, go: undefined });
    else if (call?.state === "held" || call?.state === "down") call.stranded = true;
    else this.calls.delete(k);
  }

  /**
   * The member the player is asked about (ADR-0032 amendment, owner s849), the first one not answered; null = nobody. It stands
   * on after the party went on without the member (`given`), for as long as the member still calls (`LOST_KEPT_MS`).
   */
  question(): LostAsk | null {
    for (const [k, c] of this.calls) if (c.asked?.way && !c.here && c.room !== this.room && c.invitedAt === null) return { who: cap(k), ...c.asked.way };
    return null;
  }

  /** A question whose way is out of date: the party went on and is in another room, or the member is. */
  stale(): WayBack | null {
    for (const [k, c] of this.calls) {
      if (!c.asked || c.here || c.room === this.room) continue;
      if (!c.asked.way || (c.given && (c.asked.from !== this.room || c.asked.to !== c.room))) return { name: cap(k), room: c.room, held: true, lost: true };
    }
    return null;
  }

  /** The player's answer. Go Back holds for the question as it was shown: a way that is deadly only now asks again (`headBack`). */
  answer(ask: LostAsk, goBack: boolean, now: number): void {
    const c = this.calls.get(ask.who.toLowerCase());
    if (!c?.asked) return;
    if (goBack) Object.assign(c, { asked: undefined, go: { deadly: ask.deadly }, given: false, since: now });
    // Invited if it comes to the party by itself, whatever it was before (`updateLost`).
    else Object.assign(c, { state: "lost", asked: undefined, declined: true, given: true });
  }

  /** `invite <Name>` once a `ready` member's room is the one this character stands in, or a `lost` one is here (`uninvite` first while it is still listed). */
  takeInvite(now: number): string | null {
    for (const [k, call] of this.calls) {
      if (call.state === "lost" && call.due && call.invitedAt === null) {
        if (this.listed.has(k) && !call.cleared) {
          call.cleared = true;
          return `uninvite ${cap(k)}`;
        }
        call.due = call.cleared = false;
        call.invitedAt = now;
        return `invite ${cap(k)}`;
      }
      if (call.state !== "ready" || call.invitedAt !== null || call.room !== this.room || this.room === null) continue;
      call.invitedAt = now;
      return `invite ${cap(k)}`;
    }
    return null;
  }
}

/** Where the leader goes back to (`HeavyMembers.back`). `held`: with no way there it holds on, not stops; `lost`, and `near` (held, nobody to free it): only when near and safe. */
export interface WayBack {
  name: string;
  room: string | null;
  held?: true;
  lost?: true;
  near?: true;
  /** The player said Go Back, to a deadly way or not: no step limit. */
  yes?: { deadly: boolean };
}

/** The way back to a lost member: `steps` null = none known. `deadly`: through a room deadly for anyone in the party. */
export interface LostWay { steps: number | null; deadly: boolean }
/** The question about a lost member the leader doesn't go back for unasked (`HeavyMembers.question`). */
export interface LostAsk extends LostWay { who: string }

interface HeavyCall {
  /** The `heavy` signal's state; `down`: left knocked down in a room this character's move was already leaving; `behind`: elsewhere
   *  when this character was knocked down. */
  state: HeavyState | "down" | "behind";
  /** Gone back for after this character's own knock-down (`leftBehind`); `guess`: invited in the dark, unseen. */
  sought?: true;
  guess?: boolean;
  at: number;
  /** The room the member fell out in (the leader's room before the move that dropped it); null = not known. */
  room: string | null;
  /** `down` or `behind` with the room only guessed: the rooms to try after it, newest first. */
  trail?: string[];
  /** When the leader's `invite` went (null = not yet, or a fresh `ready` since). */
  invitedAt: number | null;
  /** Held, and the way back to it isn't known (`forget`): not walked back to for a cure. */
  stranded?: boolean;
  /** Held with nobody to free it, and gone back for only when near and safe. */
  near?: boolean;
  /** `lost`: since when it is waited for; the party goes on without it; from where, and for which room, the runner said no. */
  since?: number;
  given?: boolean;
  asked?: { from: string | null; to: string | null; way?: LostWay };
  /** The player's answer (`answer`): Go Back, or Go On Without. */
  go?: { deadly: boolean };
  declined?: true;
  /** `lost`: it is here (in the dark: its room is this one); its `invite` is due, and the `uninvite` before it went; since when its room is this one and it isn't here. */
  here?: boolean;
  due?: boolean;
  cleared?: boolean;
  missingAt?: number;
}

/**
 * SYS-platform-beta/run-cannot-move-hold: the leader itself went down. The game breaks its party up (`check_kill_user` ->
 * `stop_following(unum, -1)`), so once it is up again it invites the members still here, once each, and holds until they have
 * joined or `JOIN_WAIT_MS` has passed. The member's side is `Rejoin` (`leaders`).
 *
 * `tell` says `down` once per drop and `up` once per getting up on the `leader` route (ADR-0032 amendment owner s842); the server
 * gives it only to members who were in this room at the drop (owner s854, leader-down-other-room-not-told). A member elsewhere
 * reads no drop line and is told nothing: its follow ended as any lost follow. Once the members here have joined, `takeBehind`
 * gives the ones elsewhere to `HeavyMembers.leftBehind`, which walks back for them.
 */
export class LeaderDown {
  private drops: number | null = null;
  private deaths: number | null = null;
  /** The party this character led at its drop. `members`: to invite where it stands; `behind`: elsewhere as it got up (`sorted`). */
  private lost: {
    room: string | null; down: boolean; sorted: boolean; said: LeaderState | null;
    members: Map<string, { display: string; invitedAt: number | null }>; behind: Set<string>;
  } | null = null;
  private due: LeaderState | null = null;
  private gone: string[] = [];
  private up = false;

  /** `led`: `DroppedMembers.ledNow`, and the members still being gone back for. True when that going back is over: a new drop takes them all along, or a death. */
  update(v: DropsView & RejoinView, led: ReadonlyMap<string, string>, now: number): boolean {
    const count = v.playerDrops?.[givenName(v.self ?? "").toLowerCase()] ?? 0;
    const dropped = this.drops !== null && count > this.drops;
    this.drops = count;
    const died = this.deaths !== null && (v.deaths ?? 0) > this.deaths;
    this.deaths = v.deaths ?? 0;
    // Down again before they all joined: the same members, invited afresh.
    const taken = dropped && (led.size > 0 || this.lost !== null);
    if (taken) {
      const names = new Map([...(this.lost?.members ?? [])].map(([k, m]) => [k, m.display]));
      for (const k of this.lost?.behind ?? []) names.set(k, cap(k));
      for (const [k, d] of led) names.set(k, d);
      this.lost = {
        room: v.room ?? null, down: false, sorted: false, said: null, behind: new Set(),
        members: new Map([...names].map(([k, display]) => [k, { display, invitedAt: null }])),
      };
    }
    this.step(v, died, now);
    return taken || died;
  }

  private step(v: DropsView & RejoinView, died: boolean, now: number): void {
    const l = this.lost;
    this.up = false;
    if (!l) return;
    if (died) {
      this.lost = this.due = null;
      return;
    }
    if (v.hp <= 0) {
      l.down = true;
      if (l.said === null) this.due = l.said = "down";
    }
    if (l.room && v.room && v.room !== l.room) {
      if (l.sorted) return this.handOver(); // it went on: the ones elsewhere are still to be gone back for
      if (!l.down) {
        this.lost = null;
        return;
      }
      l.room = v.room; // dragged while down
    }
    if (!l.down || v.hp <= 0) return;
    this.up = true;
    if (l.said === "down") this.due = l.said = "up";
    const here = new Set(v.roomPlayers.map((p) => p.toLowerCase()));
    const joined = new Set((v.party?.members ?? []).filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase()));
    const online = v.online && v.online.length ? new Set(v.online) : null;
    for (const [k, m] of l.members) {
      const late = m.invitedAt !== null && now - m.invitedAt > JOIN_WAIT_MS;
      const unseen = !here.has(k) && v.roomDark !== true;
      if (!joined.has(k) && !unseen && !late) continue;
      l.members.delete(k);
      // Not here as it got up, or invited in the dark and it never came: it fell behind.
      if (!joined.has(k) && (unseen ? !l.sorted : !here.has(k)) && (!online || online.has(k))) l.behind.add(k);
    }
    l.sorted = true;
    if (l.members.size === 0) this.handOver();
  }

  private handOver(): void {
    this.gone = [...(this.lost?.behind ?? [])];
    this.lost = null;
    this.up = false;
  }

  /** The members elsewhere (lower-cased given names), once the ones here have joined: the leader goes back for them (`HeavyMembers.leftBehind`). */
  takeBehind(): string[] {
    const g = this.gone;
    this.gone = [];
    return g;
  }

  /** The `leader` signal due now: one `down` per drop, one `up` per getting up. */
  tell(): PartyTell | null {
    const state = this.due;
    this.due = null;
    return state && tellLeader(state);
  }

  takeInvite(now: number): string | null {
    if (!this.lost || !this.up) return null;
    for (const m of this.lost.members.values()) {
      if (m.invitedAt !== null) continue;
      m.invitedAt = now;
      return `invite ${m.display}`;
    }
    return null;
  }

  /** This character led a party at its drop and is still down. */
  isDown(): boolean {
    return this.lost?.down === true && !this.up;
  }

  hold(): string | null {
    const next = this.up ? this.lost?.members.values().next().value : undefined;
    return next ? `waiting for ${next.display} to join` : null;
  }
}

const sameName = (a: string, b: string): boolean => givenName(a).toLowerCase() === givenName(b).toLowerCase();
const cap = (k: string): string => `${k.charAt(0).toUpperCase()}${k.slice(1)}`;
/** A leader holds for a too-heavy member as long as the rejoin window a downed one gets (no owner number for this one). */
const HEAVY_LAPSE_MS = REJOIN_MS;
/** Rooms remembered for `fellIn`. */
const ROOMS_KEPT = 8;
/** A member who left the list this long before its first call left by that drop. */
// cap: safety window to see a member leave
const LEAVE_WINDOW_MS = 30_000;
/** The move's room push and party push come from one command: this far apart at most, to be the same move. */
// cap: engineering skew allowed between pushes
const PUSH_SKEW_MS = 2000;
/** After its `invite`, the leader waits this long for the member to join before going on. */
// cap: safety wait for a member to join
const JOIN_WAIT_MS = 60_000;
/** In the room a lost member said, and it isn't there: it says its room every 60 s, so by now it would have named another. */
// cap: safety just over the member's 60 s between two `lost` calls
const LOST_UNMET_MS = 75_000;
/** A lost member's call is kept this long after its last `lost`, to invite it when it turns up. */
// cap: safety as long as the member itself waits for an invite
const LOST_KEPT_MS = 30 * 60_000;

/** Who this client waits for, knocked down: `who` null = this character itself, else a party member's name. */
export interface DownWait { who: string | null }

export interface PartyDropsView extends DropsView, RejoinView, HeavyView {}

/**
 * The dropped-member memory (leader side), the rejoin watches (member side: a drop at 0 HP, `Rejoin`; too heavy, `HeavyRejoin`) and the one command either wants sent. One per session
 * (`StreamCore.partyDrops`, party-drops-session-memory), stepped on each state change; a runner built without it (unit tests)
 * keeps and steps its own. `command` is taken where the runner aids.
 */
export class PartyDrops {
  private dropped = new DroppedMembers();
  private rejoin = new Rejoin();
  private heavy = new HeavyRejoin();
  private lost = new LostFollow();
  private heavyLed = new HeavyMembers();
  private leaderDown = new LeaderDown();
  /** party-member-bank-request: the member's ask and the leader's hourly count, kept for the session (`partyBank.ts`). */
  readonly bankRequest: BankRequest;
  readonly bankHost: BankHost;
  private at = 0;
  private last: PartyDropsView | null = null;
  /** The members left down elsewhere, as the party spelled them. */
  private names = new Map<string, string>();
  private notify: ((text: string) => void) | null = null;
  /** The member's `join`, once due; the leader's `invite` is built when asked, so a run started later never sends a stale one. */
  private join: string | null = null;
  /** A `join`, `invite` or `uninvite` the game refused, to go again until `until` (`command`). */
  private refused: { line: string; until: number } | null = null;

  /** `storage` keeps the bank ask and the hourly count across sittings (`partyBank.ts`). */
  constructor(storage: StoreOf) {
    this.bankRequest = new BankRequest(storage);
    this.bankHost = new BankHost(storage);
  }

  get members(): DroppedMembers {
    return this.dropped;
  }

  /** A fresh connection (maybe another character): its drop and invite counts start over, so this memory does too. */
  reset(): void {
    this.dropped = new DroppedMembers();
    this.rejoin = new Rejoin();
    this.heavy = new HeavyRejoin();
    this.lost = new LostFollow();
    this.heavyLed = new HeavyMembers();
    this.leaderDown = new LeaderDown();
    this.heavy.onNotice = this.notify;
    this.rejoin.onNotice = this.notify;
    this.bankRequest.reset();
    this.bankHost.reset();
    this.join = null;
    this.refused = null;
    this.last = null;
  }

  step(v: PartyDropsView, now: number): void {
    this.at = now;
    this.dropped.update(v, now);
    this.heavyLed.update(v, now);
    for (const b of this.dropped.takeBehind()) {
      this.heavyLed.leftDown(b, now);
      this.names.set(b.name, b.display);
    }
    for (const k of this.heavyLed.findDown(v, (n) => this.dropped.wasLed(n), now)) this.dropped.found(k, this.names.get(k) ?? cap(k), v.room!, now);
    this.last = v;
    this.leaderStep(v, now);
    const death = this.rejoin.next(v, now);
    const heavy = this.heavy.next(this.heavyView(v, now), now);
    this.join = death ?? heavy ?? this.lost.next(v, this.taken(now), now) ?? this.join;
  }

  /** A command this character sent (`StreamCore.sendCommand`): a `leave` is no lost follow. */
  sent(command: string, now: number): void {
    this.lost.sent(command, now);
  }

  /** A hold is no drop after a `leave` the player typed. */
  private heavyView(v: PartyDropsView, now: number): HeavyView {
    return v.holdUp && this.lost.asked(now) ? { ...v, holdUp: null } : v;
  }

  /** A drop the member's other watches have: at 0 HP, too heavy or held. */
  private taken(now: number): boolean {
    return this.rejoin.has(now) || this.heavy.active(now);
  }

  /** This character's own knock-down, and the members it goes back for. */
  private leaderStep(v: PartyDropsView, now: number): void {
    const led = this.dropped.ledNow(now);
    for (const k of this.heavyLed.sought()) if (!led.has(k)) led.set(k, cap(k));
    if (this.leaderDown.update(v, led, now)) this.heavyLed.forgetSought();
    this.heavyLed.leftBehind(this.leaderDown.takeBehind(), now);
    this.heavyLed.findBehind(v);
  }

  /** The `join` or `invite` due now, once; one the game refused goes again (`typed`: the runner's), unless it is too late for it. */
  command(typed: TypedLines = new TypedLines()): string | null {
    const again = this.refused;
    this.refused = null;
    if (again && this.at < again.until && !(again.line.startsWith("join ") && this.last?.party?.following)) return this.once(again.line, again.until, typed);
    const c = this.join ?? this.leaderDown.takeInvite(this.at) ?? this.dropped.takeInvite() ?? this.heavyLed.takeInvite(this.at);
    this.join = null;
    return c && this.once(c, this.at + DROP_WINDOW_MS, typed);
  }

  private once(line: string, until: number, typed: TypedLines): string {
    return typed.typing(line, () => (this.refused = { line, until }));
  }

  /** The leader's side of a too-heavy drop (`HeavyMembers`): the hold, the walk back, and the `invite` (in `command`). */
  get heavyMembers(): HeavyMembers {
    return this.heavyLed;
  }

  /** Why the leader holds for a member who isn't in its party yet or can't follow (`LeaderDown`, `HeavyMembers`; `downs` as `back`), or a member for its knocked-down leader's invite (`Rejoin.hold`). */
  hold(downs = true, now = this.at): string | null {
    if (this.last && now > this.at) {
      // A runner's poll with nothing changing: the leader's waits for a `join` run out by time alone.
      this.at = now;
      this.heavyLed.update(this.last, now);
      this.leaderStep(this.last, now);
    }
    return this.leaderDown.hold() ?? this.heavyLed.hold(downs) ?? this.rejoin.hold(now);
  }

  /** The knocked-down leader's `leader` signal, when one is due (`LeaderDown.tell`). */
  leaderTell(): PartyTell | null {
    return this.leaderDown.tell();
  }

  /** The member's `heavy` to the leader it fell out of, when one is due: too heavy or held (`HeavyRejoin.tell`), else lost (`LostFollow.tell`, which runs by time: asked on each poll). */
  heavyTell(now: number): PartyTell | null {
    // A hold with no wear-off line seen ends by time alone, with nothing changing.
    if (this.last && this.heavy.active(now)) this.join ??= this.heavy.next(this.heavyView(this.last, now), now);
    const heavy = this.heavy.tell();
    if (heavy || !this.last) return heavy;
    const taken = this.taken(now);
    this.join ??= this.lost.next(this.last, taken, now);
    return this.lost.tell(taken, now);
  }

  /** Where the too-heavy member's notice, the knocked-down leader's and the bank ask's lines go (CharacterView: the terminal); kept across `reset`. */
  set onNotice(fn: ((text: string) => void) | null) {
    this.notify = fn;
    this.heavy.onNotice = fn;
    this.rejoin.onNotice = fn;
    this.bankRequest.onNotice = fn;
  }

  /** The downed member's `down` to its leader, when one is due (`Rejoin.downPing`). */
  downPing(now: number, hp: number): PartyTell | null {
    return this.rejoin.downPing(now, hp);
  }

  /** The member's `up` to its leader on getting up, when one is due (`Rejoin.upPing`). */
  upPing(now: number, hp: number): PartyTell | null {
    return this.rejoin.upPing(now, hp);
  }

  /**
   * Who is knocked down while this character's party waits (`inactiveAlert.ts`): itself, a member down in this room who hasn't
   * got up, or the leader it saw go down (its client said so; only to a member in its room, owner s854). Null = nobody known to be.
   */
  downWait(now: number): DownWait | null {
    const v = this.last;
    if (!v) return null;
    if (v.hp <= 0 && (this.rejoin.active(now) || this.leaderDown.isDown())) return { who: null };
    for (const [k, display] of this.dropped.stillDown(now)) if (!this.dropped.gotUp(k)) return { who: cap(display) };
    const leader = this.rejoin.leaderKnockedDown(now);
    return leader === null ? null : { who: leader };
  }

  /** A member whose drop remembered a leader and is inside the rejoin window: auto-combat waits instead of stopping. */
  rejoining(now: number): boolean {
    return this.rejoin.active(now);
  }
}
