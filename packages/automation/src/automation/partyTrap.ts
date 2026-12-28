import { TypedLines } from "./typedLines.js";
import { TRAP_DISARMS, TRAP_SEARCHES } from "../nav/trapCounts.js";
import { foundTrapDirection } from "../nav/searchFinds.js";
import { formatToRegExp, roleLine } from "../model/originals.js";
import { givenName, type Party } from "../model/party.js";
import { tellTrap, type PartyTell, type TrapCallRec } from "../model/partySignal.js";

/**
 * Party trap assist (owner s736, `SYS-platform-beta/party-trap-assist`, ADR-0032 amendment "the `trap` kind"): a leader whose
 * character has no Traps asks the party, on the party channel, to search the trap exit its route takes next and disarm it; members
 * whose character has Traps search, then disarm, with the solo runner's counts (`nav/trapCounts.ts`). Built on the party door
 * assist (`partyDoor.ts`): every action is a typed line, one at a time (the next only after the game answered the last).
 *
 * Why it matters to the whole party: a trap in state 0 or 3 springs on every mover through that exit, a follower's mode-3 hop
 * included (`_MOVE_USER` EXIT_TRAP, engine commands/move.ts `trapExitMove`), and each mover takes its own
 * GENRDN(para1/2, para1+1). A disarm sets it to 1 or 4 (an ordinary exit) for everyone until it re-arms (world/exitRelock.ts).
 */

/** How long a member's answer to a search or disarm is waited for before it is read as none (the game answers each at once). */
// cap: safety wait for one trap command's answer, then the next try
const ANSWER_WAIT_MS = 5_000;

/** What a member's client reads for its leader's trap (`GameState` fields). */
export interface MemberTrapView {
  self?: string;
  party: Party | null;
  roomPlayers: readonly string[];
  inCombat: boolean;
  /** The Traps `st` prints (the `self` push); unknown or 0: this character can't help. */
  traps?: number;
  trapCalls?: Readonly<Record<string, TrapCallRec>>;
  heardCount?: number;
  heardTail?: readonly string[];
}

/** A member's trap step: the party tells to send, and the command to type (none while it waits or is done). */
export interface MemberTrapStep {
  tells: PartyTell[];
  command?: string;
  note?: string;
}

/** What one search or disarm's lines said: a find, the disarmed line, or neither. */
export function trapAnswer(lines: readonly string[]): "found" | "disarmed" | "none" {
  const disarmed = roleLine("trapDisarmed")?.trim();
  const disarmedRe = disarmed ? new RegExp(formatToRegExp(disarmed)) : null;
  if (disarmedRe && lines.some((l) => disarmedRe.test(l))) return "disarmed";
  if (lines.some((l) => foundTrapDirection(l) !== null)) return "found"; // role foundTrap
  return "none";
}

/** The next trap command a member types (`dir`: the short direction), or null when it has no try left. */
export function memberTrapCommand(dir: string, phase: "search" | "disarm", tries: { searches: number; disarms: number }): string | null {
  if (phase === "search" && tries.searches < TRAP_SEARCHES) return `search ${dir}`;
  if (tries.disarms < TRAP_DISARMS) return `disarm trap ${dir}`;
  return null;
}

/**
 * The member's half (owner s736): on its leader's `ask`, a member with Traps searches (TRAP_SEARCHES; a find, its own or anyone's
 * `found`, ends the searching), then disarms (TRAP_DISARMS). It tells the party `found` and `disarmed`, and `failed` when it has no
 * try left; a member with no Traps answers `failed` at once, so the leader isn't kept waiting. Anyone's `disarmed` and the
 * leader's `stop` end its tries. Only in the leader's room and out of a fight; its own rest and run marks come first (auto-combat's
 * recovery runs before this step), as between the solo runner's tries.
 */
export class MemberTrap {
  /** `typed`: shared with the runner's `CombatLayer`. */
  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  private job: {
    leader: string; dir: string; phase: "search" | "disarm"; tries: { searches: number; disarms: number };
    sent: { cmd: string; heard: number; at: number } | null; over: boolean;
  } | null = null;
  /** Each sender's trap-call count already read. */
  private read = new Map<string, number>();

