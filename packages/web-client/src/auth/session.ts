/**
 * The session token (SYS-platform-beta/session-token). The server hands one out after every
 * successful sign-in and resume; the client keeps only `{token, expiresAt}` for the tab and
 * never the password. Every access is guarded: storage can be missing or blocked, and the client
 * then falls back to asking for the password.
 */
export const SESSION_KEY = "session";

export interface StoredSession {
  token: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

type StorageGetter = () => Storage;
const tabStorage: StorageGetter = () => sessionStorage;

export function saveSession(s: StoredSession, storage: StorageGetter = tabStorage): void {
  try {
    storage().setItem(SESSION_KEY, JSON.stringify({ token: s.token, expiresAt: s.expiresAt }));
  } catch {
    // Blocked or full: this connection works, a page reload will ask for the password again.
  }
}

/** The stored token if it exists and has not expired; an expired or malformed one is dropped. */
export function loadSession(now: number = Date.now(), storage: StorageGetter = tabStorage): StoredSession | null {
  try {
    const raw = storage().getItem(SESSION_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StoredSession> | null;
    if (v && typeof v.token === "string" && v.token.length > 0 && typeof v.expiresAt === "number" && v.expiresAt > now) {
      return { token: v.token, expiresAt: v.expiresAt };
    }
    storage().removeItem(SESSION_KEY);
  } catch {
    // Unreadable: treated as no token.
  }
  return null;
}

export function clearSession(storage: StorageGetter = tabStorage): void {
  try {
    storage().removeItem(SESSION_KEY);
  } catch {
    // Nothing stored that we could reach.
  }
}

/** Earlier builds kept the plaintext password in sessionStorage; remove it wherever it survives. */
export function removeLegacyPassword(storage: StorageGetter = tabStorage): void {
  try {
    storage().removeItem("password");
  } catch {
    // Nothing to remove.
  }
}
