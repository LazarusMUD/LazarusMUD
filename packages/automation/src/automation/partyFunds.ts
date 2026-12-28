import { READ_PACK } from "./readPack.js";
import { formatCopper, getWord, type Denomination } from "../model/currency.js";
import { carryCap, withdrawFit, type Purse, type Weight } from "../nav/loot.js";
import type { KeySale } from "../model/stream/rooms-layout.js";
import { givenName, inParty, type Party } from "../model/party.js";
import { MAX_FUND_ITEMS, tellFunds, tellNeeds, type FundCall, type PartyTell } from "../model/partySignal.js";

/**
 * SYS-platform-beta/party-toll-funds (owner s526, `mmud/docs/ideas/party-channel.md` "Party tolls and keys"). In the game
 * every follower goes through a toll exit itself and pays its own toll (`commands/move.ts` checkExitType, follow mode 3);
 * one that can't is refused and silently stops following. So the leader works out what the way to the loop and one lap
 * cost each member in tolls and tells them (`needs` on the party channel, ADR-0032). A member whose purse covers it answers
 * `ready`; one standing in a bank with the leader reads its balance (`bankbook`), withdraws what it lacks or all there is,
 * then answers `ready`, or `short` with what it still lacks. Short members away from a bank send the leader there to ask again; at the bank the
 * leader hands the gap over with the game's own `give N <coin> to <name>` (`commands/give.ts`), and stops when it can't
 * spare that either, naming who is short and by how much. A give is checked by asking again (`gaveTo`): the game caps
 * a coin give at what the receiver can carry without a word, and a receiver can refuse gifts. One larger coin may pay
 * over a gap when the leader has no smaller change; stopping the party instead would be worse. No switch: in a party on a
 * toll loop it always runs (a member without auto-combat just never answers, and the leader goes on after `FUND_WAIT_MS`).
 * SYS-platform-beta/party-funds-silent-member-wait: a member that let a round time out is still asked, but later rounds
 * don't wait for it until it answers again (`quiet`), so a hand-played member costs the run one wait, not one per check.
 *
 * SYS-platform-beta/party-key-items (owner s526: "each member buys its own"): a key exit, too, takes each follower's own key
 * item, and a room ticket is spent by each one that goes through. So the same `needs` names the key items and tickets the
 * way and a lap take (`items`) and says when the leader stands in a shop that sells one (`shop`).
 * SYS-platform-beta/party-key-items-counts: a one-use item (the room ticket) is named once per pass, a lasting key once;
 * `copper` is the tolls alone, and each member prices the items it lacks itself, from its own map's prices in the shop it
 * stands in, so one that holds its key is never billed for it. A member lacking one there buys it (`buy`, then `i` to see
 * it carried) with what its purse holds past the tolls, before it answers; elsewhere it answers `short` with the items it
 * lacks. The leader walks to a shop that sells them and asks again there. A member short of coins for its key in that shop
 * is given the gap and asked once more; one that still lacks its item stops the run.
 */

/** What the toll funding reads from the game state. */
export interface FundView {
  party: Party | null;
  /** This character's given name (`GameState.characterName`). */
  self?: string;
  purse?: Purse | null;
  /** Each sender's last toll-fund signal (`GameState.fundCalls`), by lower-cased sender. */
  fundCalls?: Readonly<Record<string, FundCall>>;
  /** The last `bankbook` balance read (`GameState.bankDeposit`). */
  bankDeposit?: { copper: number; count: number } | null;
  /** What is carried, key ring included, by lower-cased name (`useTravel.ts` carriedCounts), from the last `i`. */
  carried?: ReadonlyMap<string, number>;
  /** The key items this room's shop sells, from this character's own map (`RoomNode.sells`): all a member will buy. */
  sellsHere?: readonly KeySale[];
  /** Carried weight (`i`'s Encumbrance), for the carry cap on buys and the 100% stop on withdrawals; absent = not known, as `planLoot`. */
  weight?: Weight | null;
  /** Catalogue weights by lower-cased item name, and the character's pickup limit (%): a buy that would pass the cap is never typed. */
  itemWeights?: ReadonlyMap<string, number>;
  pickupLimit?: number | null;
  /**
   * The gold this character's own travel settings keep through a bank trip ("…and Keep This Much Gold", `bankKeep`):
   * party-deposit-with-leader banks the rest when its leader banks, and tops the purse up to it there. Absent = 0.
   */
  bankKeep?: number;
}

