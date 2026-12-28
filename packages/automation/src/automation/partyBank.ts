import { givenName, inParty, type Party } from "../model/party.js";
import { tellBank, type BankCall, type BankRefusal, type PartyTell } from "../model/partySignal.js";
import { clampBankAsks } from "./profile.js";
import type { DueReason } from "./reasons.js";

/**
 * SYS-platform-beta/party-member-bank-request (owner s554 idea; s642: allowed, capped per hour; s643: the cap is the leader's
 * Bank Requests per Hour, 0-6, default 1). A following member whose pickups left something wanted on the floor for its carry
 * limit (`LootPlan.overLimit`), with coins it would bank, asks its leader for a bank trip on the party channel (a bare `bank`,
 * ADR-0032 amendment). The leader on a loop with banks takes the party on its normal bank trip (nav/travel.ts `headToBank`;
 * at the bank the members deposit with it, `needs.deposit`, party-deposit-with-leader) unless the hour's count is used up.
 * Any other answer is a refusal back to that member (`bank` with `no`), which the member's client shows once; it does not
 * ask that leader again until the refusal's wait is over (`cap`: the seconds the leader names; else `REFUSED_MS`).
 *
 * Both sides live on the session (`PartyDrops.bankRequest` / `bankHost`), so a run that stops and starts again keeps the
 * hour's count and the member's wait. Both are also saved per character with their times (`loadBank`/`saveBank`, this
 * browser's storage), so a reconnect or a reload keeps them too (SYS-platform-beta/party-bank-request-gaps).
 */

/** The rolling window the cap counts in. */
// cap: internal unit of the owner s643 per-hour setting
export const BANK_HOUR_MS = 60 * 60_000;
/**
 * A member's ask that got neither an answer nor a trip is made again after this long, and a leader takes no ask older than
 * this (a leader without the client, or with nothing running, answers nothing). Client pacing, not a game rule.
 */
// cap: safety quiet spell before asking the bank again
export const BANK_ASK_QUIET_MS = 15 * 60_000;
/** After a refusal without a wait (`off`, `loop`, `banks`) the member asks that leader again no sooner than this. */
export const REFUSED_MS = BANK_HOUR_MS;

/** What both sides read: the party and the `bank` signals heard (`GameState.bankCalls`). */
export interface BankAskView {
  party: Party | null;
  /** This character's name (`GameState.characterName`; may carry a surname). */
  self?: string;
  bankCalls?: Readonly<Record<string, BankCall>>;
}

/** The member's side also reads its last pickup and its purse. */
export interface BankMemberView extends BankAskView {
  /** The last pickup plan left something wanted on the floor for the carry limit (`LootPlan.overLimit`). */
  full: boolean;
  /** Copper in the purse (all coins, as copper). */
  copper: number;
  /** The copper it keeps when it banks (its travel settings' …and Keep This Much Gold, in copper). */
  keep: number;
}

export type StoreOf = () => Pick<Storage, "getItem" | "setItem">;
/**
 * No storage: every read and write fails into its catch, as `localStorage` did where it is undefined (node: unit tests and
 * the headless client). The runners' own drop memory uses it; the browser's session memory gets `localStorage` from
 * `StreamCore` (SYS-platform-beta/pkg-automation).
 */
export const NO_STORE: StoreOf = () => {
  throw new Error("no storage");
};
const bankKey = (side: "host" | "member", who: string): string => `lazarusmud.partyBank.${side}.${who}`;

/** The saved memory of `who` (lower-cased given name) for one side; null when none, garbled or storage is blocked. */
function loadBank(side: "host" | "member", who: string, storage: StoreOf): unknown {
  try {
    return JSON.parse(storage().getItem(bankKey(side, who)) ?? "null");
  } catch {
    return null; // storage blocked or garbled: start the hour over
  }
}

function saveBank(side: "host" | "member", who: string, value: unknown, storage: StoreOf): void {
  try {
    storage().setItem(bankKey(side, who), JSON.stringify(value));
  } catch {
    // storage blocked or full: this session's memory still holds
  }
}

const counts = (calls: Readonly<Record<string, BankCall>>): Record<string, number> =>
  Object.fromEntries(Object.entries(calls).map(([k, c]) => [k, c.count]));

const minutes = (seconds: number): string => {
  const n = Math.max(1, Math.ceil(seconds / 60));
  return `${n} ${n === 1 ? "minute" : "minutes"}`;
};

