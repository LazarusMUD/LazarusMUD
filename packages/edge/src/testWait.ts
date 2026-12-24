/** Test waits that depend on a condition, never on wall-clock luck: a loaded host only makes them slower, not wrong. */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Resolve once `pred()` is truthy (polled every 5 ms); throw `timed out waiting for <what>` otherwise. */
export async function until(pred: () => unknown, what: string, timeoutMs = 10_000): Promise<void> {
  // cap: internal a hang guard far above any loaded-host latency; a real miss fails here with a readable message
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

/** Real elapsed time on purpose (a deadline the test cannot observe through an event). Use sparingly, and say why at the call. */
export const elapse = sleep;

/** Race `p` against a hang guard: resolves with `p`, or throws `timed out waiting for <what>`. */
export async function within<T>(p: Promise<T>, what: string, timeoutMs = 10_000): Promise<T> {
  // cap: internal a hang guard far above any loaded-host latency; a real miss fails here with a readable message
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`timed out waiting for ${what}`)), timeoutMs); });
  try { return await Promise.race([p, guard]); } finally { clearTimeout(timer); }
}
