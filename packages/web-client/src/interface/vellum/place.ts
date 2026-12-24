import type { Party, PartyMember } from "@lazarus/automation/model/party";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { Landmark } from "@lazarus/automation/model/stream/rooms-layout";
import { trailStops, type TrailStop } from "./mapLeaf.js";

/**
 * SYS-platform-beta/vellum-place-leaf: what the Place leaf's Last Rooms and Party cards draw, as plain data (the leaf only lays
 * it out). Last Rooms is the recent end of Your Trail (the Map leaf's list); the cards are the engine's `party` push, the rows
 * PARTY prints (percentages only, never absolute figures).
 */

/**
 * The keeper mark (V session 38 rule, approved owner s796 via main): the mark belongs to the place, never a person. The game
 * never says which name in Also Here keeps a shop (most shops have no keeper standing in them), so the mark shows once beside
 * the place name when the room's map mark (`roomMarkOf`) is one where the player is served: a shop, a bank or a trainer.
 * The rule also names an inn; the data marks none (art/plates.ts), so no inn shows it. A temple or the town square: no mark.
 */
export function keeperMark(mark: Landmark | null | undefined): mark is "shop" | "bank" | "trainer" {
  return mark === "shop" || mark === "bank" || mark === "trainer";
}

// cap: the mockup's road holds four stops across the leaf; the full list is the Map leaf's Your Trail
export const LAST_ROOMS = 4;

/** The last rooms entered, oldest first, the one you stand in last; none until a second room (one stop is no road). */
export function lastRooms(walked: readonly string[], graph: Pick<RoomGraph, "rooms"> | null | undefined): TrailStop[] {
  const stops = trailStops(walked, graph, LAST_ROOMS);
  return stops.length > 1 ? stops : [];
}

const RANK = ["Mid", "Front", "Back"] as const;

/** One card: a joined member's name, class, rank word and the PARTY percentages. */
export interface PartyCard {
  name: string;
  className: string;
  rank: (typeof RANK)[number];
  hits: number;
  /** Mana or kai, as PARTY prints it; null for a class with neither. */
  pool: { kind: "Mana" | "Kai"; pct: number } | null;
  poisoned: boolean;
  /** R (resting) or M (meditating), as PARTY prints it. */
  state: "R" | "M" | null;
}

const pct = (n: number | null): number => Math.max(0, Math.min(100, n ?? 0));

/** The cards, in PARTY's order: joined members only (an invitee has no figures yet; the Party leaf lists them). */
export function partyCards(party: Party | null): PartyCard[] {
  if (!party) return [];
  return party.members
    .filter((m: PartyMember) => !m.invited)
    .map((m) => ({
      name: m.name,
      className: m.className,
      rank: RANK[m.rank],
      hits: pct(m.hpPct),
      pool: m.mana ? { kind: m.mana.kind === "K" ? "Kai" : "Mana", pct: pct(m.mana.pct) } : null,
      poisoned: m.poisoned,
      state: m.state,
    }));
}

/** Two cards or fewer stand side by side in full; three to six fold to two lines each (the mockup's `many`). */
export const compactCards = (cards: readonly PartyCard[]): boolean => cards.length > 2;

/** One creature marker on the picture: a name the room printed, with how many times (`count`) it printed. */
export interface CreatureMark { name: string; count: number; fighting: boolean }

/**
 * vellum-place-leaf (greenlit mockup `tokens`): the creatures on the picture, repeats folded into one marker with a count
 * ("training golem ×2"), in the order the room printed them; `fighting` marks the group holding the creature the engine's
 * occupants say you fight.
 */
export function creatureMarks(monsters: readonly string[], fighting?: number): CreatureMark[] {
  const out: CreatureMark[] = [];
  monsters.forEach((name, i) => {
    const g = out.find((m) => m.name === name);
    if (g) { g.count++; g.fighting ||= fighting === i; }
    else out.push({ name, count: 1, fighting: fighting === i });
  });
  return out;
}

/** More than six markers fold to name slips down the picture's two sides, people left, creatures right (mockup `crowd`). */
// cap: source (the greenlit mockup's crowd rule, vellum.js tokens(): names.length > 6)
export const CROWD_AT = 6;
export const crowded = (people: number, creatures: number): boolean => people + creatures > CROWD_AT;
