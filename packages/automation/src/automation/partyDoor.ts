import { TypedLines } from "./typedLines.js";
import { DOOR_TRIES, doorAnswer, type DoorVerbs } from "../nav/doorState.js";
import { doorOdds, type Traveller } from "../nav/route.js";
import { givenName, type Party } from "../model/party.js";
import { tellDoor, type DoorCallRec, type PartyTell } from "../model/partySignal.js";

/**
 * P33 party door assist (owner s694, `SYS-platform-beta/party-door-assist`): when the leader's runner fails a bash or
 * pick, each member's client tries what its own character can at the same door. The party channel's `door` signal carries
 * the ask and the answers (ADR-0032 amendment, owner s694). Every action is a typed line, one at a time (the next only after
 * the game answered the last), so a member never has more than one command queued: far under the movement queue's warn 9 /
 * drop 13.
 *
 * A member's own counts match the solo runner's (`DOOR_TRIES`: 30 picks, 30 bashes, owner s695). Picks first when its character can
 * (the `picklock` capability, engine net/capabilities.ts: Picklocks above 0), then bashes. Odds as solo (`doorOdds`, route.ts,
 * SYS-platform-beta/nav-door-odds-from-stats): a verb whose odds are nil is left out; unknown stats try every verb.
 */
export type MemberDoorSelf = Pick<Traveller, "picklock" | "str" | "picklocks">;

export interface MemberDoorTries {
  picks: number;
  bashes: number;
}

export const NO_MEMBER_TRIES: MemberDoorTries = { picks: 0, bashes: 0 };

/** The next door command a member sends at the leader's door (`mod`: the exit's para2), or null when it can do nothing more. */
export function memberDoorCommand(verbs: DoorVerbs, self: MemberDoorSelf, tries: MemberDoorTries, mod: number): string | null {
  const odds = doorOdds(mod, self);
  if (verbs.pick && self.picklock && tries.picks < DOOR_TRIES.pick && (!odds || odds.pick > 0)) return verbs.pick;
  if (verbs.bash && tries.bashes < DOOR_TRIES.bash && (!odds || odds.bash > 0)) return verbs.bash;
  return null;
}

/** `tries` after the member sent `cmd`. */
export function countMemberTry(tries: MemberDoorTries, cmd: string, verbs: DoorVerbs): MemberDoorTries {
  if (cmd === verbs.pick) return { ...tries, picks: tries.picks + 1 };
  if (cmd === verbs.bash) return { ...tries, bashes: tries.bashes + 1 };
  return tries;
}

/** The most door commands the whole party sends at one door before the leader gives it up (owner s694: 60). */
// cap: budget owner s694 approved 60, twice the solo 30 bashes
export const PARTY_DOOR_TOTAL = 60;

/**
 * Whether the leader keeps working a door step past its own solo cap: only while members are helping (`helpers`: members
 * asked and still able to try) and the party's door commands (`total`, the leader's and the members' it saw) are under
 * PARTY_DOOR_TOTAL. Never endless; solo keeps the solo answer.
 */
export function partyKeepsDoor(s: { helpers: number; total: number }): boolean {
  return s.helpers > 0 && s.total < PARTY_DOOR_TOTAL;
}

/** The most one bash can take (engine commands/doors.ts bashSelfInjury: GENRDN(1,4) = 1..3); a member at or under it doesn't bash. */
// cap: source packages/engine/src/commands/doors.ts:364 bashSelfInjury, GENRDN(1,4) is at most 3
const BASH_MAX_DAMAGE = 3;

/** How long a member's answer to a door command is waited for before it is read as none (the game answers each at once). */
// cap: safety wait for one door command's answer, then the next try
const ANSWER_WAIT_MS = 5_000;

/** What a member's client reads for its leader's door (`GameState` fields, the `self` push's door stats). */
export interface MemberDoorView {
  self?: string;
  party: Party | null;
  roomPlayers: readonly string[];
  inCombat: boolean;
  hp: number;
  maxHp: number;
  doorCalls?: Readonly<Record<string, DoorCallRec>>;
  doorSelf?: MemberDoorSelf;
  heardCount?: number;
  heardTail?: readonly string[];
}