/** The member's line for a refusal from `leader` (its given name). */
export function refusalLine(leader: string, no: BankRefusal, wait?: number): string {
  switch (no) {
    case "off":
      return `${leader} doesn't take bank requests from members.`;
    case "loop":
      return `${leader} isn't on a loop, so the party can't go to the bank.`;
    case "banks":
      return `${leader}'s loop has no bank in reach, so the party can't go to the bank.`;
    case "cap":
      return wait
        ? `${leader} can't take another bank request this hour. The client asks again in ${minutes(wait)}.`
        : `${leader} can't take another bank request this hour.`;
  }
}

/** The member's line when its client asks. */
export const askLine = (leader: string): string => `You're at your carry limit, so the client asked ${leader} to take the party to the bank.`;

/** The member's side. Call `next` at each decision; it returns the ask to tell, or null. `onNotice` gets the player's lines. */
export class BankRequest {
  private seen: Record<string, number> | null = null;
  /** The ask is out: to whom (lower-cased), when. */
  private asked: { leader: string; at: number } | null = null;
  /** A refusal came: not asked again before `until`. */
  private quiet: { leader: string; until: number } | null = null;
  onNotice: ((text: string) => void) | null = null;
  /** Whose saved wait is loaded (lower-cased given name). */
  private who: string | null = null;

  constructor(private readonly storage: StoreOf) {}

  next(v: BankMemberView, now: number): PartyTell | null {
    const calls = v.bankCalls ?? {};
    const me = givenName(v.self ?? "").toLowerCase();
    if (me && this.who !== me) {
      this.who = me;
      const q = (loadBank("member", me, this.storage) as { quiet?: { leader?: unknown; until?: unknown } } | null)?.quiet;
      if (q && typeof q.leader === "string" && typeof q.until === "number" && Number.isFinite(q.until)) this.quiet = { leader: q.leader, until: q.until };
    }
    if (this.seen === null) this.seen = counts(calls);
    const leader = v.party?.following ?? null;
    if (!leader || !inParty(v.party)) {
      this.asked = this.quiet = null;
      this.seen = counts(calls);
      return null;
    }
    const key = leader.toLowerCase();
    if (this.asked && this.asked.leader !== key) this.asked = null;
    if (this.quiet && this.quiet.leader !== key) this.quiet = null;
    const heard = calls[key];
    if (heard && heard.count > (this.seen[key] ?? 0) && heard.no) {
      this.quiet = { leader: key, until: now + (heard.no === "cap" && heard.wait ? heard.wait * 1000 : REFUSED_MS) };
      if (this.who) saveBank("member", this.who, { quiet: this.quiet }, this.storage);
      this.asked = null;
      this.onNotice?.(refusalLine(givenName(leader), heard.no, heard.wait));
    }
    this.seen = counts(calls);
    if (!v.full || v.copper <= v.keep) {
      // Under the limit again (it banked, or dropped something): a later fill is a new ask.
      if (!v.full) this.asked = null;
      return null;
    }
    if (this.quiet && now < this.quiet.until) return null;
    if (this.asked && now - this.asked.at < BANK_ASK_QUIET_MS) return null;
    this.asked = { leader: key, at: now };
    this.onNotice?.(askLine(givenName(leader)));
    return tellBank(givenName(leader));
  }

  /** Session memory for a fresh connection. */
  reset(): void {
    this.seen = null;
    this.who = null;
    this.asked = this.quiet = null;
  }
}

/** The given names of the members who joined the party this character leads; none when it follows or is alone. */
export function joinedMembers(party: Party | null, self?: string): string[] {
  if (!party || !inParty(party) || party.following !== null) return [];
  const me = givenName(self ?? "").toLowerCase();
  return party.members.filter((m) => !m.invited).map((m) => givenName(m.name)).filter((n) => n.toLowerCase() !== me);
}

/** Where the leader stands for a bank trip: a loop with banks, a loop or path without one, or no loop. */
export type BankLoop = "banks" | "noBanks" | "none";

export interface BankHostStep {
  /** Refusals to tell now. */
  tells: PartyTell[];
  /** The member (given name) whose ask the leader takes now: set out on the bank trip, then call `took`. */
  honour: string | null;
}

const NOTHING: BankHostStep = { tells: [], honour: null };

/** The leader's side: members' asks, the hour's count, and the answers. */
export class BankHost {
  private seen: Record<string, number> = {};
  /** Asks waiting for the leader to be free (lower-cased given name -> given name, when asked). */
  private asks = new Map<string, { name: string; at: number }>();
  /** When each honoured ask's trip set out, inside the last hour. */
  private honoured: number[] = [];
  /** Whose saved hour is loaded (lower-cased given name). */
  private who: string | null = null;
  /** When a bank trip last answered the asks heard until then (`needs`). */
  private answered = -Infinity;

