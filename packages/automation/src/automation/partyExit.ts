import { givenName, type Party } from "../model/party.js";
import { exitLands, movesOf, type RoomGraph } from "../model/stream/room-graph.js";
import { tellExit, type ExitCallRec, type PartyTell } from "../model/partySignal.js";
import { lineRefused } from "./cannotAct.js";
import { READ_ROOM } from "./readPack.js";
import { PartyRecount } from "../nav/partyRecount.js";
import { judgeExit, type Traveller } from "../nav/route.js";

/**
 * SYS-platform-beta/party-typed-exits: a party led by Travel or a loop stays together through a typed exit.
 *
 * Two kinds (both reproduced headless, `partyTypedExit.scenario.test.ts`):
 * - `command`, a room script's teleport (2:487 `go hole`): it moves only the one who typed it and disbands the party
 *   (`_STOP_FOLLOWING(-1)`, engine quests/host.ts `teleport`; vanilla, and it stays). Each member types it too, and the party
 *   forms again on the far side: the leader's `invite`, the member's `join`.
 * - `text`, a type 10 exit (`go path`): followers are carried by the game's own rules, except one numbered above the leader
 *   whose room is not in the leader's trail (s639). Its follow is unbroken, so it only has to type the exit itself.
 *
 * The leader goes first. Its teleport is what ends the party, a member's own only empties that member's slots
 * (`removeFromGroup`), so whoever goes first the party must form again; and a leader who is still here can stop before an exit
 * a member can't take, where nobody could come back for it (a one-way script).
 */

/** Why a member can't take the exit. `held`, `heavy` and `hurt` pass with time; the others don't. */
export type ExitWhy = "level" | "item" | "held" | "heavy" | "hurt" | "other";

/** What passes with time: the leader holds for it rather than stop at once. */
export const passing = (why: ExitWhy): boolean => why === "held" || why === "heavy" || why === "hurt";

/** The member's side of an exit it is asked about. */
export interface MemberExitSelf {
  who: Traveller;
  hp: number;
  /** Encumbrance percent; null = not known. */
  burden: number | null;
  /** Can't move now, whatever the cause (`cannotMove`). */
  held: boolean;
}

/** `kind` null: the map has no typed exit there. */
export type MemberExitMove = { phrase: string; kind: "command" | "text" } | { why: ExitWhy; kind: "command" | "text" | null };

/**
 * How this character takes the exit from `room` that lands in `to`, from its own map: the phrase, or why it can't. Several
 * phrases may lead there (one for each class or quest): the first that surely passes. A test the client can't judge counts as
 * can't: a member sent on a guess could be stranded. An exit the map does not have as a typed one is `other`.
 */
export function memberExitMove(graph: RoomGraph, room: string, to: string, self: MemberExitSelf): MemberExitMove {
  const node = graph.rooms.get(room);
  const typed = (node ? movesOf(node) : []).filter((e) => (e.gate?.k === "command" || e.gate?.k === "text") && exitLands(e) === to);
  let why: ExitWhy | null = null;
  for (const e of typed) {
    const g = e.gate!;
    if (g.k !== "command" && g.k !== "text") continue;
    if (!("move" in judgeExit(e, self.who))) {
      why ??= refusedFor(graph, e, self.who);
      continue;
    }
    if (self.held) return { why: "held", kind: g.k };
    // The game refuses the typed exit above 100 (textExits.ts `moveByTextExit`); a script's teleport weighs nobody.
    if (g.k === "text" && (self.burden ?? 0) > 100) return { why: "heavy", kind: g.k };
    const hurt = g.k === "command" ? g.needs.reduce((n, x) => n + (x.k === "damage" ? x.max : 0), 0) : 0;
    if (hurt > 0 && self.hp <= hurt) return { why: "hurt", kind: g.k };
    return { phrase: g.phrase, kind: g.k };
  }
  const k = typed[0]?.gate?.k;
  return { why: why ?? "other", kind: k === "command" || k === "text" ? k : null };
}

