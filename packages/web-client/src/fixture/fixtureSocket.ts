import { WS_URL } from "../config.js";

/**
 * SYS-platform-beta/client-console-errors-uncounted: the fixture has no game server, yet its pages ask one as they open (the
 * server's facts on every page, the sign-up gates on the sign-in card). Each ask opened a real socket to the dev engine's port,
 * which refused it and logged a browser console error, so every fixture check began with one or two errors nobody had counted.
 * The game's socket is answered here instead, the way an unreachable server answers a read: it opens, takes the ask and closes
 * without a word, so each caller ends on its "no answer" path, as before, with nothing in the console.
 * Installed as the app loads on `/fixture` (routes/Router.tsx), ahead of the banner's and system name's first ask. `server=live` keeps the real socket (a fixture page shot against a running engine).
 */
export function installFixtureSocket(): void {
  const w = window as Window & { __fixtureSocket?: true };
  if (w.__fixtureSocket || new URLSearchParams(location.search).get("server") === "live") return;
  w.__fixtureSocket = true;
  const Real = window.WebSocket;
  const game = (url: string | URL) => String(url).replace(/\/$/, "") === WS_URL.replace(/\/$/, "");
  window.WebSocket = new Proxy(Real, {
    construct(target, args: [string | URL, (string | string[])?]) {
      return game(args[0]) ? (new QuietSocket(String(args[0])) as unknown as WebSocket) : Reflect.construct(target, args);
    },
  });
}

/** A socket to a server that takes every message and answers none: open, then closed (1000) after the first send or close. */
class QuietSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  binaryType: BinaryType = "blob";
  readonly bufferedAmount = 0;
  readonly extensions = "";
  readonly protocol = "";
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  constructor(readonly url: string) {
    super();
    setTimeout(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.fire(new Event("open"), this.onopen);
    }, 0);
  }
  send(): void {
    this.close();
  }
  close(code = 1000, reason = ""): void {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    setTimeout(() => {
      this.readyState = 3;
      this.fire(new CloseEvent("close", { code, reason, wasClean: true }), this.onclose);
    }, 0);
  }
  private fire<E extends Event>(e: E, handler: ((e: E) => void) | null): void {
    handler?.call(this, e);
    this.dispatchEvent(e);
  }
}
