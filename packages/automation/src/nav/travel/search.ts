/** Travel runner: the searches for a hidden exit and the traps disarmed on the way, with the party's help. */

import { READ_ROOM } from "../../automation/readPack.js";
import { givenName } from "../../model/party.js";
import { stepKey, judgeExit, retryTries, type RouteStep } from "../route.js";
import { stepExit } from "../stepCost.js";
import { foundTrapDirection } from "../searchFinds.js";
import { formatToRegExp, roleLine } from "../../model/originals.js";
import { TRAP_SEARCHES, TRAP_DISARMS, TRAP_REARM_MS } from "../trapCounts.js";
import { SEARCH_LONG, searchBackoffMs } from "../searchBackoff.js";
import { TRAP_DIR } from "./limits.js";
import type { TravelView, Pending } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Search {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "doors" | "answers">,
  ) {}

  /** The search command for a step whose exit the map says a search finds (`gate.k` "hidden" with `search`), else null. */
  mapSearch(step: RouteStep): string | null {
    if (step.probe) return null;
    const exit = stepExit(this.s.graph, step);
    if (!(exit?.gate?.k === "hidden" && exit.gate.search)) return null;
    // Only while this character can search there now: a light that went out (too dark, none carried) goes round, as before.
    const judged = judgeExit(exit, this.s.who());
    if (!(judged && "move" in judged && judged.move.kind === "search")) return null;
    return this.retriesOf(step).filter((c) => c.startsWith("search ")).at(-1) ?? null;
  }

  /** One more search at a map-known hidden exit past its first tries; the next waits SEARCH_BACKOFF_MS, doubling to the ceiling. */
  searchMore(v: TravelView, step: RouteStep, cmd: string, tries: readonly string[]): boolean {
    // Don't Fight, Walk Away, struck at the exit: back off the way it came, then come back to it (travel-walk-door-under-blows).
    if (this.parts.doors.backOffFromDoor(v)) return true;
    const key = stepKey(step);
    if (this.recountRoom(v, "retry")) return false;
    if (this.s.searchOn?.key !== key) this.s.searchOn = { key, extra: 0, next: 0 };
    const s = this.s.searchOn;
    const wait = searchBackoffMs(s.extra);
    s.extra++;
    s.next = this.s.now() + wait;
    this.s.note = this.searchNote(step, tries) ?? cmd;
    this.askPartySearch(v, step);
    this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(cmd), heard: this.s.heard, then: "retry" };
    return false;
  }

  /**
   * party-search-assist (owner s796, ADR-0032 amendment "the `search` kind"): the leader asks the members here once per hidden
   * exit it starts searching (a map-known one: `mapSearch`); their searches go on until a find, the exit shows, or `stop`.
   */
  askPartySearch(v: TravelView, step: RouteStep): void {
    const ask = this.s.partySearch.ask(stepKey(step), step.command, this.doorMembersHere(v), v.searchCalls ?? {});
    if (ask) this.s.tell(ask.to, ask.signal);
  }

  /**
   * Each decision: a member's `found` for the asked exit sends the move again with no wait (the exit is open for the room); the
   * leader off that step (walked through, re-planned, away from it) ends the party's search with `stop`.
   */
  partySearchCheck(v: TravelView): void {
    const key = this.s.partySearch.key;
    if (key === null) return;
    const step = this.s.route[this.s.index];
    if (!step || stepKey(step) !== key || v.room !== step.from) {
      this.endPartySearch();
      return;
    }
    if (this.s.partySearch.read(v.searchCalls ?? {})) {
      if (this.s.searchOn?.key === key) this.s.searchOn.next = 0;
      this.s.note = `a party member found the hidden exit (${step.command})`;
    }
  }

  /** Ends the party's search, telling `stop` unless a member's find ended it. */
  endPartySearch(): void {
    const stop = this.s.partySearch.end();
    if (stop) this.s.tell(stop.to, stop.signal);
  }

  /** The long search's note (SEARCH_LONG searches or more), else null. */
  searchNote(step: RouteStep, tries: readonly string[]): string | null {
    const n = tries.filter((c) => c.startsWith("search ")).length + (this.s.searchOn?.extra ?? 0);
    return n >= SEARCH_LONG ? `still searching for the hidden exit (${step.command}): ${n} tries so far` : null;
  }

  /** The phrase that opens this step by chance, when one does (`RouteStep.chance`), judged now: a loop's recorded step names none. */
  chanceOf(step: RouteStep): string | undefined {
    const exit = stepExit(this.s.graph, step);
    const judged = exit ? judgeExit(exit, this.s.who()) : null;
    return judged && "move" in judged ? judged.move.chance : undefined;
  }

  /** A refused step's retry commands (a lever's phrase, search), in turn. */
  retriesOf(step: RouteStep): string[] {
    // A loop's recorded step names only its own fallback (a recorded "bash d"), or none: a door it walks through is
    // handled as a planned route's door is (open, picklock, bash), judged from the exit as the graph has it.
    const exit = stepExit(this.s.graph, step);
    const judged = exit ? judgeExit(exit, this.s.who()) : null;
    // A phrase that works by chance goes as it is, up to its cap (`use crowbar` is no key to `open` after).
    if (judged && "move" in judged && judged.move.chance) return judged.move.retry ?? [];
    // A dark search's light (nav-light-buy-on-way) rides on the judged retry too: a recorded lap step names only `search`.
    const judgedRetry = judged && "move" in judged && (judged.move.kind === "door" || (judged.move.kind === "search" && judged.move.retry?.[0]?.startsWith("light "))) ? judged.move.retry : undefined;
    return retryTries(judgedRetry ?? step.retry);
  }

  /**
   * key-door-wait-false-stop: a leader about to ask the members here for help looks at the room once a visit when one is not
   * listed: a member who sneaked in printed no line. True = a silent read of the room goes now; `then` sends the step again once it is answered. Never in
   * a fight, in the dark or blind (nobody would be listed), or twice for a member who really is elsewhere.
   */
  recountRoom(v: TravelView, then?: "retry"): boolean {
    const party = v.party;
    if (!party || party.following !== null || !v.room || this.s.recounted === v.room || v.inCombat || v.roomDark === true || v.blind === true) return false;
    const self = v.self ? givenName(v.self).toLowerCase() : null;
    const here = new Set(v.roomPlayers.map((p) => givenName(p).toLowerCase()));
    if (party.members.every((m) => m.invited || givenName(m.name).toLowerCase() === self || here.has(givenName(m.name).toLowerCase()))) return false;
    this.s.recounted = v.room;
    this.s.note = "checking who is here";
    this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(READ_ROOM), heard: this.s.heard, ...(then ? { then } : {}) };
    return true;
  }

  /** The leader's party members here (lower-cased given names; not invitees, not itself); none when it follows someone. */
  doorMembersHere(v: TravelView): string[] {
    const party = v.party;
    if (!party || party.following !== null) return [];
    const self = v.self ? givenName(v.self).toLowerCase() : null;
    const here = new Set(v.roomPlayers.map((p) => givenName(p).toLowerCase()));
    return party.members.filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase()).filter((n) => n !== self && here.has(n));
  }

  /**
   * Before a trap exit (gate "trap": types 9 and 0x18 armed) for a character with Traps above 0
   * (`SYS-platform-beta/nav-trap-search-disarm`, owner s600): `search <dir>` up to TRAP_SEARCHES times (a find ends it; a spell trap
   * is never found by search, so it is not searched), then `disarm trap <dir>` until the disarmed line, up to TRAP_DISARMS. The
   * map says it is a trap, so a search that finds nothing is not a reason to skip the disarm (disarm.ts rolls with no find needed).
   * Out of tries the walk goes through, as before. Each line is awaited as any runner command (`then: "trap"`). True = a line was sent.
   */
  trapPrep(step: RouteStep, v: TravelView): boolean {
    if (!TRAP_DIR.test(step.command)) return false;
    const own = (this.s.who().traps ?? 0) > 0;
    // party-trap-assist (owner s736): a leader with no Traps asks the party members here instead; none here: walks, as before.
    const exit = stepExit(this.s.graph, step);
    if (exit?.gate?.k !== "trap") return false;
    if (!own && this.recountRoom(v)) return true;
    const members = own ? [] : this.doorMembersHere(v);
    const key = `${step.from}>${step.command}`;
    if (!own && !members.length && !(this.s.trap?.key === key && this.s.trap.phase === "party")) return false;
    if (this.s.trap?.key !== key) {
      const at = this.s.disarmedAt.get(key);
      const fresh = at !== undefined && this.s.now() - at < TRAP_REARM_MS;
      this.s.trap = { key, phase: fresh ? "walk" : !own ? "party" : exit.exitType === 0x18 ? "disarm" : "search", searches: 0, disarms: 0, spent: false };
    }
    const t = this.s.trap;
    if (t.phase === "party") return this.partyTrapHold(v, step, t, members);
    if (t.phase === "search" && t.searches >= TRAP_SEARCHES) t.phase = "disarm";
    if (t.phase === "disarm" && t.disarms >= TRAP_DISARMS) {
      t.phase = "walk";
      t.spent = true;
    }
    if (t.phase === "walk") return false;
    const cmd = t.phase === "search" ? `search ${step.command}` : `disarm trap ${step.command}`;
    if (t.phase === "search") t.searches++;
    else t.disarms++;
    this.s.note = t.phase === "search" ? `searching for a trap (${step.command})` : `disarming a trap (${step.command})`;
    this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(cmd), heard: this.s.heard, then: "trap" };
    return true;
  }

  /**
   * party-trap-assist (owner s736, ADR-0032 amendment "the `trap` kind"): the leader asks once (`ask`) and holds, typing nothing,
   * until a member's `disarmed` (walk through; the 300 s re-arm is counted as for its own disarm), or every asked member
   * `failed`, or no word for PARTY_TRAP_WAIT_MS: then `stop` and the walk goes through, as before. True while it holds.
   */
  private partyTrapHold(v: TravelView, step: RouteStep, t: NonNullable<TravelState["trap"]>, members: readonly string[]): boolean {
    const calls = v.trapCalls ?? {};
    if (!this.s.partyTrap.active(t.key)) {
      this.s.partyTrap.end(false);
      const ask = this.s.partyTrap.ask(t.key, step.command, members, calls, this.s.now());
      if (ask) this.s.tell(ask.to, ask.signal);
    }
    this.s.partyTrap.read(calls, this.s.now());
    const verdict = this.s.partyTrap.verdict(this.s.now());
    if (verdict === "hold") {
      this.s.note = `waiting while the party works the trap (${step.command})`;
      return true;
    }
    if (verdict === "disarmed") {
      this.s.partyTrap.end(false);
      this.s.disarmedAt.set(t.key, this.s.now());
    } else {
      const stop = this.s.partyTrap.end(true);
      if (stop) this.s.tell(stop.to, stop.signal);
      t.spent = true;
    }
    t.phase = "walk";
    return false;
  }

  /**
   * A trap line has finished: a find moves on to the disarm, a disarm ends it. Carried through the exit (a failed disarm in state 3):
   * the room changed, so the step's move is settled as made. True = settled that way (the caller returns).
   */
  trapAnswered(v: TravelView, p: Extract<Pending, { kind: "answer" }>): boolean {
    const step = this.s.route[this.s.index];
    const t = this.s.trap;
    if (!step || !t) return false;
    if (v.room !== step.from) {
      this.s.pending = { kind: "move", step, at: p.at, line: p.line, heard: p.heard ?? this.s.heard };
      this.parts.answers.settle(v);
      return true;
    }
    if (this.parts.lines.linesSince(v, p.heard ?? this.s.heard).some((l) => foundTrapDirection(l) !== null)) t.phase = "disarm"; // role foundTrap
    // The disarmed line (originals role `trapDisarmed`): never seen while the login set lacks it, so the tries run out.
    const disarmed = roleLine("trapDisarmed")?.trim();
    const disarmedRe = disarmed ? new RegExp(formatToRegExp(disarmed)) : null;
    if (disarmedRe && this.parts.lines.linesSince(v, p.heard ?? this.s.heard).some((l) => disarmedRe.test(l))) {
      t.phase = "walk";
      this.s.disarmedAt.set(t.key, this.s.now());
    }
    return false;
  }
}