/** The first failed test of a typed exit, as the leader may say it: a level, a carried item, else `other`. */
function refusedFor(graph: RoomGraph, e: ReturnType<typeof movesOf>[number], who: Traveller): ExitWhy {
  if (e.gate?.k !== "command") return "other";
  for (const need of e.gate.needs) {
    const alone = { ...e, drift: undefined, gate: { ...e.gate, needs: [need], before: undefined } } as typeof e;
    if ("move" in judgeExit(alone, who)) continue;
    return need.k === "level" ? "level" : need.k === "carry" ? "item" : "other";
  }
  return "other";
}

/** How long the far side waits for the members, out of fights: a member may have automation off, its player reading the line first. */
// cap: safety wait for a player to read the line and type two commands
export const EXIT_WAIT_MS = 120_000;
/** Between two invites to one member who has not joined. */
// cap: engineering one invite each 3 s while someone is missing
export const EXIT_RETRY_MS = 3_000;
/** Between two looks for a member not in the room list: an arrival refreshes the list by itself, a hidden one does not. */
// cap: engineering one look each 10 s while someone is missing
export const EXIT_LOOK_MS = 10_000;
/** A gap between two checks longer than this went on a fight or a rest: it does not count against the wait. */
// cap: internal six client ticks
const GAP_MS = 3_000;

/** How long the leader waits before the exit, out of fights, for every member to be here and to answer `ready`. */
// cap: safety wait for members a room behind, held, or resting before a fall
export const EXIT_GATHER_MS = 60_000;
/** Between two `ask`s to members who have not answered (one still a room behind drops the first). */
// cap: engineering one signal each 10 s while someone is silent
export const EXIT_ASK_MS = 10_000;

export interface GatherView extends RegroupView {
  /** `GameState.unreadRooms`: a read of the room that told nothing is asked again. */
  unreadRooms?: number;
  exitCalls?: Readonly<Record<string, ExitCallRec>>;
}

/** The latest answers to one `ask`: calls already in when it was made belong to an older one. */
class ExitAnswers {
  private readonly base = new Map<string, number>();

  constructor(private readonly from: string, private readonly to: string, calls: Readonly<Record<string, ExitCallRec>>) {
    for (const [who, c] of Object.entries(calls)) this.base.set(who, c.count);
  }

  of(name: string, calls: Readonly<Record<string, ExitCallRec>>): "ready" | "blocked" | null {
    const c = calls[name.toLowerCase()];
    if (!c || c.count <= (this.base.get(name.toLowerCase()) ?? 0) || c.from !== this.from || c.to !== this.to) return null;
    return c.state === "ready" || c.state === "blocked" ? c.state : null;
  }
}

/**
 * The leader before a `command` exit: every member must be in the room and have answered `ready` to its `ask`, or it would be
 * left where the party ends. One `blocked` stops the run there. A member who sneaked in is not listed until the room is shown
 * again, so it looks once (`PartyRecount`). A room too dark (or a blind leader) lists nobody: the answers alone decide, and a
 * member answers only from this room.
 */
export class ExitGather {
  private waited = 0;
  private checked: number;
  private askedAt: number | null = null;
  private answers: ExitAnswers | null = null;
  private readonly recount: PartyRecount;

  constructor(readonly key: string, private readonly exit: { from: string; to: string; phrase: string }, now: number) {
    this.checked = now;
    this.recount = new PartyRecount(now);
  }

