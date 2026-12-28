import { foundExitDirection } from "../nav/searchFinds.js";
import { searchWaitMs } from "../nav/searchBackoff.js";
import { givenName, type Party } from "../model/party.js";
import { tellSearch, type PartyTell, type SearchCallRec } from "../model/partySignal.js";
import { TypedLines } from "./typedLines.js";

/**
 * Party search assist (owner s650 "more eyes", s796 approval; `SYS-platform-beta/party-search-assist`, ADR-0032 amendment "the
 * `search` kind"): when the leader's runner starts searching for a hidden exit its map knows, it asks the party (`ask`); each
 * member in its room types `search <dir>` too, one at a time (auto-combat sends the next line only once the game answered the
 * last), spaced as the leader spaces its own (`nav/searchBackoff.ts`), and fights first. A find opens the exit for the whole room
 * (engine commands/search.ts revealHiddenExit: the ROOM record's para1, as in the game), so a member's find is the leader's way on.
 * Everyone stops on any `found`, when the exit shows in the room's exits, or on the leader's `stop`.
 */

/** The move command for each direction word, and back (engine commands/move.ts; route.ts SHORT). */
const SHORT: Readonly<Record<string, string>> = {
  north: "n", south: "s", east: "e", west: "w", northeast: "ne", northwest: "nw", southeast: "se", southwest: "sw", up: "u", down: "d",
};

/** The short direction of a direction word or short command, or null. */
export function shortDir(dir: string): string | null {
  const d = dir.toLowerCase();
  return SHORT[d] ?? (Object.values(SHORT).includes(d) ? d : null);
}

/** What a member's client reads for its leader's search (`GameState` fields). */
export interface MemberSearchView {
  self?: string;
  party: Party | null;
  roomPlayers: readonly string[];
  inCombat: boolean;
  /** The room's exits as the game last listed them (direction words). */
  exits?: readonly string[];
  searchCalls?: Readonly<Record<string, SearchCallRec>>;
  heardCount?: number;
  heardTail?: readonly string[];
}

/** A member's search step: the party tells to send, and the command to type (none while it waits or is done). */
export interface MemberSearchStep {
  tells: PartyTell[];
  command?: string;
  note?: string;
}

/** Whether these lines hold a search's find of an exit to `dir` (role foundExit). */
export function searchFound(lines: readonly string[], dir: string): boolean {
  return lines.some((l) => {
    const d = foundExitDirection(l);
    return d !== null && shortDir(d) === dir;
  });
}

/**
 * The member's half: on its leader's `ask`, it searches the leader's direction while it stands in the leader's room, out of a
 * fight, until a find (its own: it tells `found`), anyone's `found`, the exit in the room's exits, or the leader's `stop`.
 */
export class MemberSearch {
  private job: { leader: string; dir: string; done: number; next: number; sent: { heard: number } | null } | null = null;
  /** Each sender's search-call count already read. */
  private read = new Map<string, number>();

  /** `typed`: the runner's, so a refused search is no try. */
  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  next(v: MemberSearchView, now: number): MemberSearchStep | null {
    const leader = v.party?.following?.toLowerCase() ?? null;
    if (!leader) {
      this.job = null;
      return null;
    }
    const calls = v.searchCalls ?? {};
    const lead = calls[leader];
    if (lead?.state === "ask" && lead.count !== this.read.get(leader) && (!this.job || this.job.dir !== lead.dir)) {
      this.job = { leader, dir: lead.dir, done: 0, next: now, sent: null };
    }
    let over = false;
    for (const [who, c] of Object.entries(calls)) {
      if (this.read.get(who) === c.count) continue;
      this.read.set(who, c.count);
      const job = this.job;
      if (!job || c.dir !== job.dir) continue;
      if (c.state === "found" || (who === leader && c.state === "stop")) over = true;
    }
    const job = this.job;
    if (!job) return null;
    if (job.sent) {
      const n = Math.min((v.heardCount ?? 0) - job.sent.heard, v.heardTail?.length ?? 0);
      const found = searchFound(n > 0 ? (v.heardTail ?? []).slice(-n) : [], job.dir);
      job.sent = null;
      if (found) {
        this.job = null;
        return { tells: [tellSearch(job.dir, "found")], note: "found the leader's hidden exit" };
      }
    }
    if (over || (v.exits ?? []).some((e) => shortDir(e) === job.dir)) {
      this.job = null;
      return null;
    }
    const me = v.self ? givenName(v.self).toLowerCase() : "";
    if (me === leader) {
      this.job = null;
      return null;
    }
    const here = v.roomPlayers.some((p) => givenName(p).toLowerCase() === leader);
    if (!here) {
      // The leader went on (through the exit, or elsewhere): this search is over.
      if (job.done > 0) this.job = null;
      return null;
    }
    if (v.inCombat || now < job.next) return null;
    const before = { done: job.done, next: job.next, sent: null };
    job.done++;
    job.next = now + searchWaitMs(job.done);
    job.sent = { heard: v.heardCount ?? 0 };
    const command = this.typed.typing(`search ${job.dir}`, () => Object.assign(job, before));
    return { tells: [], command, note: `searching for the leader's hidden exit (${job.dir})` };
  }
}

/**
 * The leader's half: one `ask` per hidden exit it starts searching (its step key), a member's `found` read once, and `stop` when
 * it leaves that search for any reason (walked on, re-planned, stopped) that no member's `found` ended.
 */
export class PartySearchLead {
  private job: { key: string; dir: string; members: Set<string>; found: boolean } | null = null;
  private seen = new Map<string, number>();

  /** The hidden exit (step key) the party is searching, or null. */
  get key(): string | null {
    return this.job?.key ?? null;
  }

  /** The `ask` the first time for the hidden exit `key` (`dir`: its short direction; members: those here, lower-cased), else null. */
  ask(key: string, dir: string, members: readonly string[], calls: Readonly<Record<string, SearchCallRec>>): PartyTell | null {
    if (this.job?.key === key || !members.length) return null;
    for (const [who, c] of Object.entries(calls)) this.seen.set(who, c.count);
    this.job = { key, dir, members: new Set(members), found: false };
    return tellSearch(dir, "ask");
  }

  /** Reads the party's search calls; true when a member asked here says it found the exit (once). */
  read(calls: Readonly<Record<string, SearchCallRec>>): boolean {
    let found = false;
    for (const [who, c] of Object.entries(calls)) {
      if (this.seen.get(who) === c.count) continue;
      this.seen.set(who, c.count);
      const job = this.job;
      if (job && !job.found && c.dir === job.dir && c.state === "found" && job.members.has(who)) {
        job.found = true;
        found = true;
      }
    }
    return found;
  }

  /** Forgets the search; the `stop` tell unless a member's `found` already ended it. */
  end(): PartyTell | null {
    const job = this.job;
    this.job = null;
    return job && !job.found ? tellSearch(job.dir, "stop") : null;
  }
}
