// Moved from TravelOverlay.tsx (SYS-platform-beta/travel-overlay-split, audit CA-6): the pure text helpers: the confirmation's lines for keys, gear and light, and the warnings' words.
import { type DeadlyRooms, type Travel, type TravelPlan } from "../../nav/useTravel.js";
import { fallHp } from "@lazarus/automation/nav/route";
import { cap } from "./TravelConfirm.js";
import { LethalBanner } from "./TravelBanners.js";

/** "an ogre", "an iron key", "a mummy" (the s652 live check read "fights a ogre"). */
const aOr = (noun: string) => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;

/** One gear item with its article (`aOr`), or two joined by "and" (nav-two-gear-buy-first: the Buy Both First choice). */
export const gearNames = (g: { item: string; then?: string }) => (g.then ? `${aOr(g.item)} and ${aOr(g.then)}` : aOr(g.item));

/** The confirmation's line for a key item bought on the way: its dearest price, rounded up to gold (key-item-auto-buy). */
export function buyText(buy: { item: string; copper: number; then?: string }): string {
  return `buys ${gearNames(buy)} on the way (up to ${Math.ceil(buy.copper / 100)} gold)`;
}

/**
 * The confirmation's line for a door's key fetched on the way (travel-key-detour): a floor seen (A), a lair (B, or the room
 * where the monster whose death brings the dropper spawns), or a phrase a room's script gives it for (S, travel-room-script-item-source);
 * or gear a fetch leg's way takes, bought on the way.
 */
export function fetchText(f: { item: string; room: string; monster?: string; by?: string; phrase?: string; copper?: number }, when = "on the way"): string {
  // nav-key-fetch-leg-needs: gear a fetch leg's own way takes, bought there (the log raft for Darkbane's skiff room).
  if (f.copper !== undefined) return buyText({ item: f.item, copper: f.copper });
  // nav-errand-summoned-droppers: the one whose death brings the dropper, fought first.
  // nav-gated-loop-level-way: a room script brings the dropper when its phrase is typed there.
  if (f.monster && f.phrase) return `types "${f.phrase}" in ${f.room}, then fights ${aOr(f.monster)} there for the ${f.item} ${when}`;
  if (f.monster && f.by) return `fights ${aOr(f.by)}, then ${aOr(f.monster)}, in ${f.room} for the ${f.item} ${when}`;
  if (f.monster) return `fights ${aOr(f.monster)} in ${f.room} for the ${f.item} ${when}`;
  if (f.phrase) return `types "${f.phrase}" in ${f.room} for the ${f.item} ${when}`;
  return `picks up the ${f.item} you saw in ${f.room} ${when}`;
}

/** The confirm sheet's line for a key the lap needs, fetched before the lap (nav-gated-loop-lap-second-key). */
export function lapFetchText(f: Parameters<typeof fetchText>[0]): string {
  return fetchText(f, "before the lap");
}

/** The confirm sheet's line for a lap's key item (key-item-auto-buy-loops). */
export function lapBuyText(buy: { item: string; copper: number }): string {
  return `buys ${aOr(buy.item)} before a lap that needs one (up to ${Math.ceil(buy.copper / 100)} gold each)`;
}

/** The confirm sheet's line for a lap's gear no shop near the lap sells, bought before setting out (nav-lap-gear-before-one-way). */
export function lapGearText(gear: { item: string; copper: number }): string {
  return `buys ${aOr(gear.item)} before setting out, for the lap (up to ${Math.ceil(gear.copper / 100)} gold)`;
}