  next(v: GatherView, names: readonly string[], now: number): { kind: "go" } | { kind: "hold"; note: string; line?: string; tell?: PartyTell } | { kind: "stop"; why: string } {
    const { from, to, phrase } = this.exit;
    const calls = v.exitCalls ?? {};
    const here = new Set(v.roomPlayers.map((p) => givenName(p).toLowerCase()));
    const unseen = v.roomDark === true || v.blind === true;
    if (now - this.checked <= GAP_MS) this.waited += now - this.checked;
    this.checked = now;
    const blocked = names.filter((n) => this.answers?.of(n, calls) === "blocked");
    if (blocked.length) return { kind: "stop", why: `Stopped before "${phrase}": ${blocked.join(", ")} can't go that way. Ask ${blocked.length > 1 ? "them" : blocked[0]} why.` };
    const away = unseen ? [] : names.filter((n) => !here.has(n.toLowerCase()));
    const waiting = away.length ? away : names.filter((n) => this.answers?.of(n, calls) !== "ready");
    if (!waiting.length) return { kind: "go" };
    const who = waiting.join(", ");
    const note = `waiting for ${who} before "${phrase}"`;
    if (this.waited >= EXIT_GATHER_MS) {
      const count = away.length ? this.recount.last(now, v.unreadRooms) : "counted";
      if (count === "look") return { kind: "hold", note, line: READ_ROOM };
      if (count === "wait") return { kind: "hold", note };
      const many = waiting.length > 1;
      return { kind: "stop", why: `Stopped before "${phrase}": ${who} ${away.length ? (many ? "aren't here" : "isn't here") : many ? "aren't ready" : "isn't ready"}.` };
    }
    if (!away.length && (this.askedAt === null || now - this.askedAt >= EXIT_ASK_MS)) {
      this.askedAt = now;
      this.answers ??= new ExitAnswers(from, to, calls);
      return { kind: "hold", note, tell: tellExit(from, to, "ask") };
    }
    // Seen by no one yet: one bare Enter's worth of patience, then a look, so a sneaking member is not waited out (PartyRecount).
    if (away.length && this.recount.enter(now)) return { kind: "hold", note, line: READ_ROOM };
    return { kind: "hold", note };
  }
}

/** The leader past a text exit: an `ask` once to whoever the game left behind, and a `blocked` read back. */
export class ExitCallBack {
  private answers: ExitAnswers | null = null;

  constructor(private readonly from: string, private readonly to: string) {}

  /** The `ask`, once. */
  ask(calls: Readonly<Record<string, ExitCallRec>>): PartyTell | null {
    if (this.answers) return null;
    this.answers = new ExitAnswers(this.from, this.to, calls);
    return tellExit(this.from, this.to, "ask");
  }

  blocked(names: readonly string[], calls: Readonly<Record<string, ExitCallRec>>): string[] {
    return names.filter((n) => this.answers?.of(n, calls) === "blocked");
  }
}

export interface RegroupView {
  party: Party | null;
  roomPlayers: readonly string[];
  roomDark?: boolean;
  blind?: boolean;
  inCombat: boolean;
}

/**
 * The leader on the far side of a `command` exit: invite each member as it shows up, hold until all have joined. A room too
 * dark to list anyone (or a blind leader) can't show an arrival, so there each missing member is invited every
 * EXIT_RETRY_MS: the game answers that they aren't here, or takes it. Elsewhere a silent read each EXIT_LOOK_MS refreshes the
 * list (a member who came in sneaking prints nothing, and a script that shows no room leaves the old list standing).
 */
export class ExitRegroup {
  private waited = 0;
  private checked: number;
  private askedAt: number;
  private invited = new Map<string, number>();

  /** `names`: the members to wait for, as the party spelled them. `stale`: no room was shown on landing, so look at once. */
  constructor(private readonly names: readonly string[], private readonly phrase: string, now: number, stale: boolean) {
    this.checked = now;
    this.askedAt = stale ? -Infinity : now;
    this.fresh = !stale;
  }

  private fresh: boolean;

  missing(v: Pick<RegroupView, "party">): string[] {
    const joined = new Set((v.party && v.party.following === null ? v.party.members : []).filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase()));
    return this.names.filter((n) => !joined.has(n.toLowerCase()));
  }

  /** What to do now: `done` (all joined), the line to type, a hold with its note, or `out` (time is up: who did not come). */
  next(v: RegroupView, now: number): { kind: "done" } | { kind: "type"; line: string; note: string } | { kind: "hold"; note: string } | { kind: "out"; who: string } {
    const missing = this.missing(v);
    if (!missing.length) return { kind: "done" };
    if (now - this.checked <= GAP_MS && !v.inCombat) this.waited += now - this.checked;
    this.checked = now;
    const who = missing.join(", ");
    const note = `waiting for ${who}: through "${this.phrase}"`;
    if (v.inCombat) return { kind: "hold", note };
    if (this.waited >= EXIT_WAIT_MS) return { kind: "out", who };
    const unseen = v.roomDark === true || v.blind === true;
    const here = new Set(v.roomPlayers.map((p) => givenName(p).toLowerCase()));
    for (const n of this.fresh ? missing : []) {
      if (!unseen && !here.has(n.toLowerCase())) continue;
      if (now - (this.invited.get(n) ?? -Infinity) < EXIT_RETRY_MS) continue;
      this.invited.set(n, now);
      return { kind: "type", line: `invite ${n}`, note };
    }
    if (now - this.askedAt >= EXIT_LOOK_MS && (!unseen || !this.fresh)) {
      this.askedAt = now;
      // A landing that showed no room needs the real `look`: the terminal has not shown this one (automation-look-silent).
      const line = this.fresh ? READ_ROOM : "look";
      this.fresh = true;
      return { kind: "type", line, note };
    }
    return { kind: "hold", note };
  }
}

