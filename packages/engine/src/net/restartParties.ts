/**
 * SYS-platform-beta/edge-restart-party-kept (main's R8, owner pick s504 "keep parties"; window owner s506): a planned restart
 * keeps parties and follows. The old engine writes who leads and who is listed where (stop(), a 1012 restart only); the next
 * engine reads it once at boot and, as each member enters again, links it back to the members already back: its leader, its
 * followers, its party slots. A member not back within RESTART_PARTY_WINDOW_TICKS leaves then, as a vanilla leaver does
 * (`_CLEANUP_WHEN_USER_LEAVES` -> `_STOP_FOLLOWING(me, 0xffff)`): its followers that are back hear the no-longer-following line and leave the group; a follower's absence is silent to its leader. Host plumbing (ADR-0021): only the party
 * state the restart would have broken is carried, never a frame or a pacing rule.
 */
import { removeFromGroup, slots, PARTY_SLOTS, type PartyIo } from "../commands/party.js";
import type { Player } from "../types/player.js";
import { dllLine } from "../originals/text.js";

/** server_settings key of the snapshot; written by stop(), read and deleted at the next boot. */
export const RESTART_PARTIES_KEY = "restart.parties";
/** Owner s506: one minute from the new engine's start (behind the edge players are back in seconds; a plain-websocket
 * client's restart tries come at about 2, 6, 14 and 29 s plus a few seconds' spread). Ticks are 1 s. */
export const RESTART_PARTY_WINDOW_TICKS = 60;
/**
 * A snapshot older than this at boot is dropped: past the edge's longest hold (LINK_HOLD_MAX_MS) nobody is resuming. The age
 * counts from the last stop that handed it on (`heldFrom`), as the edge's hold counts from the link's last drop
 * (SYS-platform-beta/restart-snapshot-age-vs-hold).
 */
// cap: abuse stale restart snapshot dropped, past the edge's longest hold
export const RESTART_PARTIES_MAX_AGE_MS = 5 * 60_000;

/**
 * SYS-platform-beta/restart-snapshot-age-vs-hold: a gated engine stopped before its open hands its boot's snapshot on unread.
 * The edge held its players through the build's beats and holds them LINK_HOLD_MAX_MS more from this stop (edge.ts: a starting
 * engine's hang-up restarts the hold), so the snapshot's age restarts here too. `at` is kept: it is when play stopped.
 */
export function handOnSnapshot(raw: string | null, now: number): string | null {
  if (!raw) return null;
  try {
    return JSON.stringify({ ...(JSON.parse(raw) as object), heldFrom: now });
  } catch {
    return null;
  }
}

/** True when a snapshot written at `at` (handed on at `heldFrom`) is past the edge's hold at `now`, or from the future. */
export function snapshotExpired(at: number, heldFrom: unknown, now: number, maxAgeMs: number): boolean {
  const from = typeof heldFrom === "number" && heldFrom >= at ? heldFrom : at;
  return now - from > maxAgeMs || now < at;
}

const NONE = -1;

export interface KeptMember {
  id: number;
  /** For the no-longer-following line once the window closes without this leader. */
  given: string;
  leaderId: number | null;
  slots: number[];
  rank: 0 | 1 | 2;
}

export interface PartySnapshot {
  at: number;
  /** The last gated stop that handed it on (handOnSnapshot); the age counts from here when set. */
  heldFrom?: number;
  members: KeptMember[];
}

/** Only players in a party (a leader, a follower, or anyone with a listed slot). */
export function snapshotParties(players: Iterable<Player>, given: (p: Player) => string, at: number): PartySnapshot {
  const members: KeptMember[] = [];
  for (const p of players) {
    const s = [...slots(p)];
    if (p.leaderId === null && s.every((x) => x === NONE)) continue;
    members.push({ id: p.id, given: given(p), leaderId: p.leaderId, slots: s, rank: p.partyRank ?? 0 });
  }
  return { at, members };
}

