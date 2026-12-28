import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { storedWorldClientSet } from "../originals/worldClientSet.js";
import { builtMapText, ClientGameData } from "../platform/clientGameData.js";
import { applyDraftToCopy, getDraft } from "./drafts.js";
import type { SandboxPool } from "./sandboxHost.js";
import { ContentStore } from "./store.js";

/*
 * SYS-platform-beta/editor-sandbox-play-map-data (mmud/docs/ideas/editor-experience.md §17.3 "Map files"): the play page's map,
 * Travel list and area pictures. The page has an opaque origin, so it sends no cookies: each running sandbox gets a data key,
 * written into the page's meta as `data` ("data/<key>/"), and core answers `<mount>/play/data/<key>/<file>` with CORS for that
 * origin. The files are the game's own map build (platform/clientGameData.ts) run on the sandbox's world: the base content.db
 * with the draft laid over a private copy (T4: the world's file is only read), written to a temp file for the build worker.
 * A sandbox restart reads the draft again, so its files are built again; a stopped sandbox's key answers 404.
 */

/** The files a data key answers: the game's map build and its area pictures. */
const DATA_FILE = /^(?:nav\.json|rooms-layout\.json|plates\/[^/]+)$/;
const KEY = /^lzd_[A-Za-z0-9_-]{43}$/;

export interface SandboxMapDataOptions {
  /** The game-data folder (its `plates/` is the first place area pictures are looked for); unset = the checkout's. */
  dataDir?: string;
  /** The map build worker bundle; default the engine's (clientGameData.ts DEFAULT_NAV_DATA_WORKER). */
  workerPath?: string;
}

interface Entry {
  key: string;
  sandbox: string;
  generation: number;
  /** The temp folder holding the draft's world file, removed with the entry. */
  dir: string | null;
  built: ClientGameData | { error: string } | null;
}

export class SandboxMapData {
  private readonly bySandbox = new Map<string, Entry>();
  private readonly byKey = new Map<string, Entry>();

  constructor(private readonly pool: SandboxPool, private readonly opts: SandboxMapDataOptions = {}) {}

  /** The data key of running sandbox `id` (made on first ask; its files start building now), or undefined when it is not running. */
  keyFor(id: string): string | undefined {
    this.sweep();
    const e = this.current(id);
    if (!e) return undefined;
    if (!e.built) setImmediate(() => this.prepare(e)); // the page loads while the map builds
    return e.key;
  }

  /**
   * The map text of running sandbox `id` (rooms-layout.json and nav.json, as the play page fetches them), for its bot playtest's
   * runner (SYS-platform-beta/editor-bot-playtest, as index.ts hands the live runner the page's text). Null when it is not
   * running or its map did not build.
   */
  async text(id: string): ReturnType<typeof builtMapText> {
    this.sweep();
    const e = this.current(id);
    if (!e) return null;
    const built = this.prepare(e);
    if ("error" in built) return null;
    return builtMapText(built);
  }

  /** Answers `<mount>/play/data/<rest>`; `headers` go on every answer (the play area's CSP and CORS). */
  async serve(req: IncomingMessage, res: ServerResponse, rest: string, headers: Record<string, string>): Promise<void> {
    this.sweep();
    const slash = rest.indexOf("/");
    const key = slash < 0 ? rest : rest.slice(0, slash);
    const file = slash < 0 ? "" : rest.slice(slash + 1);
    const known = KEY.test(key) ? this.byKey.get(key) : undefined;
    const e = known && DATA_FILE.test(file) ? this.current(known.sandbox) : undefined;
    if (!e || e.key !== key) {
      res.writeHead(404, { ...headers, "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end("Not Found");
      return;
    }
    const built = this.prepare(e);
    if ("error" in built) {
      // 500, not 503: the game's client retries a 503 for good (automation model/gameData.ts), and this one will not get better
      res.writeHead(500, { ...headers, "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end(`This draft's map could not be built: ${built.error}`);
      return;
    }
    await built.serve(req, res, { path: `/data/${file}`, headers: { ...headers, "Access-Control-Expose-Headers": "ETag" } });
  }

  /** Drops every entry (the console shutting down; tests). */
  dispose(): void {
    for (const e of [...this.bySandbox.values()]) this.drop(e);
  }

  /** The sandbox's entry for its current restart, the key kept across restarts; undefined when it is not running. */
  private current(id: string): Entry | undefined {
    const w = this.pool.world(id);
    if (!w) return undefined;
    const old = this.bySandbox.get(id);
    if (old && old.generation === w.generation) return old;
    if (old) this.drop(old);
    const e: Entry = { key: old?.key ?? `lzd_${randomBytes(32).toString("base64url")}`, sandbox: id, generation: w.generation, dir: null, built: null };
    this.bySandbox.set(id, e);
    this.byKey.set(e.key, e);
    return e;
  }

  /** The entry's map build, started once: the base world, or a temp file of base + draft. */
  private prepare(e: Entry): ClientGameData | { error: string } {
    if (e.built) return e.built;
    const w = this.pool.world(e.sandbox);
    if (!w || this.bySandbox.get(e.sandbox) !== e) return (e.built = { error: "the sandbox stopped" });
    let contentDb = w.contentDb;
    try {
      if (w.changeSet !== null) {
        const copy = ContentStore.memoryCopyOf(w.contentDb);
        try {
          if (!getDraft(copy, w.changeSet)) throw new Error(`there is no draft ${w.changeSet}`);
          applyDraftToCopy(copy, w.changeSet);
          e.dir = mkdtempSync(join(tmpdir(), "lazarus-sandbox-map-"));
          contentDb = join(e.dir, "content.db");
          writeFileSync(contentDb, copy.serialize());
        } finally {
          copy.close();
        }
      }
    } catch (err) {
      return (e.built = { error: err instanceof Error ? err.message : String(err) });
    }
    // nav-data-server-alignment-words: the sandbox world's own words and tables, read once.
    const set = storedWorldClientSet({ contentDb });
    const data = new ClientGameData({
      dataDir: this.opts.dataDir ?? e.dir ?? tmpdir(),
      contentDb,
      originals: () => set,
      ...(this.opts.workerPath ? { workerPath: this.opts.workerPath } : {}),
    });
    void data.start();
    return (e.built = data);
  }

  /** Entries whose sandbox stopped. */
  private sweep(): void {
    for (const e of [...this.bySandbox.values()]) if (!this.pool.world(e.sandbox)) this.drop(e);
  }

  private drop(e: Entry): void {
    if (this.bySandbox.get(e.sandbox) === e) this.bySandbox.delete(e.sandbox);
    if (this.byKey.get(e.key) === e) this.byKey.delete(e.key);
    if (e.built && !("error" in e.built)) e.built.stopRetrying();
    if (e.dir) rmSync(e.dir, { recursive: true, force: true });
  }
}
