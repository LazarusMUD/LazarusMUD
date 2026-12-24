import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkWorldAnchors, resolveWorld, WorldDataError, type WorldData, type WorldJson } from "./worldData.js";

/*
 * The Node half of data/worldData.ts: it reads the file. Kept apart so the pure half stays importable from the browser bundle
 * (the web client reaches worldData.ts through quests/script.ts).
 */

/** Reads `world.json` from a game-data folder; absent = null (the vanilla anchors). */
export function readWorldJson(dir: string): WorldJson | null {
  const file = resolve(dir, "world.json");
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as WorldJson;
  } catch (e) {
    throw new WorldDataError(`world.json is not valid JSON: ${(e as Error).message}`);
  }
}

/** Resolves a world.json record (null = vanilla) and checks its anchor rooms exist. */
export function worldFromJson(raw: WorldJson | null, rooms: ReadonlyMap<string, unknown>): WorldData {
  const world = resolveWorld(raw);
  checkWorldAnchors(world, rooms);
  return world;
}

/** Reads `world.json` from a game-data folder (absent = the vanilla anchors) and checks the rooms. */
export function loadWorldData(dir: string, rooms: ReadonlyMap<string, unknown>): WorldData {
  return worldFromJson(readWorldJson(dir), rooms);
}
