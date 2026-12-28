/** Travel runner: a key fetched from a floor or a monster's lair, and picked up on the way. */

import { READ_ROOM } from "../../automation/readPack.js";
import { READ_PACK } from "../../automation/readPack.js";
import { planRoute, isRoute, lapStepRefused, type RouteStep } from "../route.js";
import { routeDoorKeys } from "../routeKeys.js";
import { carryCap, groundEntry, type Keep } from "../loot.js";
import { isMonster, keyFetchPlan } from "../keyDetour.js";
import { KEY_HUNT_MS, KEY_RELOOK_MS } from "./limits.js";
import type { TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Keys {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "planner">,
  ) {}

  /**
   * nav-loop-requirement-steps (owner s571: the farming line for item 172, with its count of cultists killed): the kills made in a lair a key trip
   * fights in, for its progress note. Counted from this sitting's kill count (`TravelView.kills`) as each new kill's room
   * (`killRoom`) shows; kills made elsewhere move the mark on without counting.
   */
  countKeyKills(v: TravelView): void {
    const t = this.s.keyTrip;
    if (!t?.monster) return;
    // nav-lap-unreached-high-bands: a monster worth no experience (the obsidian statue) dies with no "You gain" line, so no kill is
    // counted: its leaving the room, however it left, owes the floor a look (`keyStep`).
    if (v.room === t.room) {
      if (v.monsters.some((m) => isMonster(m, t.monster!) || (!!t.by && isMonster(m, t.by)))) t.foe = true;
      else if (t.foe) {
        delete t.foe;
        t.fell = true;
      }
    } else delete t.foe; // it left the fight: the floor shows again as it walks back in
    if (v.kills === undefined) return;
    if (t.seen !== undefined && v.kills > t.seen && v.killRoom === t.room) t.killed = (t.killed ?? 0) + v.kills - t.seen;
    t.seen = v.kills;
  }

  /**
   * travel-key-detour B: in the lair, the monster that drops the key (fought as a loop fights); else undefined. For a summoned
   * dropper (nav-errand-summoned-droppers), the one whose death brings it, while the dropper isn't here.
   */
  keyHunt(v: TravelView): string | undefined {
    const t = this.s.keyTrip;
    if (!t?.monster || this.s.leg !== "key" || v.room !== t.room) return undefined;
    return v.monsters.find((m) => isMonster(m, t.monster!)) ?? (t.by ? v.monsters.find((m) => isMonster(m, t.by!)) : undefined);
  }

  /**
   * nav-lap-unreached-high-bands: one a fetch of this run asks for an item (`ask <name> <topic>`, `TravelState.keyAsked`), left alone
   * until the lap itself, unless it strikes: a loop fought the sleazy shopkeeper (8:486) and then asked an empty room; the Castle's
   * chain asks him twice (glowing key, then moldy key).
   */
  keyAsks(v: TravelView, m: string): boolean {
    if (this.s.leg === "loop" || this.s.keyAsked.size === 0) return false;
    return m.toLowerCase().split(" ").some((word) => this.s.keyAsked.has(`${v.room}|${word}`));
  }

  /**
   * nav-key-trip-carry-room: while a key trip is on, the pickups keep room under the carry limit for its key and the keys the
   * same fetch takes after it (`KeyFetch.more`: Black Fortress's cross, runed and skull keys), so the coins its fights drop
   * don't crowd a key out (owner s629: no automated get passes the limit, so the limit stays and the other pickups give way).
   * An item of unknown weight keeps nothing.
   */
  keyKeep(): Keep[] {
    return this.tripKeys()
      .map((item) => ({ item, weight: this.s.loot.weights.get(item) ?? 0 }))
      .filter((k) => k.weight > 0);
  }

  /** The key a trip is fetching and the ones it takes after it, those not carried yet; none with no trip on. */
  private tripKeys(): string[] {
    const trip = this.s.keyTrip;
    return trip ? [trip.item, ...(trip.later ?? [])].filter((item) => !this.carries(item)) : [];
  }

  private carries(item: string): boolean {
    return !!this.s.who().items?.some((i) => i.toLowerCase() === item);
  }

  /** The key leg's fetch is decided here (`keyStep`): at its room, or with the key in the pack on the way there. */
  keyDue(): boolean {
    const trip = this.s.keyTrip;
    return !!trip && this.s.leg === "key" && (this.s.index >= this.s.route.length || this.carries(trip.item));
  }

  /**
   * A lap that can't be walked for want of a key no shop sells (nav-gated-loop-lap-second-key: Huge Cave Whole Area's large iron
   * key door 1:1794 east, a werewolf's drop): the first such step's key fetched from the same sources as the way's
   * (`headToKey`, to the step's next room). Once carried, `keyStep` plans again: the lap from wherever the fetch ends (false =
   * no step wants one, or no source in reach).
   */
  headToKeyForLap(room: string, steps: readonly RouteStep[]): boolean {
    const who = this.s.who();
    const avoid = this.parts.ways.avoiding();
    const step = steps.find((s) => lapStepRefused(this.s.graph, s, who) && !isRoute(planRoute(this.s.graph, s.from, [s.to], who, avoid)));
    return !!step && this.headToKey(room, [step.to]);
  }

  /**
   * SYS-platform-beta/travel-key-detour (owner s642/s643): no route without a key no shop in reach sells. A floor this character
   * saw one on (A) wins; else a lair of a monster that drops one (B). False: no fetch opens a way. Each room is tried once
   * for each key a run (`keysTried`).
   */
  headToKey(room: string, goals: readonly string[]): boolean {
    const src = this.s.keySources();
    // nav-gated-loop-drop-steer (owner s763): under `seen`, a gated loop's approach also fights its gate key's droppers.
    const gate = this.s.target.kind === "loop" && src.mode === "seen" ? (this.s.target.gateOffers ?? []).filter((o) => {
      const r = o.monster ? this.s.rules.get(o.monster) : undefined;
      return r !== "avoid" && r !== "ignore" && r !== "leave";
    }) : [];
    const offers = [...src.offers, ...gate]
      .map((o) => ({ ...o, rooms: o.rooms.filter((r) => !this.s.keysTried.has(`${r}|${o.item}`)) }))
      .filter((o) => o.rooms.length > 0);
    const fetch = keyFetchPlan(this.s.graph, room, goals, this.s.who(), offers, this.parts.ways.avoiding());
    if (!fetch) return false;
    if (fetch.copper !== undefined) {
      // nav-key-fetch-leg-needs: the fetch leg's own way takes gear a shop sells (Darkbane's skiff room): bought first, as
      // `headToShop` buys; `bought` plans again, and the fetch goes on with it carried.
      if (this.s.keysBought.has(fetch.item)) return false;
      const shops = [...this.s.graph.rooms.values()].filter((n) => n.sells?.some((sl) => sl.item.toLowerCase() === fetch.item && sl.copper <= fetch.copper!)).map((n) => n.key);
      this.s.buyTrip = { goals: shops, item: fetch.item, copper: fetch.copper };
      this.s.leg = "buy";
      this.s.route = fetch.toKey.steps;
      this.s.index = 0;
      this.s.note = `heading to buy a ${fetch.item}`;
      return true;
    }
    const where = this.s.graph.rooms.get(fetch.room)?.name ?? fetch.room;
    const note = fetch.monster && fetch.phrase ? `heading to ${where} to type "${fetch.phrase}", then fight a ${fetch.monster} for the ${fetch.item}`
      : fetch.monster && fetch.by ? `heading to ${where} to fight a ${fetch.by}, then a ${fetch.monster}, for the ${fetch.item}`
      : fetch.monster ? `heading to ${where} to fight a ${fetch.monster} for the ${fetch.item}`
      : fetch.phrase ? `heading to ${where} to type "${fetch.phrase}" for the ${fetch.item}`
      : `heading to ${where}, where you saw the ${fetch.item}`;
    this.s.keyTrip = {
      goals, room: fetch.room, item: fetch.item, ...(fetch.more?.length ? { later: fetch.more.map((k) => k.item) } : {}), ...(fetch.monster ? { monster: fetch.monster } : {}), ...(fetch.by ? { by: fetch.by } : {}), ...(fetch.phrase ? { phrase: fetch.phrase } : {}),
      ...(fetch.noWayOut ? { noWayOut: true as const } : {}), note, ...(this.s.lastView?.kills !== undefined ? { seen: this.s.lastView.kills } : {}),
    };
    const [verb, asked] = fetch.phrase?.toLowerCase().split(" ") ?? [];
    if (verb === "ask" && asked) this.s.keyAsked.add(`${fetch.room}|${asked}`);
    this.s.leg = "key";
    this.s.route = fetch.toKey.steps;
    this.s.index = 0;
    this.s.note = note;
    return true;
  }

  /** The key leg's next step goes into the room of its fight, not yet recovered for (owner s653: up to the player's own until marks). */
  keyFightNext(v: TravelView): boolean {
    const t = this.s.keyTrip;
    const next = this.s.route[this.s.index];
    return !!t?.monster && !t.rested && this.s.leg === "key" && !!next && next.from === v.room && next.to === t.room;
  }

  /**
   * travel-key-detour, standing where the key is to be had. Carried (the `i` after the `get`, or after the phrase a room
   * script gives it for): on with the trip. A floor
   * without it, or a `get` the carry limit or the game refused: that room is tried, and the trip plans again (another
   * fetch, or the stop line). A lair: wait and fight there until the key drops, for `KEY_HUNT_MS` at most. True: this
   * decision is made; false: planned on, so the walk goes on now.
   */
  keyStep(v: TravelView): boolean {
    const trip = this.s.keyTrip!;
    const room = v.room!;
    if (this.carries(trip.item)) {
      this.s.keyTrip = null;
      this.s.note = `got the ${trip.item}`;
      return !this.parts.planner.plan(room);
    }
    if (trip.phrase && !trip.typed) {
      // A room script's item (travel-room-script-item-source): type the phrase once, then list the pack. The game puts the
      // item there (quests/script.ts giveitem), or on the floor when the pack can't take it; not carried after: tried here
      // (no-finding: a give the pack refused lies where a `get` is refused for the same reason, so no look for it).
      trip.typed = true;
      this.s.note = trip.monster ? `typing "${trip.phrase}" to bring a ${trip.monster}` : `typing "${trip.phrase}" for the ${trip.item}`;
      this.parts.lines.sendLine(trip.phrase);
      this.parts.lines.command(READ_PACK, v);
      return true;
    }
    const here = v.ground.some((g) => groundEntry(g).name.toLowerCase() === trip.item);
    if (here) {
      const free = v.weight && v.weight.max > 0 ? carryCap(v.weight.max, this.s.settings.pickupLimit) - v.weight.carried : Infinity;
      if ((this.s.loot.weights.get(trip.item) ?? 0) > free) {
        this.s.keyTrip = null;
        this.parts.lines.stop(`Stopped: picking up the ${trip.item} would pass your ${this.s.settings.pickupLimit}% carry limit.`);
        return true;
      }
    }
    if (trip.monster && !here) {
      trip.since ??= this.s.now();
      // The game names no item a kill drops (only coins, engine combat/combatEvents.ts `monsterKillLines`): look at the floor
      // once after each kill here, or the key lies unseen (s644 live: the trip went on typing `a mummy` at an empty room).
      // By the kill's room, not a count taken here: a trip that starts in the lair fights before its first keyStep (s644 live).
      const kills = v.kills ?? 0;
      // A look answered or by a too-dark line saw no floor: look again until one sees (s645 live: a mummy-type monster's
      // breath blinds; nav-lap-unreached-high-bands: monster 346 darkens the room, then drops the key item in it). So did a read
      // that told nothing (confused: automation-look-silent).
      const unseen = (v.blindLooks ?? 0) + (v.tooDark ?? 0) + (v.unreadRooms ?? 0);
      const look = this.s.keyLook;
      const relook = look?.room === room && unseen > look.unseen && this.s.now() - look.at >= KEY_RELOOK_MS;
      if ((trip.fell || relook || (kills > 0 && v.killRoom === room && kills !== this.s.keyLooked)) && !v.inCombat) {
        delete trip.fell;
        this.s.keyLooked = kills;
        this.s.keyLook = { room, at: this.s.now(), unseen };
        this.s.note = `looking for the ${trip.item}`;
        this.parts.lines.command(READ_ROOM, v);
        return true;
      }
      if (this.s.now() - trip.since >= KEY_HUNT_MS) {
        this.s.keyTrip = null;
        this.parts.lines.stop(`Stopped: no ${trip.monster} dropped the ${trip.item} in ${Math.round(KEY_HUNT_MS / 60_000)} minutes.`);
        return true;
      }
      const tally = trip.killed ? ` (${trip.killed} killed)` : "";
      this.s.note = v.monsters.length ? `fighting for the ${trip.item}${tally}` : `waiting for a ${trip.by ?? trip.monster} to fight for the ${trip.item}${tally}`;
      return true;
    }
    // Not on this floor (someone took it), or the `get` didn't take it: try elsewhere.
    this.s.keysTried.add(`${room}|${trip.item}`);
    this.s.keyTrip = null;
    return !this.parts.planner.plan(room);
  }

  /**
   * `SYS-platform-beta/travel-route-keys` (owner s607): a key on the floor here that a door ahead takes (`routeDoorKeys`),
   * not carried, and light enough to stay under the carry limit (`pickupLimit`; taken when the weight isn't known yet, as
   * loot is). One a room visit: a `get` the game refuses isn't sent again until the run comes back. The doors ahead are
   * the route's rest, or on a loop the whole lap.
   */
  routeKeyPickup(v: TravelView): string | null {
    if (v.room === null) return null;
    if (this.s.keyGotAt !== null && this.s.keyGotAt !== v.room) this.s.keyGotAt = null;
    if (this.s.keyGotAt === v.room || v.ground.length === 0) return null;
    const ahead = this.s.leg === "loop" && this.s.target.kind === "loop" ? this.s.target.steps : this.s.route.slice(this.s.index);
    const keys = routeDoorKeys(this.s.graph, ahead);
    // travel-key-detour: the key being fetched, and those the same fetch takes after it, wherever they lie. A monster that followed
    // the run out of its room dies, and drops its key, somewhere else.
    for (const item of this.tripKeys()) keys.add(item);
    if (keys.size === 0) return null;
    const carried = this.s.who().items;
    const room = v.weight && v.weight.max > 0 ? carryCap(v.weight.max, this.s.settings.pickupLimit) - v.weight.carried : Infinity;
    for (const entry of v.ground) {
      const name = groundEntry(entry).name;
      const lower = name.toLowerCase();
      if (!keys.has(lower) || carried?.some((i) => i.toLowerCase() === lower)) continue;
      if ((this.s.loot.weights.get(lower) ?? 0) > room) continue;
      this.s.keyGotAt = v.room;
      return name;
    }
    return null;
  }
}
