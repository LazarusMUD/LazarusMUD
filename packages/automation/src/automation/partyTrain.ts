import { givenName, inParty, type Party } from "../model/party.js";
import { tellOf, tellTrain, type PartyTell } from "../model/partySignal.js";
import { joinedMembers } from "./partyBank.js";
import type { DueReason } from "./reasons.js";
import { DEFAULT_PROFILE, trainAfterLevels, type CombatProfile } from "./profile.js";

/**
 * SYS-platform-beta/party-level-trip (owner s316): a party member whose experience covers its next level asks the leader to
 * leave the loop for a trainer, and the loop carries on once everyone has trained. The member tells its leader `train <level>`
 * on the party channel (ADR-0032); the leader walks to a trainer for that member's class and level, tells it `train` there
 * (the go signal), the member types `train` until it can't level again, and tells the leader `trained`. The leader waits for
 * that (or `WAIT_MS`) and goes on. `levelBank` (the server's cap on untrained levels) bounds when a member asks
 * (`trainAfterLevels`).
 */
export type TrainSettings = Partial<Pick<CombatProfile, "trainAfter" | "partyTrain">> & {
  /** The travel settings' trainer-on-level option: off, a member never asks (party-train-ask-repeats). */
  trainOnLevel?: boolean;
};

/** One sender's `train` signals: how many, the last one's level (null = the bare go signal), and when an ask was last
 *  heard and not yet answered with `trained` (null = answered, or none). */
export type TrainCall = { count: number; level: number | null; at?: number | null };

export interface TrainView {
  party: Party | null;
  /** This character's given name (`GameState.characterName`). */
  self?: string;
  level: number;
  /** Experience still needed for the next level; 0 = in, null = not known yet. */
  xpNeeded: number | null;
  /** Untrained levels the experience covers and the server's cap on them (`GameState.xpBanked` / `serverOptions.levelBank`). */
  banked?: number;
  levelBank?: number;
  /** `train <level>` requests and bare `train` go signals (level null) by lower-cased sender (`GameState.trainCalls`). */
  trainCalls?: Readonly<Record<string, TrainCall>>;
  /** `trained` replies by lower-cased sender (`GameState.trainedCalls`). */
  trainedCalls?: Readonly<Record<string, number>>;
}

/** A request unanswered this long is made again. */
// cap: safety wait before asking again
export const REASK_MS = 5 * 60_000;
/** The leader waits this long for `trained` after the go signal. */
// cap: safety wait for a training answer
export const WAIT_MS = 90_000;

/** An open ask is made again after `REASK_MS`: one this old was dropped by its member. */
// cap: derived REASK_MS plus 30 s for the next ask to arrive
const ASK_OPEN_MS = REASK_MS + 30_000;

/**
 * SYS-platform-beta/party-leader-ask-reasons: the members who asked for a trainer and haven't trained, for the leader's run line;
 * `serving`: the member whose trip is under way (the note names it).
 */
export function trainNeeds(v: Pick<TrainView, "party" | "self" | "trainCalls">, now: number, serving?: string): DueReason[] {
  return joinedMembers(v.party, v.self).flatMap((name) => {
    const c = v.trainCalls?.[name.toLowerCase()];
    const open = !!c && c.level !== null && typeof c.at === "number" && now - c.at < ASK_OPEN_MS;
    return open && name !== serving ? [{ text: `${name} wants to train` }] : [];
  });
}

const on = (s: TrainSettings) => s.partyTrain ?? DEFAULT_PROFILE.partyTrain;
/** A member asks only when it wants to train at all: the leader's own "Go to the trainer" doesn't bear on taking members. */
const asks = (s: TrainSettings) => on(s) && s.trainOnLevel !== false;
/** Levels in: an `exp` of 0 needed means at least one, whatever an engine that sends no count says. */
const bankedOf = (v: TrainView) => Math.max(1, v.banked ?? 0);

/** The member's side. Call `next` between fights; it returns the line to type, a signal to tell the leader, or null. */
export class TrainRequest {
  private calls: Record<string, TrainCall> | null = null;
  /** The request is out: to whom, when. */
  private asked: { leader: string; at: number } | null = null;
  /** The go signal came: `train` until the level stops rising. `at`: the level when the last `train` went out; `from`: the
   *  level when the signal came. */
  private training: { leader: string; at: number | null; from: number } | null = null;
  /** A level that trained nothing: not asked for again (the game's refusal stays on screen). */
  private refusedAt = -1;
  /** The last trip trained some levels and stopped with more in (party-level-trip-multi-trainer: a trainer for levels 1-10
   *  can't take a member past 10): ask at once for the next trainer, whatever `trainAfter` says. */
  private again = false;