/** The leader waits this long for every member's answer, then carries on without the silent ones. */
// cap: safety wait for a funds answer
export const FUND_WAIT_MS = 60_000;
/** A member waits this long for its `bankbook` balance, then tries the whole gap as before. */
// cap: safety wait for the bank book answer
export const BANKBOOK_WAIT_MS = 10_000;
/** A member buys the same key item for its leader at most once in this long (a one-use ticket a lap is far slower). */
// cap: safety wait before buying again
export const REBUY_MS = 120_000;
/**
 * The most of one one-use item (its own map's `KeySale.uses`) a member buys for its leader within `REBUY_MS`, whatever the
 * bill names (security review s532: the list is the leader's; a lasting key is bought once). A lap through the Bard's Room
 * stairs and the way there spend at most two tickets.
 */
// cap: internal at most 2 one-use buys per request, a safety bound on spending
export const MAX_ONE_USE_BUYS = 2;
/** `withdraw` and `deposit` read at most nine digits of copper (`commands/bank.ts` parseAmount). */
// cap: source packages/engine/src/commands/bank.ts:43 parseAmount reads at most nine digits of copper
const MAX_WITHDRAW = 999_999_999;
/** `give` reads its amount as a 16-bit signed number (`commands/give.ts` giveCommand). */
// cap: source packages/engine/src/commands/give.ts:8 a coin give takes 1..32767 (low 16 bits)
const MAX_GIVE = 32_767;

const COPPER_PER: Record<Denomination, number> = { copper: 1, silver: 10, gold: 100, platinum: 10_000, runic: 1_000_000 };
const DESC: readonly Denomination[] = ["runic", "platinum", "gold", "silver", "copper"];

/** The purse in copper (`commands/currency.ts` MULTIPLIERS). */
export function purseCopper(p: Purse | null | undefined): number {
  return p ? DESC.reduce((sum, k) => sum + p[k] * COPPER_PER[k], 0) : 0;
}

const counts = (calls: FundView["fundCalls"]): Record<string, number> =>
  Object.fromEntries(Object.entries(calls ?? {}).map(([k, c]) => [k, c.count]));

/**
 * The items of `items` this character doesn't carry (any case, the key ring included). A name listed N times wants N
 * carried (party-key-items-counts: one-use tickets, one a pass); each one missing stays in the answer.
 */
export function lackingItems(items: readonly string[], carried: ReadonlyMap<string, number> | undefined): string[] {
  const left = new Map<string, number>();
  return items.filter((it) => {
    const k = it.trim().toLowerCase();
    const have = left.get(k) ?? carried?.get(k) ?? 0;
    left.set(k, have - 1);
    return have <= 0;
  });
}

/** How many times each lower-cased name is listed. */
const tally = (items: readonly string[]): Map<string, number> => {
  const out = new Map<string, number>();
  for (const it of items) out.set(it.trim().toLowerCase(), (out.get(it.trim().toLowerCase()) ?? 0) + 1);
  return out;
};

