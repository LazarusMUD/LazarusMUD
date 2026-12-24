import { mayBeEvil, surelyEvil, whoEvilBands } from "@lazarus/automation/nav/alignment";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { leadsParty } from "@lazarus/automation/model/party";
import { partyLists } from "@lazarus/automation/automation/deadlyReport";
import { type DeadlyMonsters, type LethalWho, type NavCatalog, type RoundDanger, dangerMark, roundDangers, whoMark } from "@lazarus/automation/nav/catalog";
import { addDanger, dangerMap } from "./danger.js";
import { type Route } from "@lazarus/automation/nav/route";
import { TravelRunner } from "@lazarus/automation/nav/travel";
import { gameNow } from "@lazarus/automation/model/gameClock";

/**
 * A trip's deadly rooms and boss rooms: who they are judged for, their words on the walk line, and the runner's
 * update when they change. Moved whole out of `useTravel.ts` (`SYS-platform-beta/hot-file-splits-second-tier`); no React.
 */

/**
 * The walk note's words for a room where a monster can kill the character in one round, or knock it out (`roundDangers`):
 * "Passing <room>, <these words>."; wording A (nav-route-lake-squid-lethal, owner pick via main).
 */
export const LETHAL_WHY = "where a monster can kill you in one round";
export const KNOCKOUT_WHY = "where a monster can knock you out in one round";
const DANGER_WHY: Readonly<Record<RoundDanger, string>> = { kill: LETHAL_WHY, knockout: KNOCKOUT_WHY };
/** The same while leading a party: every room alike, so the words never say for whom it is deadly (way-round-every-trip, owner s851). */
const PARTY_WHY: Readonly<Record<RoundDanger, string>> = { kill: "where a monster can kill one of you in one round", knockout: "where a monster can knock one of you out in one round" };

/** The character the Deadly Rooms are judged for, as it is now: its max HP, what lowers a monster's damage, the server's death HP, and whether its reputation word makes it a guard's target. */
export const lethalWho = (state: Pick<GameState, "maxHp" | "guard" | "serverOptions" | "playersOnline" | "characterName">): LethalWho =>
  ({
    maxHp: state.maxHp, ...state.guard, ...(state.serverOptions?.deathHp !== undefined ? { deathHp: state.serverOptions.deathHp } : {}),
    ...evilNow(state.playersOnline, state.characterName),
  });

/** What the who list's word says of the character's evil points (`LethalWho` evil, spared); read once per list (a runner asks on state changes, and the list can be long). */
const evilRead = new WeakMap<object, { name: string; is: Pick<LethalWho, "evil" | "spared"> }>();
function evilNow(online: GameState["playersOnline"], name: string): Pick<LethalWho, "evil" | "spared"> {
  let had = evilRead.get(online);
  if (had?.name !== name) {
    const bands = whoEvilBands(online, name);
    evilRead.set(online, (had = { name, is: { ...(mayBeEvil(bands) ? { evil: true as const } : {}), ...(surelyEvil(bands) ? { spared: true as const } : {}) } }));
  }
  return had!.is;
}

/** The rooms a loop's lap walks (none for a destination): never routed round. */
export function lapRooms(target: { kind: "destination" } | { kind: "loop"; steps: readonly { from: string; to: string }[] }): ReadonlySet<string> {
  return new Set(target.kind === "loop" ? target.steps.flatMap((s) => [s.from, s.to]) : []);
}

/**
 * The runner's danger for this character: the learned rooms (`nav/danger.ts`, nav-route-danger-review), then, given the spawn
 * table and the character (`lethalWho`), the rooms where a monster can kill it or knock it out in one round (`roundDangers`, ADR-0021's fourth reveal exception,
 * nav-route-lake-squid-lethal). Travel routes round the learned ones; the lethal ones go in `lethal` only: the walk
 * note names each one the route passes, and the runner goes round them when Go Around Deadly Rooms is on (`shutRooms`).
 */
export function learnedDanger(character: string, lethal?: { table: NavCatalog["spawnTable"] | undefined; party?: readonly DeadlyMonsters[]; leads?: boolean } & LethalWho) {
  const rooms = dangerMap(character);
  const lethalMap = new Map<string, string>();
  const words = lethal?.leads ? PARTY_WHY : DANGER_WHY;
  if (lethal?.table) for (const [room, danger] of roundDangers(lethal.table, lethal, lethal.party)) lethalMap.set(room, words[danger]);
  return { rooms, lethal: lethalMap, learn: (room: string, why: string) => addDanger(character, room, why, gameNow()) };
}

