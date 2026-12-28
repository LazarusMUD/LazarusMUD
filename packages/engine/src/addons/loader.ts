/**
 * SYS-platform-beta/addon-host-core H2 (ADR-0042 rules 2, 6): the console host loads the add-ons that are on, once, at its
 * start, and routes requests under each one's mount to it. Nothing is loaded or unloaded in place: the Add-ons page's
 * changes take effect at the console's restart (host.ts).
 *
 * For each add-on `AddonHost.loadable()` names, in name order:
 *  - its mount must be free: not one core holds at run time (`taken`, e.g. the built-in editor's `/editor` while it is
 *    still in core) and not one an add-on loaded before it holds;
 *  - its entry file is imported and its named export `activate` (API `AddonActivate`) is called with its context;
 *  - a missing export, a throw or a rejected promise leaves it unloaded, named with the reason. The console carries on.
 * A request under a mount goes to the add-on's `handle`; when that answers undefined, a GET is served from its page files
 * (`page`), with `index.html` for the mount itself and for a path with no file extension (the page's own routes).
 * An add-on with no `kinds` the console loads (`tool`, `world`, `theme`) is skipped: a `module` loads in the engine (ADR-0041).
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AddonActivate, AddonContent, AddonContext, AddonGame, AddonManifest, AddonRequest, AddonResponse, AddonServer } from "@lazarus/addon-api";
import type { AddonHost, SkippedAddon } from "./host.js";
import { openAddonDb } from "./addonContent.js";
import { NO_GAME } from "./addonGame.js";
import { addonMail, addonSecret } from "./addonRequest.js";
import { ADDON_BODY_LIMIT, ADDON_BODY_MAX } from "./package.js";
import type { Mailer } from "../platform/mailer.js";
import { addonJobRunner, type AddonJobRunner, type JobClock } from "./jobs.js";

export interface LoadedAddon {
  name: string;
  version: string;
  dir: string;
  manifest: AddonManifest;
  server: AddonServer;
  /** Its jobs (jobs.ts), stopped before its `stop`. */
  jobs: AddonJobRunner;
}

export interface LoadReport {
  loaded: LoadedAddon[];
  /** Not loaded, with the reason (off add-ons are not listed). */
  skipped: SkippedAddon[];
}

export interface LoaderOptions {
  host: Pick<AddonHost, "loadable" | "dataDir" | "settingsOf">;
  hostApi: string;
  /** Mounts core holds at run time besides its reserved ones. */
  taken?: readonly string[];
  /** Import an entry file (tests pass their own). */
  importEntry?: (file: string) => Promise<Record<string, unknown>>;
  log?: (line: Record<string, unknown>) => void;
  /** The jobs' clock (tests). */
  jobClock?: JobClock;
  /** The content service every add-on gets as `ctx.content` (addonContent.ts); absent = this server has no world yet. */
  content?: AddonContent;
  /** addon-api 1.17.0 `ctx.mail`: the console's mailer, read on each use; absent = mail not set up. */
  mailer?: () => Mailer | undefined;
  /** addon-api 1.17.0 `ctx.secret`: the console's sign-in secret, which each add-on's secrets are made from. */
  consoleSecret?: string;
  /** addon-api 1.17.0 `ctx.publicOrigin`: the console's phone name as `https://host`; absent = none. */
  publicOrigin?: string;
  /** addon-api 2.14.0 `ctx.game`: the game options add-ons may read (addonGame.ts); absent = every read rejects. */
  game?: AddonGame;
  /** addon-api 2.17.0 `ctx.local`: a builder's own computer (admin/editorLocal.ts). */
  local?: boolean;
}

/** The kinds the console host loads (a `module` is the engine's, ADR-0041). */
const CONSOLE_KINDS = new Set(["tool", "world", "theme"]);

const defaultImport = (file: string) => import(pathToFileURL(file).href) as Promise<Record<string, unknown>>;