/** The member's side. Call `next` between fights; it returns a line to type, a signal to tell the leader, or null. */
export class FundRequest {
  private seen: Record<string, number> | null = null;
  /** A `withdraw` went out for a `needs` heard at the bank: answer once it has finished (`items`: the ones still lacking). */
  private withdrawing: { leader: string; need: number; items: string[] } | null = null;
  /**
   * party-deposit-with-leader (owner s571): the leader banked here and said so (`needs.deposit`); a `deposit` of all but
   * the bill and this character's own keep went out, and the bill is answered next, as one heard now.
   */
  private depositing: { leader: string; sig: Extract<FundCall["signal"], { kind: "needs" }> } | null = null;
  /**
   * party-key-items: in the leader's shop, buying the bill's items this character lacks, one `buy` a decision, then an `i`
   * so the client sees what it carries; then it answers as below, its bill less what the buys cost (`purse`: before them).
   */
  /**
   * When each item was bought for a leader (lower-cased): within `REBUY_MS` no more of one than a single bill names
   * (party-key-items-counts: two tickets for a lap of two passes, never two more on a repeated ask).
   */
  private readonly bought = new Map<string, number[]>();
  /** Why the last buy was skipped or a withdrawal held back (carry cap, too heavy), for the caller's status line; null = nothing. */
  capNote: string | null = null;
  private buying: { leader: string; tolls: number; bank: boolean; items: string[]; queue: string[]; looked: boolean; keep: number } | null = null;
  /**
   * A `bankbook` went out first (party-toll-funds-partial-bank): the engine's `withdraw` takes nothing at all when the book
   * holds less than asked (`commands/bank.ts`, `_WITHDRAW_GOLD` silent), so the member reads its balance and withdraws what
   * is there, up to its gap.
   */
  private checking: { leader: string; need: number; want: number; seen: number; since: number; items: string[] } | null = null;

  /**
   * The lacking items this character will buy here (security review s528: the leader is another player, so its list is not
   * trusted): only key items this room's shop sells by this character's own map, within `REBUY_MS` no more of one than
   * the bill names and never past a bound of its own (one lasting key, `MAX_ONE_USE_BUYS` of a one-use item), and only with
   * what the purse holds past the tolls (`tolls`): a buy it can't pay for is never typed.
   */
  private buyable(v: FundView, items: readonly string[], lack: readonly string[], tolls: number, purse: number, sells: readonly KeySale[], now: number): string[] {
    // s630 carry-cap audit (owner s629): no automated buy passes the pickup cap; the item stays lacking and the member answers `short`.
    const known = !!v.weight && v.weight.max > 0 && v.pickupLimit != null;
    let room = known ? carryCap(v.weight!.max, v.pickupLimit!) - v.weight!.carried : Infinity;
    const price = priceMap(sells);
    const oneUse = new Set(sells.filter((x) => x.uses).map((x) => x.item.trim().toLowerCase()));
    const named = tally(items);
    const recent = new Map<string, number>();
    const out: string[] = [];
    let spend = 0;
    for (const item of lack) {
      const k = item.trim().toLowerCase();
      const p = price.get(k);
      const times = (this.bought.get(k) ?? []).filter((t) => now - t < REBUY_MS);
      const n = recent.get(k) ?? times.length;
      const most = Math.min(named.get(k) ?? 0, oneUse.has(k) ? MAX_ONE_USE_BUYS : 1);
      if (p === undefined || n >= most || spend + p > purse - tolls) continue;
      const w = v.itemWeights?.get(k) ?? 0;
      if (w > room) {
        this.capNote = `won't buy a ${item}: it would pass your ${v.pickupLimit}% carry limit`;
        continue;
      }
      room -= w;
      recent.set(k, n + 1);
      spend += p;
      out.push(item);
    }
    return out;
  }

  /** The bill: the tolls, and what the lacking items this room's shop sells cost here (party-key-items-counts). */
  private static bill(tolls: number, lack: readonly string[], sells: readonly KeySale[]): number {
    const price = priceMap(sells);
    return tolls + lack.reduce((n, it) => n + (price.get(it.trim().toLowerCase()) ?? 0), 0);
  }

