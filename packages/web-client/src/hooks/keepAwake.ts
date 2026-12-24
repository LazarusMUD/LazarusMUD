// SYS-platform-beta/ws-background-tab-freeze (owner s472 picked "warn + keep-awake"; mmud/docs/ideas/companions.md §6).
// A browser can freeze a hidden tab: no script, no pongs, so the characters in it stop until the tab is viewed. While a
// character is in the game this page holds a Web Lock, which desktop Chromium counts against freezing a background tab.
// Best effort: Safari and phones still freeze a hidden or locked page. The notice says so once per device.
// Host plumbing, no game effect (ADR-0021).
import { useEffect, useState } from "react";

export const LOCK_NAME = "lazarusmud-playing";
/**
 * localStorage key: the sleep notice was dismissed on this device. "1" = the plain notice, "2" = the one that names
 * Autopilot (offline play on), so a device that only saw the plain one sees the new sentence once.
 */
export const SLEEP_NOTICE_KEY = "lazarusmud.sleepNoticeSeen";
export const SLEEP_NOTICE_TEXT =
  "Your browser may pause the game while this tab is hidden or your screen is locked.";
/** The notice on a server with autopilot on (OFFPLAY; owner s477, SYS-platform-beta/offline-intentional-only). */
export const SLEEP_NOTICE_OFFLINE_TEXT = `${SLEEP_NOTICE_TEXT} Press Autopilot first to keep a run going.`;

/** Take the keep-awake lock; the returned function lets it go. A browser without Web Locks gets a no-op. */
export function holdKeepAwakeLock(locks: Pick<LockManager, "request"> | undefined): () => void {
  if (!locks?.request) return () => {};
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  // Shared: several tabs of the same account each hold their own; nothing waits on it.
  locks.request(LOCK_NAME, { mode: "shared" }, () => held).catch(() => {});
  return () => release?.();
}

/** Holds the lock while `playing`; releases it when that ends or the page unmounts. */
export function useKeepAwake(playing: boolean): void {
  useEffect(() => {
    if (!playing) return;
    return holdKeepAwakeLock(typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined);
  }, [playing]);
}

/** The notice version this device dismissed: 0 none, 1 the plain one, 2 the one naming Autopilot. */
export function seenLevel(raw: string | null): number {
  return raw === "2" ? 2 : raw === "1" ? 1 : 0;
}

function seen(): number {
  try {
    return seenLevel(localStorage.getItem(SLEEP_NOTICE_KEY));
  } catch {
    return 0;
  }
}

/**
 * Whether the one-time sleep notice still shows on this device, its text, and its dismiss. `offline`: the server has
 * autopilot on, so the notice names Autopilot.
 */
export function useSleepNotice(offline = false): [boolean, string, () => void] {
  const want = offline ? 2 : 1;
  const [level, setLevel] = useState(seen);
  const dismiss = () => {
    const next = Math.max(level, want);
    setLevel(next);
    try {
      localStorage.setItem(SLEEP_NOTICE_KEY, String(next));
    } catch {
      // Private mode: it shows again next time.
    }
  };
  return [level < want, offline ? SLEEP_NOTICE_OFFLINE_TEXT : SLEEP_NOTICE_TEXT, dismiss];
}
