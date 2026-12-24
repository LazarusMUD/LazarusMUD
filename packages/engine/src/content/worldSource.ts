import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { RawContent } from "../data/loader.js";
import type { ContentKind } from "@lazarus/game-model";
import { ContentStore } from "./store.js";

/*
 * SYS-platform-beta/editor-json-readers-from-store: where a reader outside the game loop takes the world from. The server
 * runs on its published world in `content.db` (content/serverLoad.ts), so the page's map and travel data
 * (platform/clientGameData.ts and the game-data worker), the console's gear review and the admin CLI read that too, or
 * they would show the old world after a publish. With no store (a dev run with MMUD_CONTENT_SOURCE=json, a hand-built
 * data folder, tests) they read the JSON folder as before. One rule, here, so the readers never disagree.
 *
 * Node only (better-sqlite3). The web client's game-data worker imports `storeJsonFiles` through
 * `headless/navDataStore.ts`; the browser bundle never reaches this file.
 */

export type WorldSource = { kind: "store"; contentDb: string } | { kind: "json"; dataDir: string };

/**
 * The published world when `contentDb` exists (and MMUD_CONTENT_SOURCE is not `json`, loadServerContent's escape hatch),
 * else the JSON folder. A reader that runs beside the server passes the server's own content.db path.
 */
export function worldSource(o: { dataDir: string; contentDb?: string | null; env?: Record<string, string | undefined> }): WorldSource {
  const json = (o.env ?? process.env).MMUD_CONTENT_SOURCE === "json";
  return !json && o.contentDb && existsSync(o.contentDb) ? { kind: "store", contentDb: o.contentDb } : { kind: "json", dataDir: o.dataDir };
}

/** The store's raw content, read through a read-only connection (never written). */
export function readStoreRaw(contentDb: string): RawContent {
  const store = ContentStore.open(contentDb, { readonly: true });
  try {
    return store.rawContent();
  } finally {
    store.close();
  }
}

/** What the published world is: its content hash (revision when there is none). Two stores with one hash hold the same records. */
export function storeIdentity(contentDb: string): { revision: number; hash: string | null } {
  const store = ContentStore.open(contentDb, { readonly: true });
  try {
    return { revision: store.revision(), hash: store.contentHash() };
  } finally {
    store.close();
  }
}

/** How many rooms the published world has (the map build's heap cap follows it: platform/mapBuildHeap.ts). */
export function storeRoomCount(contentDb: string): number {
  const store = ContentStore.open(contentDb, { readonly: true });
  try {
    return store.count("rooms");
  } finally {
    store.close();
  }
}

/** The data folder's file name of each kind a JSON reader opens by name (config is WCCMMUD.ini, not a JSON file). */
const FILE_KIND: Record<string, Exclude<ContentKind, "config">> = Object.fromEntries(
  (["races", "classes", "monsters", "items", "rooms", "spells", "shops", "messages", "textblocks", "actions", "spawnmonsters",
    "helptopics", "maps", "abilitynames", "world"] as const).map((k) => [`${k}.json`, k]),
);

/** The kind a data-folder file name holds, or undefined for a file the store does not carry. */
export const kindOfFile = (name: string): Exclude<ContentKind, "config"> | undefined => FILE_KIND[name];

/**
 * The store seen as the JSON folder, for one build: `files.json("rooms.json")` gives what the file would parse to (read
 * from the store at each call, as a folder reader parses the file each time), null for an absent kind or a file the store
 * does not carry. Reads only the kinds asked for, so a build holds no more of the world than it did from the folder.
 * `close()` when the build is done.
 */
export function storeJsonFiles(contentDb: string): { json: (name: string) => unknown; close: () => void } {
  const store = ContentStore.open(contentDb, { readonly: true });
  const present = store.presentKinds();
  return {
    json: (name) => {
      const kind = kindOfFile(name);
      if (!kind || !present.has(kind)) return null;
      const rows = store.all(kind);
      if (kind === "world") return rows[0] ?? null;
      if (kind === "abilitynames") return rows.map((r) => r.value as string | null);
      return rows;
    },
    close: () => store.close(),
  };
}

/**
 * One kind's records from the world a source names, without reading the rest: the store's rows, or the folder's
 * `<kind>.json` (an absent or unreadable file gives none). For small readers (the admin CLI's class and race names).
 */
export function worldRecords(src: WorldSource, kind: "races" | "classes" | "items" | "monsters" | "spells" | "shops" | "maps"): Record<string, unknown>[] {
  if (src.kind === "store") {
    const store = ContentStore.open(src.contentDb, { readonly: true });
    try {
      return store.all(kind);
    } finally {
      store.close();
    }
  }
  try {
    return JSON.parse(readFileSync(resolve(src.dataDir, `${kind}.json`), "utf8")) as Record<string, unknown>[];
  } catch {
    return [];
  }
}