/** The one-way banner's words (`SYS-platform-beta/nav-drift-fall-as-move`; owner s584 look B, s585 lethal copy, s587 certain copy). */
export function oneWayText(ow: NonNullable<TravelPlan["oneWay"]>, maxHp: number): { fall: string; back: string } {
  const where = ow.rooms.join(" and ");
  const fall = ow.certain
    ? `Drops through ${where}. The fall will kill you: at least ${ow.least} HP.`
    : ow.lethal
    ? `Drops through ${where}. The fall can kill you: up to ${ow.hurt} HP. Rests to full HP first.`
    : ow.hurt > 0
    ? `Drops through ${where}. The fall takes up to ${ow.hurt} HP. Rests first to survive it.`
    : `Drops through ${where}.`;
  // A fall that hurts nothing, or a way back no item opens, drops its clause (travel-oneway-zero-hurt-copy: "up to 0 HP", "needs .").
  const needs = ow.needs ? `To come back up: ${ow.needs}.` : "";
  const sold = ow.seller ? ` ${ow.seller.name} sells ${ow.seller.item} near where you land.` : "";
  const poor = ow.gear?.short ? ` Costs ${Math.ceil(ow.gear.copper / 100)} gold: more than you carry.` : "";
  return { fall, back: `${needs}${sold}${poor}`.trim() };
}

