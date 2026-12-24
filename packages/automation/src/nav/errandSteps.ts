/**
 * SYS-platform-beta/client-runner-pure-modules slice 4: the errand trips' steps (fund round opening, bank / trade / buy / kit
 * arrivals, bankbook, withdraw) as pure functions over a plain input, returning what to do next. `TravelRunner` keeps every
 * trip, latch and route and carries the step out (send the line, set `pending`, plan, stop); the decision tables test the
 * steps alone. Slice 3's due reads are in `errands.ts`.
 */
import { READ_PACK } from "../automation/readPack.js";
import { withdrawFit, type Purse, type Weight } from "./loot.js";

/** The largest `deposit` / `withdraw` amount sent: `deposit` reads at most nine digits of copper (`commands/bank.ts` parseAmount). */
// cap: source packages/engine/src/commands/bank.ts:43 parseAmount reads at most nine digits of copper
export const MAX_DEPOSIT = 999_999_999;

/** A line to send, its status note and the answer it waits for (`TravelRunner.pending.then`). */
export interface ErrandLine {
  note: string;
  line: string;
  then: "traded" | "tradeLooked" | "banked" | "bookRead" | "buyLooked" | "withdrawn" | "trained";
}

// ---- fund round ----------------------------------------------------------------------------------------------------------

export type FundDue = "start" | "lap" | "bank" | "trip" | "shop";

export interface FundOpenIn {
  fundDue: FundDue | null;
  /** Key items found due for the members since the last round. */
  itemsDue: boolean;
  /** A round already open (`FundHost.active`). */
  active: boolean;
  /** A bank, training or buy trip under way. */
  tripBusy: boolean;
  /** Standing in one of the loop's bank rooms. */
  inLoopBank: boolean;
  /** The bank's members deposit too (party-member-bank-request). */
  fundDeposit: boolean;
}

/** A round to open now: what it is for. `atBank` = the members may bank here; `trip` = a trip's tolls, not the loop's. */
export interface FundOpen {
  trip: boolean;
  atBank: boolean;
  deposit: boolean;
}

/**
 * Whether a fund round opens this decision (null = none): one asked for, or key items due with nothing under way (a shop
 * round). The runner clears `fundDue`, `fundDeposit` and `itemsDue` whenever one opens.
 */
export function fundOpen(i: FundOpenIn): FundOpen | null {
  const due = i.fundDue ?? (i.itemsDue && !i.active && !i.tripBusy ? "shop" : null);
  if (!due) return null;
  const trip = due === "trip";
  return { trip, atBank: (due === "bank" || i.inLoopBank) && !trip, deposit: i.fundDeposit && due === "bank" };
}

// ---- trade -------------------------------------------------------------------------------------------------------------

/** In the shop: the next sell/buy line, or (none left) read the inventory before heading back. */
export function tradeArrival(line: string | undefined): ErrandLine {
  if (line) return { note: line.startsWith("sell ") ? `selling a ${line.slice(5)}` : `buying a ${line.slice(4)}`, line, then: "traded" };
  return { note: "reading the inventory", line: READ_PACK, then: "tradeLooked" };
}

// ---- bank --------------------------------------------------------------------------------------------------------------

export type WithdrawWhy = "float" | "train" | "kit" | "party" | "light";

export interface BankArrivalIn {
  copper: number;
  withdraw?: { copper: number; why: WithdrawWhy };
  float: number;
  /** The trip was a member's (party-member-bank-request). */
  member?: string;
}

export type BankArrival =
  /** Only the members' coins brought the run here: ask them again, standing in the bank. */
  | { kind: "party" }
  /** A withdrawal: read the book first. */
  | ({ kind: "line" } & ErrandLine)
  /** Nothing over the float: end the trip; `memberBank` = the members bank here all the same. */
  | { kind: "none"; note: string; memberBank: boolean }
  | ({ kind: "deposit" } & ErrandLine);

/**
 * At the bank. The game takes nothing when the book is short (`_WITHDRAW_GOLD` is silent on balance < amount, engine
 * `commands/bank.ts`), so a withdrawal reads the book first (SYS-platform-beta/party-toll-funds-leader-partial-bank).
 */
export function bankArrival(i: BankArrivalIn): BankArrival {
  const take = i.withdraw;
  if (take?.why === "party" && take.copper <= 0) return { kind: "party" };
  if (take) return { kind: "line", note: "reading the bankbook", line: "bankbook", then: "bookRead" };
  const put = i.copper - i.float;
  if (put <= 0) return { kind: "none", note: "nothing to deposit", memberBank: !!i.member };
  return { kind: "deposit", note: "depositing", line: `deposit ${Math.min(put, MAX_DEPOSIT)}`, then: "banked" };
}

export interface BookIn {
  want: number;
  /** The balance just read, or null when no new bankbook reading came. */
  read: number | null;
  purse: Purse | null;
  weight: Weight | null;
}

