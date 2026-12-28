/**
 * The item-pickup bookkeeping the travel runner (a loop's leader or solo player) and a party member's auto-combat share
 * (SYS-platform-beta/party-member-item-pickups): what the account's list wants, under the carry limit, the list's per-item
 * maximum counted from the last `i`, and what a `get` was refused (left in this room). Pure bookkeeping: the caller sends.
 */
import type { DueReason, ReasonWords } from "../automation/reasons.js";
import { NO_COINS, planLoot, type Keep, type LootPlan, type Purse, type Weight } from "./loot.js";
import type { Denomination } from "../model/currency.js";
import type { LootList } from "./travel.js";

export interface PickupView {
  room: string | null;
  ground: readonly string[];
  weight: Weight | null;
  purse: Purse | null;
  /** Carried counts by lower-case name, and the count of `i` listings seen (`GameState.inventorySeen`). */
  carried: ReadonlyMap<string, number>;
  carriedSeen: number;
  /** The not-here answers to `get` (`GameState.getNoMatch`). */
  getNoMatch?: number;
  /** The carry refusals seen (`GameState.carryRefused`). */
  carryRefused?: number;
  /**
   * The items this character's own `get`s took this session, by lower-case name (`GameState.sessionLoot`, from GET's own
   * line): what a round took when the next look is in another room (a following member dragged on before its floor showed).
   */
  taken?: Readonly<Record<string, number>>;
}

/** The pack when a `get` was refused for carrying: its weight and the count of things in it (from the last `i`). */
interface Load { weight: number | null; items: number }

const loadOf = (v: Pick<PickupView, "weight" | "carried">): Load => ({
  weight: v.weight?.carried ?? null,
  items: [...v.carried.values()].reduce((n, c) => n + c, 0),
});
/**
 * Room was freed since `was` (a bank or sell trip, a drop): the pack holds fewer things, or is lighter by at least the
 * item's own weight (`weight`, the catalogue's; a drunk potion doesn't make room for a sword).
 */
const roomFreed = (was: Load, now: Load, weight: number): boolean =>
  now.items < was.items || (was.weight !== null && now.weight !== null && was.weight - now.weight >= Math.max(1, weight));

/** The rooms whose refused pickups are remembered across visits (oldest dropped first). */
export const REFUSED_ROOMS_KEPT = 64;

/** A room's remembered refusals: the ground they were refused on, the listed items left, and whether the tries ran out. */
interface Refused { ground: string; skip: Set<string>; carry: Map<string, Load>; exhausted: boolean }

const groundKey = (ground: readonly string[]): string => [...ground].sort().join("\n");

/** Coins still on the floor after the last try (automation-silent-feature-sweep, lot (c)). */
export const COINS_LEFT: ReasonWords = { text: "couldn't pick up the coins" };

/**
 * automation-silent-feature-sweep (c): something was left for the carry limit, for the run line. One reason from the first thing
 * left until the pack is lighter than it was then, or the limit is raised.
 */
export class HeavyLoot {
  private at: { carried: number; limit: number } | null = null;

  /** `over`: what's here won't fit now (`LootPlan.overLimit`). */
  update(over: boolean, weight: Weight | null | undefined, limit: number): void {
    const carried = weight?.carried ?? 0;
    if (this.at && (carried < this.at.carried || limit > this.at.limit)) this.at = null;
    if (over) this.at ??= { carried, limit };
  }

  get wait(): DueReason | null {
    return this.at && { text: "too heavy to loot" };
  }
}

