import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, sep } from "node:path";
import { DEFAULT_RATE_LIMITS, TokenBucket } from "@lazarus/protocol/rateLimit";
import type { IncomingMessage, ServerResponse } from "node:http";
import { SANDBOX_FRAME_MAX, type SandboxPool } from "./sandboxHost.js";
import { SandboxMapData, type SandboxMapDataOptions } from "./sandboxMapData.js";

/*
 * editor-sandbox-play S2 (mmud/docs/ideas/editor-experience.md §17.3, §17.4): the play page and its socket under an add-on's
 * mount. Core owns everything here; the editor (S3) only decides who may play and asks for a page.
 *
 *  - `<mount>/play/`      the page: the add-on answers it (its sign-in and draft scope, T1) with `playPage`: the built
 *                         play client's index.html with a fresh ticket in a meta tag.
 *  - `<mount>/play/ws`    the socket: Origin `null` (the page's opaque origin) or the mount's own (T2); the first frame is the
 *                         game's own `resume` with the ticket as its token; then frames go both ways through the sandbox.
 *  - `<mount>/play/data/<key>/<file>` the sandbox's map files (nav.json, rooms-layout.json, plates/<file>): the page's meta
 *                         `data` names the folder; CORS for the opaque origin (sandboxMapData.ts, editor-sandbox-play-map-data).
 *  - `<mount>/play/<file>` the play client's public files, served by core with `Access-Control-Allow-Origin: *` (an opaque
 *                         origin's module scripts and fonts need CORS). Never `index.html` (the page only comes with a ticket).
 *
 * Every answer under `<mount>/play/` carries `sandbox allow-scripts` with no `allow-same-origin` (T3): the page has no origin,
 * so the client's script has none of the editor's cookies or powers. The console adds it (adminConsole.ts `askMount`).
 */

// cap: source mmud/docs/ideas/editor-experience.md §17.3  a ticket lives 60 s: the page uses it at once; a page left open needs a reload, not a long-lived secret
export const PLAY_TICKET_MS = 60_000;
// cap: engineering  tickets not yet used, held at once (a few builders, a few reloads each); past it the oldest is dropped
export const PLAY_TICKETS_MAX = 256;
// cap: engineering  a play socket that sends no `resume` in 10 s is closed
export const PLAY_HELLO_MS = 10_000;
// cap: source @lazarus/protocol DEFAULT_RATE_LIMITS  the game socket's own message rate (T9)
const PLAY_RATE = { perSec: DEFAULT_RATE_LIMITS.messagesPerSecond, burst: DEFAULT_RATE_LIMITS.messageBurst };

/** The CSP directive that gives the play page an opaque origin (T3). Never with `allow-same-origin`. */
export const PLAY_SANDBOX = "sandbox allow-scripts";

/** What a ticket opens: one account's page, on one sandbox's one character. */
export interface PlayBinding {
  account: string;
  sandbox: string;
  character: number;
}

/** Single-use, short-lived tickets (T1, T2). `now` is the host's ms clock (host bookkeeping, not game time). */
export class PlayTickets {
  private readonly live = new Map<string, PlayBinding & { until: number }>();
  constructor(private readonly now: () => number = () => performance.timeOrigin + performance.now()) {}

  mint(b: PlayBinding): string {
    this.prune();
    while (this.live.size >= PLAY_TICKETS_MAX) this.live.delete(this.live.keys().next().value!);
    const t = `lzp_${randomBytes(32).toString("base64url")}`;
    this.live.set(t, { account: b.account, sandbox: b.sandbox, character: b.character, until: this.now() + PLAY_TICKET_MS });
    return t;
  }

  /**
   * The game's own session token, sent to a play page through the bridge, becomes a re-entry ticket for the same binding (single
   * use, PLAY_TICKET_MS): the client's sign-in reconnects with it (resume, then resume with `enter`), the game's reconnect
   * unchanged (editor-sandbox-play-meta live pass s792). A later drop past its life is a Reload, as the Play Ended card says.
   */
  admit(token: string, b: PlayBinding): void {
    this.prune();
    while (this.live.size >= PLAY_TICKETS_MAX) this.live.delete(this.live.keys().next().value!);
    this.live.set(token, { account: b.account, sandbox: b.sandbox, character: b.character, until: this.now() + PLAY_TICKET_MS });
  }

