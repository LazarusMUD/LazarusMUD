// Hash routes (#/players/accounts): the console server serves one page, so deep links, the back button and a push
// notification's card (consolePush.ts openWindow("/#" + card)) all work without server routes.
import { useSyncExternalStore } from "react";

/** The old console's tab names (bookmarks, an installed phone's service worker) to their new pages. */
const LEGACY: Record<string, string> = {
  overview: "/overview",
  connections: "/players/online",
  accounts: "/players/accounts",
  moderation: "/players/reports",
  email: "/players/notices",
  liveops: "/game/live-ops",
  settings: "/game/options",
  gear: "/game/gear",
  setup: "/server/settings",
  signup: "/server/settings/sign-up",
  system: "/server/backups",
  danger: "/danger",
};

/** Pages that moved: an old link lands on the new one (SYS-platform-beta/editor-settings-with-addon). */
const MOVED: Record<string, string> = { "/server/settings/remote-builders": "/server/addons" };

/** The route in the hash, normalised: "#/a/b" and a legacy "#moderation" both work; anything else is the Overview. */
export function parseHash(hash: string): string {
  const h = hash.replace(/^#/, "");
  if (h.startsWith("/")) {
    const path = h.replace(/\/+$/, "") || "/overview";
    return MOVED[path] ?? path;
  }
  return LEGACY[h] ?? "/overview";
}

const subscribe = (f: () => void) => {
  window.addEventListener("hashchange", f);
  return () => window.removeEventListener("hashchange", f);
};
export const useRoute = (): string => useSyncExternalStore(subscribe, () => parseHash(location.hash));

/** Open a page; with `card`, scroll to the element with that id once the page has drawn it (up to 2 s). `found` runs on
 *  the element first (the console search unfolds and marks it). */
export function go(path: string, card?: string, found?: (el: HTMLElement) => void): void {
  if (parseHash(location.hash) !== path) location.hash = `#${path}`;
  if (!card) return;
  const until = Date.now() + 2000;
  const find = () => {
    const el = document.getElementById(card);
    if (el) { found?.(el); el.scrollIntoView({ block: found ? "center" : "start" }); }
    else if (Date.now() < until) requestAnimationFrame(find);
  };
  requestAnimationFrame(find);
}
