import type { SessionTransport, TransportCause } from "@lazarus/protocol/transports/sessionTransport";

type CloseCb = (code: number, reason: string, cause: TransportCause | null) => void;

/** How many frames each way `recent()` keeps, and how much of each (a stop's log line, not a transcript). */
const RECENT_FRAMES = 40;
const RECENT_CHARS = 240;
// eslint-disable-next-line no-control-regex
const PRIVATE = /"chat"\s*:|token/i;
const ANSI = /(?:\x1b|\\u001b)\[[0-9;]*[A-Za-z]/g; // raw, or JSON-escaped inside a frame

/**
 * The engine's end of an offline character's connection (ADR-0027 decision 2): a `SessionTransport`
 * (net/transports/sessionTransport.ts) with no network behind it. What the session sends goes to `sink` (the headless
 * runner's channel); what the runner types comes in through `receive`, into the same frame handler and per-session input
 * queue a network player's frames use.
 */
export class LoopbackSocket implements SessionTransport {
  readonly ip = "local";
  readonly buffered = 0;
  private open = true;
  private readonly frameCbs: ((frame: string) => void)[] = [];
  private readonly closeCbs: CloseCb[] = [];
  /** The last frames both ways ("<" the engine sent, ">" the runner typed), for a stop's log line (bots-rest-didnt-take). */
  private readonly ring: string[] = [];

  constructor(private readonly sink: (frame: string) => void) {}

  get isOpen(): boolean {
    return this.open;
  }

  send(data: string): void {
    if (!this.open) return;
    this.keep("<", data);
    this.sink(data);
  }

  /** The last frames both ways, oldest first, ANSI stripped and cut short. */
  recent(): string[] {
    return [...this.ring];
  }

  private keep(dir: "<" | ">", frame: string): void {
    // Never what other people said (a chat-tagged line: says, telepaths, gossip) nor anything carrying a token: the log keeps
    // the game's own lines and the runner's commands only.
    if (PRIVATE.test(frame)) return;
    this.ring.push(`${dir} ${frame.replace(ANSI, "").slice(0, RECENT_CHARS)}`);
    if (this.ring.length > RECENT_FRAMES) this.ring.shift();
  }

  batch(fn: () => void): void {
    fn();
  }

  onFrame(cb: (frame: string) => void): void {
    this.frameCbs.push(cb);
  }

  onClose(cb: CloseCb): void {
    this.closeCbs.push(cb);
  }

  /** No keepalive or lag ping on a loopback: never fires. */
  onPong(): void {}

  /** The runner is in-process, so it always answers. */
  probe(): Promise<boolean> {
    return new Promise((r) => queueMicrotask(() => r(true)));
  }

  /** Drop the link with no close frame (1006), as `ws`. */
  terminate(): void {
    this.end(1006, "");
  }

  close(code?: number, reason?: string): void {
    this.end(code ?? 1005, reason ?? "");
  }

  /** A frame the runner sent, into the server's frame handler. */
  receive(frame: string): void {
    if (!this.open) return;
    this.keep(">", frame);
    for (const cb of [...this.frameCbs]) cb(frame);
  }

  private end(code: number, reason: string): void {
    if (!this.open) return;
    this.open = false;
    for (const cb of [...this.closeCbs]) cb(code, reason, null);
  }
}