  next(v: FundView, now = 0): string | PartyTell | null {
    this.capNote = null;
    if (this.seen === null) this.seen = counts(v.fundCalls);
    const leader = v.party?.following ?? null;
    if (!inParty(v.party) || !leader) {
      this.withdrawing = null;
      this.checking = null;
      this.buying = null;
      this.depositing = null;
      this.seen = counts(v.fundCalls);
      return null;
    }
    if (this.withdrawing) {
      const w = this.withdrawing;
      this.withdrawing = null;
      this.seen = counts(v.fundCalls);
      return tellFunds(w.leader, Math.max(0, w.need - purseCopper(v.purse)), w.items);
    }
    if (this.buying) {
      const b = this.buying;
      const item = b.queue.shift();
      if (item !== undefined) return `buy ${item}`;
      if (!b.looked) {
        b.looked = true;
        return READ_PACK;
      }
      this.buying = null;
      this.seen = counts(v.fundCalls);
      const still = lackingItems(b.items, v.carried);
      return this.answer(v, b.leader, FundRequest.bill(b.tolls, still, v.sellsHere ?? []), b.bank, still, now, b.keep);
    }
    if (this.checking) {
      const c = this.checking;
      const read = v.bankDeposit && v.bankDeposit.count > c.seen ? v.bankDeposit.copper : null;
      if (read === null && now - c.since < BANKBOOK_WAIT_MS) return null;
      this.checking = null;
      this.seen = counts(v.fundCalls);
      const purse = purseCopper(v.purse);
      const gap = c.need - purse;
      // party-deposit-with-leader: past the bill, up to the character's own keep; never part of what it tells the leader.
      const topUp = Math.max(gap, c.want - purse);
      if (topUp <= 0) return tellFunds(c.leader, 0, c.items);
      // No reading in time: try the whole gap, as before the balance was read.
      const want = read === null ? topUp : Math.min(topUp, read);
      // Owner s630: a withdrawal may pass the pickup cap but never leave the member too heavy to move.
      const take = withdrawFit(want, v.purse ?? null, v.weight ?? null);
      if (take < want && gap > 0) this.capNote = "too heavy to carry all the toll coins it needs";
      if (take <= 0) return tellFunds(c.leader, Math.max(0, gap), c.items);
      this.withdrawing = { leader: c.leader, need: c.need, items: c.items };
      return `withdraw ${Math.min(take, MAX_WITHDRAW)}`;
    }
    const key = leader.toLowerCase();
    const call = v.fundCalls?.[key];
    const fresh = !!call && call.count > (this.seen[key] ?? 0);
    this.seen = counts(v.fundCalls);
    if (this.depositing) {
      const d = this.depositing;
      this.depositing = null;
      return this.onNeeds(v, d.leader, d.sig, now, true);
    }
    if (!fresh || call.signal.kind !== "needs") return null;
    return this.onNeeds(v, leader, call.signal, now, false);
  }

  /** A `needs` from `leader`: the buys in its shop, the bank deposit when it banked here (`deposited`: done), then the answer. */
  private onNeeds(v: FundView, leader: string, sig: Extract<FundCall["signal"], { kind: "needs" }>, now: number, deposited: boolean): string | PartyTell | null {
    const items = sig.items ?? [];
    const lack = lackingItems(items, v.carried);
    const sells = sig.shop ? v.sellsHere ?? [] : [];
    // party-deposit-with-leader: bank all but the bill and this character's own keep, as the leader did; then top up below.
    const keep = sig.deposit && sig.bank ? Math.max(0, Math.floor(v.bankKeep ?? 0)) * 100 : 0;
    if (sig.deposit && sig.bank && !deposited) {
      const put = purseCopper(v.purse) - Math.max(keep, FundRequest.bill(sig.copper, lack, sells));
      if (put > 0) {
        this.depositing = { leader, sig };
        return `deposit ${Math.min(put, MAX_WITHDRAW)}`;
      }
    }
    const buy = this.buyable(v, items, lack, sig.copper, purseCopper(v.purse), sells, now);
    if (buy.length) {
      for (const item of buy) {
        const k = item.trim().toLowerCase();
        this.bought.set(k, [...(this.bought.get(k) ?? []).filter((t) => now - t < REBUY_MS), now]);
      }
      this.buying = { leader, tolls: sig.copper, bank: sig.bank, items, queue: buy.slice(1), looked: false, keep };
      return `buy ${buy[0]}`;
    }
    return this.answer(v, leader, FundRequest.bill(sig.copper, lack, sells), sig.bank, lack, now, keep);
  }