  /** The ticket's binding, once: a second take, or a take after 60 s, is undefined. */
  take(ticket: string): PlayBinding | undefined {
    const b = this.live.get(ticket);
    if (!b) return undefined;
    this.live.delete(ticket);
    if (b.until <= this.now()) return undefined;
    return { account: b.account, sandbox: b.sandbox, character: b.character };
  }

  get size(): number {
    return this.live.size;
  }

  private prune(): void {
    const now = this.now();
    for (const [t, b] of this.live) if (b.until <= now) this.live.delete(t);
  }
}

/** Where a path under a mount falls in the play area, or null when it is not in it. `pathname` is already parsed. */
export function playPath(pathname: string, mount: string): { kind: "page" } | { kind: "ws" } | { kind: "data"; rest: string } | { kind: "file"; rest: string } | null {
  const base = `${mount}/play/`;
  if (!pathname.startsWith(base)) return null;
  const rest = pathname.slice(base.length);
  if (rest === "") return { kind: "page" };
  if (rest === "ws") return { kind: "ws" };
  if (rest.startsWith("data/")) return { kind: "data", rest: rest.slice("data/".length) };
  return { kind: "file", rest };
}

/**
 * The play page's style policy: the game client (xterm.js, React style props) sets inline styles, so the play page alone
 * allows them (SYS-platform-beta/play-page-inline-style-csp, main s795h). Scripts stay 'self'; no other page changes.
 */
export const PLAY_STYLE_SRC = "style-src 'self' 'unsafe-inline'";

/** The play page's CSP: the console's own policy with `frame-ancestors` set, inline styles allowed and the sandbox added (T3, T8). */
export function playCsp(consoleCsp: string, frameAncestors: "'self'" | "'none'"): string {
  const parts = consoleCsp.split(";").map((p) => p.trim()).filter(Boolean)
    .filter((p) => !/^(frame-ancestors|sandbox)(\s|$)/i.test(p));
  const styled = parts.some((p) => /^style-src(\s|$)/i.test(p))
    ? parts.map((p) => (/^style-src(\s|$)/i.test(p) ? PLAY_STYLE_SRC : p)) : [...parts, PLAY_STYLE_SRC];
  return [...styled, `frame-ancestors ${frameAncestors}`, PLAY_SANDBOX].join("; ");
}

/**
 * editor-sandbox-play S3: the policy for a sign-in mount's own pages (not its play answers): the console's, with
 * `frame-src 'self'` so the editor's bottom panel may frame `<mount>/play/` (default-src 'none' blocks every frame). The
 * framed page is still an opaque origin (T3) and every other page of the mount still refuses to be framed (T8).
 */
export function mountPageCsp(consoleCsp: string): string {
  const parts = consoleCsp.split(";").map((p) => p.trim()).filter(Boolean).filter((p) => !/^frame-src(\s|$)/i.test(p));
  return [...parts, "frame-src 'self'"].join("; ");
}

/** A socket's Origin is the page's (opaque: `null`) or the mount's own origin; nothing else (T2). */
export function playOriginOk(origin: string | undefined, ownOrigin: string): boolean {
  return origin === "null" || origin === ownOrigin;
}

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
  ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8",
};
// cap: engineering  the largest play-client file served (the client's biggest bundle is well under this)
const PLAY_FILE_MAX = 16 * 1024 * 1024;

/**
 * A public file of the play client in `dir`, or undefined: known types only, no dot-files, no `index.html` (the page comes
 * only with a ticket), nothing outside `dir` (symlinks resolved).
 */
