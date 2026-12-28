/**
 * The operator's admin console (SYS-platform-beta/admin-console; design: mmud/docs/ideas/admin-gui-and-live-events.md §3).
 * A small HTTP server bound to 127.0.0.1 on the host. It never opens the player DB: every verb goes through the admin
 * CLI of the running build (`runner.cli`, normally `docker exec <engine> node dist/admin/cli.js ... --json`), so the
 * console always speaks the live schema. Container control (stop / start / logs) is plain `docker` on the host.
 *
 * Access: the URL with the token (printed at start; the "LazarusMUD Admin" app opens it) sets an HttpOnly SameSite=Strict
 * cookie that lasts 30 days. Its secret is kept beside the token, so a console restart doesn't sign the owner out. Every request must
 * carry a loopback Host header (DNS rebinding); every POST also needs a same-origin Origin and the
 * `X-Requested-With: lazarusmud-console` header, which a cross-site page cannot send without a preflight this server never
 * answers. On a VPS it stays on loopback: reach it through `ssh -L`, or from a phone through the Cloudflare Access route (accessJwt.ts).
 */
import { NOTICE_BODY_MAX } from "./emailPack.js";
import { consoleClientAddress } from "../admin/consoleClient.js";
import { createDoorLimiter, EDITOR_PAGE } from "./builderDoor.js";
import { createMountGate, hostOk, loopbackPort, parseCookies, readBody, sameSecret, SECURITY_HEADERS, send, sendJson } from "./mountGate.js";
import type { Duplex } from "node:stream";
import type { GearLook } from "@lazarus/protocol/gearLook";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { countDays, dayFormatter, fileLines, linesOf, parseWindow, parseZone, windowLines, type LogWindow } from "./logRange.js";
import { modeView, planModeSwitch, setRestartOwed, writeModePlan, type GameModeName } from "./gameMode.js";
import { SETTINGS_GROUPS, readSettings, saveSettings, scrubSecrets, settingLabels, unusedKeys, valuesWithChanges, type ApplyTarget, type SettingsGroupId } from "./consoleSettings.js";
import { join } from "node:path";
import { actionOrigin, originFromUserAgent } from "./actionOrigin.js";
import { createConsoleLive, type ConsoleLive } from "./consoleLive.js";
import { hostZone } from "./consoleZone.js";
import { RESTORE_NAME, RESTORE_WORLDS, ROLLBACK_MODES, WORLD_ID_ARG, type CliResult, type ConsoleOptions, type ZoneView, type RestoreWorld, type RollbackMode, type ConsoleSettings } from "./adminConsoleHost.js";
import { isDropLine, trimFrom, tailLines, NO_FILE, DROP_LINES_MAX, NO_HOST_LOGS, type LogSource } from "./adminConsoleLogs.js";
import { cliChangesState, LIVE_EVERY_MS, backupKeyInput, cliAllowed, BANNER_UPLOAD_MAX, STDIN_VERBS, BACKUP_KEY_MAX } from "./adminConsoleVerbs.js";
export { RESTORE_NAME, RESTORE_WORLDS, ROLLBACK_MODES, type CliResult, type ServiceState, type ContainerStatus, type ConsoleAssets, type WatchdogSummary, type ConsoleRunner, type EditorResponse, type AddonMountRequest, type ConsoleMount, type ConsoleMounts, type ConsoleAddonsHook, type ConsoleAddonsSwitch, type ConsoleOptions, type ZoneView, type RestoreWorld, type ConsoleRestores, type ConsoleWorlds, type RollbackMode, type ConsoleUpdates, type ConsoleSettings } from "./adminConsoleHost.js";
export { LOG_SOURCES, isDropLine, trimFrom, tailLines, type LogSource } from "./adminConsoleLogs.js";
export { ALLOWED, cliChangesState, LIVE_EVERY_MS, backupKeyInput, cliAllowed, NOTICE_BODY_MAX } from "./adminConsoleVerbs.js";

/** The secret of an `Authorization: Bearer <secret>` header; undefined = no such header. */
export function bearerOf(h: string | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(h ?? "");
  return m ? m[1] : undefined;
}
/** The largest Add-ons POST body (a base64 package; addons/consoleAddons.ts ADDON_UPLOAD_MAX) and an add-on's write body. */
// cap: input add-on upload size
export const ADDONS_UPLOAD_MAX = 48 * 1024 * 1024;
const ADDON_UPLOAD_ROUTES = new Set(["/api/addons/inspect", "/api/addons/install"]);

/**
 * The restart a mode needs, with its outcome on record (SYS-platform-beta/console-mode-switch-failed-restart-recovery): owed
 * from before it starts until it succeeds, whatever stopped it (a failed step, a throw, the console going away mid-run).
 */
async function restartForModeRecorded(st: ConsoleSettings, to: GameModeName): Promise<CliResult> {
  setRestartOwed(st.paths, true);
  let r: CliResult;
  try { r = await st.mode!.restart(to); } catch (err) { r = { code: 1, stdout: "", stderr: String(err instanceof Error ? err.message : err) }; }
  if (r.code === 0) setRestartOwed(st.paths, false);
  return r;
}

/** The Settings page's data: the cards, and the mode when the switch is there. While the game is only on this computer its
 *  address (http://localhost:N) is not a domain, so the Game domain box is left out: the mode card holds the domain then. */
function settingsView(st: ConsoleSettings) {
  const data = readSettings(st.paths);
  if (!st.mode) return data;
  const gameMode = modeView(st.paths, st.mode.installer);
  if (gameMode.mode === "local") for (const g of data.groups) g.fields = g.fields.filter((f) => f.key !== "CLIENT_ORIGIN");
  return { ...data, gameMode };
}

/** How long a sign-in lasts (s). */
// cap: abuse console sign-in lifetime
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

