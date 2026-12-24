// SYS-platform-beta/client-lobby-socket-burst: the server takes a small number of sockets from one address (8 by default, and
// everyone in a household shares it). The character list used to open six at once: the server's facts three times over (the
// banner, the system name, the rates line) and the Realm's three lists. A second tab doing the same could turn a sign-in away.
// Now a page's background reads take turns, one socket at a time, and callers who want the same answer at once share it.
// What the player asks for (signing in, entering, an account request) never waits in this line.

/** A read that has no answer after this long gives up its turn; its own answer may still come. */
// cap: engineering a silent socket must not hold up the reads behind it
export const TURN_MAX_MS = 3_000;

let last: Promise<void> = Promise.resolve();

/** Runs `read` once every background read before it has ended. */
export function inTurn<T>(read: () => Promise<T>): Promise<T> {
  let next!: () => void;
  const before = last;
  last = new Promise<void>((resolve) => (next = resolve));
  return before.then(() => {
    const late = setTimeout(next, TURN_MAX_MS);
    return read().finally(() => {
      clearTimeout(late);
      next();
    });
  });
}

/** Callers that ask while a read is waiting or under way get that read's answer; the next ask after it reads again. */
export function shared<T>(read: () => Promise<T>): () => Promise<T> {
  let going: Promise<T> | null = null;
  return () => {
    going ??= read().finally(() => {
      going = null;
    });
    return going;
  };
}

/**
 * The server had no room for this socket and never read it: closed 1013 at the address cap. WebKit reports that close as 1005,
 * which the engine itself only sends a signed-in socket.
 */
export function turnedAway(code: number): boolean {
  return code === 1013 || code === 1005;
}

/** A socket the server had no room for is tried again this many times before the page says so. */
// cap: engineering about 5 s in all: the other sockets of the address are short ones, gone in a moment
export const BUSY_TRIES = 3;
/** The wait before such a try: 1 to 2 s, spread so two tabs do not meet again. `rand` is in [0, 1). */
export function busyDelay(rand: number): number {
  return 1_000 + Math.floor(rand * 1_000);
}