export function playFile(dir: string, rest: string): { type: string; body: Buffer } | undefined {
  const parts = rest.split("/");
  if (parts.some((p) => p === "" || p.startsWith(".") || p.includes("\\") || p.includes("\0"))) return undefined;
  if (rest === "index.html") return undefined;
  const type = TYPES[extname(rest).toLowerCase()];
  if (!type) return undefined;
  try {
    const root = realpathSync(dir);
    const full = realpathSync(join(root, ...parts));
    if (!full.startsWith(root + sep)) return undefined;
    const st = statSync(full);
    if (!st.isFile() || st.size > PLAY_FILE_MAX) return undefined;
    return { type, body: readFileSync(full) };
  } catch {
    return undefined;
  }
}

const attr = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The play page: the play client's index.html with `<meta name="lazarus-play">` (the embedded play mode reads it, §17.3).
 * Its JSON, one contract with the web client's `readEmbedded` (editor-sandbox-play-meta): `ws` the socket, relative to the
 * page (the client resolves it, http->ws, https->wss), `ticket`, `name` the sandbox character's first name (the resume names
 * it), `label` the draft's name for the marker, left out when blank, and `data` the folder of the sandbox's map files,
 * relative to the page ("data/<key>/", editor-sandbox-play-map-data). Undefined when the play client is not built here.
 */
export interface PlayMeta { ws: string; ticket: string; name: string; label?: string; data?: string }

export function playPageHtml(dir: string, play: PlayMeta): string | undefined {
  const index = join(dir, "index.html");
  if (!existsSync(index)) return undefined;
  const html = readFileSync(index, "utf8");
  const meta = `<meta name="lazarus-play" content="${attr(JSON.stringify(play))}">`;
  const at = html.search(/<head[^>]*>/i);
  if (at < 0) return undefined;
  const end = html.indexOf(">", at) + 1;
  return `${html.slice(0, end)}${meta}${html.slice(end)}`;
}

/** An accepted play socket (net/transports/playSocket.ts); `onMessage` gets null for a binary frame. */
export interface PlaySocket {
  send(frame: string): void;
  close(code: number, why: string): void;
  onMessage(cb: (frame: string | null) => void): void;
  onClose(cb: () => void): void;
  onError(cb: () => void): void;
}

/** A play link to a sandbox character (SandboxPool.attach). */
export type PlayAttach = (b: PlayBinding, onFrame: (frame: string) => void, onEnd: () => void) =>
  Promise<{ ok: true; link: { send(frame: string): boolean; close(): void } } | { ok: false; message: string }>;

/**
 * Runs one accepted play socket: the first frame must be `resume` whose token is a live ticket (T1, T2); then the client's
 * frames go to the character (each under the frame cap, at most the game's message rate, T9) and the game's frames come back.
 * Every refusal closes the socket with 4401 (no ticket) or 4404 (no sandbox); it reveals nothing else.
 */