  /**
   * The answer to a bill of `need` copper, lacking `items`: `ready`, `short`, or at the bank a `bankbook` first. `keep`: at a
   * bank the leader banked in, the purse is also topped up to the character's own keep (copper), as far as the book holds.
   */
  private answer(v: FundView, leader: string, need: number, bank: boolean, items: string[], now: number, keep = 0): string | PartyTell {
    const lacks = need - purseCopper(v.purse);
    if ((lacks <= 0 && keep <= purseCopper(v.purse)) || !bank) return tellFunds(leader, Math.max(0, lacks), items);
    this.checking = { leader, need, want: Math.max(need, keep), seen: v.bankDeposit?.count ?? 0, since: now, items };
    return "bankbook";
  }
}

/** A member short of toll coins, and by how much (copper). */
export interface FundShort {
  name: string;
  lacks: number;
}

/** A member lacking key items or tickets (party-key-items), and which. */
export interface FundItemShort {
  name: string;
  items: string[];
}

/** The stop line for members who lack an item: "Stopped: Ann has no <item> and couldn't buy one." (`tail`: after the item). */
export function itemStopWhy(shorts: readonly FundItemShort[], tail = " and couldn't buy one"): string {
  return `Stopped: ${shorts.flatMap((x) => [...tally(x.items).keys()].map((k) => `${x.name} has no ${x.items.find((it) => it.trim().toLowerCase() === k)}${tail}.`)).join(" ")}`;
}

/** The leader's next move in a funding round. */
export type FundStep =
  /** Waiting for answers. */
  | { kind: "wait"; note: string }
  /** Every member has its toll coins (or didn't answer in time): the run goes on. */
  | { kind: "done"; note: string }
  /** Members are short and the leader isn't in a bank: walk to one and ask again there (`noBank` when none is in reach). */
  | { kind: "bank"; note: string; shorts: FundShort[] }
  /** Members lack key items no shop here sells (party-key-items): walk to a shop that sells `items` and ask again there. */
  | { kind: "shop"; note: string; items: string[]; shorts: FundItemShort[] }
  /** A line to type (the leader's own `withdraw` to cover the gifts); call `step` again once it has finished. */
  | { kind: "line"; note: string; line: string }
  /** The `give` lines that hand each short member its gap; once they have finished, `step` checks the coins arrived. */
  | { kind: "give"; note: string; lines: string[] }
  /** Party-channel tells to send (the re-check after a give); then keep calling `step`. */
  | { kind: "tell"; note: string; tells: PartyTell[] }
  /** Nobody can cover it: stop the run with this. */
  | { kind: "stop"; why: string };

interface Round {
  copper: number;
  /** The most a member can be short: the tolls and its items at their dearest (party-key-items-counts: members price them). */
  cap: number;
  bank: boolean;
  /** party-deposit-with-leader: the members were told to bank with the leader; with no bill, the notes say so. */
  deposit?: boolean;
  /** party-key-items: the key items and tickets each member must carry, and those of them this room sells. */
  items: string[];
  sold: string[];
  /** The items each member said it lacks, by lower-cased name. */
  lackItems: Map<string, string[]>;
  since: number;
  members: string[];
  seen: Record<string, number>;
  lacks: Map<string, number>;
  /** Short members to settle with `give` (at the bank, or with no bank in reach). */
  settle: FundShort[] | null;
  withdrew: boolean;
  /** The leader's withdrawal was held to 100% encumbrance (owner s630). */
  heavy?: boolean;
  /** The members just given coins: ask them again once the gives have finished (party-toll-funds-give-clamp). */
  gaveTo: string[] | null;
  /** This round re-checks a give: a member still short means the coins didn't land. */
  recheck: boolean;
}

