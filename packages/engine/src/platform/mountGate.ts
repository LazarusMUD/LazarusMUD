/**
 * The request gate in front of an add-on's mount, shared by the admin console (adminConsole.ts) and the editor on a builder's
 * own computer (admin/editorLocal.ts; SYS-platform-beta/editor-local-app), so both have the same guards: the loopback Host
 * check, a write's Origin and X-Requested-With checks, body caps, core's security headers, and the sandbox play area's
 * files and socket. Who is signed in is each server's own matter. Host plumbing, no game behaviour (ADR-0021).
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { consoleClientAddress } from "../admin/consoleClient.js";
import { SANDBOX_FRAME_MAX } from "../content/sandboxHost.js";
import { mountPageCsp, playCsp, playOriginOk, playPath, type PlayHub } from "../content/sandboxPlay.js";
import { createPlaySocketServer } from "../net/transports/playSocket.js";
import type { AddonMountRequest, ConsoleMount, ConsoleMounts } from "./adminConsole.js";
import { playFrameAncestors, type createDoorLimiter } from "./builderDoor.js";

/** What a program with an API key sends as X-Requested-With on a write (editor-api-mcp): `api`, or `mcp` from the MCP command. */
export const KEY_CLIENTS = { "lazarusmud-api": "api", "lazarusmud-mcp": "mcp" } as const;

/** Headers an add-on may not set: the console's own security headers stand. */
const ADDON_HEADER_DENY = new Set(["content-security-policy", "x-content-type-options", "referrer-policy", "set-cookie"]);

export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const raw = part.slice(i + 1).trim();
    // A malformed escape ("a=%") once threw in the request listener and stopped the console (s692 review): keep it raw.
    try { out[part.slice(0, i).trim()] = decodeURIComponent(raw); } catch { out[part.slice(0, i).trim()] = raw; }
  }
  return out;
}

/**
 * The port of a loopback Host header, any port: an ssh forward lands on whatever local port the sysop picked
 * (`ssh -L 3611:localhost:3600` when their own computer runs a console on 3600; SYS-platform-beta/console-remote-local-port-busy).
 * The name is the rebinding guard (a rebinding page has its own name here); posts must also come from that same origin.
 */
export function loopbackPort(host: string | undefined): number | undefined {
  const m = /^(?:127\.0\.0\.1|localhost):(\d{1,5})$/.exec(host ?? "");
  const port = m ? Number(m[1]) : 0;
  return port >= 1 && port <= 65535 ? port : undefined;
}

/** The Host header names this console on loopback (any port), or the phone console's web address. */
export function hostOk(host: string | undefined, phoneHost?: string): boolean {
  return loopbackPort(host) !== undefined || (!!phoneHost && host === phoneHost);
}

/** A post's Origin is the page the request was sent to: http plus the loopback Host, or the phone's https name. */
export function originOk(origin: string | undefined, host: string | undefined, phoneHost?: string): boolean {
  if (phoneHost && host === phoneHost) return origin === `https://${phoneHost}`;
  return loopbackPort(host) !== undefined && origin === `http://${host}`;
}

export const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; font-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

export function send(res: ServerResponse, status: number, type: string, body: string | Buffer, extra: Record<string, string | string[]> = {}): void {
  res.writeHead(status, { "Content-Type": type, ...SECURITY_HEADERS, ...extra });
  res.end(body);
}
export const sendJson = (res: ServerResponse, status: number, body: unknown) => send(res, status, "application/json; charset=utf-8", JSON.stringify(body));

export async function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface MountGateOptions {
  mounts: ConsoleMounts | undefined;
  /** The console's phone name; absent = loopback only. */
  phoneHost?: string;
  play?: PlayHub;
  /** The builders' door's limiter; absent = this server opens no door. */
  doorLimiter?: ReturnType<typeof createDoorLimiter>;
}