/** What the deadly rooms are judged by: this character and, while it leads a party, the lists its members sent. */
export const lethalFor = (state: GameState, table: NavCatalog["spawnTable"] | undefined) =>
  ({ table, ...lethalWho(state), party: partyLists(state), leads: leadsParty(state.party) });

/** The deadly rooms of a trip: those of `lethalFor`, the worst each room is for anyone in the party (way-round-every-trip). */
export const tripDangers = (state: GameState, table: NavCatalog["spawnTable"] | undefined): ReadonlyMap<string, RoundDanger> =>
  roundDangers(table ?? { monsters: [], sets: [], rooms: {} }, lethalWho(state), partyLists(state));

const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Tells a run's runner its deadly rooms when what they are judged by changed (`TravelRunner.redanger`), and does nothing in between. */
export class TripDangers {
  private seen: readonly unknown[] = [];
  /** What the rooms were last judged by: the values, since a push brings new objects that say the same. */
  private by: readonly unknown[] = [];
  /** What came of it (`dangerMark`): the rooms themselves are the runner's to hold. */
  private mark = "";

  /** A run starts: it was built with the rooms as they are now. */
  begin(state: GameState, table: NavCatalog["spawnTable"] | undefined): void {
    this.seen = this.by = [];
    this.mark = "";
    this.moved(state, table);
  }

  /** The rooms and their words when they changed since the last look, else null. */
  next(state: GameState, table: NavCatalog["spawnTable"] | undefined): ReadonlyMap<string, string> | null {
    if (!this.moved(state, table)) return null;
    const words = leadsParty(state.party) ? PARTY_WHY : DANGER_WHY;
    return new Map([...tripDangers(state, table)].map(([room, danger]) => [room, words[danger]] as const));
  }

  /** Whether the rooms, or their words, are others than at the last look. Each test is dearer than the one before it. */
  private moved(state: GameState, table: NavCatalog["spawnTable"] | undefined): boolean {
    const seen = [table, state.maxHp, state.guard, state.serverOptions, state.playersOnline, state.characterName, state.party, state.partyDeadly];
    if (same(seen, this.seen)) return false;
    this.seen = seen;
    const who = lethalWho(state), party = partyLists(state), leads = leadsParty(state.party);
    const by = [table, whoMark(who), leads, ...party];
    if (same(by, this.by)) return false;
    this.by = by;
    const mark = `${leads ? "party" : "own"} ${table ? dangerMark(table, who, party) : ""}`;
    if (mark === this.mark) return false;
    this.mark = mark;
    return true;
  }
}

/** A boss's room on the walk line when there is no way round it ("No way around Throne Room, a boss's room."). */
export const BOSS_WHY = "a boss's room";

/**
 * A run's danger rooms with the rooms Skip the Boss left off its lap (`nav/skipBoss.ts`; skip-boss-own-room): the walk to the loop
 * and the trips off it go round them when another way exists. A room the lap still walks (`lap`) is never one.
 */
export function withBossRooms<D extends { rooms: ReadonlyMap<string, string> }>(danger: D, skipRooms: readonly string[] | undefined, lap: ReadonlySet<string>): D {
  const add = (skipRooms ?? []).filter((r) => !lap.has(r) && !danger.rooms.has(r));
  return add.length ? { ...danger, rooms: new Map([...danger.rooms, ...add.map((r) => [r, BOSS_WHY] as const)]) } : danger;
}

/** What a plan can ask of the player or fetch on the way: a way round a boss's room is taken only when it adds none of these. */
const ASKS = ["buy", "fetch", "oneWay", "jump", "cast", "dark"] as const;

/**
 * A loop's plan that misses the boss rooms left off its lap (`rooms`) on the way there, when one exists and asks for nothing more than
 * the plain way; else the plain way (skip-boss-own-room). The runner does the same (`withBossRooms`). `plan`: plans with rooms shut.
 */
export function missBossRooms<P extends { route: Route }>(plan: (shut: ReadonlySet<string> | null) => P | string, shut: ReadonlySet<string> | null, rooms: readonly string[]): P | string {
  const plain = plan(shut);
  if (typeof plain === "string" || !plain.route.steps.some((s) => rooms.includes(s.to))) return plain;
  const round = plan(new Set([...(shut ?? []), ...rooms]));
  return typeof round === "string" || ASKS.some((k) => k in round && !(k in plain)) ? plain : round;
}
