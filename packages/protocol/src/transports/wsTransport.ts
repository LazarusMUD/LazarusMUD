// SYS-platform-beta/edge-transport-seam: the in-process WebSocket transport (plan §3). It owns what is about the socket:
// the Origin check, the frame-size cap, the frame-rate kick, keepalive and lag pings, write grouping and the slow-client
// bound. The engine owns everything about the player (login, resume, grace, idle, quit). Host plumbing (ADR-0021).
import { WebSocketServer, type WebSocket } from "ws";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { TokenBucket } from "../rateLimit.js";
import { log } from "../log.js";
import { LAG_PING_MS } from "../lagMeter.js";
import type { SessionTransport, TransportCause } from "./sessionTransport.js";

/** SYS-platform-beta/lag-meter: the first 4 bytes of a timing ping ("LAGM"), so a keepalive pong is never timed. */
const LAG_TAG = 0x4c41474d;
/** Plan §3 rule 2: the outbound bound past which a client is too slow to keep (a host setting, not game content). */
export const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024; // cap: engineering outbound buffer before a slow client is dropped
/** slow-client-terminate (F9): how long a slow client's 1013 close frame gets before the socket is cut (host plumbing). */
export const SLOW_CLOSE_GRACE_MS = 1_000; // cap: engineering grace for the close frame before the socket is cut

type CloseCb = (code: number, reason: string, cause: TransportCause | null) => void;

export interface WsTransportOptions {
  /** The frame-rate bucket (SYS-platform-beta/rate-limits); none = no kick. */
  bucket?: TokenBucket;
  /** Plan §3 rule 2 bound, bytes. */
  maxBufferedBytes?: number;
}

export class WsTransport implements SessionTransport {
  private readonly frameCbs: ((frame: string) => void)[] = [];
  private readonly closeCbs: CloseCb[] = [];
  private readonly pongCbs: ((rttMs: number | null) => void)[] = [];
  private fired = false;
  /** Set once the transport closed the link itself; later frames are ignored. */
  private cause: TransportCause | null = null;
  /** The bytes waiting when the transport dropped the link (the socket may read 0 after it is destroyed). */
  private bufferedAtDrop: number | null = null;
  private corked = false;
  /** Keepalive: answered since the last keepalive ping. */
  alive = true;
  /** performance.now() (floored) of the last lag ping, its payload's second word. */
  private lagSentAt: number | null = null;
  private readonly maxBuffered: number;

  constructor(private readonly ws: WebSocket, readonly ip: string, readonly userAgent: string | undefined, opts: WsTransportOptions = {}) {
    this.maxBuffered = opts.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
    const bucket = opts.bucket;
    ws.on("message", (raw) => {
      if (this.cause) return;
      if (bucket && !bucket.take()) return this.kick("rate-limit", 1008, "Rate limit exceeded");
      const frame = raw.toString();
      for (const cb of this.frameCbs) cb(frame);
    });
    ws.on("pong", (data: Buffer) => {
      this.alive = true;
      let rtt: number | null = null;
      const sentAt = this.lagSentAt;
      if (sentAt !== null && data.length === 8 && data.readUInt32BE(0) === LAG_TAG && data.readUInt32BE(4) === (sentAt >>> 0)) {
        rtt = performance.now() - sentAt;
      }
      for (const cb of this.pongCbs) cb(rtt);
    });
    // SYS-platform-beta/ws-error-listener-crash: a bad frame (past maxPayload, invalid UTF-8, a protocol error): ws closes the socket itself (close follows, 1009/1007/
    // 1002). Without a listener the 'error' event throws and takes the whole engine down (found s486: one 17 KiB frame did).
    ws.on("error", (err: Error) => log("warn", "socket_error", { ip, error: err.message }));
    ws.on("close", (code: number, reason: Buffer) => this.fire(code, reason?.toString() ?? "", null));
  }

  get isOpen(): boolean {
    return this.ws.readyState === 1;
  }

  get buffered(): number {
    return this.bufferedAtDrop ?? this.ws.bufferedAmount ?? 0;
  }

  send(frame: string): void {
    if (this.ws.readyState !== 1) return;
    if (!this.corked) this.cork();
    this.ws.send(frame);
  }

  batch(fn: () => void): void {
    if (!this.corked) this.cork();
    fn();
  }

  close(code?: number, reason?: string): void {
    this.ws.close(code, reason);
  }

  terminate(): void {
    this.ws.terminate();
  }