/** The page a signed-out visit gets: where to sign in, not a bare error. */
const SIGNED_OUT_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>LazarusMUD Admin: signed out</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:16px/1.5 system-ui,sans-serif;background:#16171a;color:#e7e5df;display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:34rem;padding:24px}h1{font-size:22px;margin:0 0 8px}code{background:#26272c;padding:1px 5px;border-radius:3px}a{color:#e7c06a}</style></head>
<body><main><h1>Signed out of LazarusMUD Admin</h1>
<p>Open <b>LazarusMUD Admin</b> (Spotlight on a Mac, the Start menu on Windows, your app launcher on Linux) or run
<code>lazarusmud-admin</code> to sign in. It signs you in for 30 days.</p>
<p>Can't find it? Open a terminal in your LazarusMUD folder and run the line for this computer. It finds your settings
by itself.</p>
<p>Mac: <code>deploy/install-admin-console.sh</code><br>Linux: <code>deploy/linux/install-admin-console.sh</code><br>
Windows: <code>powershell -ExecutionPolicy Bypass -File deploy\windows\install-admin-console.ps1</code></p>
<p>On your phone? <a href="/pair">Sign in this phone</a> (the sysop guide's Phone section sets it up).</p></main></body></html>
`;

/**
 * The console's CSP with the signed-out page's own inline style allowed by its hash (s312: `style-src 'self'` blocked it).
 * A hash covers the <style> element only, never a style="" attribute (WebKit refuses one: console-webkit-inline-style-refusals).
 */
const SIGNED_OUT_CSP = (() => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(SIGNED_OUT_PAGE)![1];
  const hash = createHash("sha256").update(css, "utf8").digest("base64");
  return `default-src 'none'; style-src 'sha256-${hash}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
})();

// The phone's cookie keeps the plain name. A loopback cookie is named after the port it was set on: browsers share
// cookies across ports, so two consoles on 127.0.0.1 (the sysop's own and an ssh-forwarded one) would sign each other out.
const COOKIE = "nmconsole";
const cookieName = (host: string | undefined, phoneHost?: string): string => {
  const port = phoneHost && host === phoneHost ? undefined : loopbackPort(host);
  return port ? `${COOKIE}-${port}` : COOKIE;
};

/** Only the guide's own files: its page, style, script, and `img/<name>.png`; nothing else in the folder. */
const GUIDE_FILES: Record<string, string> = { "": "text/html; charset=utf-8", "index.html": "text/html; charset=utf-8", "guide.css": "text/css; charset=utf-8", "guide.js": "text/javascript; charset=utf-8" };
export function guideFile(dir: string | undefined, rel: string): { type: string; body: Buffer } | undefined {
  if (!dir) return undefined;
  const type = GUIDE_FILES[rel] ?? (/^img\/[a-z0-9-]+\.png$/.test(rel) ? "image/png" : undefined);
  if (!type) return undefined;
  try {
    return { type, body: readFileSync(join(dir, rel || "index.html")) };
  } catch {
    return undefined;
  }
}

/** Which Apply buttons are lit: a start-up setting differs between the files and the running container. */
async function settingsPending(st: ConsoleSettings): Promise<{ pending: Record<ApplyTarget, boolean>; unused: string[] }> {
  const [engine, tunnel, consoleEnv] = await Promise.all([st.running("engine"), st.running("tunnel"), st.running("console")]);
  const unused = { engine: unusedKeys(st.paths, "engine", engine), tunnel: unusedKeys(st.paths, "tunnel", tunnel), console: unusedKeys(st.paths, "console", consoleEnv) };
  return {
    pending: { engine: unused.engine.length > 0, tunnel: unused.tunnel.length > 0, console: unused.console.length > 0 },
    unused: [...unused.engine, ...unused.tunnel, ...unused.console],
  };
}

/**
 * SYS-platform-beta/editor-remote-builders: the console's server, plus the builders' door. `builderDoor(host)` answers
 * requests that arrive at the builders' address `host` (a separate listener; console.ts puts it on its own Unix socket
 * for the tunnel). The door reaches only the mounts of add-ons whose manifest has `signIn` (the editor), always as a
 * signed-out request (`owner` false: the console's own sign-in never counts there), with the keys path as on loopback and
 * writes checked against `https://<host>`. A GET of exactly `/` goes to the editor's page while it runs. Everything else,
 * the console's pages and API included, is a 404.
 */
