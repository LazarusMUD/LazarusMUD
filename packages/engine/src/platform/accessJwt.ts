/**
 * SYS-platform-beta/console-on-phone (owner s410: Cloudflare Access, not WARP): the console's phone route. Cloudflare Tunnel
 * carries `https://<phone address>` to the console's Unix socket (`consoleSocketPath`), and Cloudflare Access stands in
 * front of that name. Access signs every request it lets through (`Cf-Access-Jwt-Assertion`, RS256). The console checks
 * that signature against the team's public keys, the issuer (the team domain) and the audience (the Access application's
 * AUD tag) on every request that arrives on the socket, and that the signed-in email is one the sysop named. A missing or misset Access policy therefore leaves the console
 * shut, not open. Requests on 127.0.0.1 never need it.
 * Cloudflare's reference: developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
 */
import { createPublicKey, verify, type KeyObject, type webcrypto } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";

export interface AccessConfig {
  /** `myteam.cloudflareaccess.com` (no scheme). */
  team: string;
  /** The Access application's Application Audience (AUD) tag. */
  aud: string;
  /**
   * Lower-cased addresses allowed in, even if the Access policy lets more through. Empty = whoever the Access policy lets
   * through (SYS-platform-beta/console-remote-access, owner s416: the list is optional, a second lock).
   */
  emails: string[];
}

/** The team and AUD (emails optional), or undefined while either is empty (then the remote route stays off: no socket). */
export function accessConfig(env: Record<string, string | undefined>): AccessConfig | undefined {
  const team = (env.ADMIN_CONSOLE_ACCESS_TEAM ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  const aud = (env.ADMIN_CONSOLE_ACCESS_AUD ?? "").trim();
  const emails = (env.ADMIN_CONSOLE_ACCESS_EMAILS ?? "").split(/[\s,]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  return team && aud ? { team, aud, emails } : undefined;
}

/** The console's phone socket, under the data folder; compose.yaml mounts this folder read-only into the tunnel. */
export const consoleSocketDir = (dataDir: string): string => join(dataDir, "console-socket");
export const consoleSocketPath = (dataDir: string): string => join(consoleSocketDir(dataDir), "console.sock");
/** SYS-platform-beta/editor-remote-builders: the builders' door, beside the phone route in the same tunnel-mounted folder. */
export const builderSocketPath = (dataDir: string): string => join(consoleSocketDir(dataDir), "builders.sock");

export type AccessFetch = (url: string) => Promise<{ status: number; text(): Promise<string> }>;

export interface AccessVerdict {
  ok: boolean;
  /** Why not, for the log (never shown to the caller). */
  why?: string;
  email?: string;
  /** When Access signed the person in (seconds), for a later fresh-sign-in rule. */
  iat?: number;
}

const b64url = (s: string): Buffer => Buffer.from(s, "base64url");
/** Refetch the keys at most this often when a token names a key we do not have (Cloudflare rotates them every 6 weeks). */
// cap: engineering key refetch floor
const REFETCH_MIN_MS = 60_000;
// cap: engineering key cache age
const KEYS_MAX_AGE_MS = 60 * 60_000;
/** Clock skew allowed on exp/nbf. */
const SKEW_S = 60;

/** A checker with its own key cache. `now` in ms. */
export function createAccessVerifier(cfg: AccessConfig, o: { fetch?: AccessFetch; now?: () => number } = {}) {
  const doFetch: AccessFetch = o.fetch ?? ((url) => globalThis.fetch(url, { redirect: "error", signal: AbortSignal.timeout(10_000) }));
  const now = o.now ?? Date.now;
  const issuer = `https://${cfg.team}`;
  let keys = new Map<string, KeyObject>();
  let fetchedAt = -Infinity;

  async function refresh(): Promise<void> {
    if (now() - fetchedAt < REFETCH_MIN_MS) return;
    fetchedAt = now();
    const r = await doFetch(`${issuer}/cdn-cgi/access/certs`);
    if (r.status !== 200) throw new Error(`Access keys: HTTP ${r.status}`);
    const body = JSON.parse(await r.text()) as { keys?: (webcrypto.JsonWebKey & { kid?: string })[] };
    const next = new Map<string, KeyObject>();
    for (const k of body.keys ?? []) {
      if (k.kty !== "RSA" || !k.kid) continue;
      next.set(k.kid, createPublicKey({ key: k, format: "jwk" }));
    }
    if (next.size === 0) throw new Error("Access keys: none in the answer");
    keys = next;
  }

  return async function check(token: string | string[] | undefined): Promise<AccessVerdict> {
    if (typeof token !== "string" || token === "") return { ok: false, why: "no Access token" };
    const parts = token.split(".");
    if (parts.length !== 3) return { ok: false, why: "malformed token" };
    let header: { alg?: string; kid?: string };
    let claims: { iss?: string; aud?: string | string[]; exp?: number; nbf?: number; iat?: number; email?: string };
    try {
      header = JSON.parse(b64url(parts[0]).toString("utf8"));
      claims = JSON.parse(b64url(parts[1]).toString("utf8"));
    } catch {
      return { ok: false, why: "malformed token" };
    }
    // JSON.parse also yields null / numbers / arrays: anything but a plain object is malformed, not a TypeError.
    const isObj = (v: unknown): boolean => typeof v === "object" && v !== null && !Array.isArray(v);
    if (!isObj(header) || !isObj(claims)) return { ok: false, why: "malformed token" };
    if (header.alg !== "RS256" || !header.kid) return { ok: false, why: `alg ${header.alg ?? "none"}` };
    try {
      if (!keys.has(header.kid) || now() - fetchedAt > KEYS_MAX_AGE_MS) await refresh();
    } catch (e) {
      if (!keys.has(header.kid)) return { ok: false, why: (e as Error).message };
    }
    const key = keys.get(header.kid);
    if (!key) return { ok: false, why: "unknown key" };
    if (!verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), key, b64url(parts[2]))) return { ok: false, why: "bad signature" };
    const t = now() / 1000;
    if (claims.iss !== issuer) return { ok: false, why: "wrong issuer" };
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(cfg.aud)) return { ok: false, why: "wrong audience" };
    if (typeof claims.exp !== "number" || claims.exp + SKEW_S < t) return { ok: false, why: "expired" };
    if (typeof claims.nbf === "number" && claims.nbf - SKEW_S > t) return { ok: false, why: "not yet valid" };
    const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
    if (cfg.emails.length && !cfg.emails.includes(email)) return { ok: false, why: `email not allowed: ${email || "none"}` };
    return { ok: true, email, iat: claims.iat };
  };
}