export class ItemPickups {
  private readonly heavy = new HeavyLoot();
  /** Refused pickups not told yet (`takeLeft`). */
  private left: ReasonWords[] = [];
  /** Listed items a `get` left on the floor in this room (no slot, the item limit): not tried again here. */
  private skip = new Set<string>();
  /**
   * SYS-platform-beta/automation-get-carry-refusal-retry: the skipped items a carry refusal answered, with the
   * pack then. Tried again once the pack is lighter or holds fewer things, even on the same ground; a refusal at the lighter
   * pack is kept at that pack, so each pile is retried at most once per trip that frees room.
   */
  private carry = new Map<string, Load>();
  /** Where the last pickups were planned: the room and its ground then (what a refusal is remembered against). */
  private here: { room: string | null; ground: readonly string[] } | null = null;
  /**
   * SYS-platform-beta/automation-get-spam-hour: refusals by room, kept across visits while that room's ground is unchanged,
   * so a loop or a following member walking back and forth doesn't send the same refused `get`s on every entry (s534: 3,681
   * `get` in one beta hour). A changed ground (a new kill's drop, someone took some) is a new pile: tried again.
   * Why the game refuses: mmud/docs/systems/client-navigation.md (automation-get-refusal-reason). Open: a carry refusal
   * retried once room is freed is `carry` below; the beta count after release
   * (SYS-platform-beta/automation-get-spam-live-check).
   */
  private refused = new Map<string, Refused>();
  /** Listed items picked up since the last `i` (`carriedSeen`), for the per-item limits. */
  private picked = new Map<string, number>();
  private pickedSeen = -1;
  /** The ground as it stood when the last pickups were sent, to see which didn't take. */
  private sent: { room: string | null; ground: readonly string[]; names: string[]; noMatch: number; carryRefused: number; taken?: Readonly<Record<string, number>> } | null = null;

  /**
   * A new room. What was refused in the room left is remembered with its ground (`exhausted`: the caller's tries ran out
   * there with pickups still planned). Returns true when `next` is a room whose same pile ran out of tries before: the
   * caller leaves it (its tries at the maximum). Listed items refused there stay skipped.
   */
  newRoom(next: Pick<PickupView, "room" | "ground">, exhausted: boolean): boolean {
    const here = this.here;
    if (here?.room != null && here.room !== next.room) {
      this.refused.delete(here.room);
      if (exhausted || this.skip.size > 0) {
        this.refused.set(here.room, { ground: groundKey(here.ground), skip: new Set(this.skip), carry: new Map(this.carry), exhausted });
        if (this.refused.size > REFUSED_ROOMS_KEPT) this.refused.delete(this.refused.keys().next().value!);
      }
    }
    this.here = { room: next.room, ground: next.ground };
    this.skip.clear();
    this.carry.clear();
    if (next.room == null) return false;
    const was = this.refused.get(next.room);
    if (!was) return false;
    if (was.ground !== groundKey(next.ground)) {
      this.refused.delete(next.room);
      return false;
    }
    for (const n of was.skip) this.skip.add(n);
    for (const [n, load] of was.carry) this.carry.set(n, load);
    return was.exhausted;
  }

  /** The last pickups were answered with the not-here line in this room: someone got there first, and the ground list is stale. */
  refusedByTaker(v: PickupView): boolean {
    return !!this.sent && this.sent.room === v.room && (v.getNoMatch ?? 0) > this.sent.noMatch;
  }

  /** The pack is too heavy for what was left, for the run line (automation-silent-feature-sweep, lot (c)). */
  heavyWait(v: Pick<PickupView, "weight">, limit: number): DueReason | null {
    this.heavy.update(false, v.weight, limit);
    return this.heavy.wait;
  }

  /** What the game wouldn't let the character pick up since the last call, for the run line; not what someone else took first. */
  takeLeft(): ReasonWords[] {
    return this.left.splice(0);
  }

  /** The caller moves on with its tries spent here: the last try's answer is read, and coins still on the floor are told once. */
  outOfTries(v: PickupView, limit: number, leave: ReadonlySet<Denomination> = NO_COINS): void {
    if (!this.sent) return;
    const here = this.sent.room === v.room && !this.refusedByTaker(v);
    this.noteRefused(v);
    if (here && planLoot(v.ground, new Set(), new Map(), v.weight, v.purse, limit, undefined, undefined, leave).commands.length > 0) this.left.push(COINS_LEFT);
  }

  /** Forget the pickups last sent (their answer is dealt with). */
  forget(): void {
    this.sent = null;
  }

