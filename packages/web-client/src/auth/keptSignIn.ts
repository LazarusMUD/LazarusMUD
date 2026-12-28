/**
 * SYS-platform-beta/account-stay-signed-in (design mmud/docs/ideas/stay-signed-in.md; owner s521: the box starts ticked,
 * 30 days from last use, 90-day cap). "Keep me signed in on this device": the server keeps a device token in an httpOnly
 * cookie on `/auth/device` (engine platform/deviceLogin.ts). Page scripts never see it: this module only asks the route to
 * set it (with the one-time grant a kept sign-in's `session` carries), to trade it for a tab token, or to forget it.
 */

import { DEVICE_LOGIN_PATH } from "@lazarus/protocol/deviceLogin";
export { DEVICE_LOGIN_PATH };
const PREF_KEY = "keepSignedIn";
/** A page load's automatic exchange is tried at most this often (a refused resume must not loop back into one). */
// cap: engineering wait before retrying the kept sign-in exchange
export const EXCHANGE_RETRY_MS = 10 * 60_000;

export interface KeptExchange {
  name: string;
  token: string;
  expiresAt: number;
  deviceKey?: string;
  turnstile?: unknown;
}

let lastExchangeAt = -Infinity;
/** Explicitly signed out on this page: no exchange until the next sign-in (the forget may still be on its way). */
let signedOut = false;

/** The box's state: ticked unless this browser last unticked it (a per-browser convenience; storage may be blocked). */
export function keepWanted(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setKeepWanted(on: boolean): void {
  try {
    localStorage.setItem(PREF_KEY, on ? "1" : "0");
  } catch { /* blocked: the default (ticked) applies next time */ }
}

/** The server's page-readable hint (`lmud_kept=1`, no secret) that this browser holds a kept sign-in. */
export function hasKeptHint(): boolean {
  try {
    return typeof document !== "undefined" && /(?:^|;\s*)lmud_kept=1(?:;|$)/.test(document.cookie);
  } catch {
    return false;
  }
}

function post(action: string, extra: Record<string, unknown> = {}): Promise<Response | null> {
  if (typeof fetch !== "function") return Promise.resolve(null);
  return fetch(DEVICE_LOGIN_PATH, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...extra }),
  }).catch(() => null);
}

/** A kept sign-in's `session` carried a grant: have the server set the device cookie. Failure just means not kept. */
export function bindKept(grant: unknown): void {
  if (typeof grant !== "string" || !grant) return;
  signedOut = false;
  void post("bind", { grant });
}

/**
 * A page with no tab token: trade the device cookie (if any) for one. Null when there is none, it was refused, the route is
 * unreachable, this page signed out, or one was tried in the last `EXCHANGE_RETRY_MS`.
 */
export async function exchangeKept(now: number = Date.now()): Promise<KeptExchange | null> {
  if (signedOut || !hasKeptHint() || now - lastExchangeAt < EXCHANGE_RETRY_MS) return null;
  lastExchangeAt = now;
  const r = await post("exchange");
  if (!r || r.status !== 200) return null;
  try {
    const v = (await r.json()) as Partial<KeptExchange> | null;
    if (v && typeof v.name === "string" && v.name && typeof v.token === "string" && v.token && typeof v.expiresAt === "number") {
      return { name: v.name, token: v.token, expiresAt: v.expiresAt, ...(typeof v.deviceKey === "string" ? { deviceKey: v.deviceKey } : {}), ...(v.turnstile ? { turnstile: v.turnstile } : {}) };
    }
  } catch { /* not JSON: treated as none */ }
  return null;
}

/** Sign out on this device: the kept sign-in ends with it. */
export function forgetKept(): void {
  signedOut = true;
  void post("forget");
}

/** Test hook. */
export function resetKeptState(): void {
  lastExchangeAt = -Infinity;
  signedOut = false;
}