const why = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export async function loadAddons(opts: LoaderOptions): Promise<LoadReport> {
  const importEntry = opts.importEntry ?? defaultImport;
  const log = opts.log ?? ((line) => console.log(JSON.stringify(line)));
  const { load, skipped: unsound } = opts.host.loadable();
  const skipped = [...unsound];
  const loaded: LoadedAddon[] = [];
  const held = new Map<string, string>((opts.taken ?? []).map((m) => [m, "the server"]));
  for (const a of load) {
    const m = a.manifest;
    if (!m.kinds.some((k) => CONSOLE_KINDS.has(k))) {
      skipped.push({ name: a.name, installedAt: a.installedAt, reason: `${a.name} has nothing the console loads (a game module loads in the game server).` });
      continue;
    }
    if (m.mount && held.has(m.mount)) {
      skipped.push({ name: a.name, installedAt: a.installedAt, reason: `${a.name}'s address ${m.mount} is already used by ${held.get(m.mount)}.` });
      continue;
    }
    const jobs = addonJobRunner(a.name, { log, ...(opts.jobClock ? { clock: opts.jobClock } : {}) });
    try {
      const ctx: AddonContext = {
        name: a.name,
        version: a.version,
        hostApi: opts.hostApi,
        dataDir: opts.host.dataDir(a.name),
        dir: a.dir,
        log: (event, fields) => log({ event: "addon", addon: a.name, what: event, ...(fields ?? {}) }),
        settings: () => opts.host.settingsOf(a.name),
        jobs,
        ...(opts.content ? { content: opts.content } : {}),
        openDb: (file) => openAddonDb(opts.host.dataDir(a.name), m, file),
        mail: addonMail(a.name, opts.mailer, log),
        secret: (purpose) => {
          if (!opts.consoleSecret) throw new Error("this console has no sign-in secret to make one from");
          return addonSecret(opts.consoleSecret, a.name, purpose);
        },
        ...(opts.publicOrigin ? { publicOrigin: opts.publicOrigin } : {}),
        game: opts.game ?? NO_GAME,
        ...(opts.local ? { local: true } : {}),
      };
      const mod = await importEntry(path.join(a.dir, m.entry));
      const activate = mod.activate as AddonActivate | undefined;
      if (typeof activate !== "function") throw new Error(`its entry file ${m.entry} has no activate function`);
      const server = await activate(ctx);
      if (!server || typeof server !== "object") throw new Error("activate did not return its server");
      loaded.push({ name: a.name, version: a.version, dir: a.dir, manifest: m, server, jobs });
      if (m.mount) held.set(m.mount, a.name);
      log({ event: "addon_loaded", addon: a.name, version: a.version });
    } catch (e) {
      void jobs.stop(); // jobs it set before it failed never run
      skipped.push({ name: a.name, installedAt: a.installedAt, reason: `${a.name} ${a.version} did not start: ${why(e)}.` });
      log({ event: "addon_failed", addon: a.name, version: a.version, error: why(e) });
    }
  }
  for (const s of unsound) log({ event: "addon_skipped", addon: s.name, reason: s.reason });
  return { loaded, skipped };
}

