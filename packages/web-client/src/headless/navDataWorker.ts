import { parentPort, workerData } from "node:worker_threads";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { navDataFromDir } from "@lazarus/automation/headless/navDataFs";
import { navDataFromStore } from "./navDataStore.js";
import type { NavProgressStep } from "@lazarus/automation/nav/navData";
import { setOriginals } from "@lazarus/automation/model/originals";
import type { OriginalsCommandWords } from "@lazarus/protocol/messages";

/**
 * The engine's game-data worker (SYS-platform-beta/client-runtime-data), bundled into the engine as
 * `dist/nav-data-worker.mjs`. It builds the minimap layout and the travel catalogue from the operator's data folder once,
 * off the game loop (seconds: map layout + loops), and posts each file ready to serve: the JSON, its gzip and an ETag.
 * `room-hurts.json` is the bots' alone: the engine hands it to their runner and never serves it (clientGameData.ts GAME_DATA_FILES).
 * The web page fetches the others from the engine at start, so the page itself holds no game content and ships prebuilt.
 * No `rooms.json` posts `files: null`; the engine then answers 404 and the page shows an empty map, as before.
 * With `contentDb` (SYS-platform-beta/editor-json-readers-from-store) it reads the server's published world instead of the
 * folder, so a publish shows on the map; the engine passes it whenever the server runs from a content store.
 */
export interface GameDataFile {
  body: Uint8Array;
  gzip: Uint8Array;
  etag: string;
}
/**
 * `progress` (SYS-platform-beta/update-progress-not-clock): the build's progress, `done` of `total` over the whole build,
 * at most once a second; the engine's ready gate opens anyway only when it stops moving (platform/readyGate.ts).
 */
export type GameDataMessage =
  | { op: "built"; files: Record<string, GameDataFile> | null }
  | { op: "failed"; error: string }
  | { op: "progress"; step: NavProgressStep; done: number; total: number };

/** The fewest milliseconds between two `progress` posts. */
// cap: engineering progress post interval
export const PROGRESS_POST_MS = 1000;

/**
 * `originals` (SYS-platform-beta/nav-data-server-alignment-words): the client text set the server sends this world's players.
 * Installed before the build: the loop lines word an alignment door with its reputation words (automation nav/alignment.ts).
 */
const { dataDir, contentDb, originals } = workerData as {
  dataDir: string;
  contentDb?: string;
  originals?: { hash: string; text: Record<string, string>; commandWords: OriginalsCommandWords[] };
};
if (originals) setOriginals(originals.hash, originals.text, originals.commandWords);
const port = parentPort;
if (!port) throw new Error("nav-data-worker: not started as a worker");

const file = (json: unknown): GameDataFile => {
  const body = Buffer.from(JSON.stringify(json));
  return { body, gzip: gzipSync(body), etag: `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"` };
};
let msg: GameDataMessage;
try {
  let lastPost = -Infinity;
  const progress = (step: NavProgressStep, done: number, total: number) => {
    const now = performance.now();
    if (now - lastPost < PROGRESS_POST_MS) return;
    lastPost = now;
    port.postMessage({ op: "progress", step, done, total } satisfies GameDataMessage);
  };
  const data = contentDb ? navDataFromStore(contentDb, undefined, progress) : navDataFromDir(dataDir, undefined, progress);
  msg = { op: "built", files: data ? { "rooms-layout.json": file(data.layout), "nav.json": file(data.nav), "room-hurts.json": file(data.hurts) } : null };
} catch (err) {
  msg = { op: "failed", error: err instanceof Error ? err.message : String(err) };
}
port.postMessage(msg);