  /**
   * After a round of pickups: a listed item whose stack shrank by less than the gets sent was refused; leave it in this room.
   * With a carry refusal among the answers it is left until the pack has room again (a refusal in the same round
   * for another cause, the item limit, can't be told apart: that pile costs one more `get` after the trip).
   */
  noteRefused(v: Pick<PickupView, "room" | "ground"> & Partial<Pick<PickupView, "weight" | "carried" | "carryRefused" | "taken" | "getNoMatch">>): void {
    if (this.here?.room === v.room) this.here = { room: v.room, ground: v.ground };
    const sent = this.sent;
    if (!sent) return;
    this.sent = null;
    if (sent.room !== v.room) {
      // Moved on before the floor showed again (a following member dragged by its leader): GET's own lines say what took,
      // for the per-item limits (SYS-platform-beta/party-member-item-pickups). Nothing is left behind as refused.
      if (!sent.taken || !v.taken) return;
      for (const name of new Set(sent.names)) {
        const tried = sent.names.filter((n) => n === name).length;
        const taken = Math.max(0, Math.min(tried, (v.taken[name] ?? 0) - (sent.taken[name] ?? 0)));
        if (taken > 0) this.picked.set(name, (this.picked.get(name) ?? 0) + taken);
      }
      return;
    }
    const count = (ground: readonly string[], name: string) =>
      ground.map((g) => g.match(/^(\d+)\s+(.+)$/) ?? [g, "1", g]).filter((m) => m[2].toLowerCase() === name).reduce((n, m) => n + parseInt(m[1], 10), 0);
    for (const name of new Set(sent.names)) {
      const tried = sent.names.filter((n) => n === name).length;
      const taken = Math.max(0, Math.min(tried, count(sent.ground, name) - count(v.ground, name)));
      this.picked.set(name, (this.picked.get(name) ?? 0) + taken);
      if (taken < tried) {
        this.skip.add(name);
        if ((v.getNoMatch ?? 0) <= sent.noMatch) this.left.push({ text: `couldn't pick up ${name}` });
        if ((v.carryRefused ?? 0) > sent.carryRefused) this.carry.set(name, loadOf({ weight: v.weight ?? null, carried: v.carried ?? new Map() }));
      }
    }
  }

  /**
   * The `get` lines for this room (coins, then listed items), under `limit` % and the list's maxima; `leave`: coin types left
   * on the floor; `keep`: room held free for items still to be fetched (`planLoot`).
   */
  plan(v: PickupView, loot: LootList, limit: number, leave: ReadonlySet<Denomination> = NO_COINS, keep: readonly Keep[] = []): LootPlan {
    this.here = { room: v.room, ground: v.ground };
    // A fresh `i` already counts what was picked up before it. (A pickup still unanswered when the player typed `i`
    // is counted by neither: the limit can be passed by that one; no-finding: client bookkeeping, not game behaviour.)
    if (v.carriedSeen !== this.pickedSeen) {
      this.picked.clear();
      this.pickedSeen = v.carriedSeen;
    }
    const now = loadOf(v);
    for (const [name, was] of this.carry) {
      if (!roomFreed(was, now, loot.weights.get(name) ?? 0)) continue;
      this.carry.delete(name);
      this.skip.delete(name);
    }
    const have = (name: string) => (v.carried.get(name) ?? 0) + (this.picked.get(name) ?? 0);
    const plan = planLoot(v.ground, loot.wanted, loot.weights, v.weight, v.purse, limit, this.skip, { limits: loot.limits ?? new Map(), have }, leave, keep);
    this.heavy.update(plan.overLimit, v.weight, limit);
    return plan;
  }

  /** Records the pickups about to be sent, so the next look at the ground shows which took. */
  record(v: PickupView, commands: readonly string[]): void {
    this.sent = { room: v.room, ground: v.ground, names: commands.filter((c) => c.startsWith("get ")).map((c) => c.slice(4).toLowerCase()), noMatch: v.getNoMatch ?? 0, carryRefused: v.carryRefused ?? 0, ...(v.taken ? { taken: v.taken } : {}) };
  }
}
