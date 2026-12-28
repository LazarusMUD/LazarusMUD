/**
 * The stored session token is single-use: every `resume` consumes it and the server sends the next one (engine
 * `issueSessionToken`). With several characters online in one window (companions.md §8, one socket each), two sockets
 * resuming at once would both present the same token and the second would be refused as expired. Every exchange that
 * spends the token takes this lock first, reads the token inside it, and releases it once the new token is stored (or
 * the socket failed). A held lock is released on its own after `LOCK_TIMEOUT_MS`, so a socket that never answers cannot
 * stall the others.
 */
// cap: engineering lock wait before giving up
export const LOCK_TIMEOUT_MS = 10_000;

let tail: Promise<void> = Promise.resolve();

/** Waits for the token; resolves to the release function (calling it twice is harmless). */
export function acquireTokenLock(timeoutMs = LOCK_TIMEOUT_MS): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const turn = tail;
  tail = tail.then(() => held);
  return turn.then(() => {
    let done = false;
    const timer = setTimeout(() => free(), timeoutMs);
    function free() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      release();
    }
    return free;
  });
}