  constructor(private readonly storage: StoreOf) {}

  /**
   * Takes in the members' new asks and answers them. `perHour`: the leader's Bank Requests per Hour. `busy`: a trip or a
   * party round is under way, so an ask it can take waits (a refusal goes at once). Asks from anyone not a current,
   * joined member of the party this character leads, or older than `BANK_ASK_QUIET_MS`, are dropped unanswered.
   */
  next(perHour: number, loop: BankLoop, busy: boolean, v: BankAskView, now: number): BankHostStep {
    this.hear(v, now);
    if (!this.asks.size) return NOTHING;
    this.honoured = this.honoured.filter((t) => now - t < BANK_HOUR_MS && t <= now);
    const cap = clampBankAsks(perHour);
    const why: BankRefusal | null = cap === 0 ? "off" : loop === "none" ? "loop" : loop === "noBanks" ? "banks" : this.honoured.length >= cap ? "cap" : null;
    if (why) {
      const wait = why === "cap" ? (this.honoured[0] + BANK_HOUR_MS - now) / 1000 : undefined;
      return { tells: this.refuseAll(why, wait), honour: null };
    }
    if (busy) return NOTHING;
    return { tells: [], honour: this.asks.values().next().value!.name };
  }

  /** An ask is still without its answer, a trip or a refusal (SYS-platform-beta/party-member-asks-starve-never-clear). */
  waiting(v: BankAskView, now: number): boolean {
    this.hear(v, now);
    return this.asks.size > 0;
  }

  /** Takes in the members' new asks, and drops those too old or from someone who has left. */
  private hear(v: BankAskView, now: number): void {
    const leading = inParty(v.party) && v.party!.following === null;
    const members = leading ? v.party!.members.filter((m) => !m.invited) : [];
    const me = givenName(v.self ?? "").toLowerCase();
    if (me && this.who !== me) {
      this.who = me;
      const saved = (loadBank("host", me, this.storage) as { honoured?: unknown } | null)?.honoured;
      if (Array.isArray(saved)) this.honoured = [...this.honoured, ...saved.filter((t): t is number => typeof t === "number" && Number.isFinite(t))].sort((a, b) => a - b);
    }
    for (const [who, c] of Object.entries(v.bankCalls ?? {})) {
      if (c.count <= (this.seen[who] ?? 0)) continue;
      this.seen[who] = c.count;
      if (c.no || who === me || now - c.at >= BANK_ASK_QUIET_MS) continue;
      const m = members.find((x) => givenName(x.name).toLowerCase() === who);
      if (m) this.asks.set(who, { name: givenName(m.name), at: c.at });
    }
    for (const [who, a] of this.asks) {
      if (now - a.at >= BANK_ASK_QUIET_MS || !members.some((x) => givenName(x.name).toLowerCase() === who)) this.asks.delete(who);
    }
  }

  /** The bank trip for the honoured ask set out: it counts toward the hour, and serves every ask waiting. */
  took(now: number): void {
    this.answered = now;
    this.honoured.push(now);
    this.asks.clear();
    if (this.who) saveBank("host", this.who, { honoured: this.honoured.filter((t) => now - t < BANK_HOUR_MS) }, this.storage);
  }

  /** The trip couldn't set out (no bank within the step limit): every ask waiting is refused with `banks`. */
  refuse(): PartyTell[] {
    return this.refuseAll("banks");
  }

  /** The leader banked with the party on a trip of its own: the members deposited, so the asks waiting are served. */
  served(now: number): void {
    this.answered = now;
    this.asks.clear();
  }

  /**
   * SYS-platform-beta/party-leader-ask-reasons: the members whose ask no trip has answered, waiting or refused alike, for the leader's
   * run line. Each goes with a bank trip, with the member, or once the ask is as old as `next` would drop it.
   */
  needs(v: BankAskView, now: number): DueReason[] {
    return joinedMembers(v.party, v.self).flatMap((name) => {
      const c = v.bankCalls?.[name.toLowerCase()];
      return c && !c.no && c.at > this.answered && now - c.at < BANK_ASK_QUIET_MS ? [{ text: `${name} needs the bank` }] : [];
    });
  }

  /** Session memory for a fresh connection. */
  reset(): void {
    this.seen = {};
    this.asks.clear();
    this.honoured = [];
    this.who = null;
    this.answered = -Infinity;
  }

  private refuseAll(why: BankRefusal, wait?: number): PartyTell[] {
    const tells = [...this.asks.values()].map((a) => tellBank(a.name, why, wait));
    this.asks.clear();
    return tells;
  }
}
