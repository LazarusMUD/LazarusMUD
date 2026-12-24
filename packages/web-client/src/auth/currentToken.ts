import { isExpiredText } from "../hooks/expiredReplies.js";
import { loadSession } from "./session.js";
import { acquireTokenLock } from "./tokenLock.js";

/**
 * A request that only shows the stored token (a Realm list, an account request) can cross one that replaces it (the list read
 * again, a deleted character): the server then calls the token it was shown expired, though this page is still signed in. Such
 * a refusal is checked once: after any exchange under way has stored its token, a token that is no longer the one sent asks
 * again. The same token refused is the real end of the sign-in. A refused request did nothing, so asking again is safe.
 */
export async function withCurrentToken<T>(ask: (token: string) => Promise<T>, errorOf: (reply: T) => string | null | undefined, none: T): Promise<T> {
  const first = loadSession();
  if (!first) return none;
  const reply = await ask(first.token);
  if (!isExpiredText(errorOf(reply))) return reply;
  (await acquireTokenLock())();
  const now = loadSession();
  return now && now.token !== first.token ? ask(now.token) : reply;
}
