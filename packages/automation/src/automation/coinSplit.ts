import { getWord, type Denomination } from "../model/currency.js";
import { givenName, inParty, type Party } from "../model/party.js";
import { tellOf, type PartyTell } from "../model/partySignal.js";
import { DEFAULT_PROFILE, type CombatProfile } from "./profile.js";
import { TypedLines } from "./typedLines.js";

/**
 * SYS-platform-beta/party-coin-split (owner s315, design `mmud/docs/ideas/multichar-play-feedback.md`): the lap's coins split
 * with vanilla SHARE (`commands/party.ts` shareCommand, cmd_share / share_currency: an even split between
 * the sharer and its party, the sharer keeping the remainder). At each lap end the leader types `share <n> <currency>` for
 * the coins it picked up that lap, one currency at a time, and tells each member `share` on the party channel (ADR-0032); a
 * member's client answers its leader's `share` the same way, for its own pickups since its last share. Coins a character
 * already had stay its own, so every member sharing its own pickups gives each an equal share of the lap's total. Every
 * share is a line a player could type. Solo, pickups stay out of the next split (joining a party later shares nothing from before).
 */
export type CoinSplitSettings = Partial<Pick<CombatProfile, "partyShare">>;

export interface CoinSplitView {
  party: Party | null;
  /** This character's given name (`GameState.characterName`): PARTY lists it with the others. */
  self?: string;
  /** Coins picked up so far, by currency (`GameState.coinsPickedUp`). */
  coinsPickedUp: Readonly<Partial<Record<Denomination, number>>>;
  /** `share` signals heard, by lower-cased sender (`GameState.shareCalls`). */
  shareCalls: Readonly<Record<string, number>>;
}

/** A runner's view as the split reads it (absent fields: none seen). */
export function splitView(v: { party: Party | null; self?: string; coinsPickedUp?: CoinSplitView["coinsPickedUp"]; shareCalls?: CoinSplitView["shareCalls"] }): CoinSplitView {
  return { party: v.party, self: v.self, coinsPickedUp: v.coinsPickedUp ?? {}, shareCalls: v.shareCalls ?? {} };
}

const ORDER: readonly Denomination[] = ["copper", "silver", "gold", "platinum", "runic"];

export class CoinSplit {
  /** The pickups already shared (or kept from before a party). */
  private base: Partial<Record<Denomination, number>> | null = null;
  private callsSeen: Record<string, number> | null = null;
  /** The `share` lines to type. */
  private queue: string[] = [];

  /** `typed`: the runner's, so a refused `share` goes back to the front of the queue. */
  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  /**
   * Leader, at a lap's end: queues this lap's pickups to share and returns the `share` tells that ask each member here or
   * away to share theirs (send them at once; they are not typed lines).
   */
  lapEnd(s: CoinSplitSettings, v: CoinSplitView): PartyTell[] {
    if (!(s.partyShare ?? DEFAULT_PROFILE.partyShare) || !inParty(v.party) || v.party!.following !== null) return [];
    this.seed(v);
    this.queueOwn(v);
    const me = givenName(v.self ?? "").toLowerCase(); // party-needs-ask-self: self may carry a surname
    const tells: PartyTell[] = [];
    for (const m of v.party!.members) {
      const who = givenName(m.name);
      if (!m.invited && who.toLowerCase() !== me) tells.push(tellOf(who, "share"));
    }
    return tells;
  }

  /** The line to send now (between fights), or null. A member answers its leader's `share` call here. */
  next(s: CoinSplitSettings, v: CoinSplitView): string | null {
    this.seed(v);
    const on = s.partyShare ?? DEFAULT_PROFILE.partyShare;
    if (!on || !inParty(v.party)) {
      // Pickups outside a party (or with sharing off) are never shared later.
      this.base = { ...v.coinsPickedUp };
      this.callsSeen = { ...v.shareCalls };
      this.queue = [];
      return null;
    }
    const leader = v.party!.following?.toLowerCase() ?? null;
    if (leader && (v.shareCalls[leader] ?? 0) > (this.callsSeen![leader] ?? 0)) this.queueOwn(v);
    this.callsSeen = { ...v.shareCalls };
    const line = this.queue.shift();
    return line === undefined ? null : this.typed.typing(line, () => this.queue.unshift(line));
  }

  /** Whether a share is waiting to go out. */
  get pending(): boolean {
    return this.queue.length > 0;
  }

  private seed(v: CoinSplitView): void {
    if (this.base === null) this.base = { ...v.coinsPickedUp };
    if (this.callsSeen === null) this.callsSeen = { ...v.shareCalls };
  }

  /**
   * `share <n> <word>` per currency picked up since the last share; SHARE takes no more than the purse holds. A pile smaller
   * than the party would give each member 0 (SHARE's own gave-line with a zero count): it is held over and shared
   * with the next lap's pickups of that coin (SYS-platform-beta/party-share-small-pot).
   */
  private queueOwn(v: CoinSplitView): void {
    const me = givenName(v.self ?? "").toLowerCase(); // party-needs-ask-self: self may carry a surname
    const size = 1 + (v.party?.members.filter((m) => !m.invited && givenName(m.name).toLowerCase() !== me).length ?? 0);
    const base = { ...this.base! };
    for (const k of ORDER) {
      const n = (v.coinsPickedUp[k] ?? 0) - (this.base![k] ?? 0);
      const word = getWord(k);
      if (n >= size && word) this.queue.push(`share ${n} ${word}`);
      if (n >= size || !word || n <= 0) base[k] = v.coinsPickedUp[k] ?? 0;
    }
    this.base = base;
  }
}