/** How long a member's phrase is tried, and then how long it waits for its leader's invite. */
// cap: derived as long as the leader waits on the far side
const FOLLOW_MS = EXIT_WAIT_MS;
/** A let-go with the leader still listed: how long its `stop` has to come before the player is told to follow. */
// cap: safety three 1 s server ticks
const DISBAND_MS = 3_000;
/** Between two tries at the exit, and two joins. */
// cap: engineering one line each 3 s
const TRY_MS = 3_000;
/** Tries at the exit before the member gives up (a monster in the room can refuse a script). */
// cap: safety tries at one exit
const TRIES = 8;
/** The member's real look after a phrase: a landing may have shown no room. */
const LOOK = "look";

export interface ExitFollowView {
  party: Party | null;
  room: string | null;
  roomPlayers: readonly string[];
  roomDark?: boolean;
  blind?: boolean;
  hp: number;
  burden: number | null;
  held: boolean;
  exitCalls: Readonly<Record<string, ExitCallRec>>;
  /** `GameState.letGo` / `leftGame` / `invitesReceived`, by lower-cased given name. */
  letGo: Readonly<Record<string, number>>;
  leftGame: Readonly<Record<string, number>>;
  invitesReceived: Readonly<Record<string, number>>;
  linesDone: number;
  /** `GameState.unreadRooms` / `refusedLines`: a look the game refused says nothing about who is here (`lineRefused`). */
  unreadRooms: number;
  refusedLines: readonly number[];
  /** This client may type for its player (auto-combat on, or the autopilot). Off: the player is told what to type. */
  auto: boolean;
}

export interface ExitFollowStep {
  tell?: PartyTell;
  /** One line to type; the host reports its number with `sent`. */
  command?: string;
  /** A line for this character's player. */
  note?: string;
}

const WHY: Record<ExitWhy, string> = {
  level: "your level doesn't fit", item: "you don't have the right items", held: "you can't move right now", heavy: "you're carrying too much",
  hurt: "it would hurt too much at your health", other: "it won't let you through",
};

/**
 * The member's half (party-typed-exits, ADR-0032 amendment "the `exit` kind"). It acts only on the `ask` of the leader it
 * follows, only while it stands in `from`, and types only the phrase its own map has from there to `to`; anything else is
 * dropped. One per session (`StreamCore.exitFollow`), stepped by the host on each state change and on its timer.
 *
 * A `command` exit: `ready`, then nothing until the game's let-go line names the leader and it is gone from the
 * room (its teleport prints nothing, so one silent read of the room first): the leader's own try worked. Then the phrase; on the far side `join` on that leader's invite, nobody else's. `stop`, the
 * leader leaving the game, or this character leaving the room ends it. A `text` exit is asked for after the leader went: it is
 * not here and still followed, so the phrase goes at once and nothing needs joining.
 * Held, too heavy or too hurt passes, so no answer goes until it has; what does not pass answers `blocked`, and its player is
 * told why (the signal carries no reason).
 * A line refused before it was read (confusion, paralysis) tried and told nothing: a look is asked again each `TRY_MS`, a phrase
 * keeps its try (SYS-platform-beta/member-exit-follow-ends-on-refused-look).
 */
export class ExitFollow {
  private read = new Map<string, number>();
  private job: {
    leader: string; display: string; from: string; to: string; kind: "command" | "text"; phase: "ask" | "ready" | "go" | "there";
    letGo: number; left: number; invites: number; looseAt: number | null; at: number; tries: number; next: number;
    sent: { text: string; line: number; unread: number } | null; relook: boolean; joinAt: number; told: boolean;
  } | null = null;

