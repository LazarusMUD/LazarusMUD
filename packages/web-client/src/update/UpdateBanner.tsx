import { reloadPage } from "../embedded/embedded.js";
import { useSyncExternalStore } from "react";
import { BUILD_ID } from "../config.js";
import { CHECK_EVENT, POLL_MS, fetchLiveBuild, isStale } from "./version.js";

/**
 * One check for a newer build, shared by everyone who asks (the banner and the menu's Update row,
 * ux-replacements-first-pass): it polls while anyone is listening and stops for good once the build is stale.
 */
let stale = false;
const listeners = new Set<() => void>();
let stopChecking: (() => void) | null = null;

function startChecking() {
  let alive = true;
  const check = () => {
    if (document.visibilityState !== "visible") return;
    void fetchLiveBuild().then((live) => {
      if (!alive || stale || !isStale(BUILD_ID, live)) return;
      stale = true;
      stopChecking?.();
      for (const l of listeners) l();
    });
  };
  check();
  const timer = window.setInterval(check, POLL_MS);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("focus", check);
  window.addEventListener(CHECK_EVENT, check);
  stopChecking = () => {
    alive = false;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("focus", check);
    window.removeEventListener(CHECK_EVENT, check);
    stopChecking = null;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stale && !stopChecking) startChecking();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopChecking?.();
  };
}

/** True once the server is serving a different build from the one this page loaded. */
export function useUpdateAvailable(): boolean {
  return useSyncExternalStore(subscribe, () => stale, () => false);
}

/**
 * "New version available": shown on every screen once a deploy has landed. It never reloads
 * by itself (that would drop the game mid-fight); the player picks the moment with Update (guide §6.1).
 */
export function UpdateBanner() {
  const stale = useUpdateAvailable();
  if (!stale) return null;
  return (
    <div className="update-banner" role="status">
      A new version is ready.{" "}
      <button type="button" className="tbtn" onClick={reloadPage}>Update</button>
    </div>
  );
}