export function bridgePlaySocket(ws: PlaySocket, deps: { tickets: PlayTickets; attach: PlayAttach; clock?: { now(): number } }): void {
  const clock = deps.clock ?? { now: () => performance.timeOrigin + performance.now() };
  const bucket = new TokenBucket(PLAY_RATE.perSec, PLAY_RATE.burst, clock);
  let link: { send(frame: string): boolean; close(): void } | null = null;
  let state: "hello" | "attaching" | "open" | "closed" = "hello";
  const end = (code: number, why: string): void => {
    if (state === "closed") return;
    state = "closed";
    link?.close();
    link = null;
    try { ws.close(code, why); } catch { /* already closing */ }
  };
  const hello = setTimeout(() => end(4401, "no ticket"), PLAY_HELLO_MS);
  hello.unref();
  ws.onClose(() => {
    clearTimeout(hello);
    state = "closed";
    link?.close();
    link = null;
  });
  ws.onError(() => end(1011, "error"));
  ws.onMessage((frame) => {
    if (frame === null) return end(1003, "text only");
    if (Buffer.byteLength(frame) > SANDBOX_FRAME_MAX) return end(1009, "too big");
    if (state === "open") {
      if (!bucket.take()) return; // over the game's message rate: dropped, as the game's own socket drops it
      if (!link?.send(frame)) end(4404, "sandbox gone");
      return;
    }
    if (state !== "hello") return; // frames before the resume is answered are not queued
    clearTimeout(hello);
    let msg: { type?: unknown; token?: unknown };
    try {
      msg = JSON.parse(frame) as typeof msg;
    } catch {
      return end(4401, "no ticket");
    }
    const b = msg?.type === "resume" && typeof msg.token === "string" ? deps.tickets.take(msg.token) : undefined;
    if (!b) return end(4401, "no ticket");
    state = "attaching";
    void deps.attach(b, (f) => {
      if (state === "closed") return;
      if (f.startsWith('{"type":"session"')) {
        try {
          const t = (JSON.parse(f) as { token?: unknown }).token;
          if (typeof t === "string" && t) deps.tickets.admit(t, b);
        } catch { /* not a session frame after all */ }
      }
      ws.send(f);
    }, () => end(4404, "sandbox gone")).then((r) => {
      if (!r.ok) return end(4404, "sandbox gone");
      if (state === "closed") return r.link.close();
      link = r.link;
      state = "open";
    }, () => end(1011, "error"));
  });
}

/**
 * The console's play area: one ticket store over one sandbox pool, the play client's folder, and the page an add-on asks
 * for (addon-api 2.5.0 `SandboxService.playPage`). The console server answers the files and the socket through it.
 */
export class PlayHub {
  readonly tickets: PlayTickets;
  readonly maps: SandboxMapData;
  constructor(readonly pool: SandboxPool, readonly clientDir: string | undefined, now?: () => number, mapOpts?: SandboxMapDataOptions) {
    this.tickets = new PlayTickets(now);
    this.maps = new SandboxMapData(pool, mapOpts);
  }

  /** `label`: the draft's name, from the add-on (the page's marker text). */
  page(id: string, character: number, account: string, label?: string):
    | { ok: true; page: { status: 200; type: string; body: string } }
    | { ok: false; why: "missing" | "unavailable"; message: string } {
    const s = this.pool.status(id);
    if (!s) return { ok: false, why: "missing", message: `There is no running sandbox ${id}.` };
    const name = Number.isInteger(character) && character >= 1 ? this.pool.characterName(id, character) : undefined;
    if (name === undefined) return { ok: false, why: "missing", message: `There is no character ${character} in this sandbox.` };
    if (!this.clientDir) return { ok: false, why: "unavailable", message: "The play client is not built on this server." };
    // the socket's path is relative to the page (`<mount>/play/`), so the page needs no mount
    const meta: PlayMeta = { ws: "ws", ticket: this.tickets.mint({ account, sandbox: id, character }), name };
    if (label?.trim()) meta.label = label.trim();
    const key = this.maps.keyFor(id);
    if (key) meta.data = `data/${key}/`;
    const body = playPageHtml(this.clientDir, meta);
    if (body === undefined) return { ok: false, why: "unavailable", message: "The play client is not built on this server." };
    return { ok: true, page: { status: 200, type: "text/html; charset=utf-8", body } };
  }

  file(rest: string): { type: string; body: Buffer } | undefined {
    return this.clientDir ? playFile(this.clientDir, rest) : undefined;
  }

  /** Answers `<mount>/play/data/<rest>` (the sandbox's map files); `headers` go on every answer. */
  data(req: IncomingMessage, res: ServerResponse, rest: string, headers: Record<string, string>): Promise<void> {
    return this.maps.serve(req, res, rest, headers);
  }

  /** Runs an accepted play socket (its Origin already checked). */
  bridge(ws: PlaySocket): void {
    bridgePlaySocket(ws, {
      tickets: this.tickets,
      attach: async (b, onFrame, onEnd) => {
        const r = await this.pool.attach(b.sandbox, b.character, onFrame, onEnd);
        return r.ok ? r : { ok: false, message: r.message };
      },
    });
  }
}