/** The leader's side: one funding round at a time (before the walk, at a lap's end, at each bank trip, as a trip crosses a toll). */
export class FundHost {
  private round: Round | null = null;
  /**
   * Members that let a round time out, by lower-cased name, with their signal count then (`FundView.fundCalls`). Later
   * rounds don't wait for them; any answer since (a higher count, even after its round ended) makes them waited for again.
   */
  private readonly quiet = new Map<string, number>();

  get active(): boolean {
    return this.round !== null;
  }

  /**
   * Starts a round: `needs` to every joined member, the copper each pays in tolls from here through a lap (`copper`), and
   * whether the leader stands in a bank. party-key-items: `items`, the key items and tickets each must carry (a one-use one
   * once a pass), `sold`, those of them this room's shop sells, and `itemCopper`, what they cost at their dearest: each
   * member prices the ones it lacks itself, so this only bounds its `short`. Nothing (and no round) when no toll or key exit
   * is ahead, the party is empty, or this character follows someone. `deposit` (party-deposit-with-leader, owner s571): the
   * leader has just banked here, so the members bank too (`needs.deposit`) and the round runs with no toll ahead as well;
   * the leader waits for their answers before it walks on.
   */
  ask(v: FundView, copper: number, bank: boolean, now: number, items: readonly string[] = [], sold: readonly string[] = [], itemCopper = 0, deposit = false): PartyTell[] {
    this.round = null;
    const banked = deposit && bank;
    if ((copper <= 0 && !items.length && !banked) || !inParty(v.party) || v.party!.following !== null) return [];
    const me = givenName(v.self ?? "").toLowerCase(); // party-needs-ask-self: self may carry a surname
    const members = v.party!.members.filter((m) => !m.invited && givenName(m.name).toLowerCase() !== me).map((m) => givenName(m.name));
    if (!members.length) return [];
    const list = items.slice(0, MAX_FUND_ITEMS);
    const here = sold.filter((it) => list.some((x) => same(x, it)));
    this.round = { copper, cap: copper + itemCopper, bank, ...(banked ? { deposit: true } : {}), items: list, sold: here, lackItems: new Map(), since: now, members, seen: counts(v.fundCalls), lacks: new Map(), settle: null, withdrew: false, gaveTo: null, recheck: false };
    return members.map((m) => tellNeeds(m, copper, bank, list, here.length > 0, banked));
  }

  /** No bank is in reach for the short members: settle with what the leader carries. */
  noBank(): void {
    if (this.round?.settle === null) this.round.settle = this.shorts();
  }

  /** Drops the round (the run went to the bank to ask again, or stopped). */
  end(): void {
    this.round = null;
  }

