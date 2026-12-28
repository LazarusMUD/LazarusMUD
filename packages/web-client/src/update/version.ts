import { EMBEDDED } from "../embedded/embedded.js";

/** This page's build (`VITE_BUILD_ID`), compared with the live one; also stamped into bug reports (re-exported by config.ts). */
export const BUILD_ID: string = import.meta.env.VITE_BUILD_ID ?? "dev";

/** Written by the build next to index.html (`vite.config.ts` `versionFile`): `{ "build": "<VITE_BUILD_ID>" }`. */
export const VERSION_PATH = "/version.json";
/** The play page's, relative to the page (`<mount>/play/version.json`). */
export const PLAY_VERSION_PATH = "version.json";

/** Asks every mounted `useUpdateAvailable` to check now (the game socket just connected). */
export const CHECK_EVENT = "lazarusmud:check-version";
/** A frozen PWA wakes through `visibilitychange`; this catches a tab left open in the foreground. */
// cap: engineering version check poll
export const POLL_MS = 5 * 60_000;

/**
 * The build the server is serving now, or null when it can't be told: no file (a dev server
 * answers with index.html), a network error, or a Cloudflare Access login page instead of JSON.
 */
export async function fetchLiveBuild(fetchFn: typeof fetch = fetch, embedded = EMBEDDED !== null): Promise<string | null> {
  // editor-sandbox-play-map-fetch: the sandbox play page asks its own build's file, relative to the page (core serves it from the
  // play build's folder with CORS); a play build made without VITE_BUILD_ID has none, and the 404 is no answer. Its Update
  // goes through the editor's panel (`reloadPage`).
  try {
    const res = await fetchFn(`${embedded ? PLAY_VERSION_PATH : VERSION_PATH}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const build = (body as { build?: unknown } | null)?.build;
    return typeof build === "string" && build !== "" ? build : null;
  } catch {
    return null;
  }
}

/** Stale only on a positive answer: an unknown live build never prompts. */
export function isStale(current: string, live: string | null): boolean {
  return live !== null && live !== current;
}

export function requestVersionCheck(): void {
  window.dispatchEvent(new Event(CHECK_EVENT));
}