  /** A fresh connection: its signal counts start over. */
  reset(): void {
    this.read.clear();
    this.job = null;
  }

  /** The number of the line the last step typed. */
  sent(line: number): void {
    if (this.job?.sent) this.job.sent.line = line;
  }

  /** Whether `step` has anything to look at: cheap, so a client with no exit on pays nothing for its view. */
  due(v: Pick<ExitFollowView, "party" | "exitCalls">): boolean {
    const l = v.party?.following?.toLowerCase();
    return this.job !== null || (!!l && (v.exitCalls[l]?.count ?? 0) !== (this.read.get(l) ?? 0));
  }

  step(v: ExitFollowView, map: RoomGraph, who: () => Traveller, now: number): ExitFollowStep | null {
    const following = v.party?.following ?? null;
    const key = following?.toLowerCase() ?? null;
    if (key && following) {
      const call = v.exitCalls[key];
      if (call && call.count !== (this.read.get(key) ?? 0)) {
        this.read.set(key, call.count);
        this.hear(call, key, following, v, map, who, now);
      }
    }
    const j = this.job;
    if (!j) return null;
    if (key && key !== j.leader) return this.end(); // following someone else now
    const here = v.roomPlayers.some((p) => givenName(p).toLowerCase() === j.leader);
    const unseen = v.roomDark === true || v.blind === true;
    if (j.phase === "there") return this.there(j, v, key, now);
    if (j.phase === "go") return this.go(j, v, map, who, now);
    if (v.room !== j.from || (v.leftGame[j.leader] ?? 0) > j.left) return this.end();
    if (j.kind === "command" && (v.letGo[j.leader] ?? 0) > j.letGo) {
      if (j.phase !== "ready") return this.end(); // it went without our `ready`: not this exit's doing as far as we know
      if (here && !unseen) {
        // A teleport prints no departure, so the room list still shows the leader: look, and believe the fresh list. With
        // nothing typed for the player, `stop` is the only word of a leader that disbanded instead: leave it time to come.
        if (!v.auto) {
          j.looseAt ??= now;
          return now - j.looseAt < DISBAND_MS ? null : this.start(j, v, map, who, now);
        }
        j.looseAt ??= now;
        if (!j.sent) {
          if (now < j.next) return null;
          j.next = now + TRY_MS;
          return this.type(j, READ_ROOM, v);
        }
        if (v.linesDone < j.sent.line) return null;
        if (!lineRefused(j.sent, v) || now - j.looseAt >= FOLLOW_MS) return this.end();
        j.sent = null; // refused: the list is still the old one, so ask again
        return null;
      }
      j.sent = null;
      return this.start(j, v, map, who, now);
    }
    if (j.phase === "ready") return null;
    const move = memberExitMove(map, j.from, j.to, { who: who(), hp: v.hp, burden: v.burden, held: v.held });
    if ("why" in move) {
      if (passing(move.why)) {
        if (j.told) return null;
        j.told = true;
        return { note: `${j.display} is waiting for you at the way on: ${WHY[move.why]}.` };
      }
      this.job = null;
      return { tell: tellExit(j.from, j.to, "blocked"), note: `You can't follow ${j.display} that way: ${WHY[move.why]}.` };
    }
    if (j.kind === "text" && !here) return this.start(j, v, map, who, now);
    j.phase = "ready";
    return { tell: tellExit(j.from, j.to, "ready") };
  }

  private hear(c: ExitCallRec, leader: string, display: string, v: ExitFollowView, map: RoomGraph, who: () => Traveller, now: number): void {
    if (c.state === "stop") {
      if (this.job && this.job.from === c.from && this.job.to === c.to && (this.job.phase === "ask" || this.job.phase === "ready")) this.job = null;
      return;
    }
    if (c.state !== "ask" || c.from !== v.room || this.job?.phase === "go") return;
    const { kind } = memberExitMove(map, c.from, c.to, { who: who(), hp: v.hp, burden: v.burden, held: v.held });
    if (!kind) return;
    const told = this.job?.from === c.from && this.job.to === c.to && this.job.told;
    this.job = {
      leader, display, from: c.from, to: c.to, kind, phase: "ask", letGo: v.letGo[leader] ?? 0, left: v.leftGame[leader] ?? 0,
      invites: v.invitesReceived[leader] ?? 0, looseAt: null, at: now, tries: 0, next: now, sent: null, relook: false, joinAt: -Infinity, told,
    };
  }

