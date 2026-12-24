/**
 * The console's read-only World card (SYS-platform-beta/editor-world-card-console; design: docs/ideas/editor-hardcoded-ids-audit.md
 * section 6): the installed world's anchors (start, recall, evil recall, death drop, tournament start) with their room names,
 * and its map rule. Read from the world the server plays: its content.db when there is one (read-only), else the game-data
 * folder's `world.json` and `rooms.json`. The anchors resolve by the engine's own rule (`resolveWorld`), so a world without a
 * `world.json` shows what the engine uses for it; nothing here holds a room number of its own.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ContentStore } from "../content/store.js";
import { worldSource } from "../content/worldSource.js";
import { readWorldJson } from "../data/worldDataFile.js";
import { resolveWorld, type WorldData, type WorldJson } from "../data/worldData.js";
import type { RoomCoords } from "../types/common.js";

export type AnchorKey = "startRoom" | "recallRoom" | "evilRecallRoom" | "deathDropRoom" | "tournamentStartRoom";
export const ANCHOR_KEYS: readonly AnchorKey[] = ["startRoom", "recallRoom", "evilRecallRoom", "deathDropRoom", "tournamentStartRoom"];

export interface WorldCardAnchor {
  key: AnchorKey;
  /** null: the world sets none (only the death drop room can be none). */
  room: { map: number; room: number; name: string | null } | null;
  /** True when the world's own file sets it; false = the engine's default for a world that leaves it out. */
  own: boolean;
}
export interface WorldCard {
  configured: true;
  /** Where it was read: the published world (content.db) or the game-data folder. */
  source: "store" | "folder";
  /** False when the world carries no world file at all (every anchor is the engine's default). */
  hasFile: boolean;
  anchors: WorldCardAnchor[];
  maps: { maxMap: number; disabled: number[]; ownRule: boolean };
  /** The world file is wrong: the engine would refuse to boot it. Anchors are absent then. */
  error?: string;
}

interface Reader { world(): WorldJson | null; roomName(c: RoomCoords): string | null; close(): void }

function storeReader(contentDb: string): Reader {
  const store = ContentStore.open(contentDb, { readonly: true });
  return {
    world: () => (store.presentKinds().has("world") ? ((store.all("world")[0] as WorldJson | undefined) ?? null) : null),
    roomName: (c) => {
      const r = store.get("rooms", `${c.map}/${c.x}`);
      return r && typeof r.name === "string" ? r.name : null;
    },
    close: () => store.close(),
  };
}

function folderReader(dir: string): Reader {
  let names: Map<string, string> | undefined;
  return {
    world: () => readWorldJson(dir),
    roomName: (c) => {
      if (!names) {
        names = new Map();
        const file = resolve(dir, "rooms.json");
        if (existsSync(file)) {
          for (const r of JSON.parse(readFileSync(file, "utf8")) as { mapNumber: number; roomNumber: number; name: string }[]) names.set(`${r.mapNumber}/${r.roomNumber}`, r.name);
        }
      }
      return names.get(`${c.map}/${c.x}`) ?? null;
    },
    close: () => undefined,
  };
}

/** The card for the world a data folder and content.db name; `{ configured: false }` when neither holds a world. */
export function readWorldCard(dataDir: string, contentDb?: string): WorldCard | { configured: false } {
  const src = worldSource({ dataDir, contentDb });
  if (src.kind === "json" && !existsSync(resolve(dataDir, "rooms.json"))) return { configured: false };
  const reader = src.kind === "store" ? storeReader(src.contentDb) : folderReader(dataDir);
  const source = src.kind === "store" ? "store" : "folder";
  try {
    let raw: WorldJson | null;
    let world: WorldData;
    try {
      raw = reader.world();
      world = resolveWorld(raw);
    } catch (e) {
      return { configured: true, source, hasFile: true, anchors: [], maps: { maxMap: 0, disabled: [], ownRule: false }, error: (e as Error).message };
    }
    const anchors = ANCHOR_KEYS.map((key): WorldCardAnchor => {
      const c = world[key];
      return { key, own: raw?.[key] !== undefined, room: c ? { map: c.map, room: c.x, name: reader.roomName(c) } : null };
    });
    return {
      configured: true,
      source,
      hasFile: raw !== null,
      anchors,
      maps: { maxMap: world.maxMap, disabled: [...world.disabledMaps], ownRule: raw?.maxMap !== undefined || raw?.disabledMaps !== undefined },
    };
  } finally {
    reader.close();
  }
}