  next(v: MemberTrapView, now: number): MemberTrapStep | null {
    const leader = v.party?.following?.toLowerCase() ?? null;
    if (!leader) {
      this.job = null;
      return null;
    }
    const calls = v.trapCalls ?? {};
    const lead = calls[leader];
    let fresh = false;
    if (lead?.state === "ask" && lead.count !== this.read.get(leader) && (!this.job || this.job.leader !== leader || this.job.dir !== lead.dir)) {
      this.job = { leader, dir: lead.dir, phase: "search", tries: { searches: 0, disarms: 0 }, sent: null, over: false };
      fresh = true;
    }
    const job = this.job;
    for (const [who, c] of Object.entries(calls)) {
      if (this.read.get(who) === c.count) continue;
      this.read.set(who, c.count);
      if (!job || c.dir !== job.dir) continue;
      if (c.state === "disarmed" || (who === leader && c.state === "stop")) job.over = true;
      if (c.state === "found") job.phase = "disarm";
    }
    if (!job) return null;
    const tells: PartyTell[] = [];
    if (job.sent) {
      const n = Math.min((v.heardCount ?? 0) - job.sent.heard, v.heardTail?.length ?? 0);
      const answer = trapAnswer(n > 0 ? (v.heardTail ?? []).slice(-n) : []);
      if (answer === "none" && now - job.sent.at < ANSWER_WAIT_MS) return null;
      job.sent = null;
      if (answer === "disarmed") {
        this.job = null;
        return { tells: [tellTrap(job.dir, "disarmed")], note: "the trap is disarmed" };
      }
      if (answer === "found" && job.phase === "search") {
        job.phase = "disarm";
        tells.push(tellTrap(job.dir, "found"));
      }
    }
    if (job.over) {
      this.job = null;
      return tells.length ? { tells } : null;
    }
    const me = v.self ? givenName(v.self).toLowerCase() : "";
    if (me === leader) return tells.length ? { tells } : null;
    if (fresh && !((v.traps ?? 0) > 0)) return this.finish(tells);
    const here = v.roomPlayers.some((p) => givenName(p).toLowerCase() === leader);
    // A failed disarm can carry this character through the exit (disarm.ts, state 3): it can try no more there.
    if (!here && job.tries.searches + job.tries.disarms > 0) return this.finish(tells);
    if (v.inCombat || !here) return tells.length ? { tells } : null;
    const cmd = memberTrapCommand(job.dir, job.phase, job.tries);
    if (!cmd) return this.finish(tells);
    const { tries, phase } = job;
    if (cmd.startsWith("search ")) job.tries = { ...job.tries, searches: job.tries.searches + 1 };
    else {
      job.phase = "disarm";
      job.tries = { ...job.tries, disarms: job.tries.disarms + 1 };
    }
    job.sent = { cmd, heard: v.heardCount ?? 0, at: now };
    this.typed.typing(cmd, () => Object.assign(job, { tries, phase, sent: null }));
    return { tells, command: cmd, note: cmd.startsWith("search ") ? `searching for the leader's trap (${job.dir})` : `disarming the leader's trap (${job.dir})` };
  }

  /** This member can try no more: `failed` once, then nothing until a new ask. */
  private finish(tells: PartyTell[]): MemberTrapStep {
    const job = this.job!;
    this.job = null;
    return { tells: [...tells, tellTrap(job.dir, "failed")] };
  }
}

/**
 * How long the leader holds at a trap exit for its members, from the ask or the last member word (`found`). A member's whole
 * try is TRAP_SEARCHES + TRAP_DISARMS lines, each answered at once; a member that never answers (an older client) runs it out.
 */
// cap: budget 60 s hold, past 8 answered lines plus a rest between disarms
export const PARTY_TRAP_WAIT_MS = 60_000;
/**
 * A gap between two hold checks longer than this is time the leader spent on something else (a fight, its wait while a member
 * rests: party-wait-rests); it doesn't count against PARTY_TRAP_WAIT_MS. The hold is checked each client tick (500 ms).
 */
// cap: internal six client ticks
const HOLD_GAP_MS = 3_000;

/**
 * The leader's half (owner s736): it asks once per trap exit (`ask`), reads the members' answers for it, and says what to do:
 * hold, walk (a member's `disarmed`), or go on without it (`stop` sent: every asked member `failed`, or no word in
 * PARTY_TRAP_WAIT_MS).
 */
export class PartyTrapLead {
  private job: { key: string; dir: string; heard: number; held: number; members: Set<string>; failed: Set<string>; disarmed: boolean } | null = null;
  private seen = new Map<string, number>();

  /** Whether the party is working the trap exit `key` (its room and direction). */
  active(key: string): boolean {
    return this.job?.key === key;
  }

  /**
   * The `ask` the first time for the trap exit `key` (its direction `dir`; members: the party members here, lower-cased given
   * names), else null. Calls already in belong to an older trap: they are read as seen first.
   */
  ask(key: string, dir: string, members: readonly string[], calls: Readonly<Record<string, TrapCallRec>>, now: number): PartyTell | null {
    if (this.job?.key === key) return null;
    for (const [who, c] of Object.entries(calls)) this.seen.set(who, c.count);
    this.job = { key, dir, heard: now, held: now, members: new Set(members), failed: new Set(), disarmed: false };
    return tellTrap(dir, "ask");
  }

  /** Reads the party's trap calls (`GameState.trapCalls`); only ones new since the last read count. */
  read(calls: Readonly<Record<string, TrapCallRec>>, now: number): void {
    for (const [who, c] of Object.entries(calls)) {
      if (this.seen.get(who) === c.count) continue;
      this.seen.set(who, c.count);
      const job = this.job;
      if (!job || c.dir !== job.dir || !job.members.has(who)) continue;
      job.heard = now;
      if (c.state === "failed") job.failed.add(who);
      if (c.state === "disarmed") job.disarmed = true;
    }
  }

  /**
   * What the leader does now at the asked trap: hold, walk through (disarmed), or give it up (go on without it). Called each
   * time the leader checks its hold: only held time counts toward PARTY_TRAP_WAIT_MS (a member resting between its disarms
   * holds the leader in its party wait, not here).
   */
  verdict(now: number): "hold" | "disarmed" | "giveUp" {
    const job = this.job;
    if (!job) return "giveUp";
    if (now - job.held > HOLD_GAP_MS) job.heard += now - job.held;
    job.held = now;
    if (job.disarmed) return "disarmed";
    if ([...job.members].every((m) => job.failed.has(m))) return "giveUp";
    return now - job.heard < PARTY_TRAP_WAIT_MS ? "hold" : "giveUp";
  }

  /** Forgets the trap; with `stop`, the tell that ends the members' tries (the party goes on without it). */
  end(stop: boolean): PartyTell | null {
    const job = this.job;
    this.job = null;
    return job && stop ? tellTrap(job.dir, "stop") : null;
  }
}
