/**
 * SYS-platform-beta/console-tunnel-socket-docker-desktop: the admin console's side of the `doors` container (doorsRelay.ts; Mac
 * and Windows hosts). One per door. It keeps a few connections open to 127.0.0.1:3411, each proven both ways and encrypted, and gives every
 * one that gets a visitor to that door's HTTP server as if the server had accepted it: the same checks run as behind a socket
 * on Linux. It opens no port. The link and its key: doorsLink.ts.
 */
import type { Server as HttpServer } from "node:http";
import type { Socket } from "node:net";
import { DOORS_HELLO_MS, DOORS_PING_MS, DOORS_SPARES, DoorsLines, doorIdentity, doorKey, doorsLine, type Door } from "./doorsLink.js";
import { dialKeyed } from "./keyedTls.js";

// cap: engineering wait before dialing again, first
export const DOORS_RETRY_FIRST_MS = 250;
// cap: engineering wait before dialing again, doors not running
export const DOORS_RETRY_MAX_MS = 2_000;
/** What answers cannot prove itself, or did not take our proof. */
// cap: abuse wait before another try after a wrong answer
export const DOORS_REFUSED_MAX_MS = 30_000;

/** `down`: nothing answers on the port. `refused`: something does, and the two secrets do not match (or it is not the doors). */
export type DoorState = "connecting" | "connected" | "down" | "refused";

export interface DoorsClientOptions {
  door: Door;
  /** The door's HTTP server, never listening itself. */
  server: HttpServer;
  port: number;
  secret: string;
  onState?: (state: DoorState) => void;
  timing?: Partial<{ helloMs: number; pingMs: number; retryFirstMs: number; retryMaxMs: number; refusedMaxMs: number }>;
}

export class DoorsClient {
  private readonly dialing = new Set<Socket>();
  private readonly spares = new Set<Socket>();
  private readonly joined = new Set<Socket>();
  private retry: NodeJS.Timeout | null = null;
  private retryMs: number;
  private closed = false;
  private current: DoorState = "connecting";
  private readonly t: { helloMs: number; pingMs: number; retryFirstMs: number; retryMaxMs: number; refusedMaxMs: number };

  constructor(private readonly opts: DoorsClientOptions) {
    this.t = { helloMs: DOORS_HELLO_MS, pingMs: DOORS_PING_MS, retryFirstMs: DOORS_RETRY_FIRST_MS, retryMaxMs: DOORS_RETRY_MAX_MS, refusedMaxMs: DOORS_REFUSED_MAX_MS, ...opts.timing };
    this.retryMs = this.t.retryFirstMs;
  }

  start(): void {
    // Node starts its header and request time limits at a server's `listening`, which this one never reaches: without it a
    // visitor could hold a half-sent request open for ever (a test holds one).
    this.opts.server.emit("listening");
    this.fill();
  }

  get state(): DoorState {
    return this.current;
  }

  /** The door is shut: its visitors are cut off too. */
  close(): void {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    for (const set of [this.dialing, this.spares, this.joined]) for (const s of set) s.destroy();
    this.opts.server.close(() => undefined); // stops the time limits' clock
  }

  private setState(s: DoorState): void {
    if (s === this.current || this.closed) return;
    this.current = s;
    this.opts.onState?.(s);
  }

  /** Keep the spares full; while nothing answers, one try at a time. */
  private fill(): void {
    if (this.closed || this.retry) return;
    const want = this.current === "connected" ? DOORS_SPARES : 1;
    while (this.dialing.size + this.spares.size < want) this.dial();
  }

  private again(why: "down" | "refused"): void {
    if (!this.spares.size) this.setState(why);
    if (this.closed || this.retry) return;
    this.retry = setTimeout(() => { this.retry = null; this.fill(); }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, why === "refused" ? this.t.refusedMaxMs : this.t.retryMaxMs);
  }

  private dial(): void {
    const { door, secret } = this.opts;
    const { sock, answered } = dialKeyed({ port: this.opts.port, allowHalfOpen: true }, doorIdentity(door), doorKey(secret, door));
    this.dialing.add(sock);
    const lines = new DoorsLines();
    // until it is proven: the handshake's time; then: a ping is due well before this
    let timer = setTimeout(() => sock.destroy(), this.t.helloMs);
    // the other end has finished the handshake too, so it has the key
    sock.on("secureConnect", () => {
      this.dialing.delete(sock);
      this.spares.add(sock);
      this.retryMs = this.t.retryFirstMs;
      heard();
      this.setState("connected");
      this.fill();
    });
    const onMessage = (m: Record<string, unknown>): void => {
      if (m.t === "ping") {
        heard();
        sock.write(doorsLine({ t: "pong" }));
      } else if (m.t === "open") this.take(sock, lines, () => { clearTimeout(timer); sock.off("data", onData); sock.off("end", onEnd); sock.off("close", onClose); });
      else sock.destroy();
    };
    const heard = () => { clearTimeout(timer); timer = setTimeout(() => sock.destroy(), 3 * this.t.pingMs); };
    const onData = (chunk: Buffer) => {
      const msgs = lines.push(chunk);
      if (!msgs) { sock.destroy(); return; }
      for (const m of msgs) if (!sock.destroyed) onMessage(m);
    };
    const onEnd = () => sock.destroy();
    const onClose = () => {
      clearTimeout(timer);
      const handshake = this.dialing.delete(sock);
      this.spares.delete(sock);
      if (!this.closed && (handshake || !this.spares.size)) this.again(handshake && answered() ? "refused" : "down");
      else this.fill();
    };
    sock.on("data", onData);
    sock.on("end", onEnd);
    sock.on("close", onClose);
  }

  /** A visitor: from here the connection is theirs, and the door's HTTP server has it. */
  private take(sock: Socket, lines: DoorsLines, letGo: () => void): void {
    if (lines.rest().length) { sock.destroy(); return; } // nothing comes before our `go`
    letGo();
    this.spares.delete(sock);
    this.joined.add(sock);
    sock.on("close", () => this.joined.delete(sock));
    sock.write(doorsLine({ t: "go" }));
    this.opts.server.emit("connection", sock);
    this.fill();
  }
}