/** An item name in lower case -> its title-cased form, for a button label. */
export function titleCase(s: string): string {
  return s.split(" ").map((w, i) => (i > 0 && /^(and|or|of|the|a)$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
}

/** The plan a one-way choice starts: "gear" runs the shop route with its buy, "drop" the plan as planned. */
export function oneWayStart(p: TravelPlan, c: "drop" | "gear"): TravelPlan {
  const ow = p.oneWay;
  if (c !== "gear" || !ow?.gear) return p;
  const { oneWay: _ow, ...rest } = p;
  return { ...rest, route: ow.gear.route, buy: { item: ow.gear.item, copper: ow.gear.copper, ...(ow.gear.then ? { then: ow.gear.then } : {}) } } as TravelPlan;
}

/**
 * The jump warning's words (`SYS-platform-beta/nav-sweep-unknown-ability-check`, owner s637 "ask each time", a loop's once for every lap, owner s638): the odds at this
 * character's stat, where a miss lands and what its fall takes. Go Anyway runs the trip with the "jump" choice.
 */
export function jumpText(j: NonNullable<TravelPlan["jump"]>, loop = false): { odds: string; miss: string } {
  const odds = `Jumps from ${j.rooms.join(" and ")}. Your chance: ${j.pct}% with ${j.value} ${j.stat}.`;
  const where = `A miss drops you in ${j.lands.join(" or ")}`;
  const miss = j.hurt > 0
    ? `${where} and takes ${fallHp(j.hurt, j.least)}. Travel rests first to survive it, and finds a new way after a miss.`
    : `${where}, and Travel finds a new way.`;
  // One Go Anyway covers every lap of a loop (nav-jump-loop-laps-ask, owner s638); a lap with 3 misses still stops the run.
  return { odds, miss: loop ? `${miss} Go Anyway covers every lap. 3 misses in a lap stop the run.` : miss };
}

/**
 * The Spell on You warning's words (SYS-platform-beta/nav-gated-loop-altar-exit-cast, owner s768 "ask once", as the jump): the
 * only way types a phrase whose spell lands on the typist (the Altar of Blood's `touch altar`, black gem). Travel holds while you
 * can't see or act, then goes on. Go Anyway runs the trip with the "cast" choice.
 */
export function castText(c: NonNullable<TravelPlan["cast"]>): { way: string; does: string } {
  const spells = c.spells.join(" and ");
  return {
    way: `Must type ${c.phrases.map((x) => `"${x}"`).join(" and ")} in ${c.rooms.join(" and ")}, which casts ${spells} on you.`,
    does: `${c.does.length ? `It ${c.does.join(" and ")} for a while. ` : ""}Travel waits it out.`,
  };
}

/** Room names as words: "A", "A or B", "A, B or C", "A, B, C or 2 more". */
export function roomList(rooms: readonly string[]): string {
  // cap: screen four names read as one line; past that, three and a count keep the banner short
  const shown = rooms.length > 4 ? rooms.slice(0, 3) : rooms;
  const rest = rooms.length - shown.length;
  const parts = rest > 0 ? [...shown, `${rest} more`] : [...shown];
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} or ${parts.at(-1)}`;
}

export type LethalOffer = "all" | "way" | "lap" | "goal" | "none";

/** Which of the deadly rooms' closing sentences a plan takes (`LethalBanner`). */
export function lethalOffer(p: TravelPlan): LethalOffer | undefined {
  if (p.noSafeWay) return p.wayRound?.on ? "goal" : "none";
  return p.wayRound && (p.wayRound.on ? "lap" : p.wayRound.lap ? "way" : "all");
}

/** The deadly rooms' warning, a sentence or two a line: the confirmation's banner and the large map's pick bar. */
export function lethalLines(rooms: DeadlyRooms, offered?: LethalOffer): string[] {
  const it = rooms.kill.length + rooms.knockout.length === 1 ? "it" : "them";
  const whom = rooms.party ? "one of you" : "you";
  const closing = {
    all: `To avoid ${it}, tick Go Around Deadly Rooms.`,
    way: "Go Around Deadly Rooms avoids only those on the way, not on the loop.",
    lap: `The loop itself walks through ${it}.`,
    goal: `Every way there goes through ${it}.`,
    none: "Every way there goes through deadly rooms.",
  };
  return [
    ...(rooms.kill.length ? [`A monster in ${roomList(rooms.kill)} can kill ${whom} in one round.`] : []),
    ...(rooms.knockout.length ? [`A monster in ${roomList(rooms.knockout)} can knock ${whom} out in one round.`] : []),
    offered ? closing[offered] : `Travel walks through ${it}.`,
  ];
}

/** The settings the No Way Out warning reads: Leave the Fight, Rest Below and Recover Below (0 = off). */
export interface NoWayOutMarks { runBelow: number; restBelow: number; manaBelow?: number }

/**
 * The No Way Out warning's words (SYS-platform-beta/travel-guard-fight-no-retreat, owner s653 "keep fighting with a clear
 * note"): a key fight in a room whose only way out is the locked door. Line two says what Travel does first, by the player's
 * own marks (travel-key-fight-rest-to-until): HP up to Rest Until when Rest Below is on, mana up to Recover Until when
 * Recover Below is on, nothing when both are off. The trip never leaves that fight at the Leave the Fight HP mark (`runBelow`;
 * no line when it is off).
 */
export function noWayOutText(f: { item: string; room: string; monster?: string }, s: NoWayOutMarks): string[] {
  const monster = f.monster ?? "monster";
  const fight = `fights ${aOr(monster)} there for the ${f.item}.`;
  const mana = (s.manaBelow ?? 0) > 0;
  const rest = s.restBelow > 0
    ? mana
      ? `Rests to Rest Until and Recover Until, then ${fight}`
      : `Rests to Rest Until, then ${fight}`
    : mana
      ? `Rest Below is off: recovers only mana, then ${fight}`
      : `No rest first (Rest Below is off): ${fight}`;
  return [
    `${f.room}'s only exit is its locked door.`,
    rest,
    ...(s.runBelow > 0 ? [`Leave the Fight (${s.runBelow}% HP) can't get you out.`] : []),
  ];
}

/** A light's price for the confirmation: "free" (the starter shops' torch), else whole gold, rounded up. */
export function lightPrice(copper: number): string {
  return copper === 0 ? "free" : `${Math.ceil(copper / 100)} gold`;
}

/** The light banner's words (`SYS-platform-beta/nav-light-buy-on-way`, owner s596: offered as the rope is). */
export function darkText(d: NonNullable<TravelPlan["dark"]>): { why: string; buy: string } {
  const why = `${d.only ? "The only way" : "The shortest way"} needs a search in the dark.`;
  const buy = d.short
    ? `${d.shop} sells a ${d.item} for ${lightPrice(d.copper)}, more than you carry.`
    : `${d.shop} sells a ${d.item} (${lightPrice(d.copper)}). Travel can buy and light it.`;
  return { why, buy };
}

/** The plan "Buy a Light First" starts: the way through the shop. The run buys it (`Traveller.buyLight`). */
export function darkStart(p: TravelPlan): TravelPlan {
  const d = p.dark;
  if (!d) return p;
  const { dark: _d, ...rest } = p;
  return { ...rest, route: d.route } as TravelPlan;
}