export type ConsoleServer = Server & {
  builderDoor(host: string): (req: IncomingMessage, res: ServerResponse) => void;
  /** editor-sandbox-play S2: the door's WebSocket upgrades (only `<mount>/play/ws`); the console's own are on the server. */
  builderDoorUpgrade(host: string): (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
};

export function createConsoleServer(opts: ConsoleOptions): ConsoleServer {
  // Without a saved secret, restarting the console signs everyone out (open the token URL again).
  const session = opts.sessionSecret ?? randomBytes(32).toString("base64url");
  const phoneHost = opts.push?.phoneHost;
  // The phone's cookie rides HTTPS (Cloudflare), so it is Secure; Lax so a tap on a push (a navigation the service worker
  // opens) still carries it. Posts stay guarded by the Origin and X-Requested-With checks below.
  const cookieFor = (req: IncomingMessage, value: string, maxAge: number) =>
    phoneHost && req.headers.origin === `https://${phoneHost}`
      ? `${COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`
      : `${cookieName(req.headers.host, phoneHost)}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
  // The desk's sign-in (token link) is one shared secret; each paired phone has its own, which Remove or its Sign out ends.
  // A desk cookie from before the per-port name (s403) still counts on the console's own port.
  const cookieOf = (req: IncomingMessage) => {
    const jar = parseCookies(req.headers.cookie);
    const own = jar[cookieName(req.headers.host, phoneHost)];
    return own ?? (loopbackPort(req.headers.host) === opts.port ? jar[COOKIE] : undefined) ?? "";
  };
  const phoneSignIn = (req: IncomingMessage) => opts.push?.signInFor(cookieOf(req), session);
  // SYS-platform-beta/console-update-notice: which console page this server hands out. A page left open (an installed
  // app iOS kept in the background for days) asks on return and offers a reload when it is older.
  // The built page names its files by content hash, so the page alone identifies the build.
  const consoleVersion = createHash("sha256").update(opts.assets.html).digest("hex").slice(0, 12);
  /** A log as a stream of lines for the counts and the download: a host file or the game's `docker logs`. */
  const openLog = async (source: LogSource, w: LogWindow): Promise<{ lines: AsyncIterable<string>; close: () => void; partial: boolean } | CliResult> => {
    if (source === "game") {
      if (opts.runner.logStream) {
        const s = await opts.runner.logStream(w.from, w.to);
        if (!("pipe" in s)) return s;
        return { lines: linesOf(s), close: () => s.destroy(), partial: false };
      }
      const r = await opts.runner.logs(5000, w.to);
      if (r.code !== 0) return r;
      return { lines: (async function* () { yield* `${r.stdout}${r.stderr}`.split("\n"); })(), close: () => undefined, partial: true };
    }
    if (!opts.logFiles) return { code: 1, stdout: "", stderr: NO_HOST_LOGS };
    const f = fileLines(opts.logFiles[source]);
    return f ? { ...f, partial: false } : { code: 1, stdout: "", stderr: NO_FILE(opts.logFiles[source]) };
  };
  const signedIn = (req: IncomingMessage) => sameSecret(cookieOf(req), session) || phoneSignIn(req) !== undefined;
  const mounts = opts.mounts ?? opts.addons;
  const doorLimiter = opts.doorLimiter ?? createDoorLimiter();
  const { askMount, keyClient, playUpgrade, postOk } = createMountGate({ mounts, doorLimiter, ...(phoneHost ? { phoneHost } : {}), ...(opts.play ? { play: opts.play } : {}) });
  const askAddon = (req: IncomingMessage, res: ServerResponse, url: URL, owner: boolean, key?: { secret: string; via: "api" | "mcp" }) => askMount(mounts!, req, res, url, owner, key);
  /** The builders' door (see `ConsoleServer`): signed-out requests and API keys to a `signIn` mount, nothing else. */
  const builderDoor = (door: string) => (req: IncomingMessage, res: ServerResponse): void => {
    void (async () => {
      if (req.headers.host !== door) return send(res, 421, "text/plain", "wrong host\n");
      if (!doorLimiter.take(consoleClientAddress(true, req.headers["cf-connecting-ip"], req.socket))) {
        return send(res, 429, "application/json; charset=utf-8", JSON.stringify({ error: "Too many requests. Wait a minute, then try again." }), { "Retry-After": "60" });
      }
      // SYS-platform-beta/editor-builders-address-root: the bare address, as a builder types it. 302: the editor can be turned off.
      if (req.method === "GET" && req.url === "/" && mounts?.holds(EDITOR_PAGE)?.signIn) {
        return send(res, 302, "text/plain", "", { Location: EDITOR_PAGE });
      }
      const url = new URL(req.url ?? "/", `https://${door}`);
      const held = mounts?.holds(url.pathname);
      if (!mounts || !held?.signIn) return sendJson(res, 404, { error: "not found" });
      if (req.headers.authorization !== undefined) {
        const keyPath = held.signIn.keys;
        const secret = bearerOf(req.headers.authorization);
        if (keyPath === undefined || secret === undefined || !url.pathname.startsWith(keyPath)) {
          return sendJson(res, 401, { error: keyPath ? `An API key works only on ${keyPath}.` : "This address takes no API key.", reason: "key" });
        }
        if (req.headers.cookie) return sendJson(res, 400, { error: "Send an API key or a sign-in cookie, not both.", reason: "key" });
        if (await askMount(mounts, req, res, url, false, { secret, via: keyClient(req) ?? "api" }, door)) return;
        return sendJson(res, 401, { error: "signed out" });
      }
      if (await askMount(mounts, req, res, url, false, undefined, door)) return;
      return sendJson(res, 401, { error: "signed out" });
    })().catch((err: unknown) => {
      if (!res.headersSent) sendJson(res, 500, { error: String(err instanceof Error ? err.message : err) });
      else res.end();
    });
  };

  // SYS-platform-beta/console-time-zone: the saved zone is read through the CLI; while the game server can't be asked, the
  // last one read stands. Unset = this computer's own zone.
  const ownZone = opts.hostZone ?? hostZone();
  let savedZone: string | undefined;
  const readZone = async (): Promise<ZoneView> => {
    const r = await opts.runner.cli(["time-zone"]).catch(() => undefined);
    if (r?.code === 0) {
      try {
        const z = (JSON.parse(r.stdout.trim()) as { zone?: unknown }).zone;
        if (typeof z === "string") savedZone = z;
      } catch { /* not JSON: keep the last one read */ }
    }
    return { zone: savedZone || ownZone, saved: savedZone ?? "", server: ownZone, ...(savedZone === undefined ? { unknown: true as const } : {}) };
  };
  // SYS-platform-beta/console-live-view: the shared cards, read once for every open page (platform/consoleLive.ts).
  const live: ConsoleLive = createConsoleLive([
    { topic: "status", everyMs: LIVE_EVERY_MS.status, read: () => opts.runner.cli(["status"]) },
    { topic: "container", everyMs: LIVE_EVERY_MS.container, read: async () => ({ target: opts.targetLabel, ...(await opts.runner.container()) }) },
    { topic: "queue", everyMs: LIVE_EVERY_MS.queue, read: () => opts.runner.cli(["queue", "list", "100", "--json"]) },
    { topic: "zone", everyMs: LIVE_EVERY_MS.zone, read: readZone },
  ], { hello: { version: consoleVersion }, headers: SECURITY_HEADERS });
  opts.onLive?.(live);

  const server = createServer((req, res) => {
    // SYS-platform-beta/console-actions-origin: a paired phone's sign-in says "phone"; otherwise the browser's User-Agent decides.
    const origin = phoneSignIn(req) ? "phone" : originFromUserAgent(req.headers["user-agent"]);
    void actionOrigin.run(origin, async () => {
      if (!hostOk(req.headers.host, phoneHost)) return send(res, 421, "text/plain", "wrong host\n");
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      if (req.method === "GET" && url.pathname === "/login") {
        if (!sameSecret(url.searchParams.get("token") ?? "", opts.token)) return send(res, 403, "text/plain", "bad token\n");
        return send(res, 303, "text/plain", "", {
          Location: "/",
          "Set-Cookie": `${cookieName(req.headers.host, phoneHost)}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE}`,
        });
      }
      // The guide is static help with no secrets, open when signed out too: it explains how to sign in.
      if (req.method === "GET" && url.pathname === "/guide") return send(res, 301, "text/plain", "", { Location: "/guide/" });
      if (req.method === "GET" && url.pathname.startsWith("/guide/")) {
        const file = guideFile(opts.guideDir, url.pathname.slice("/guide/".length));
        return file ? send(res, 200, file.type, file.body) : sendJson(res, 404, { error: "not found" });
      }
      const phoneFile = req.method === "GET" ? opts.push?.publicFile(url.pathname) : undefined;
      if (phoneFile) return send(res, 200, phoneFile.type, phoneFile.body);
      if (opts.push && req.method === "POST" && (url.pathname === "/api/pair/start" || url.pathname === "/api/pair/poll")) {
        if (!postOk(req)) {
          return sendJson(res, 403, { error: "cross-site request refused" });
        }
        let body: { id?: unknown; touch?: unknown };
        try { body = JSON.parse((await readBody(req, 4096)) || "{}") as typeof body; } catch { return sendJson(res, 400, { error: "bad body" }); }
        if (url.pathname === "/api/pair/start") return sendJson(res, 200, opts.push.pairStart(req.headers["user-agent"], body.touch === true));
        const id = body.id;
        const { state, cookie } = opts.push.pairPoll(id, session);
        if (!cookie) return sendJson(res, 200, { state });
        return send(res, 200, "application/json; charset=utf-8", JSON.stringify({ state }), { "Set-Cookie": cookieFor(req, cookie, SESSION_MAX_AGE) });
      }
      // SYS-platform-beta/editor-api-mcp, addon-api 1.17.0: an API key, for a mount whose manifest takes keys (`signIn.keys`:
      // the editor's `/editor/api/`), under that path only (never the console's routes or the mount's others, as
      // /editor/auth/*: a key cannot make keys or manage people), and never with a cookie (one request, one actor). No such
      // mount (the editor off), the header changes nothing: dark. editor-addon-move part 5b: the editor's keys take this path.
      const keyMount = mounts?.holds(url.pathname)?.signIn?.keys;
      if (keyMount !== undefined && req.headers.authorization !== undefined) {
        const secret = bearerOf(req.headers.authorization);
        if (secret === undefined || !url.pathname.startsWith(keyMount)) return sendJson(res, 401, { error: `An API key works only on ${keyMount}.`, reason: "key" });
        if (req.headers.cookie) return sendJson(res, 400, { error: "Send an API key or a sign-in cookie, not both.", reason: "key" });
        if (await askAddon(req, res, url, false, { secret, via: keyClient(req) ?? "api" })) return;
        return sendJson(res, 401, { error: "signed out" });
      }
      if (!signedIn(req)) {
        // addon-api 1.17.0, editor-builder-accounts: a mount with its own sign-in answers signed-out requests (the editor's
        // builders: a sign-in, or the steps to get one); nothing = the 401 below.
        if (mounts?.holds(url.pathname)?.signIn && (await askAddon(req, res, url, false))) return;
        if (req.method === "GET" && url.pathname === "/") {
          return send(res, 401, "text/html; charset=utf-8", SIGNED_OUT_PAGE, { "Content-Security-Policy": SIGNED_OUT_CSP });
        }
        return sendJson(res, 401, { error: "signed out" });
      }
      if (req.method === "GET") {
        if (url.pathname === "/") return send(res, 200, "text/html; charset=utf-8", opts.assets.html);
        const file = opts.assets.files?.[url.pathname];
        // Hashed names: a new build is a new name, so a browser may keep these.
        if (file) return send(res, 200, file.type, file.body, { "Cache-Control": "private, max-age=31536000, immutable" });
        if (url.pathname === "/api/console-version") return sendJson(res, 200, { version: consoleVersion });
        if (url.pathname === "/api/time-zone") return sendJson(res, 200, await readZone());
        if (url.pathname === "/api/live") return live.attach(res, () => signedIn(req));
        if (url.pathname === "/api/container") return sendJson(res, 200, { target: opts.targetLabel, ...(await opts.runner.container()) });
        if (url.pathname === "/api/update") return sendJson(res, 200, opts.updates ? await opts.updates.view() : { configured: false });
        if (url.pathname === "/api/restore") return sendJson(res, 200, opts.restores ? await opts.restores.view() : { configured: false });
        if (url.pathname === "/api/worlds") return sendJson(res, 200, opts.worlds ? await opts.worlds.view() : { configured: false });
        if (url.pathname === "/api/push") return sendJson(res, 200, opts.push ? opts.push.status() : { configured: false });
        if (url.pathname === "/api/issues") return sendJson(res, 200, opts.issues ? await opts.issues() : { configured: false });
        if (url.pathname === "/api/settings") {
          if (!opts.settings) return sendJson(res, 200, { configured: false });
          return sendJson(res, 200, { configured: true, ...settingsView(opts.settings), ...(await settingsPending(opts.settings)) });
        }
        if (url.pathname === "/api/world") return sendJson(res, 200, opts.world ? opts.world() : { configured: false });
        if (url.pathname === "/api/addons") {
          const sw = opts.addonsSwitch ? { switch: opts.addonsSwitch.view() } : {};
          if (!opts.addons) return sendJson(res, 200, { configured: false, ...(opts.addonsProblem ? { problem: opts.addonsProblem } : {}), ...sw });
          const a = await opts.addons.api("GET", url.pathname);
          return sendJson(res, a.status, a.status === 200 ? { ...(a.body as object), ...sw } : a.body);
        }
        if (url.pathname === "/api/gear") return sendJson(res, 200, opts.gear?.ready() ? await opts.gear.list() : { configured: false });
        if (url.pathname === "/api/gear/svg") {
          const q = url.searchParams.get("id") ?? "";
          const o = url.searchParams.get("o");
          let preview: unknown;
          try {
            preview = o ? JSON.parse(o) : undefined;
          } catch {
            return sendJson(res, 400, { error: "bad preview" });
          }
          const svg = opts.gear && /^(\d+|bare)$/.test(q) ? await opts.gear.svg(q === "bare" ? "bare" : Number(q), preview) : null;
          if (svg === null) return sendJson(res, 404, { error: "no such item" });
          // An image document: it may carry its own presentation attributes, never script.
          return send(res, 200, "image/svg+xml", svg, { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Cache-Control": "no-store" });
        }
        if (url.pathname === "/api/logs") {
          const tail = Math.min(5000, Math.max(1, Number(url.searchParams.get("tail")) || 200));
          const source = url.searchParams.get("source") ?? "game";
          const untilArg = url.searchParams.get("until");
          let until = untilArg ? new Date(untilArg) : undefined;
          if (until && Number.isNaN(until.getTime())) return sendJson(res, 400, { error: "bad until" });
          // from / to: the Range control, kept on the server (`to` is the same bound as `until`; the earlier of the two wins)
          const w = parseWindow(url.searchParams);
          if ("error" in w) return sendJson(res, 400, w);
          if (w.to && (!until || w.to < until)) until = w.to;
          if (until && w.from && w.from.getTime() >= until.getTime()) return sendJson(res, 400, { error: "bad range: from must be before to" });
          if (source === "game") {
            const r = await opts.runner.logs(tail, until);
            return sendJson(res, 200, w.from && r.code === 0 ? { ...r, stdout: trimFrom(r.stdout, w.from), stderr: trimFrom(r.stderr, w.from) } : r);
          }
          if (source !== "watchdog" && source !== "console") return sendJson(res, 400, { error: "bad source" });
          if (!opts.logFiles) return sendJson(res, 200, { code: 1, stdout: "", stderr: NO_HOST_LOGS });
          return sendJson(res, 200, tailLines(opts.logFiles[source], tail, until, w.from));
        }
        // SYS-platform-beta/console-drop-list-reach (owner s483): Dropped connections' lines over the whole window, filtered on
        // the server, so a busy log's 5000-line tail no longer cuts the 7 days short. Only the two events the list reads.
        if (url.pathname === "/api/logs/drops") {
          const w = parseWindow(url.searchParams);
          if ("error" in w) return sendJson(res, 400, w);
          const opened = await openLog("game", w);
          if ("code" in opened) return sendJson(res, 200, opened);
          try {
            const kept: string[] = [];
            for await (const l of windowLines(opened.lines, w)) {
              if (!isDropLine(l.line)) continue;
              kept.push(l.line);
              if (kept.length > DROP_LINES_MAX) kept.shift();
            }
            return sendJson(res, 200, { code: 0, stdout: kept.length ? `${kept.join("\n")}\n` : "", stderr: "", partial: opened.partial });
          } finally { opened.close(); }
        }
        // SYS-platform-beta/console-logs-server-range: counts per day over the whole retained log, and the range as a file.
        if (url.pathname === "/api/logs/days" || url.pathname === "/api/logs/download") {
          const q = url.searchParams;
          const source = q.get("source") ?? "game";
          if (source !== "game" && source !== "watchdog" && source !== "console") return sendJson(res, 400, { error: "bad source" });
          const w = parseWindow(q);
          if ("error" in w) return sendJson(res, 400, w);
          const zone = parseZone(q.get("tz"));
          if (typeof zone !== "string") return sendJson(res, 400, zone);
          const opened = await openLog(source, w);
          if ("code" in opened) {
            return url.pathname === "/api/logs/days" ? sendJson(res, 200, opened) : sendJson(res, 404, { error: opened.stderr });
          }
          try {
            if (url.pathname === "/api/logs/days") {
              return sendJson(res, 200, { code: 0, days: await countDays(opened.lines, w, zone), partial: opened.partial });
            }
            const name = `${source}-log-${dayFormatter(zone)(Date.now())}.txt`;
            res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, ...SECURITY_HEADERS });
            let gone = false;
            res.on("close", () => { gone = true; });
            for await (const l of windowLines(opened.lines, w)) {
              if (gone) break;
              if (!res.write(`${l.line}\n`)) await once(res, "drain").catch(() => undefined);
            }
            res.end();
            return;
          } finally { opened.close(); }
        }
        if (mounts?.holds(url.pathname)) {
          if (await askAddon(req, res, url, true)) return;
          return sendJson(res, 404, { error: "not found" });
        }
        return sendJson(res, 404, { error: "not found" });
      }
      // SYS-platform-beta/editor-draft-edit: a mount's writes (the editor's) take the console's POST checks, then the mount.
      // No mount (the editor add-on not installed or off) = 404 for every method on `/editor/*`, as for an unknown path.
      if (url.pathname === "/editor" || url.pathname.startsWith("/editor/")) {
        if (!mounts?.holds(url.pathname)) return sendJson(res, 404, { error: "not found" });
      }
      if (mounts?.holds(url.pathname)) {
        if (await askAddon(req, res, url, true)) return;
        return sendJson(res, 404, { error: "not found" });
      }
      if (req.method !== "POST") return sendJson(res, 405, { error: "method" });
      if (!postOk(req)) {
        return sendJson(res, 403, { error: "cross-site request refused" });
      }
      if (url.pathname === "/api/signout") {
        // audit gap 44: Sign out clears this browser's cookie. The desk's session secret is shared, so signing every desk
        // browser out is still: delete admin-console.session and restart the console (deploy/guide/index.html#console-install); that ends every phone's
        // sign-in too, since they are keyed by the secret. A paired phone's own
        // sign-in ends on the server too (s341 security review).
        const own = phoneSignIn(req);
        if (own) opts.push?.dropSignIn(own);
        // A desk sign-out also clears the old shared name, or cookieOf's fallback would keep this browser signed in.
        const cleared = cookieFor(req, "", 0);
        return send(res, 200, "application/json; charset=utf-8", JSON.stringify({ signedOut: true }), {
          "Set-Cookie": cleared.startsWith(`${COOKIE}=`) ? cleared : [cleared, `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`],
        });
      }
      if (url.pathname.startsWith("/api/addons/")) {
        if (!opts.addons && !opts.addonsSwitch) return sendJson(res, 404, { error: "not found" });
        let body: string;
        try {
          body = await readBody(req, opts.addons && ADDON_UPLOAD_ROUTES.has(url.pathname) ? ADDONS_UPLOAD_MAX : 64 * 1024);
        } catch {
          return sendJson(res, 413, { error: "body too large" });
        }
        const own = url.pathname === "/api/addons/enabled" || !opts.addons;
        const a = own ? await opts.addonsSwitch?.api(url.pathname, body) : await opts.addons!.api("POST", url.pathname, body);
        return a ? sendJson(res, a.status, a.body) : sendJson(res, 404, { error: "not found" });
      }
      if (url.pathname === "/api/cli") {
        let args: unknown;
        let stdin: unknown;
        try {
          const body = JSON.parse(await readBody(req, 64 * 1024)) as { args?: unknown; stdin?: unknown };
          args = body.args;
          stdin = body.stdin;
        } catch {
          return sendJson(res, 400, { error: "bad body" });
        }
        if (!cliAllowed(args)) return sendJson(res, 400, { error: "verb not allowed from the console" });
        if (stdin !== undefined) {
          if (backupKeyInput(args, stdin)) {
            const r = await opts.runner.cli(args, stdin as string);
            if (cliChangesState(args)) live.refresh("status");
            return sendJson(res, 200, r);
          }
          if (typeof stdin !== "string" || stdin.length > NOTICE_BODY_MAX || args[0] !== "mail" || !STDIN_VERBS.has(args[1])) {
            return sendJson(res, 400, { error: "input is only for mail notice and the backup key" });
          }
          return sendJson(res, 200, await opts.runner.cli(args, stdin));
        }
        const r = await opts.runner.cli(args);
        if (cliChangesState(args)) live.refresh("status", "queue", ...(args[0] === "time-zone" ? ["zone"] : []));
        return sendJson(res, 200, r);
      }
      if (url.pathname === "/api/banner") {
        // SYS-platform-beta/sysop-banner: the upload, base64, piped to `banner set` (the CLI checks type, size and pixels).
        // SYS-platform-beta/sysop-banner-ansi: `{ ansi }` pipes a .ANS file to `banner set-ansi`, `{ ansi, preview: true }`
        // to `banner preview-ansi` (the CLI answers the drawn PNG).
        // SYS-platform-beta/sysop-banner-animated-console: `{ image, animated }` pipes the still to `banner set-animated <settings>`.
        let body: { image?: unknown; ansi?: unknown; preview?: unknown; animated?: unknown };
        try {
          body = JSON.parse(await readBody(req, BANNER_UPLOAD_MAX + 1024)) as typeof body;
        } catch {
          return sendJson(res, 400, { error: "The image is too big or unreadable. It can be at most 1 MB." });
        }
        const ansi = body.ansi !== undefined;
        const data = ansi ? body.ansi : body.image;
        if (typeof data !== "string" || !data.length || data.length > BANNER_UPLOAD_MAX || !/^[A-Za-z0-9+/=]+$/.test(data)) {
          return sendJson(res, 400, { error: `The ${ansi ? "ANSI file" : "image"} is too big or unreadable. It can be at most 1 MB.` });
        }
        if (body.animated !== undefined) {
          if (ansi || typeof body.animated !== "string" || !/^[A-Za-z0-9_-]{1,4096}$/.test(body.animated)) {
            return sendJson(res, 400, { error: "The animated banner's settings are unreadable." });
          }
          return sendJson(res, 200, await opts.runner.cli(["banner", "set-animated", body.animated], data));
        }
        const verb = !ansi ? "set" : body.preview === true ? "preview-ansi" : "set-ansi";
        return sendJson(res, 200, await opts.runner.cli(["banner", verb], data));
      }
      if (url.pathname === "/api/gear/fix" || url.pathname === "/api/gear/mark") {
        if (!opts.gear) return sendJson(res, 404, { error: "the gear review is not set up" });
        let body: { id?: unknown; ids?: unknown; override?: unknown; verdict?: unknown };
        try {
          body = JSON.parse(await readBody(req)) as typeof body;
        } catch {
          return sendJson(res, 400, { error: "bad body" });
        }
        if (url.pathname === "/api/gear/mark" && Array.isArray(body.ids)) {
          if (!body.ids.every((n) => Number.isInteger(n))) return sendJson(res, 400, { error: "bad ids" });
          return sendJson(res, 200, { items: await opts.gear.markMany(body.ids as number[]) });
        }
        if (typeof body.id !== "number" || !Number.isInteger(body.id)) return sendJson(res, 400, { error: "bad id" });
        if (url.pathname === "/api/gear/mark") {
          if (body.verdict !== "ok" && body.verdict !== null) return sendJson(res, 400, { error: "bad verdict" });
          return sendJson(res, 200, await opts.gear.mark(body.id, body.verdict));
        }
        return sendJson(res, 200, await opts.gear.fix(body.id, (body.override ?? null) as Partial<GearLook> | null));
      }
      if (url.pathname.startsWith("/api/settings")) {
        const st = opts.settings;
        if (!st) return sendJson(res, 404, { error: "Settings are not set up on this console." });
        let body: Record<string, unknown>;
        try {
          const parsed = JSON.parse((await readBody(req, 64 * 1024)) || "{}") as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
          body = parsed as Record<string, unknown>;
        } catch {
          return sendJson(res, 400, { error: "bad body" });
        }
        const changes = body.changes ?? {};
        if (!changes || typeof changes !== "object" || Array.isArray(changes)) return sendJson(res, 400, { error: "bad changes" });
        if (url.pathname === "/api/settings") {
          const r = saveSettings(st.paths, changes as Record<string, unknown>);
          if ("error" in r) return sendJson(res, 400, r);
          // console-fact-activity-every-change (owner s857): the save shows in Sysop actions, by name only. The game server
          // keeps that list, so a save while it is stopped is not listed; a failed log never fails the save.
          if (r.saved.length) await opts.runner.cli(["queue", "log", "settings-saved", settingLabels(r.saved).join(", ")]).catch(() => undefined);
          return sendJson(res, 200, { ...r, ...settingsView(st), ...(await settingsPending(st)) });
        }
        if (url.pathname === "/api/settings/test") {
          const group = body.group;
          if (typeof group !== "string" || !SETTINGS_GROUPS.some((g) => g.id === group)) return sendJson(res, 400, { error: "bad group" });
          if (body.to !== undefined && (typeof body.to !== "string" || body.to.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(body.to))) {
            return sendJson(res, 400, { error: "The test address is not an email address." });
          }
          const merged = valuesWithChanges(st.paths, changes as Record<string, unknown>);
          if ("error" in merged) return sendJson(res, 400, merged);
          let r: { ok: boolean; message: string; save?: Record<string, string> };
          try {
            r = await st.test(group as SettingsGroupId, merged.values, body.to as string | undefined);
          } catch (err) {
            r = { ok: false, message: String(err instanceof Error ? err.message : err) };
          }
          // What the test found (the phone card's Cloudflare values) is saved, and the page gets the settings again.
          if (r.save) {
            const saved = saveSettings(st.paths, r.save);
            if ("error" in saved) r = { ok: false, message: saved.error };
            else return sendJson(res, 200, { ok: r.ok, message: scrubSecrets(r.message, merged.values), ...settingsView(st), ...(await settingsPending(st)) });
          }
          return sendJson(res, 200, { ok: r.ok, message: scrubSecrets(r.message, merged.values) });
        }
        if (url.pathname === "/api/settings/mode") {
          if (!st.mode) return sendJson(res, 404, { error: "This console cannot switch who can play." });
          const to = body.to;
          if (to !== "local" && to !== "internet") return sendJson(res, 400, { error: "bad to" });
          const plan = await planModeSwitch(st.paths, to === "local" ? { to, port: body.port } : { to, domain: body.domain }, st.mode.installer);
          if ("error" in plan) return sendJson(res, 400, plan);
          writeModePlan(st.paths, plan);
          await opts.runner.cli(["queue", "log", "settings-saved", "Who Can Play"]).catch(() => undefined);
          const r = await restartForModeRecorded(st, plan.to);
          live.refresh("container", "status");
          return sendJson(res, 200, { ...r, ...settingsView(st), ...(await settingsPending(st)) });
        }
        if (url.pathname === "/api/settings/mode/restart") {
          if (!st.mode) return sendJson(res, 404, { error: "This console cannot switch who can play." });
          const view = modeView(st.paths, st.mode.installer);
          if (!view.restartOwed) return sendJson(res, 400, { error: "No restart is waiting. The last switch finished." });
          const r = await restartForModeRecorded(st, view.mode);
          live.refresh("container", "status");
          return sendJson(res, 200, { ...r, ...settingsView(st), ...(await settingsPending(st)) });
        }
        if (url.pathname === "/api/settings/apply") {
          const target = body.target;
          if (target !== "engine" && target !== "tunnel" && target !== "console") return sendJson(res, 400, { error: "bad target" });
          const m = body.minutes ?? 0;
          if (!(Number.isInteger(m) && (m as number) >= 0 && (m as number) <= 1440)) return sendJson(res, 400, { error: "minutes: a whole number 0-1440" });
          const r = await st.apply(target, target === "engine" ? (m as number) : 0);
          live.refresh("container", "status");
          return sendJson(res, 200, r);
        }
        return sendJson(res, 404, { error: "not found" });
      }
      if (url.pathname === "/api/update/check" || url.pathname === "/api/update/apply" || url.pathname === "/api/update/rollback") {
        if (!opts.updates) return sendJson(res, 404, { error: "Updates are only available on a release install." });
        if (url.pathname === "/api/update/check") return sendJson(res, 200, await opts.updates.check());
        if (url.pathname === "/api/update/rollback") {
          let rb: { minutes?: unknown; expect?: unknown };
          try { rb = JSON.parse((await readBody(req)) || "{}") as typeof rb; } catch { return sendJson(res, 400, { error: "bad body" }); }
          const rm = rb.minutes ?? 5;
          if (!(Number.isInteger(rm) && (rm as number) >= 0 && (rm as number) <= 1440)) return sendJson(res, 400, { error: "minutes: a whole number 0-1440" });
          if (!ROLLBACK_MODES.includes(rb.expect as RollbackMode)) return sendJson(res, 400, { error: "expect: code, restore or world" });
          return sendJson(res, 200, await opts.updates.rollback(rm as number, rb.expect as RollbackMode));
        }
        let body: { tag?: unknown; minutes?: unknown };
        try { body = JSON.parse((await readBody(req)) || "{}") as typeof body; } catch { return sendJson(res, 400, { error: "bad body" }); }
        if (typeof body.tag !== "string" || !/^v\d+\.\d+\.\d+$/.test(body.tag)) return sendJson(res, 400, { error: "tag: a release such as v1.2.0" });
        const m = body.minutes ?? 5;
        if (!(Number.isInteger(m) && (m as number) >= 0 && (m as number) <= 1440)) return sendJson(res, 400, { error: "minutes: a whole number 0-1440" });
        return sendJson(res, 200, await opts.updates.apply(body.tag, m as number));
      }
      if (url.pathname === "/api/worlds/make-live") {
        if (!opts.worlds) return sendJson(res, 404, { error: "Make live works only on an installed game." });
        let body: { id?: unknown; minutes?: unknown; characters?: unknown };
        try { body = JSON.parse((await readBody(req)) || "{}") as typeof body; } catch { return sendJson(res, 400, { error: "bad body" }); }
        if (typeof body.id !== "string" || !WORLD_ID_ARG.test(body.id) || body.id === "live") return sendJson(res, 400, { error: "id: another world from the list" });
        if (body.characters !== "keep" && body.characters !== "fresh") return sendJson(res, 400, { error: "characters: keep or fresh, as the confirm said" });
        const m = body.minutes ?? 5;
        // cap: source deploy/world-live.mjs parseWorldLiveArgs (the restore's warning range)
        if (!(Number.isInteger(m) && (m as number) >= 0 && (m as number) <= 1440)) return sendJson(res, 400, { error: "minutes: a whole number 0-1440" });
        return sendJson(res, 200, await opts.worlds.makeLive(body.id, m as number, body.characters));
      }
      if (url.pathname === "/api/restore/apply") {
        if (!opts.restores) return sendJson(res, 404, { error: "Restore works only on an installed game. The guide's Restore has the steps by hand." });
        let body: { name?: unknown; minutes?: unknown; key?: unknown; world?: unknown };
        try { body = JSON.parse((await readBody(req)) || "{}") as typeof body; } catch { return sendJson(res, 400, { error: "bad body" }); }
        if (typeof body.name !== "string" || !RESTORE_NAME.test(body.name)) return sendJson(res, 400, { error: "name: a backup from the list" });
        const m = body.minutes ?? 5;
        if (!(Number.isInteger(m) && (m as number) >= 0 && (m as number) <= 1440)) return sendJson(res, 400, { error: "minutes: a whole number 0-1440" });
        // backup-identity-off-engine: an encrypted backup takes the sysop's key (checked by the CLI's stage, never stored).
        // Without one the CLI uses an old host's key file, or refuses at step 1 with nothing changed.
        const key = body.key;
        if (key !== undefined && (typeof key !== "string" || key.length === 0 || key.length > BACKUP_KEY_MAX || !key.includes("AGE-SECRET-KEY-"))) {
          return sendJson(res, 400, { error: "That is not a backup key. It starts with AGE-SECRET-KEY-." });
        }
        const world = body.world ?? "keep";
        if (!RESTORE_WORLDS.includes(world as RestoreWorld)) return sendJson(res, 400, { error: "world: keep or backup" });
        return sendJson(res, 200, await opts.restores.apply(body.name, m as number, body.name.endsWith(".age") ? key as string : undefined, world as RestoreWorld));
      }
      if (url.pathname === "/api/container/stop") {
        let minutes = 0;
        try {
          const raw = await readBody(req);
          const m = raw ? (JSON.parse(raw) as { minutes?: unknown }).minutes : undefined;
          if (m !== undefined && !(Number.isInteger(m) && (m as number) >= 0 && (m as number) <= 1440)) return sendJson(res, 400, { error: "minutes: a whole number 0-1440" });
          minutes = (m as number | undefined) ?? 0;
        } catch {
          return sendJson(res, 400, { error: "bad body" });
        }
        const r = await opts.runner.stop(minutes);
        live.refresh("container", "status");
        return sendJson(res, 200, r);
      }
      if (url.pathname === "/api/container/start") {
        const r = await opts.runner.start();
        live.refresh("container", "status");
        return sendJson(res, 200, r);
      }
      if (opts.push && (url.pathname.startsWith("/api/push/") || url.pathname.startsWith("/api/pair/"))) {
        let body: Record<string, unknown>;
        try { body = JSON.parse((await readBody(req, 16 * 1024)) || "{}") as Record<string, unknown>; } catch { return sendJson(res, 400, { error: "bad body" }); }
        const r = await opts.push.action(url.pathname, body, req.headers["user-agent"], phoneSignIn(req));
        if (r) return sendJson(res, r.status, r.json);
      }
      return sendJson(res, 404, { error: "not found" });
    }).catch((err: unknown) => {
      if (!res.headersSent) sendJson(res, 500, { error: String(err instanceof Error ? err.message : err) });
      else res.end();
    });
  });
  // A stream never ends on its own, so server.close() would wait for it forever: end the streams first.
  const close = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => { live.close(); return close(cb); }) as typeof server.close;
  server.on("upgrade", playUpgrade());
  return Object.assign(server, { builderDoor, builderDoorUpgrade: (door: string) => playUpgrade(door) });
}