/** The loaded add-on whose mount holds `pathname`, and the path under it (`/` for the mount itself). */
export function mountOf(loaded: readonly LoadedAddon[], pathname: string): { addon: LoadedAddon; rest: string } | undefined {
  for (const a of loaded) {
    const m = a.manifest.mount;
    if (!m) continue;
    if (pathname === m) return { addon: a, rest: "/" };
    if (pathname.startsWith(`${m}/`)) return { addon: a, rest: pathname.slice(m.length) };
  }
  return undefined;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/** One of the add-on's page files for `rest` (a GET), or undefined. Never a file outside its page folder. */
export function pageFile(addon: LoadedAddon, rest: string): AddonResponse | undefined {
  const page = addon.manifest.page;
  if (!page) return undefined;
  const root = path.resolve(addon.dir, page);
  let rel: string;
  try {
    rel = decodeURIComponent(rest).replace(/^\/+/, "");
  } catch {
    return undefined;
  }
  if (rel.includes("\0") || rel.split("/").some((p) => p === ".." || p === ".")) return undefined;
  const pick = (r: string): string | undefined => {
    const file = path.resolve(root, r || "index.html");
    if (file !== root && !file.startsWith(`${root}${path.sep}`)) return undefined;
    try {
      return fs.statSync(file).isFile() ? file : undefined;
    } catch {
      return undefined;
    }
  };
  const file = pick(rel) ?? (path.extname(rel) === "" ? pick("index.html") : undefined);
  if (!file) return undefined;
  return { status: 200, type: TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", body: fs.readFileSync(file) };
}

/** Answer a request under a loaded add-on's mount: its `handle`, then (GET) its page files; undefined = core's 404. A
 * throw in `handle` is a 500 with no detail to the page (the detail goes to the log). */
export async function serveAddon(addon: LoadedAddon, req: AddonRequest, log: (line: Record<string, unknown>) => void = (l) => console.log(JSON.stringify(l))): Promise<AddonResponse | undefined> {
  if (addon.server.handle) {
    try {
      const r = await addon.server.handle(req);
      if (r) return r;
    } catch (e) {
      log({ event: "addon_error", addon: addon.name, path: req.path, error: why(e) });
      return { status: 500, type: "application/json; charset=utf-8", body: JSON.stringify({ error: `${addon.name} failed on this request.` }) };
    }
  }
  if (req.method === "GET") return pageFile(addon, req.path);
  return undefined;
}

/** The largest body a write under the mount may send (`AddonServer.bodyMax`, capped); a throw or a bad answer = the default. */
export function addonBodyMax(addon: LoadedAddon, req: Omit<AddonRequest, "body">, log: (line: Record<string, unknown>) => void = (l) => console.log(JSON.stringify(l))): number {
  if (!addon.server.bodyMax) return ADDON_BODY_MAX;
  try {
    const n = addon.server.bodyMax(req);
    return Number.isInteger(n) && n > 0 ? Math.min(n, ADDON_BODY_LIMIT) : ADDON_BODY_MAX;
  } catch (e) {
    log({ event: "addon_error", addon: addon.name, path: req.path, error: why(e) });
    return ADDON_BODY_MAX;
  }
}

/** How long one add-on's `stop` may take at the console's shutdown before the console goes on without it. */
// cap: engineering add-on stop wait
export const ADDON_STOP_MS = 5_000;

/** Stop every loaded add-on (the console's shutdown), in reverse load order: its jobs first (no timer fires again, the run
 * under way is told through its signal and waited for), then its `stop`. One that throws or hangs past `timeoutMs` (jobs
 * and stop together) does not hold up the rest (logged). */
export async function stopAddons(
  loaded: readonly LoadedAddon[],
  o: { timeoutMs?: number; log?: (line: Record<string, unknown>) => void } = {},
): Promise<void> {
  const timeoutMs = o.timeoutMs ?? ADDON_STOP_MS;
  const log = o.log ?? ((line) => console.log(JSON.stringify(line)));
  for (const a of [...loaded].reverse()) {
    let timer: NodeJS.Timeout | undefined;
    try {
      const late = new Promise<"late">((res) => {
        timer = setTimeout(() => res("late"), timeoutMs);
      });
      const r = await Promise.race([a.jobs.stop().then(() => a.server.stop?.()).then(() => "done" as const), late]);
      if (r === "late") log({ event: "addon_stop_late", addon: a.name, ms: timeoutMs });
      else log({ event: "addon_stopped", addon: a.name });
    } catch (e) {
      log({ event: "addon_stop_failed", addon: a.name, error: why(e) });
    } finally {
      clearTimeout(timer);
    }
  }
}