/** The folder of install files (icons, manifest) the phone route serves without a sign-in; the guide's Access Bypass names it. */
export const PWA_PUBLIC = "/pwa/";

/**
 * The socket's request handler: a request reaches the console (`console.emit("request")`) only when it names the phone
 * address and carries a token `check` accepts; anything else is a bare 403. The body stays paused until then, so nothing is lost.
 */
export function phoneRouteListener(
  consoleServer: { emit(event: "request", req: IncomingMessage, res: ServerResponse): boolean },
  check: (token: string | string[] | undefined) => Promise<AccessVerdict>,
  phoneHost: string,
  log: (why: string) => void,
  isPublic: (path: string) => boolean = () => false,
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    void (async () => {
      let v: AccessVerdict;
      try {
        // The Home Screen icon and the manifest (PWA_PUBLIC): a phone fetches them without the sign-in. A plain GET or
        // HEAD for exactly one of those files, with no query, passes; everything else still needs the token.
        const url = req.url ?? "";
        const open = (req.method === "GET" || req.method === "HEAD") && !url.includes("?") && url.startsWith(PWA_PUBLIC) && isPublic(url);
        v = req.headers.host !== phoneHost ? { ok: false, why: "wrong host" } : open ? { ok: true } : await check(req.headers["cf-access-jwt-assertion"]);
      } catch (e) {
        v = { ok: false, why: `check threw: ${(e as Error).message}` }; // never an unhandled rejection: fail closed
      }
      if (!v.ok) {
        log(v.why ?? "refused");
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        res.end("forbidden\n");
        return;
      }
      consoleServer.emit("request", req, res);
    })();
  };
}

/**
 * SYS-platform-beta/console-on-phone (owner s411: the sysop never looks these up). An unsigned visit to an address that
 * Cloudflare Access guards is redirected to `https://<team>.cloudflareaccess.com/cdn-cgi/access/login/<address>?kid=<AUD>`:
 * the team domain is the redirect's host and `kid` is the application's AUD tag (checked s411 on a live Access app: `kid`
 * equals the `aud` of the signed `meta` in the same redirect, 64 hex). Returns them, or null when the reply is anything
 * else (no Access application on that address). The redirect comes from Cloudflare's edge for the sysop's own domain; a
 * wrong value would only make every token fail the check (fails shut), never let one in.
 */
export function readAccessRedirect(host: string, status: number, location: string | null | undefined): { team: string; aud: string } | null {
  if (status < 300 || status > 399 || !location) return null;
  let u: URL;
  try { u = new URL(location); } catch { return null; }
  const team = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)) return null;
  if (u.pathname.toLowerCase() !== `/cdn-cgi/access/login/${host.toLowerCase()}`) return null;
  const aud = u.searchParams.get("kid") ?? "";
  return /^[A-Za-z0-9]{16,128}$/.test(aud) ? { team, aud } : null;
}
