import type { EmailLinkAction } from "../hooks/accountApi.js";

/**
 * A mail link that opened the client: `#unsubscribe=<t>` or `#reset=<t>` (email-pack.md §5). A `#verify=<t>` link from before
 * email codes still goes to the server, which says it no longer works and to sign in for a code (email-code-signup).
 */
export interface EmailLink {
  action: EmailLinkAction;
  token: string;
}

const ACTIONS: readonly string[] = ["verify", "unsubscribe", "reset"];

/** Parse a `location.hash`; null for anything that is not one of the three links with a non-empty token. */
export function parseEmailLink(hash: string): EmailLink | null {
  const m = /^#(verify|unsubscribe|reset)=([^&\s]+)$/.exec(hash);
  if (!m || !ACTIONS.includes(m[1]!)) return null;
  let token = m[2]!;
  try {
    token = decodeURIComponent(token);
  } catch {
    /* keep the raw text: the server will refuse a bad token */
  }
  return { action: m[1] as EmailLinkAction, token };
}

/**
 * Read the mail link from the page's hash and drop the hash from the URL at once, so the token stays out of history, bookmarks
 * and the address bar. Returns null (and leaves the URL alone) when there is no link.
 */
export function takeEmailLink(loc: Pick<Location, "hash" | "pathname" | "search"> = window.location, hist: Pick<History, "replaceState" | "state"> = window.history): EmailLink | null {
  const link = parseEmailLink(loc.hash);
  if (link) hist.replaceState(hist.state, "", loc.pathname + loc.search);
  return link;
}

let taken: { link: EmailLink | null } | null = null;

/** `takeEmailLink` once per page load: a second call (React StrictMode runs initialisers twice) gets the same answer. */
export function takeEmailLinkOnce(): EmailLink | null {
  if (!taken) taken = { link: takeEmailLink() };
  return taken.link;
}

/** Test hook. */
export function resetEmailLinkOnce(): void {
  taken = null;
}