  /** The leader is through: type the phrase, or tell the player to. */
  private start(j: NonNullable<ExitFollow["job"]>, v: ExitFollowView, map: RoomGraph, who: () => Traveller, now: number): ExitFollowStep | null {
    j.phase = "go";
    j.at = j.next = now;
    return v.auto ? this.go(j, v, map, who, now) : this.byHand(j, v, map, who);
  }

  /** This client may not type (`auto` off, from the start or switched off on the way): its player is told what to type, once. */
  private byHand(j: NonNullable<ExitFollow["job"]>, v: ExitFollowView, map: RoomGraph, who: () => Traveller): ExitFollowStep {
    this.job = null;
    const move = memberExitMove(map, j.from, j.to, { who: who(), hp: v.hp, burden: v.burden, held: v.held });
    if ("why" in move) return { note: `${j.display} went on, and you can't follow: ${WHY[move.why]}.` };
    return { note: j.kind === "command" ? `${j.display} went on. To follow, type: ${move.phrase}. Then type: join ${j.display}` : `${j.display} went on. To follow, type: ${move.phrase}` };
  }

  private go(j: NonNullable<ExitFollow["job"]>, v: ExitFollowView, map: RoomGraph, who: () => Traveller, now: number): ExitFollowStep | null {
    if (v.room === j.to) {
      if (j.kind === "text") return this.end();
      j.phase = "there";
      return this.there(j, v, null, now);
    }
    if (v.room !== j.from) return this.end(); // the player, or the script, went somewhere else
    if (j.sent) {
      if (v.linesDone < j.sent.line) return null;
      const looked = j.sent.text === LOOK;
      const refused = lineRefused(j.sent, v);
      j.sent = null;
      j.relook = looked && refused;
      if (j.relook) j.next = now + TRY_MS;
      else if (refused) j.tries--;
      if (!v.auto) return this.byHand(j, v, map, who);
      // A script may show no room on landing: look before another try, since the phrase may lead back from the far side.
      if (!looked) return this.type(j, LOOK, v);
    }
    if (!v.auto) return this.byHand(j, v, map, who);
    if (now < j.next) return null;
    if (j.relook && now - j.at < FOLLOW_MS) return this.type(j, LOOK, v); // still not known where it stands: never the phrase
    const move = memberExitMove(map, j.from, j.to, { who: who(), hp: v.hp, burden: v.burden, held: v.held });
    const over = j.tries >= TRIES || now - j.at >= FOLLOW_MS;
    if ("why" in move || over) {
      if ("why" in move && passing(move.why) && !over) return null;
      this.job = null;
      return { note: `${j.display} went on, and you couldn't follow${"why" in move ? `: ${WHY[move.why]}` : ""}.` };
    }
    j.tries++;
    j.next = now + TRY_MS;
    return this.type(j, move.phrase, v);
  }

  private there(j: NonNullable<ExitFollow["job"]>, v: ExitFollowView, following: string | null, now: number): ExitFollowStep | null {
    if (following === j.leader || v.room !== j.to || now - j.at >= FOLLOW_MS) return this.end();
    if (!v.auto) {
      this.job = null;
      return { note: `To follow ${j.display} again, type: join ${j.display}` };
    }
    if ((v.invitesReceived[j.leader] ?? 0) <= j.invites || now - j.joinAt < TRY_MS) return null;
    j.joinAt = now;
    return { command: `join ${j.display}` };
  }

  private type(j: NonNullable<ExitFollow["job"]>, command: string, v: ExitFollowView): ExitFollowStep {
    j.sent = { text: command, line: Infinity, unread: v.unreadRooms };
    return { command };
  }

  private end(): null {
    this.job = null;
    return null;
  }
}