export function createMountGate(opts: MountGateOptions) {
  const { mounts, phoneHost, doorLimiter } = opts;
  const postOk = (req: IncomingMessage, door?: string) =>
    (door ? req.headers.origin === `https://${door}` : originOk(req.headers.origin, req.headers.host, phoneHost)) &&
    req.headers["x-requested-with"] === "lazarusmud-console";
  /** Where a path falls in a `signIn` mount's play area (editor-sandbox-play S2), or null. */
  const playAt = (pathname: string) => {
    for (const m of mounts?.signInMounts?.() ?? []) {
      const p = playPath(pathname, m);
      if (p) return p;
    }
    return null;
  };
  const keyClient = (req: IncomingMessage): "api" | "mcp" | undefined => {
    const x = req.headers["x-requested-with"];
    return typeof x === "string" && Object.hasOwn(KEY_CLIENTS, x) ? KEY_CLIENTS[x as keyof typeof KEY_CLIENTS] : undefined;
  };
  /**
   * addon-host-core H2: a request under a loaded add-on's mount; a write takes the console's POST checks (with `key`, the
   * KEY_CLIENTS X-Requested-With instead of the Origin check, as for the editor's keys). addon-api 1.17.0: `owner` false
   * (signed out) only for a mount with its own sign-in; undefined back = the caller's answer ("sent" when this sent one).
   */
  const askMount = async (mount: ConsoleMount, req: IncomingMessage, res: ServerResponse, url: URL, owner: boolean, key?: { secret: string; via: "api" | "mcp" }, door?: string): Promise<"sent" | undefined> => {
    // editor-sandbox-play S2 (§17.3): under `<mount>/play/` every answer has an opaque origin (T3); core serves the play
    // client's public files itself (CORS for that origin) and the socket only as an upgrade. ADR-0039 Amendment 2 (owner
    // s791, twice): the editor may frame these answers and nothing else of it, at the door and on the console's own address.
    const play = playAt(url.pathname);
    const signIns = mounts?.signInMounts?.() ?? [];
    // S3: a sign-in mount's own pages may frame its play page (and only same-origin frames); other mounts keep the console's.
    const playHeaders: Record<string, string> = play ? { "Content-Security-Policy": playCsp(SECURITY_HEADERS["Content-Security-Policy"], playFrameAncestors(url.pathname, signIns)) }
      : signIns.some((m) => m.startsWith("/") && (url.pathname === m || url.pathname.startsWith(`${m}/`))) ? { "Content-Security-Policy": mountPageCsp(SECURITY_HEADERS["Content-Security-Policy"]) } : {};
    if (play?.kind === "ws") {
      send(res, 426, "text/plain", "upgrade required\n", playHeaders);
      return "sent";
    }
    if (play?.kind === "data" && (req.method === "GET" || req.method === "HEAD") && !key && opts.play) {
      await opts.play.data(req, res, play.rest, { ...SECURITY_HEADERS, ...playHeaders, "Access-Control-Allow-Origin": "*" });
      return "sent";
    }
    if (play?.kind === "file" && req.method === "GET" && !key) {
      const f = opts.play?.file(play.rest);
      // a missing file is a plain 404 the opaque-origin page can read (a play build without VITE_BUILD_ID has no version.json,
      // and the client skips the version check on a 404; without CORS it saw a refusal instead: sandbox play live pass, U s808)
      if (!f) send(res, 404, "text/plain", "not found\n", { ...playHeaders, "Access-Control-Allow-Origin": "*" });
      else send(res, 200, f.type, f.body, { ...playHeaders, "Access-Control-Allow-Origin": "*" });
      return "sent";
    }
    // The builders' door (editor-remote-builders) is always HTTPS through the tunnel, as the phone route is.
    const https = !!door || (!!phoneHost && req.headers.host === phoneHost);
    const address = consoleClientAddress(https, req.headers["cf-connecting-ip"], req.socket);
    const port = https ? undefined : loopbackPort(req.headers.host);
    const base: Omit<AddonMountRequest, "body"> = {
      method: req.method ?? "", pathname: url.pathname, query: url.searchParams, owner, headers: req.headers,
      cookies: parseCookies(req.headers.cookie), site: { ...(port !== undefined ? { port } : {}), https, ...(door ? { door: true as const } : {}) },
      client: { ...(address ? { address } : {}), https, ...(req.headers.host ? { host: req.headers.host } : {}) },
      ...(key ? { key } : {}),
    };
    let body: string | undefined;
    if (req.method !== "GET") {
      if (key ? !keyClient(req) : !postOk(req, door)) {
        sendJson(res, 403, { error: "cross-site request refused" });
        return "sent";
      }
      try {
        body = await readBody(req, mount.bodyMax(base));
      } catch {
        sendJson(res, 413, { error: "body too large" });
        return "sent";
      }
    }
    const r = await mount.serve({ ...base, ...(body !== undefined ? { body } : {}) });
    if (!r) return undefined;
    const headers: Record<string, string | string[]> = Object.fromEntries(Object.entries(r.headers ?? {}).filter(([k]) => !ADDON_HEADER_DENY.has(k.toLowerCase())));
    if (r.cookies?.length) headers["Set-Cookie"] = r.cookies;
    send(res, r.status, r.type, r.body, { ...headers, ...playHeaders });
    return "sent";
  };
  // editor-sandbox-play S2 (§17.3, §17.4 T1, T2, T9): the play socket, on the console's address and at the door. Origin
  // `null` (the play page's opaque origin) or the address's own; the ticket is checked on the first frame (sandboxPlay.ts).
  const playSockets = createPlaySocketServer(SANDBOX_FRAME_MAX);
  const playUpgrade = (door?: string) => (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on("error", () => socket.destroy());
    const refuse = (code: number, text: string): void => void socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (door && req.headers.host !== door) return refuse(421, "Misdirected Request");
    if (door && !doorLimiter?.take(consoleClientAddress(true, req.headers["cf-connecting-ip"], req.socket))) return refuse(429, "Too Many Requests");
    let pathname: string;
    try {
      pathname = new URL(req.url ?? "/", "http://upgrade.invalid").pathname;
    } catch {
      return refuse(400, "Bad Request");
    }
    if (!opts.play || playAt(pathname)?.kind !== "ws") return refuse(404, "Not Found");
    const origin = req.headers.origin;
    const own = door ? playOriginOk(origin, `https://${door}`) : origin === "null" || originOk(origin, req.headers.host, phoneHost);
    if (!own) return refuse(403, "Forbidden");
    const hub = opts.play;
    playSockets.accept(req, socket, head, (ws) => hub.bridge(ws));
  };
  return { askMount, keyClient, playAt, playUpgrade, postOk };
}