  next(s: TrainSettings, v: TrainView, now: number): string | PartyTell | null {
    if (this.calls === null) this.calls = { ...(v.trainCalls ?? {}) };
    const leader = v.party?.following ?? null;
    const key = leader?.toLowerCase() ?? null;
    if (!asks(s) || !inParty(v.party) || !leader) {
      this.asked = this.training = null;
      this.calls = { ...(v.trainCalls ?? {}) };
      return null;
    }
    if ((this.asked && this.asked.leader !== key) || (this.training && this.training.leader !== key)) this.asked = this.training = null;

    // The leader's go signal: a bare `train` from the one followed.
    const heard = v.trainCalls?.[key!];
    if (heard && heard.count > (this.calls![key!]?.count ?? 0) && heard.level === null && this.asked && !this.training) {
      this.training = { leader: key!, at: null, from: v.level };
      this.asked = null;
    }
    this.calls = { ...(v.trainCalls ?? {}) };

    if (this.training) {
      const t = this.training;
      const rose = t.at !== null && v.level > t.at;
      if (v.xpNeeded === 0 && (t.at === null || rose)) {
        t.at = v.level;
        return "train";
      }
      // Not in, or the last `train` took nothing: done either way. With levels still in, a trip that trained some asks again
      // for a trainer that takes this level; one that trained none is not asked for again at this level.
      if (t.at !== null && !rose && v.xpNeeded === 0) {
        if (v.level > t.from) this.again = true;
        else this.refusedAt = v.level;
      }
      this.training = null;
      return tellOf(leader, "trained");
    }

    if (v.xpNeeded !== 0) {
      this.asked = null;
      this.again = false;
      return null;
    }
    if (this.asked && now - this.asked.at < REASK_MS) return null;
    if (v.level <= 0 || v.level === this.refusedAt) return null;
    if (!this.again && bankedOf(v) < trainAfterLevels(s.trainAfter, v.levelBank)) return null;
    this.again = false;
    this.asked = { leader: key!, at: now };
    return tellTrain(leader, v.level);
  }

  /** A request is out or a trainer trip is under way: the leader has it. */
  get busy(): boolean {
    return this.asked !== null || this.training !== null;
  }
}

/** One member's request the leader has taken. */
export interface TrainTrip {
  /** The member's given name, class and level (for the trainer lookup). */
  name: string;
  className: string;
  level: number;
}

export interface HostStep {
  /** A line to type now. */
  line?: string;
  /** A signal to tell the member now (the go signal). */
  tell?: PartyTell;
  /** What to show. */
  note: string;
  /** The trip is over: back to the loop. */
  done?: boolean;
}

/** The leader's side: requests in order, one trip at a time. */
export class TrainHost {
  private calls: Record<string, TrainCall> | null = null;
  private queue: TrainTrip[] = [];
  private active: { trip: TrainTrip; since: number; trained: number } | null = null;

  /**
   * Takes in the members' new requests (current, joined members only; a leader following someone has none to serve). The
   * first look also takes asks heard before the run started and not yet answered, if younger than `REASK_MS`
   * (party-train-ask-repeats: they were dropped, and the member waited 5 minutes to ask again).
   */
  observe(s: TrainSettings, v: TrainView, now?: number): void {
    const calls = v.trainCalls ?? {};
    if (this.calls === null) {
      this.calls = {};
      for (const [who, c] of Object.entries(calls)) {
        const open = now !== undefined && c.level !== null && typeof c.at === "number" && now - c.at < REASK_MS;
        this.calls[who] = open ? { ...c, count: c.count - 1 } : c;
      }
    }
    const members = inParty(v.party) && v.party!.following === null && on(s) ? v.party!.members.filter((m) => !m.invited) : [];
    if (!members.length) this.queue = [];
    const me = givenName(v.self ?? "").toLowerCase(); // party-needs-ask-self: self may carry a surname
    for (const [who, c] of Object.entries(calls)) {
      if (c.count <= (this.calls[who]?.count ?? 0) || c.level === null) continue;
      const m = members.find((x) => givenName(x.name).toLowerCase() === who);
      if (!m || who === me) continue;
      const known = this.queue.find((t) => t.name.toLowerCase() === who);
      if (known) known.level = c.level;
      // The member on the trip under way asking at a new level wants the next trainer (party-level-trip-multi-trainer); the
      // same level again is a resend.
      else if (this.active?.trip.name.toLowerCase() !== who || this.active.trip.level !== c.level) this.queue.push({ name: givenName(m.name), className: m.className, level: c.level });
    }
    this.calls = { ...calls };
  }

  /** The next member to take to a trainer (still in the party), or null; not while a trip is under way. */
  peek(v: TrainView): TrainTrip | null {
    if (this.active) return null;
    const here = new Set(inParty(v.party) ? v.party!.members.filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase()) : []);
    this.queue = this.queue.filter((t) => here.has(t.name.toLowerCase()));
    return this.queue[0] ?? null;
  }

  /** The head request becomes the trip under way. */
  begin(): TrainTrip | null {
    const trip = this.queue.shift() ?? null;
    if (trip) this.active = { trip, since: 0, trained: -1 };
    return trip;
  }

  /** Gives up on the trip under way (or the head request): no trainer, or the run ended. */
  drop(): void {
    if (this.active) this.active = null;
    else this.queue.shift();
  }

  /** The trip under way, if any. */
  get trip(): TrainTrip | null {
    return this.active?.trip ?? null;
  }

  /** At the trainer: the go signal, then the wait for `trained`. Call at each decision there until `done`. */
  arrive(v: TrainView, now: number): HostStep {
    const a = this.active!;
    const name = a.trip.name;
    if (a.trained < 0) {
      a.trained = v.trainedCalls?.[name.toLowerCase()] ?? 0;
      a.since = now;
      return { tell: tellTrain(name), note: `waiting for ${name} to train` };
    }
    if ((v.trainedCalls?.[name.toLowerCase()] ?? 0) > a.trained) return this.finish(`${name} trained, back to the loop`);
    if (now - a.since >= WAIT_MS) return this.finish(`${name} didn't answer, back to the loop`);
    return { note: `waiting for ${name} to train` };
  }

  private finish(note: string): HostStep {
    this.active = null;
    return { note, done: true };
  }
}
