/**
 * SYS-platform-beta/auth-account-lockout-dos (A2, owner s462: "challenge, known devices skip"): a device that has signed in to
 * an account holds a key for it, so wrong passwords typed elsewhere never lock that device out (OWASP's device cookie). The key
 * is an HMAC of the account id and its stored password hash: it needs no row, and every key of an account dies when its
 * password changes (a reset, a recovery code, a change), so a thief's device loses its trust with the password.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PlayerDatabase } from "../data/database.js";

/** The server setting that holds the secret; made on first use and never listed by any verb. */
export const DEVICE_KEY_SECRET_KEY = "deviceKeySecret";

export function deviceKeySecret(db: PlayerDatabase): string {
  let secret = db.settings.serverSettings()[DEVICE_KEY_SECRET_KEY];
  if (!secret) {
    secret = randomBytes(32).toString("base64url");
    db.settings.setServerSetting(DEVICE_KEY_SECRET_KEY, secret);
  }
  return secret;
}

/** The key a device that signed in to this account keeps. */
export function deviceKeyFor(secret: string, account: { id: number; password: string }): string {
  return createHmac("sha256", secret).update(`device:${account.id}:${account.password}`).digest("base64url");
}

/** True when `key` is this account's device key now (constant time). */
export function deviceKeyMatches(secret: string, account: { id: number; password: string }, key: unknown): boolean {
  if (typeof key !== "string" || key.length === 0 || key.length > 64) return false;
  const want = Buffer.from(deviceKeyFor(secret, account));
  const got = Buffer.from(key);
  return got.length === want.length && timingSafeEqual(got, want);
}
