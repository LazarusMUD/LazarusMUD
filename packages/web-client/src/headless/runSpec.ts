import type { Destination } from "@lazarus/automation/nav/destinations";
import { ONE_WAY_CHOICES, type OneWayChoice } from "@lazarus/automation/nav/routeJumps";
import { parseLimits, parseLoot, parseMonsters, parseSavedLoop, parseSettings, parseTrade } from "../nav/travelStore.js";
import type { PlannedPick, RunSpec } from "./HeadlessClient.js";

/**
 * The run a `start` hands the runner, read whole (`SYS-platform-beta/offline-run-spec-unchecked`, audit SP-20): the server
 * stores an Autopilot `go` after checking only `pick.kind`, so the worker reads every field before playing it. The pick must
 * be one the runner knows, in the shape it needs, or the run is refused (null); the rest is read as the tab reads its stored
 * settings (`travelStore.ts` parsers): a missing or malformed field takes its default, an unknown one is dropped.
 */
export function readRunSpec(raw: unknown): RunSpec | null {
  if (!isRecord(raw)) return null;
  const pick = readPick(raw.pick);
  if (!pick) return null;
  const loot = parseLoot(raw.loot);
  const trade = parseTrade(raw.lootTrade, loot);
  const oneWay = ONE_WAY_CHOICES.includes(raw.oneWay as OneWayChoice) ? (raw.oneWay as OneWayChoice) : undefined;
  return {
    pick,
    settings: parseSettings(isRecord(raw.settings) ? raw.settings : null),
    monsters: parseMonsters(raw.monsters),
    loot,
    lootLimits: parseLimits(raw.lootLimits, loot),
    ...(Object.keys(trade).length ? { lootTrade: trade } : {}),
    ...(oneWay ? { oneWay } : {}),
    ...(raw.deadlyOk === true ? { deadlyOk: true as const } : {}),
    ...(Number.isInteger(raw.lap) && (raw.lap as number) > 0 ? { lap: raw.lap as number } : {}),
    ...(isStrings(raw.skipRooms) && raw.skipRooms.length && raw.skipRooms.length <= SKIP_ROOMS_MAX && raw.skipRooms.every((r) => /^\d{1,6}:\d{1,6}$/.test(r)) ? { skipRooms: raw.skipRooms } : {}),
  };
}

/** The most rooms Skip the Boss may leave off one loop's lap. */
// cap: abuse a client-sent list; the catalogue's loops have fewer than 10 one-room bosses each
const SKIP_ROOMS_MAX = 32;

function readPick(raw: unknown): RunSpec["pick"] | null {
  if (!isRecord(raw)) return null;
  const side = raw.side === "open" ? { side: "open" as const } : {};
  switch (raw.kind) {
    case "destination":
      return typeof raw.id === "string" ? { kind: "destination", id: raw.id } : null;
    case "loop":
      return typeof raw.id === "string" ? { kind: "loop", id: raw.id, ...side } : null;
    case "saved-loop": {
      if (raw.entry !== undefined) {
        const entry = parseSavedLoop(raw.entry);
        return entry ? { kind: "saved-loop", entry, ...side } : null;
      }
      return typeof raw.id === "string" ? { kind: "saved-loop", id: raw.id, ...side } : null;
    }
    case "place": {
      const entry = readPlace(raw.entry);
      return entry ? { kind: "place", entry } : null;
    }
    case "planned":
      return readPlanned(raw);
    default:
      return null;
  }
}

/** A room tapped on the map, sent whole: the fields the route reads (`rooms` to go to, `avoid` to go round). */
function readPlace(raw: unknown): Destination | null {
  if (!isRecord(raw)) return null;
  const { id, name, area, kind, rooms, avoid, aka, min, max } = raw;
  if (typeof id !== "string" || typeof name !== "string" || typeof area !== "string" || typeof kind !== "string") return null;
  if (!isStrings(rooms) || rooms.length === 0) return null;
  if (avoid !== undefined && !isStrings(avoid)) return null;
  if (aka !== undefined && !isStrings(aka)) return null;
  if ((min !== undefined && typeof min !== "number") || (max !== undefined && typeof max !== "number")) return null;
  return raw as unknown as Destination;
}

function readPlanned(raw: Record<string, unknown>): PlannedPick | null {
  const { band, budget, pocket, maxHit, returnToPocket, bot } = raw;
  const num = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  if (band !== undefined && !(isRecord(band) && num(band.min) && num(band.max))) return null;
  if ((budget !== undefined && !num(budget)) || (maxHit !== undefined && !num(maxHit))) return null;
  return {
    kind: "planned",
    ...(band !== undefined ? { band: { min: (band as { min: number }).min, max: (band as { max: number }).max } } : {}),
    ...(budget !== undefined ? { budget: budget as number } : {}),
    ...(pocket === true ? { pocket: true } : {}),
    ...(maxHit !== undefined ? { maxHit: maxHit as number } : {}),
    ...(returnToPocket === true ? { returnToPocket: true } : {}),
    ...(bot === true ? { bot: true } : {}),
  };
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}

function isStrings(x: unknown): x is string[] {
  return Array.isArray(x) && x.every((s) => typeof s === "string");
}