/** A member's door step: the party tells to send, and the command to type (none while it waits or is done). */
export interface MemberDoorStep {
  tells: PartyTell[];
  command?: string;
  note?: string;
}

/**
 * The member's half (owner s694): on its leader's `ask` it tries what its own character can (`memberDoorCommand`), one
 * command at a time, and tells the party each failed try's running count (`tried`), that it can do no more (`done`), a lock
 * it picked (`unlocked`, then it types `open`: a pick leaves the door closed, picklock.ts) and the door open (`opened`).
 * Anyone's `unlocked` stops its bashing; anyone's `opened` and the leader's `stop` end its tries. Only in the leader's room
 * and out of a fight.
 */
export class MemberDoor {
  /** `typed`: shared with the runner's `CombatLayer`. */
  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  private job: {
    leader: string; dir: string; ask: number; mod: number; bash: boolean; tries: MemberDoorTries;
    sent: { cmd: string; heard: number; at: number } | null; opening: boolean; over: boolean;
  } | null = null;
  /** Each sender's door-call count already read. */
  private read = new Map<string, number>();

  next(v: MemberDoorView, now: number): MemberDoorStep | null {
    const leader = v.party?.following?.toLowerCase() ?? null;
    if (!leader) {
      this.job = null;
      return null;
    }
    const calls = v.doorCalls ?? {};
    const lead = calls[leader];
    if (lead?.state === "ask" && (!this.job || this.job.leader !== leader || this.job.dir !== lead.dir) && lead.count !== this.read.get(leader)) {
      this.job = { leader, dir: lead.dir, ask: lead.count, mod: lead.mod ?? 0, bash: lead.bash === true, tries: NO_MEMBER_TRIES, sent: null, opening: false, over: false };
    }
    const job = this.job;
    let unlocked = false;
    for (const [who, c] of Object.entries(calls)) {
      if (this.read.get(who) === c.count) continue;
      this.read.set(who, c.count);
      if (!job || c.dir !== job.dir) continue;
      if (c.state === "opened" || (who === leader && c.state === "stop")) job.over = true;
      if (c.state === "unlocked") unlocked = true;
    }
    if (!job) return null;
    if (unlocked) job.bash = false;
    const me = v.self ? givenName(v.self).toLowerCase() : "";
    const tells: PartyTell[] = [];
    if (job.sent) {
      const fresh = Math.min((v.heardCount ?? 0) - job.sent.heard, v.heardTail?.length ?? 0);
      const answer = doorAnswer(fresh > 0 ? (v.heardTail ?? []).slice(-fresh) : []);
      if (answer.state === "unknown" && now - job.sent.at < ANSWER_WAIT_MS) return null;
      const cmd = job.sent.cmd;
      job.sent = null;
      if (answer.state === "open") {
        this.job = null;
        return { tells: [tellDoor(job.dir, "opened")], note: "the door is open" };
      }
      if (answer.state === "closed" && cmd !== `open ${job.dir}`) {
        // A lock picked: the door stays closed and unlocked; nobody bashes now, and this client opens it (owner s694).
        job.opening = true;
        job.bash = false;
        tells.push(tellDoor(job.dir, "unlocked"));
      } else if (!job.opening) {
        tells.push(tellDoor(job.dir, "tried", { tries: Math.min(PARTY_DOOR_TOTAL, job.tries.picks + job.tries.bashes) }));
      }
    }
    if (job.over) {
      this.job = null;
      return tells.length ? { tells } : null;
    }
    if (v.inCombat || !v.roomPlayers.some((p) => givenName(p).toLowerCase() === leader) || me === leader) return tells.length ? { tells } : null;
    if (job.opening) return this.send(job, `open ${job.dir}`, v, now, tells, "opening the unlocked door");
    if (unlocked || job.tries.picks + job.tries.bashes >= PARTY_DOOR_TOTAL) return this.finish(tells);
    const verbs: DoorVerbs = { open: `open ${job.dir}`, pick: `picklock ${job.dir}`, ...(job.bash ? { bash: `bash ${job.dir}` } : {}) };
    const self = v.doorSelf ?? { picklock: false };
    let cmd = memberDoorCommand(verbs, self, job.tries, job.mod);
    // Every bash rolls bashSelfInjury (owner s694): never one that could drop this character.
    if (cmd === verbs.bash && v.maxHp > 0 && v.hp <= BASH_MAX_DAMAGE) cmd = null;
    if (!cmd) return this.finish(tells);
    const was = job.tries;
    job.tries = countMemberTry(job.tries, cmd, verbs);
    return this.send(job, cmd, v, now, tells, `helping with the door (${cmd})`, was);
  }

