/**
 * SYS-platform-beta/auth-account-lockout-dos (A2): wrong passwords typed elsewhere lock an account for strangers only. This
 * device keeps the key each sign-in earns (the `session` reply's `deviceKey`) and sends it with a password sign-in, so it is
 * never held by that lock. When the server asks a stranger for the Turnstile check (`challenge` on the refusal), the sign-in
 * form shows the check for that name until it signs in. The key only skips that lock: the password is still checked.
 */

const KEYS = "deviceKeys";
const CHALLENGE = "signInChallenge";
/** The account-wide lock's window (engine `accountFailureWindowMs`): a challenge mark older than this is stale. */
// cap: derived engine accountFailureWindowMs in packages/engine/src/net/server.ts
const CHALLENGE_TTL_MS = 60 * 60_000;

const low = (name: string) => name.trim().toLowerCase();

function readMap(storage: Storage | undefined, key: string): Record<string, unknown> {
  try {
    const raw = storage?.getItem(key);
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" ? v as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function writeMap(storage: Storage | undefined, key: string, map: Record<string, unknown>): void {
  try {
    storage?.setItem(key, JSON.stringify(map));
  } catch { /* storage off: the device is a stranger next time */ }
}

const local = (): Storage | undefined => { try { return localStorage; } catch { return undefined; } };
const session = (): Storage | undefined => { try { return sessionStorage; } catch { return undefined; } };

/** Keeps the key a sign-in to `name` earned. */
export function saveDeviceKey(name: string, key: unknown): void {
  if (typeof key !== "string" || !key || !name.trim()) return;
  const map = readMap(local(), KEYS);
  map[low(name)] = key;
  writeMap(local(), KEYS, map);
}

/** This device's key for `name`, or undefined. */
export function deviceKeyFor(name: string): string | undefined {
  const v = readMap(local(), KEYS)[low(name)];
  return typeof v === "string" ? v : undefined;
}

/** The server asked for the check before signing in to `name`. */
export function noteChallenge(name: string, now = Date.now()): void {
  if (!name.trim()) return;
  const map = readMap(session(), CHALLENGE);
  map[low(name)] = now;
  writeMap(session(), CHALLENGE, map);
}

/** True while a sign-in to `name` must carry the check. */
export function challengeNeeded(name: string, now = Date.now()): boolean {
  const at = readMap(session(), CHALLENGE)[low(name)];
  return typeof at === "number" && now - at < CHALLENGE_TTL_MS;
}

/** Signed in to `name`: no more check for it. */
export function clearChallenge(name: string): void {
  const map = readMap(session(), CHALLENGE);
  if (!(low(name) in map)) return;
  delete map[low(name)];
  writeMap(session(), CHALLENGE, map);
}