  /** The next move. `keep`: the copper the leader must keep for its own tolls. */
  step(v: FundView, keep: number, now: number): FundStep {
    const r = this.round!;
    if (r.gaveTo) {
      // The game caps a coin give at what the receiver can carry, without a word (commands/give.ts), and a receiver can
      // refuse gifts: ask the members given coins again rather than trust the give.
      const members = r.gaveTo;
      this.round = { ...r, since: now, members, seen: counts(v.fundCalls), lacks: new Map(), lackItems: new Map(), settle: null, gaveTo: null, recheck: true, bank: false };
      return { kind: "tell", note: `checking ${members.join(", ")} got the toll coins`, tells: members.map((m) => tellNeeds(m, r.copper, false, r.items, r.sold.length > 0)) };
    }
    if (r.settle) return this.settle(r, v, keep);
    const here = new Set(inParty(v.party) ? v.party!.members.filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase()) : []);
    r.members = r.members.filter((m) => here.has(m.toLowerCase()));
    for (const m of r.members) {
      const key = m.toLowerCase();
      const call = v.fundCalls?.[key];
      if (!call || call.count <= (r.seen[key] ?? 0)) continue;
      r.seen[key] = call.count;
      if (call.signal.kind === "ready") {
        r.lacks.set(key, 0);
        r.lackItems.delete(key);
      } else if (call.signal.kind === "short") {
        // A member can never be owed more than its own bill this round: a larger "short" (a bug or a forged peer) is capped,
        // and only the bill's own items count.
        r.lacks.set(key, Math.min(call.signal.copper, r.cap));
        const lack = billed(call.signal.items ?? [], r.items);
        if (lack.length) r.lackItems.set(key, lack);
        else r.lackItems.delete(key);
      }
    }
    const silent = r.members.filter((m) => !r.lacks.has(m.toLowerCase()));
    const callCount = (m: string) => v.fundCalls?.[m.toLowerCase()]?.count ?? 0;
    for (const [key, count] of this.quiet) if ((v.fundCalls?.[key]?.count ?? 0) > count) this.quiet.delete(key);
    const awaited = silent.filter((m) => !this.quiet.has(m.toLowerCase()));
    const banking = !!r.deposit && r.copper <= 0 && !r.items.length;
    if (awaited.length && now - r.since < FUND_WAIT_MS) return { kind: "wait", note: `waiting for ${awaited.join(", ")} to ${banking ? "bank their coins" : "check their toll coins"}` };
    for (const m of awaited) this.quiet.set(m.toLowerCase(), callCount(m));
    const shorts = this.shorts();
    const itemShorts = this.itemShorts();
    const quiet = silent.length ? `${silent.join(", ")} didn't answer; ` : "";
    if (!shorts.length && !itemShorts.length) {
      this.round = null;
      return { kind: "done", note: banking ? `${quiet}the party has banked its coins` : `${quiet}the party has its toll coins${r.items.length ? " and keys" : ""}` };
    }
    if (itemShorts.length) {
      // A recheck, or a member lacking an item this shop sells while its coins cover the bill: it couldn't buy one here.
      const stuck = itemShorts.map((x) => ({ name: x.name, items: x.items.filter((it) => r.sold.some((s) => same(s, it))) })).filter((x) => x.items.length);
      const poor = new Set(shorts.map((x) => x.name.toLowerCase()));
      const unhelped = r.recheck ? itemShorts : stuck.filter((x) => !poor.has(x.name.toLowerCase()));
      if (unhelped.length) {
        this.round = null;
        return { kind: "stop", why: itemStopWhy(unhelped) };
      }
      if (stuck.length) {
        // Short of coins for the item in the shop that sells it: give the gap here, then ask once more (`gaveTo`).
        r.settle = shorts;
        return this.settle(r, v, keep);
      }
      const want = [...new Map(itemShorts.flatMap((x) => x.items).map((it) => [it.toLowerCase(), it])).values()];
      return { kind: "shop", note: `${quiet}${itemShorts.map((x) => x.name).join(", ")} without ${want.join(", ")}; heading to a shop`, items: want, shorts: itemShorts };
    }
    if (r.recheck) {
      this.round = null;
      const each = shorts.map((x) => `${x.name} still needs ${formatCopper(x.lacks)}`).join(", ");
      return { kind: "stop", why: `Stopped: your toll coins didn't reach the party. ${each}. They may be carrying too much, or not taking gifts.` };
    }
    if (!r.bank) return { kind: "bank", note: `${quiet}${names(shorts)} short of toll coins, heading to the bank`, shorts };
    r.settle = shorts;
    return this.settle(r, v, keep);
  }

  private itemShorts(): FundItemShort[] {
    const r = this.round!;
    return r.members.map((name) => ({ name, items: r.lackItems.get(name.toLowerCase()) ?? [] })).filter((x) => x.items.length > 0);
  }

  private shorts(): FundShort[] {
    const r = this.round!;
    return r.members.map((name) => ({ name, lacks: r.lacks.get(name.toLowerCase()) ?? 0 })).filter((x) => x.lacks > 0);
  }

  /** `give` each short member its gap from the leader's purse; at the bank, a withdrawal first when that can't cover it. */
  private settle(r: Round, v: FundView, keep: number): FundStep {
    const gifts = giftLines(r.settle!, v.purse ?? null, keep);
    if ("lines" in gifts) {
      const note = `giving ${names(r.settle!)} toll coins`;
      r.gaveTo = r.settle!.map((x) => x.name);
      r.settle = null;
      return { kind: "give", note, lines: gifts.lines };
    }
    let heavy = r.heavy ?? false;
    if (r.bank && !r.withdrew) {
      r.withdrew = true;
      // Owner s630: a withdrawal may pass the pickup cap but never leave the leader too heavy to move.
      const want = Math.min(gifts.lacks, MAX_WITHDRAW);
      const take = withdrawFit(want, v.purse ?? null, v.weight ?? null);
      if (take > 0) {
        r.heavy = take < want;
        return { kind: "line", note: `withdrawing toll coins for ${names(r.settle!)}`, line: `withdraw ${take}` };
      }
      heavy = true;
    }
    this.round = null;
    const each = r.settle!.map((x) => `${x.name} needs ${formatCopper(x.lacks)}`).join(", ");
    const why = heavy ? " (too heavy to carry more coins)" : "";
    return { kind: "stop", why: `Stopped: the party is short of toll coins. ${each}, and you are ${formatCopper(gifts.lacks)} short of what they need${why}.` };
  }
}

