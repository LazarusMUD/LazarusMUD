/**
 * SYS-platform-beta/account-stay-signed-in (design mmud/docs/ideas/stay-signed-in.md; owner s521: box ticked by default,
 * 30 days from last use, 90-day hard cap). Sign-in plumbing, not game content (ADR-0021).
 *
 * "Keep me signed in on this device": a device token in an httpOnly cookie, path-limited to `DEVICE_LOGIN_PATH`, that a page
 * load with no tab token trades for a fresh tab token. Only its SHA-256 is stored (database.ts `device_logins`). Each use
 * rotates it; a rotated-out token presented again after `REUSE_GRACE_MS` revokes its whole chain (a stolen copy). It ends at
 * sign-out on that device, a password change elsewhere, a reset or recovery code, the device list's sign-out, an idle month
 * or the cap.
 */
import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";

export { DEVICE_LOGIN_PATH } from "@lazarus/protocol/deviceLogin";
import { DEVICE_LOGIN_PATH } from "@lazarus/protocol/deviceLogin";
export const DEVICE_COOKIE = "lmud_keep";
/**
 * The page-readable hint beside it (no secret: just "1"), on every path with the same life, so a page load only asks the
 * route when a kept sign-in exists (no request, and no 401, for everyone else).
 */
export const HINT_COOKIE = "lmud_kept";
/** Slides from each use. */
// cap: abuse remembered-device idle lifetime
export const KEEP_IDLE_MS = 30 * 24 * 60 * 60_000;
/** From the password sign-in that started the chain; never extended. */
// cap: abuse remembered-device absolute lifetime
export const KEEP_CAP_MS = 90 * 24 * 60 * 60_000;
/** The one-time grant a password sign-in hands the page, to be traded for the cookie. */
// cap: abuse remembered-device grant window
export const KEEP_GRANT_MS = 60_000;
/**
 * Two tabs (or a reload racing a slow answer) may present the same token at once: the second, inside this window, gets a
 * tab token without a rotation (the browser already holds the successor). Later, the same token is a replay.
 */
// cap: engineering same token twice treated as a tab race
export const REUSE_GRACE_MS = 60_000;
/** The largest request body the route reads. */
// cap: input sign-in request body size
export const MAX_BODY_BYTES = 2048;

export const newDeviceToken = (): string => randomBytes(32).toString("base64url");
export const newChainId = (): string => randomBytes(12).toString("hex");

/** The device token in the request's cookies, if any. */
export function readDeviceCookie(req: IncomingMessage): string | null {
  const raw = req.headers.cookie;
  if (typeof raw !== "string") return null;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== DEVICE_COOKIE) continue;
    const v = part.slice(eq + 1).trim();
    return /^[A-Za-z0-9_-]{20,100}$/.test(v) ? v : null;
  }
  return null;
}

/** A plain-HTTP local host (localhost mode, dev): browsers differ on Secure cookies there, so it is left off. */
function isLocalHost(req: IncomingMessage): boolean {
  const host = String(req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/** Set-Cookie for `token` living `maxAgeMs`, and its hint; `token` null clears both. */
export function deviceCookieHeader(req: IncomingMessage, token: string | null, maxAgeMs = 0): string[] {
  const age = `Max-Age=${token ? Math.max(0, Math.floor(maxAgeMs / 1000)) : 0}`;
  const tail = isLocalHost(req) ? ["SameSite=Strict"] : ["SameSite=Strict", "Secure"];
  return [
    [`${DEVICE_COOKIE}=${token ?? ""}`, `Path=${DEVICE_LOGIN_PATH}`, age, "HttpOnly", ...tail].join("; "),
    [`${HINT_COOKIE}=${token ? "1" : ""}`, "Path=/", age, ...tail].join("; "),
  ];
}

/**
 * CSRF: SameSite=Strict already keeps the cookie off cross-site requests; the Origin must also be the game's own (the
 * configured client origin, or this request's own host when none is configured, as in dev). A request with no Origin
 * (not a browser's fetch) is refused.
 */
export function originAllowed(req: IncomingMessage, allowedOrigin: string | undefined): boolean {
  const origin = req.headers.origin;
  if (typeof origin !== "string" || origin === "" || origin === "null") return false;
  if (allowedOrigin) return origin === allowedOrigin;
  try {
    return new URL(origin).host === String(req.headers.host ?? "");
  } catch {
    return false;
  }
}

/** The JSON body (an object), or null when it is too big, not JSON or not an object. */
export function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    let done = false;
    const finish = (v: Record<string, unknown> | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        finish(null);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (size === 0) return finish({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
        finish(v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
      } catch {
        finish(null);
      }
    });
    req.on("error", () => finish(null));
  });
}

/** One-time grants, in memory (a restart ends them: that sign-in is simply not kept). */
export class KeepGrants {
  private readonly grants = new Map<string, { accountId: number; device: { id: string; label: string; createdAt: string }; until: number }>();

  issue(accountId: number, device: { id: string; label: string; createdAt: string }, now: number): string {
    for (const [g, e] of this.grants) if (e.until <= now) this.grants.delete(g);
    const grant = randomBytes(24).toString("base64url");
    this.grants.set(grant, { accountId, device, until: now + KEEP_GRANT_MS });
    return grant;
  }

  /** Spends the grant: the account and device it was for, or undefined (unknown, spent or expired). */
  take(grant: unknown, now: number): { accountId: number; device: { id: string; label: string; createdAt: string } } | undefined {
    if (typeof grant !== "string" || grant.length > 64) return undefined;
    const e = this.grants.get(grant);
    this.grants.delete(grant);
    return e && e.until > now ? { accountId: e.accountId, device: e.device } : undefined;
  }
}