  probe(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const onPong = () => {
        clearTimeout(timer);
        this.ws.off("pong", onPong);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.ws.off("pong", onPong);
        resolve(false);
      }, timeoutMs);
      this.ws.on("pong", onPong);
      if (this.ws.readyState === 1) this.ws.ping();
    });
  }

  onFrame(cb: (frame: string) => void): void {
    this.frameCbs.push(cb);
  }

  onClose(cb: CloseCb): void {
    this.closeCbs.push(cb);
  }

  onPong(cb: (rttMs: number | null) => void): void {
    this.pongCbs.push(cb);
  }

  /** Keepalive: drop a socket that missed the last ping, else ping it again. */
  keepaliveTick(): void {
    if (!this.alive) return this.kick("keepalive", null, "");
    this.alive = false;
    this.ws.ping();
  }

  /** SYS-platform-beta/lag-meter: a timing ping, told apart from the keepalive's by its payload. */
  lagPing(): void {
    if (this.ws.readyState !== 1) return;
    const at = Math.floor(performance.now());
    const tag = Buffer.alloc(8);
    tag.writeUInt32BE(LAG_TAG, 0);
    tag.writeUInt32BE(at >>> 0, 4);
    this.lagSentAt = at;
    this.ws.ping(tag);
  }

  /**
   * SYS-platform-beta/perf-write-batching (PERF-3): hold this socket's writes until the current event-loop turn ends, so the
   * frames one tick or one command sends go out in one `writev` instead of one each. Same frames, same order: the stream
   * only delays the flush (a `close` or `end` flushes a held write). The turn's end also checks the slow-client bound.
   */
  private cork(): void {
    const socket = (this.ws as unknown as { _socket?: { cork?: () => void; uncork?: () => void } | null })._socket;
    if (!socket?.cork || !socket.uncork) return;
    socket.cork();
    this.corked = true;
    process.nextTick(() => {
      this.corked = false;
      socket.uncork!();
      if (this.ws.readyState === 1 && this.ws.bufferedAmount > this.maxBuffered) this.kick("slow-client", 1013, "Slow client");
    });
  }

  /** The transport ends the link itself: close (or, with no code, drop) it and tell the engine now, not when ws is done. */
  private kick(cause: TransportCause, code: number | null, reason: string): void {
    if (this.cause) return;
    this.cause = cause;
    this.bufferedAtDrop = this.ws.bufferedAmount ?? 0;
    if (code === null) this.ws.terminate();
    else this.ws.close(code, reason);
    // slow-client-terminate (F9): a client that stops reading never answers the close handshake, and its close frame
    // waits behind the full buffer; cut it after a short grace instead of ws's 30 s close timeout.
    if (cause === "slow-client") setTimeout(() => this.ws.terminate(), SLOW_CLOSE_GRACE_MS).unref();
    this.fire(code ?? 1006, reason, cause);
  }

  private fire(code: number, reason: string, cause: TransportCause | null): void {
    if (this.fired) return;
    this.fired = true;
    for (const cb of this.closeCbs) cb(code, reason, cause);
  }
}

export interface WsListenerOptions {
  /** The HTTP server the upgrades ride on. */
  http: HttpServer;
  maxPayloadBytes: number;
  /** CSWSH defense-in-depth: a browser handshake from another origin is refused (a missing Origin is a non-browser client). */
  allowedOrigin?: string;
  /** Read the client address from the proxy's last X-Forwarded-For hop. */
  trustProxy: boolean;
  /** Keepalive ping interval, ms (0 = off; the lag ping is off with it). */
  keepaliveMs: number;
  /** A fresh frame-rate bucket per connection (the server's limits and clock). */
  frameBucket: () => TokenBucket;
  maxBufferedBytes?: number;
  onTransport: (t: SessionTransport) => void;
}

/** The client's address: the socket peer, or the proxy's last X-Forwarded-For hop when the proxy is trusted. */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const fwd = req.headers["x-forwarded-for"];
  if (trustProxy && typeof fwd === "string" && fwd.trim() !== "") return fwd.split(",").pop()!.trim();
  return req.socket.remoteAddress ?? "unknown";
}

/** Accepts WebSocket upgrades on the engine's HTTP server and hands each one to the engine as a `WsTransport`. */
export class WsListener {
  private readonly wss: WebSocketServer;
  private readonly live = new Set<WsTransport>();
  private keepalive?: ReturnType<typeof setInterval>;
  private lag?: ReturnType<typeof setInterval>;

  constructor(o: WsListenerOptions) {
    this.wss = new WebSocketServer({
      server: o.http,
      maxPayload: o.maxPayloadBytes,
      verifyClient: ({ origin }: { origin?: string }) => !o.allowedOrigin || !origin || origin === o.allowedOrigin,
    });
    this.wss.on("connection", (ws, req) => {
      const ua = req.headers["user-agent"];
      const t = new WsTransport(ws, clientIp(req, o.trustProxy), typeof ua === "string" ? ua.slice(0, 300) : undefined, {
        bucket: o.frameBucket(),
        maxBufferedBytes: o.maxBufferedBytes,
      });
      this.live.add(t);
      t.onClose(() => this.live.delete(t));
      o.onTransport(t);
    });
    if (o.keepaliveMs > 0) {
      this.keepalive = setInterval(() => {
        for (const t of [...this.live]) t.keepaliveTick();
      }, o.keepaliveMs);
      this.keepalive.unref();
      this.lag = setInterval(() => {
        for (const t of this.live) t.lagPing();
      }, LAG_PING_MS);
      this.lag.unref();
    }
  }

  close(done: () => void): void {
    if (this.keepalive) clearInterval(this.keepalive);
    if (this.lag) clearInterval(this.lag);
    this.wss.close(() => done());
  }
}