const names = (xs: readonly FundShort[]) => xs.map((x) => x.name).join(", ");
const priceMap = (sells: readonly KeySale[]) => new Map(sells.map((x) => [x.item.trim().toLowerCase(), x.copper]));

/** The claimed items the bill names, each no more often than the bill lists it (party-key-items-counts), in the bill's order and spelling. */
function billed(claimed: readonly string[], bill: readonly string[]): string[] {
  const left = tally(claimed);
  return bill.filter((it) => {
    const k = it.trim().toLowerCase();
    const n = left.get(k) ?? 0;
    left.set(k, n - 1);
    return n > 0;
  });
}
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The `give N <coin> to <name>` lines that hand each member its gap out of `purse`, keeping `keep` copper: largest coins
 * first without paying over, then one larger coin for what is left. Or, when the purse can't, how much it lacks.
 */
export function giftLines(shorts: readonly FundShort[], purse: Purse | null, keep: number): { lines: string[] } | { lacks: number } {
  const have: Purse = purse ? { ...purse } : { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 };
  const total = shorts.reduce((n, x) => n + x.lacks, 0);
  const short = keep + total - purseCopper(have);
  if (short > 0) return { lacks: short };
  const lines: string[] = [];
  for (const x of shorts) {
    let left = x.lacks;
    const coins = new Map<Denomination, number>();
    const take = (k: Denomination, n: number) => {
      if (n <= 0 || !getWord(k)) return;
      coins.set(k, (coins.get(k) ?? 0) + n);
      have[k] -= n;
      left -= n * COPPER_PER[k];
    };
    for (const k of DESC) {
      if (COPPER_PER[k] <= left) take(k, Math.min(have[k], Math.floor(left / COPPER_PER[k]), MAX_GIVE));
    }
    if (left > 0) {
      const k = [...DESC].reverse().find((d) => COPPER_PER[d] >= left && have[d] > 0 && (coins.get(d) ?? 0) < MAX_GIVE && getWord(d));
      if (!k) return { lacks: left };
      take(k, 1);
    }
    for (const k of DESC) if (coins.has(k)) lines.push(`give ${coins.get(k)} ${getWord(k)} to ${x.name}`);
  }
  const after = purseCopper(have);
  return after >= keep ? { lines } : { lacks: keep - after };
}