export function parseSnapshot(raw: string | undefined, now: number): PartySnapshot | null {
  if (!raw) return null;
  try {
    const snap = JSON.parse(raw) as PartySnapshot;
    if (typeof snap.at !== "number" || !Array.isArray(snap.members)) return null;
    if (snapshotExpired(snap.at, snap.heldFrom, now, RESTART_PARTIES_MAX_AGE_MS)) return null;
    return snap.members.length > 0 ? snap : null;
  } catch {
    return null;
  }
}

/** The next engine's side: re-links members as they enter, and ends the window. */
export class KeptParties {
  private readonly kept = new Map<number, KeptMember>();
  private readonly back = new Set<number>();
  private ticksLeft: number;

  constructor(snap: PartySnapshot, windowTicks = RESTART_PARTY_WINDOW_TICKS) {
    for (const m of snap.members) this.kept.set(m.id, m);
    this.ticksLeft = windowTicks;
  }

  get open(): boolean {
    return this.ticksLeft > 0;
  }

  /**
   * `p` has just entered the world. Links it to every kept member already back, both ways; returns the players whose party
   * changed (for the group panel push), or [] when `p` was in no kept party.
   */
  rejoin(io: PartyIo, p: Player): Player[] {
    const mine = this.kept.get(p.id);
    if (!mine || !this.open || this.back.has(p.id)) return [];
    this.back.add(p.id);
    const touched = new Set<Player>();
    const here = (id: number): Player | undefined => {
      if (id === NONE || !this.back.has(id)) return undefined;
      const o = io.world.getPlayer(id);
      return o && !o.hungUp ? o : undefined;
    };
    const ps = slots(p);
    p.partyRank = mine.rank;
    for (let i = 0; i < PARTY_SLOTS; i++) {
      const o = here(mine.slots[i] ?? NONE);
      if (o && ps[i] === NONE && !ps.includes(o.id)) { ps[i] = o.id; touched.add(p); }
    }
    if (p.leaderId === null) {
      const leader = mine.leaderId !== null ? here(mine.leaderId) : undefined;
      if (leader) { p.leaderId = p.lostFrom = leader.id; touched.add(p); }
    }
    for (const id of this.back) {
      if (id === p.id) continue;
      const o = here(id);
      const theirs = this.kept.get(id);
      if (!o || !theirs) continue;
      const os = slots(o);
      const i = theirs.slots.indexOf(p.id);
      if (i >= 0 && os[i] === NONE && !os.includes(p.id)) { os[i] = p.id; touched.add(o); }
      if (theirs.leaderId === p.id && o.leaderId === null) { o.leaderId = o.lostFrom = p.id; touched.add(o); }
    }
    if (touched.size > 0) touched.add(p);
    return [...touched];
  }

  /**
   * One tick. When the window closes, each kept leader not back is a leaver: the followers that are back and still follow
   * nobody else stop following it (its line and prompt) and leave the group, as `_STOP_FOLLOWING(leader, 0xffff)` does.
   * Returns the players whose party changed then.
   */
  tick(io: PartyIo): Player[] {
    if (!this.open) return [];
    if (--this.ticksLeft > 0) return [];
    const touched: Player[] = [];
    for (const gone of this.kept.values()) {
      if (this.back.has(gone.id)) continue;
      for (const id of this.back) {
        const f = io.world.getPlayer(id);
        if (!f || f.hungUp || this.kept.get(id)?.leaderId !== gone.id || f.leaderId !== null) continue;
        removeFromGroup(io.world, f);
        // the line `stopFollowing` sends (commands/party.ts), with the given name the snapshot kept
        io.tell(f.id, `\x1b[1;34m${dllLine("1118:1bcb", gone.given)}`, true);
        touched.push(f);
      }
    }
    this.kept.clear();
    this.back.clear();
    return touched;
  }
}