  private send(job: NonNullable<MemberDoor["job"]>, cmd: string, v: MemberDoorView, now: number, tells: PartyTell[], note: string, was = job.tries): MemberDoorStep {
    job.sent = { cmd, heard: v.heardCount ?? 0, at: now };
    this.typed.typing(cmd, () => Object.assign(job, { tries: was, sent: null }));
    return { tells, command: cmd, note };
  }

  /** This member can try no more: `done` once, then nothing until a new ask. */
  private finish(tells: PartyTell[]): MemberDoorStep {
    const job = this.job!;
    this.job = null;
    return { tells: [...tells, tellDoor(job.dir, "done")] };
  }
}

/** How long the leader counts an asked member as helping with no word from it (its last `tried`, or the ask). */
// cap: safety wait for a member's next door answer; each try answers within a round
export const PARTY_HELP_WAIT_MS = 15_000;

/**
 * The leader's half (owner s694): it asks once per door (`ask`, with the door's modifier and whether it takes a bash), reads
 * the members' answers for that door, and counts the party's tries (its own plus each member's last running count) against
 * PARTY_DOOR_TOTAL. A member asked counts as helping until it says `done` or goes PARTY_HELP_WAIT_MS without a word.
 */
export class PartyDoorLead {
  private job: { dir: string; at: number; members: Set<string>; tries: Map<string, number>; heard: Map<string, number>; done: Set<string> } | null = null;
  private seen = new Map<string, number>();
  unlocked = false;
  opened = false;

  active(dir: string): boolean {
    return this.job?.dir === dir;
  }

  /** The `ask` the first time for `dir` (members: the party members here, lower-cased given names), else null. */
  ask(dir: string, members: readonly string[], door: { mod?: number; bash: boolean }, now: number): PartyTell | null {
    if (this.job?.dir === dir) return null;
    this.job = { dir, at: now, members: new Set(members), tries: new Map(), heard: new Map(), done: new Set() };
    this.unlocked = false;
    this.opened = false;
    return tellDoor(dir, "ask", { ...(door.mod !== undefined ? { mod: door.mod } : {}), bash: door.bash });
  }

  /** Reads the party's door calls (`GameState.doorCalls`); only ones new since the last read count. */
  read(calls: Readonly<Record<string, DoorCallRec>>, now: number): void {
    for (const [who, c] of Object.entries(calls)) {
      if (this.seen.get(who) === c.count) continue;
      this.seen.set(who, c.count);
      const job = this.job;
      if (!job || c.dir !== job.dir || !job.members.has(who)) continue;
      job.heard.set(who, now);
      if (c.state === "tried" && c.tries !== undefined) job.tries.set(who, Math.max(job.tries.get(who) ?? 0, c.tries));
      if (c.state === "done") job.done.add(who);
      if (c.state === "unlocked") this.unlocked = true;
      if (c.state === "opened") this.opened = true;
    }
  }

  /** The party's tries at the door: `own` plus each member's last count. */
  total(own: number): number {
    let n = own;
    for (const t of this.job?.tries.values() ?? []) n += t;
    return n;
  }

  /** Members asked, not done, and heard from (or asked) within PARTY_HELP_WAIT_MS. */
  helpers(now: number): number {
    const job = this.job;
    if (!job) return 0;
    let n = 0;
    for (const m of job.members) if (!job.done.has(m) && now - (job.heard.get(m) ?? job.at) < PARTY_HELP_WAIT_MS) n++;
    return n;
  }

  /** Forgets the door; with `stop`, the tell that ends the members' tries (the party gives it up). */
  end(stop: boolean): PartyTell | null {
    const job = this.job;
    this.job = null;
    this.unlocked = false;
    this.opened = false;
    return job && stop ? tellDoor(job.dir, "stop") : null;
  }
}