/**
 * After `bankbook`: the withdrawal, held to the balance read (the whole want with no reading) and to the weight the character
 * can move under (s630 carry-cap audit, owner "only stop at 100%"). `heavy` = the weight cut it short; `line` null = nothing
 * to take (straight to `withdrawn`, which finds the purse unchanged).
 */
export function bookWithdraw(i: BookIn): { heavy: boolean; line: ErrandLine | null } {
  const want = Math.min(i.want, i.read ?? i.want, MAX_DEPOSIT);
  const copper = withdrawFit(want, i.purse, i.weight);
  const heavy = copper < want;
  return { heavy, line: copper > 0 ? { note: "withdrawing", line: `withdraw ${copper}`, then: "withdrawn" } : null };
}

export interface WithdrawnIn {
  /** The copper carried on arrival (null = not recorded). */
  sent: number | null;
  copper: number;
  heavy: boolean;
  why: WithdrawWhy | undefined;
}

/** After `withdraw`: coins in the purse mean it took; else the bank is marked empty for the run (`empty`). */
export function withdrawnStep(i: WithdrawnIn): { note: string; empty: boolean } {
  if (i.sent !== null && i.copper > i.sent) {
    return { note: i.heavy ? "withdrew what it could carry, too heavy to move with more" : "withdrew", empty: false };
  }
  if (i.heavy) return { note: "too heavy to carry the coins it needs from the bank, carrying on", empty: true };
  const note = i.why === "train" ? "the bank can't cover the training fee, collecting"
    : i.why === "kit" ? "the bank can't cover the gear yet, collecting" : i.why === "light" ? "the bank can't cover a light" : "the bank can't cover the toll, carrying on";
  return { note, empty: true };
}

// ---- buy ---------------------------------------------------------------------------------------------------------------

export interface BuyArrivalIn {
  item: string;
  /** The buy keeps the carried weight within the Pickup Limit (`buyFits`). */
  fits: boolean;
  pickupLimit: number;
  kit: boolean;
  overLimit: string;
}

export type BuyArrival =
  /** A kit item over the limit with Over Limit = skip: marked done like a sold-out one. */
  | { kind: "skip"; note: string }
  | { kind: "stop"; why: string }
  | ({ kind: "buy" } & ErrandLine);

/**
 * In the shop for a buy trip. s630 carry-cap audit (owner s629: no automated get or buy passes the pickup cap): a bot's gear is
 * never worth stopping for, but a key item the route needs can't be skipped (a failed buy stops the run too).
 */
export function buyArrival(i: BuyArrivalIn): BuyArrival {
  if (!i.fits) {
    const why = `buying a ${i.item} would pass your ${i.pickupLimit}% carry limit`;
    if (i.kit && i.overLimit === "skip") return { kind: "skip", note: `${why}; carrying on` };
    return { kind: "stop", why: `Stopped: ${why}.` };
  }
  return { kind: "buy", note: `buying a ${i.item}`, line: `buy ${i.item}`, then: "buyLooked" };
}

// ---- kit ---------------------------------------------------------------------------------------------------------------

export interface KitStepIn {
  item: string;
  verb: string;
  copper: number;
  /** The item is carried. */
  carried: boolean;
  /** A shop trip for it was already tried this run. */
  tried: boolean;
  have: number;
  /** The loop has bank rooms and the bank isn't known to be empty. */
  bankable: boolean;
}

export type KitStep =
  /** Carried: use it (and mark it done). */
  | { kind: "use"; note: string; line: string }
  /** Tried already: mark it done, carry on. */
  | { kind: "done" }
  /** Short: fetch `copper` from the bank (`headToBank`, why "kit"). `kitPoor` is set to the price either way. */
  | { kind: "bank"; copper: number }
  | { kind: "save"; note: string }
  /** Plan a way to a shop selling it. */
  | { kind: "shop" };

/** The kit item to see to next: use it, skip it, fetch coins for it, save for it, or head to a shop. */
export function kitStep(i: KitStepIn): KitStep {
  if (i.carried) {
    const doing = i.verb === "read" ? "reading" : i.verb === "light" ? "lighting" : "putting on";
    return { kind: "use", note: `${doing} the ${i.item}`, line: `${i.verb} ${i.item}` };
  }
  if (i.tried) return { kind: "done" };
  if (i.copper > i.have) return i.bankable ? { kind: "bank", copper: i.copper - i.have } : { kind: "save", note: `saving for a ${i.item}` };
  return { kind: "shop" };
}

// ---- train -------------------------------------------------------------------------------------------------------------

/** At the trainer on the leader's own trip. (A member's trip is `TrainHost.arrive`.) */
export const TRAIN_LINE: ErrandLine = { note: "training", line: "train", then: "trained" };
