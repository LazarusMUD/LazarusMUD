// SYS-platform-beta/edge-gateway-process (plan mmud/docs/plans/edge-and-load.md §4, ADR-0030 d1): the edge process holds
// every client socket and the one public port. It does what is about sockets (Origin, frame size and rate, keepalive, lag
// pings, the slow-client bound, the per-IP cap, the pre-login cap and deadline) and speaks the §4 link to the engine. It
// decides nothing about the game: login, resume, grace, idle, quit and every vanilla pacing rule stay in the engine (d2, d3).
// Plain HTTP (not an upgrade) is reverse-proxied to the engine's game HTTP. Host plumbing (ADR-0021: no game effect).
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import stream, { type Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { LINK_MAX_BUFFERED, LINK_STARTING_HOLD_MS, LINK_VERSION, LinkDecoder, LinkPressure, edgeHello, encodeControl, encodeFrame, linkProofOk, type EdgeLimits, type LinkCause, type LinkControl, type LinkMessage } from "@lazarus/protocol/transports/link";
import { limitKey } from "@lazarus/protocol/limitKey";
import { TokenBucket } from "@lazarus/protocol/rateLimit";
import { LAG_PING_MS } from "@lazarus/protocol/lagMeter";
import { BEAT_FRAME } from "@lazarus/protocol/heartbeat";
import { SLOW_CLOSE_GRACE_MS } from "@lazarus/protocol/transports/wsTransport";
import { log } from "@lazarus/protocol/log";
import { maskIp } from "@lazarus/protocol/ipMask";
import { systemClock, type Clock } from "@lazarus/protocol/clock";

/** The lag ping's payload tag ("LAGM"), as in the in-process transport (wsTransport.ts). */
const LAG_TAG = 0x4c41474d;
/** HTTP/1.1 hop-by-hop headers (RFC 9110 §7.6.1): never forwarded by a proxy. */
/** C3 (plan §4 "Restart without drop"): the client frames for the link's state (net/protocol.ts `LinkStateMessage`). */
const LINK_DOWN_FRAME = JSON.stringify({ type: "link", up: false });
const LINK_UP_FRAME = JSON.stringify({ type: "link", up: true });
/** A client frame the edge did not forward (unlinked or draining): the client shows that command as not sent. */
const NOT_SENT_FRAME = JSON.stringify({ type: "link", up: false, dropped: true });
/**
 * C3.1 (main's ruling, s493 review): the longest the edge holds a client with no engine behind it, counted from the link's
 * drop or the socket's own arrival, whichever is later. Past it the client is closed with 1012 and takes the usual resume
 * tries and give-up ("Connection lost"): an engine that never returns (a host stop, a version mismatch) must not hold
 * players on "restarting" for ever while the beat keeps their liveness check happy.
 */
export const LINK_HOLD_MAX_MS = 5 * 60_000; // cap: owner s493 main's ruling: longest edge hold with no engine
/**
 * C4.1 (edge-stop-holds-visitors): what a client hears while the engine is stopped by the sysop (link `stopping`): an `error`
 * frame (the sign-in and lobby screens show its text), then a 1000 close (no resume). Wording: owner pick s498 (finding 46).
 * `stopped: true` (SYS-platform-beta/client-stopped-text-view, s499 live): the edge, not the engine, refused, so a resume's
 * token was never judged and the client keeps it (signInStep `stopped`).
 */
export const SERVER_STOPPED_TEXT = "The game server is stopped. Try again later.";
const SERVER_STOPPED_FRAME = JSON.stringify({ type: "error", text: SERVER_STOPPED_TEXT, stopped: true });
/**
 * Why the edge ended a client: a link cause, `link-hold` (C3.1) or `server-stopped` (C4.1); the last two only while unlinked,
 * so no engine ever hears them.
 */
type EdgeCause = LinkCause | "link-hold" | "server-stopped";
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "proxy-authenticate"]);

export type { EdgeLimits };

/** C4 (edge-link-auth): what the engine's link `config` sets: the Origin check, proxy trust and the socket limits. */
export interface EdgeConfig {
  origin: string | null;
  trustProxy: boolean;
  limits: EdgeLimits;
}

export interface EdgeOptions {
  /** The public port (behind Caddy) and its bind address. */
  port: number;
  host?: string;
  /**
   * The engine's link: a Unix socket path, or a TCP port on `host` (default 127.0.0.1). `secret` goes in the edge's hello
   * (edge-link-auth, C4); a function is read at each connect (a dev engine writes a new one at each start).
   */
  link: { path?: string; port?: number; host?: string; secret: string | (() => string) };
  /** The engine's game HTTP, for the plain requests: a loopback port, or (compose, C4) a Unix socket `path`. */
  engineHttp: { port?: number; host?: string; path?: string };
  /**
   * The Origin check, proxy trust and socket limits before the engine's first `config` (C4). The engine's `config` replaces
   * them at each link. Production passes none: until the first link the edge answers 503 (it does not know the rules yet).
   * Tests pass them for fake engines that send no config.
   */
  allowedOrigin?: string;
  /** Read the client address from the proxy's last X-Forwarded-For hop (only behind our own Caddy). */
  trustProxy?: boolean;
  limits?: EdgeLimits;
  /** Keepalive ping interval, ms (0 = off, and the lag ping with it). A host setting of the edge's own. */
  keepaliveMs: number;
  /** Plan §3 rule 2: the per-client outbound bound, bytes. */
  maxBufferedBytes?: number;
  /** Plain HTTP: request body cap and the header/request timeouts (slowloris). */
  maxBodyBytes?: number;
  headersTimeoutMs?: number;
  requestTimeoutMs?: number;
  /** Plain HTTP: the engine's response must start, and keep moving, within this (socket idle), ms. */
  proxyTimeoutMs?: number;
  /** Link retry delay after a drop or a refused connect, ms. */
  linkRetryMs?: number;
  /** Tests: the link's unread-input bound (LINK_MAX_BUFFERED). */
  linkMaxBufferedBytes?: number;
  linkStallMs?: number;
  /** Tests: the hold limit while unlinked (LINK_HOLD_MAX_MS). */
  linkHoldMaxMs?: number;
  /** Tests: the longest gap between a starting engine's beats the edge holds through (LINK_STARTING_HOLD_MS). */
  linkStartingHoldMs?: number;
  /** Tests: the beat interval while unlinked (LAG_PING_MS, the engine's beat interval). */
  unlinkedBeatMs?: number;
  clock?: Clock;
}

/** The client's address: the socket peer, or the proxy's last X-Forwarded-For hop when the proxy is trusted (wsTransport.ts `clientIp`). */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const fwd = req.headers["x-forwarded-for"];
  // C4 (main's condition 2): never an empty key. A last hop that is blank ("a, ") counts as no header, like a blank header.
  const hop = trustProxy && typeof fwd === "string" ? fwd.split(",").pop()!.trim() : "";
  if (hop !== "") return hop;
  return req.socket.remoteAddress || "unknown";
}

/** One client socket on the edge. */
class Client {
  /** Signed in (or mid sign-in) per the engine's `authed`: out of the pre-login cap and deadline. */
  authed = false;
  account: string | null = null;
  alive = true;
  /** Set once the edge closed the client itself; later frames are ignored. */
  cause: EdgeCause | null = null;
  lagSentAt: number | null = null;
  pendingProbes: number[] = [];
  /** Pings the edge sent that the client has not answered (edge-pong-flood-rate-limit): only those pongs reach the engine. */
  pingsOut = 0;
  corked = false;
  /** edge-unlinked-drop-log: the last client frame and pong, for the edge's own `socket_close` while unlinked. */
  lastInboundAt: number | null = null;
  lastPongAt: number | null = null;
  /** When the socket opened (openedAt moves at a relink; this does not). */
  readonly connectedAt: number;
  /** When it opened; reset when the link comes back, so the pre-login deadline pauses while unlinked (C3). */
  constructor(readonly id: number, readonly ws: WebSocket, readonly ip: string, public openedAt: number, readonly bucket: TokenBucket, readonly ua: string | undefined) {
    this.connectedAt = openedAt;
  }
}

export class Edge {
  readonly http: http.Server;
  private readonly wss: WebSocketServer;
  private readonly clients = new Map<number, Client>();
  private nextId = 1;
  private readonly clock: Clock;
  private readonly maxBuffered: number;
  private link: net.Socket | null = null;
  private linkPressure: LinkPressure | null = null;
  /** The engine answered `hello` with our version: open for clients. */
  private linkUp = false;
  /** C3.1: when the link last went down (the hold limit counts from here, or from a later socket's arrival). */
  private unlinkedAt = 0;
  /** edge-hold-build-progress: the last `starting` beat on the current link (the engine up, its gate shut), else null. */
  private startingAt: number | null = null;
  /** C3: the engine asked to drain: nothing more is forwarded until the next link. */
  private draining = false;
  /** C4.1: the engine said `stopping` (the sysop's stop): until the next link nobody is held, every socket is turned away. */
  private engineStopped = false;
  /** C3: the beat to signed-in clients while unlinked (the engine sends it while linked). */
  private unlinkedBeat?: ReturnType<typeof setInterval>;
  private linkRetry?: ReturnType<typeof setTimeout>;
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private stopped = false;
  private linkCorked = false;
  /** C4: the engine's rules in force (null until the first `config`, unless the options gave them). */
  private cfg: EdgeConfig | null;
  /** C4: a refused link is logged once until a link succeeds (the retry runs every second). */
  private refusalLogged = false;

  constructor(private readonly o: EdgeOptions) {
    this.clock = o.clock ?? systemClock;
    this.maxBuffered = o.maxBufferedBytes ?? 1024 * 1024;
    this.cfg = o.limits ? { origin: o.allowedOrigin ?? null, trustProxy: o.trustProxy ?? false, limits: o.limits } : null;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: o.limits?.maxPayloadBytes ?? 0 });
    this.http = http.createServer((req, res) => this.proxy(req, res));
    this.http.headersTimeout = o.headersTimeoutMs ?? 10_000;
    this.http.requestTimeout = o.requestTimeoutMs ?? 30_000;
    this.http.on("upgrade", (req, socket, head) => this.upgrade(req, socket, head));
    this.http.listen(o.port, o.host ?? "127.0.0.1");
    if (o.keepaliveMs > 0) {
      this.every(o.keepaliveMs, () => {
        for (const c of [...this.clients.values()]) this.keepaliveTick(c);
      });
      this.every(LAG_PING_MS, () => {
        for (const c of this.clients.values()) this.lagPing(c);
      });
    }
    this.every(1000, () => {
      this.sweepPreAuth();
      this.sweepHeld();
    });
    this.connectLink();
  }

  /** The bound public port (tests listen on 0). */
  get port(): number | null {
    const a = this.http.address();
    return a && typeof a === "object" ? a.port : null;
  }

  get isLinked(): boolean {
    return this.linkUp;
  }

  get connections(): number {
    return this.clients.size;
  }

  listening(): Promise<void> {
    return this.http.listening ? Promise.resolve() : new Promise((r) => this.http.once("listening", () => r()));
  }

  stop(done?: () => void): void {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    if (this.linkRetry) clearTimeout(this.linkRetry);
    this.stopBeat();
    // every socket the ws server holds, closing ones included: a kicked client that never answers the close handshake
    // (slow-client 1013) would otherwise hold the stop for ws's 30 s close timeout
    for (const ws of this.wss.clients) ws.terminate();
    for (const c of this.clients.values()) c.ws.terminate();
    this.link?.destroy();
    this.wss.close();
    this.http.close(() => done?.());
    this.http.closeAllConnections();
  }

  private every(ms: number, fn: () => void): void {
    const t = setInterval(fn, ms);
    t.unref();
    this.timers.push(t);
  }

  // ---- the link ----

  private connectLink(): void {
    if (this.stopped) return;
    const l = this.o.link;
    const sock = l.path ? net.connect(l.path) : net.connect(l.port ?? 0, l.host ?? "127.0.0.1");
    this.link = sock;
    this.linkPressure = new LinkPressure(sock, this.o.linkMaxBufferedBytes ?? LINK_MAX_BUFFERED, undefined, this.o.linkStallMs);
    sock.setNoDelay(true);
    const decoder = new LinkDecoder();
    let helloOk = false;
    let configured = false;
    let startingProven = false;
    /** edge-link-auth (C4): the secret read at this connect, and the challenge we sent; the engine's config must answer it. */
    let secret = "";
    let ourNonce = "";
    sock.on("data", (chunk: Buffer) => {
      let msgs: LinkMessage[];
      try {
        msgs = decoder.push(chunk);
      } catch (err) {
        log("warn", "link_dropped", { reason: (err as Error).message });
        return sock.destroy();
      }
      for (const m of msgs) {
        if (sock.destroyed) return;
        if (!helloOk) {
          if (m.t !== "hello" || m.v !== LINK_VERSION) {
            log("error", "link_refused", { reason: m.t === "hello" ? `engine speaks version ${m.v}, edge ${LINK_VERSION}` : `expected hello, got ${m.t}` });
            return sock.destroy();
          }
          try {
            secret = typeof l.secret === "function" ? l.secret() : l.secret;
          } catch (err) {
            this.refused(`no link secret: ${(err as Error).message}`);
            return sock.destroy();
          }
          if (!m.nonce || !secret) {
            this.refused(m.nonce ? "no link secret" : "the engine sent no challenge");
            return sock.destroy();
          }
          const answer = edgeHello(secret, m.nonce); // a proof on the engine's challenge; the secret itself is never sent
          ourNonce = answer.nonce;
          this.linkWrite(encodeControl(answer.msg));
          helloOk = true;
          continue;
        }
        if (!configured) {
          // edge-hold-build-progress: the engine is up but its ready gate is shut. The first `starting` must prove the secret
          // (as `config` does); it and each later beat keep the held clients held (sweepHeld), until the `config` below
          if (m.t === "starting") {
            if (!startingProven) {
              if (!linkProofOk(secret, "engine", ourNonce, m.proof)) {
                this.refused("the engine's starting failed the link secret check (not our engine?)");
                return sock.destroy();
              }
              startingProven = true;
              log("info", "link_starting", { held: this.clients.size });
            }
            this.startingAt = this.clock.now();
            continue;
          }
          // C4: the engine accepted our secret; its rules apply from here, then the held clients go to it
          if (m.t !== "config") {
            log("error", "link_refused", { reason: `expected config, got ${m.t}` });
            return sock.destroy();
          }
          // mutual: whatever answers on the link must prove the secret too, before the edge takes its rules or its clients
          if (!linkProofOk(secret, "engine", ourNonce, m.proof)) {
            this.refused("the engine's config failed the link secret check (not our engine?)");
            return sock.destroy();
          }
          configured = true;
          this.refusalLogged = false;
          this.applyConfig(m);
          this.relinked();
          continue;
        }
        this.fromEngine(m);
      }
    });
    sock.on("error", (err) => {
      if (helloOk) log("warn", "link_error", { error: err.message });
    });
    sock.on("close", () => {
      if (this.link !== sock) return;
      // the engine answered hello, then hung up before its config: it refused our secret (it logs which)
      if (helloOk && !configured) this.refused("the engine closed the link after hello (a wrong link secret?)");
      this.link = null;
      // a starting engine that hung up (a crashed update: the updater puts the old one back) gets the usual hold from now
      if (this.startingAt !== null && !this.linkUp) this.unlinkedAt = this.clock.now();
      this.startingAt = null;
      if (this.linkUp) this.unlinked();
      if (!this.stopped) this.linkRetry = setTimeout(() => this.connectLink(), this.o.linkRetryMs ?? 1000);
    });
  }

  private refused(reason: string): void {
    if (this.refusalLogged) return;
    this.refusalLogged = true;
    log("error", "link_refused", { reason });
  }

  /** C4: the engine's rules. A client already open keeps the bucket it got; the next socket gets the new one. */
  private applyConfig(c: EdgeConfig): void {
    this.cfg = { origin: c.origin, trustProxy: c.trustProxy, limits: { ...c.limits } };
    this.wss.options.maxPayload = c.limits.maxPayloadBytes;
  }

  /**
   * C3 (edge-restart-without-drop): the engine went away (a drained restart, or a crash). Every client stays open and hears
   * `link up:false` (unless the drain already told it); nothing it sends is queued (the edge answers each frame as not sent).
   * Signed-in clients get the beat from here until the link is back, so their liveness check holds (the lag meter goes stale).
   */
  private unlinked(): void {
    log("warn", "link_down", { connections: this.clients.size, drained: this.draining, stopped: this.engineStopped });
    this.linkUp = false;
    this.unlinkedAt = this.clock.now();
    if (this.engineStopped) {
      // C4.1: the engine closed its own clients 1000; one it never heard of (it arrived in the last moment) goes the same way
      this.draining = false;
      for (const c of [...this.clients.values()]) if (!c.cause) this.turnAway(c);
      return;
    }
    if (!this.draining) for (const c of this.clients.values()) this.sendToClient(c, LINK_DOWN_FRAME);
    this.draining = false;
    for (const c of this.clients.values()) c.pendingProbes.length = 0; // the engine that asked is gone
    this.stopBeat();
    if (this.stopped) return; // the edge's own stop ended the link
    this.unlinkedBeat = setInterval(() => {
      for (const c of this.clients.values()) if (c.authed && !c.cause) this.sendToClient(c, BEAT_FRAME);
    }, this.o.unlinkedBeatMs ?? LAG_PING_MS);
    this.unlinkedBeat.unref();
  }

  /** The engine answered `hello`: every held client is opened again (same id) and told the link is up; it resumes itself. */
  private relinked(): void {
    this.stopBeat(); // never a double beat: from here the engine sends it
    this.linkUp = true;
    this.draining = false;
    this.engineStopped = false;
    log("info", "link_up", { held: this.clients.size });
    const now = this.clock.now();
    for (const c of this.clients.values()) {
      if (c.cause) continue;
      c.openedAt = now; // the pre-login deadline paused while unlinked
      // edge-relink-preauth-cap: a signed-in client is out of the engine's pre-login cap too (it resumes next). Signed in = the
      // engine named its account (enterAccount); a sign-in only begun is not held (its one resume skips Turnstile on the next engine)
      this.toEngine({ t: "open", id: c.id, ip: c.ip, ...(c.ua !== undefined ? { ua: c.ua } : {}), ...(c.authed && c.account !== null ? { held: true as const } : {}) });
    }
    for (const c of this.clients.values()) if (!c.cause) this.sendToClient(c, LINK_UP_FRAME);
  }

  private stopBeat(): void {
    if (this.unlinkedBeat) clearInterval(this.unlinkedBeat);
    this.unlinkedBeat = undefined;
  }

  /** C3: the engine is restarting: stop forwarding, tell every client, and answer `drained` (the engine saves after it). */
  private drain(): void {
    if (this.draining) return;
    this.draining = true;
    for (const c of this.clients.values()) if (!c.cause) this.sendToClient(c, LINK_DOWN_FRAME);
    this.linkWrite(encodeControl({ t: "drained" }));
    log("info", "link_draining", { connections: this.clients.size });
  }

  /** C4.1: the engine is stopped by the sysop: say so and close (1000, so the client does not resume or retry). */
  private turnAway(c: Client): void {
    this.sendToClient(c, SERVER_STOPPED_FRAME);
    this.kick(c, "server-stopped", 1000, "shutdown");
  }

  private linkWrite(buf: Buffer): void {
    const sock = this.link;
    if (!sock || sock.destroyed) return;
    if (!this.linkCorked) {
      this.linkCorked = true;
      sock.cork();
      process.nextTick(() => {
        this.linkCorked = false;
        sock.uncork();
      });
    }
    sock.write(buf);
    // edge-link-backpressure: a stalled engine must not make the edge hold every client's input without limit
    if (this.linkPressure?.over()) {
      log("warn", "link_dropped", { reason: `engine not reading (${sock.writableLength} bytes queued)` });
      sock.destroy();
    }
  }

  private toEngine(m: LinkControl): void {
    if (this.linkUp) this.linkWrite(encodeControl(m));
  }

  private fromEngine(m: LinkMessage): void {
    if (m.t === "drain") return this.drain();
    if (m.t === "stopping") {
      this.engineStopped = true;
      return void log("info", "link_stopping", { connections: this.clients.size });
    }
    if (m.t === "config") return this.applyConfig(m); // a later config on a live link (none sent today): the newest rules win
    if (m.t === "hello" || m.t === "drained" || m.t === "starting") return void log("warn", "link_unexpected", { t: m.t }); // starting: only before config
    const c = this.clients.get(m.id);
    if (!c) return; // the client left first; its close is on its way to the engine
    switch (m.t) {
      case "frame":
        return this.sendToClient(c, m.data);
      case "close":
        if (m.terminate) return c.ws.terminate();
        return c.ws.close(m.code, m.reason);
      case "probe":
        c.pendingProbes.push(m.n);
        if (c.ws.readyState === 1) { c.pingsOut++; c.ws.ping(); }
        return;
      case "authed":
        c.authed = true;
        c.account = m.account;
        return;
      default:
        log("warn", "link_unexpected", { t: m.t });
    }
  }

  // ---- client sockets ----

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on("error", () => {}); // a reset during the handshake must not throw
    const cfg = this.cfg;
    // C4: before the engine's first config the edge does not know the rules: refuse, the client retries
    if (!cfg) return refuse(socket, 503, "Service Unavailable");
    const origin = req.headers.origin;
    if (cfg.origin && origin && origin !== cfg.origin) return refuse(socket, 403, "Forbidden");
    // C3: while unlinked a new socket is accepted and held (it hears `link up:false` at once), not refused
    this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws, req, cfg));
  }

  private accept(ws: WebSocket, req: IncomingMessage, cfg: EdgeConfig): void {
    const ip = clientIp(req, cfg.trustProxy);
    ws.on("error", (err: Error) => log("warn", "socket_error", { ip: maskIp(ip), error: err.message }));
    // SYS-platform-beta/rate-limits: the per-IP connection cap (plan §4 "Edge limits"; the engine keeps it as a backstop)
    let open = 0;
    for (const c of this.clients.values()) if (limitKey(c.ip) === limitKey(ip)) open++;
    if (open >= cfg.limits.maxConnectionsPerIp) {
      log("warn", "connection_refused", { ip, reason: "per-ip cap", open });
      ws.close(1013, "Too many connections");
      return;
    }
    // auth-abuse-review A5: at the pre-login cap the oldest idle socket goes, not the newcomer (net/server/preAuth.ts evictOldestPreAuth)
    if (this.preAuthCount() >= cfg.limits.maxPreAuthSockets) this.evictOldestPreAuth();
    const id = this.nextId++ >>> 0;
    const rawUa = req.headers["user-agent"];
    const ua = typeof rawUa === "string" ? rawUa.slice(0, 300) : undefined;
    const c = new Client(id, ws, ip, this.clock.now(), new TokenBucket(cfg.limits.messagesPerSecond, cfg.limits.messageBurst, this.clock), ua);
    this.clients.set(id, c);
    if (this.engineStopped && !this.linkUp) return this.turnAway(c);
    // C3.1: a socket that arrives during a drain is held like one while unlinked: the dying engine never hears of it, and the
    // next engine gets its `open` at the relink
    if (this.linkUp && !this.draining) this.toEngine({ t: "open", id, ip, ...(ua !== undefined ? { ua } : {}) });
    else this.sendToClient(c, LINK_DOWN_FRAME);
    ws.on("message", (raw) => {
      if (c.cause) return;
      c.lastInboundAt = this.clock.now();
      if (!c.bucket.take()) return this.kick(c, "rate-limit", 1008, "Rate limit exceeded");
      // C3: never queued: a frame the engine will not get is answered as not sent, so the client can say so (and resend)
      const text = raw.toString();
      if (this.linkUp && !this.draining) this.linkWrite(encodeFrame(id, text));
      // ws-page-finds-dead-link-fast: a quiet page's own beat is no command; one that crosses the link's end is not answered
      else if (text !== BEAT_FRAME) this.sendToClient(c, NOT_SENT_FRAME);
    });
    // edge-ws-bump-ping-guard (review SEC-3): each client ping costs an automatic pong, so it takes a token like a frame,
    // and a client that stops reading while it pings is closed as slow by the same bound as sendToClient's.
    ws.on("ping", () => {
      if (c.cause) return;
      if (!c.bucket.take()) return this.kick(c, "rate-limit", 1008, "Rate limit exceeded");
      if (ws.bufferedAmount > this.maxBuffered) this.kick(c, "slow-client", 1013, "Slow client");
    });
    ws.on("pong", (data: Buffer) => {
      if (c.cause) return;
      // edge-pong-flood-rate-limit (review SEC-2): a pong the edge did not ask for takes a token and stops here, so a flood
      // of ~6-byte control frames never turns into link lines the engine's main thread must decode.
      if (c.pingsOut === 0) {
        if (!c.bucket.take()) this.kick(c, "rate-limit", 1008, "Rate limit exceeded");
        return;
      }
      c.pingsOut--;
      c.alive = true;
      c.lastPongAt = this.clock.now();
      let rtt: number | null = null;
      const sentAt = c.lagSentAt;
      if (sentAt !== null && data.length === 8 && data.readUInt32BE(0) === LAG_TAG && data.readUInt32BE(4) === (sentAt >>> 0)) rtt = performance.now() - sentAt;
      for (const n of c.pendingProbes.splice(0)) this.toEngine({ t: "probeAck", id, n });
      this.toEngine({ t: "pong", id, rtt });
    });
    ws.on("close", (code: number, reason: Buffer) => this.gone(c, code, reason?.toString() ?? "", null));
  }

  private sendToClient(c: Client, frame: string): void {
    if (c.ws.readyState !== 1) return;
    if (!c.corked) this.cork(c);
    c.ws.send(frame);
  }

  /** PERF-3 as in wsTransport.ts: one write per client per event-loop turn; the turn's end checks the slow-client bound. */
  private cork(c: Client): void {
    const socket = (c.ws as unknown as { _socket?: { cork?: () => void; uncork?: () => void } | null })._socket;
    if (!socket?.cork || !socket.uncork) return;
    socket.cork();
    c.corked = true;
    process.nextTick(() => {
      c.corked = false;
      socket.uncork!();
      if (c.ws.readyState === 1 && c.ws.bufferedAmount > this.maxBuffered) this.kick(c, "slow-client", 1013, "Slow client");
    });
  }

  private keepaliveTick(c: Client): void {
    if (!c.alive) return this.kick(c, "keepalive", null, "");
    c.alive = false;
    if (c.ws.readyState === 1) { c.pingsOut++; c.ws.ping(); }
  }

  private lagPing(c: Client): void {
    if (c.ws.readyState !== 1) return;
    const at = Math.floor(performance.now());
    const tag = Buffer.alloc(8);
    tag.writeUInt32BE(LAG_TAG, 0);
    tag.writeUInt32BE(at >>> 0, 4);
    c.lagSentAt = at;
    c.pingsOut++;
    c.ws.ping(tag);
  }

  /** The edge ends a client itself: close (or with no code, drop) it and tell the engine now, with the cause. */
  private kick(c: Client, cause: EdgeCause, code: number | null, reason: string): void {
    if (c.cause) return;
    c.cause = cause;
    if (code === null) c.ws.terminate();
    else c.ws.close(code, reason);
    // slow-client-terminate (F9): a client that stops reading never answers the close handshake, and its close frame
    // waits behind the full buffer; cut it after a short grace instead of ws's 30 s close timeout.
    if (cause === "slow-client") setTimeout(() => c.ws.terminate(), SLOW_CLOSE_GRACE_MS).unref();
    // SYS-platform-beta/edge-unlinked-drop-log: with no engine to hear the close, the edge logs it in the engine's own
    // `socket_close` shape (side `server:<cause>`, the drop stats), so a keepalive drop reaches Dropped connections. The two
    // unlinked-only causes have their own lines (link_hold_expired, the stopped turn-away).
    if (!this.linkUp && cause !== "link-hold" && cause !== "server-stopped") {
      const now = this.clock.now();
      log("info", "socket_close", {
        account: c.account, player: null, ip: maskIp(c.ip), code: code ?? 1006, reason: reason || null, side: `server:${cause}`,
        ageMs: now - c.connectedAt, lastInboundAgoMs: c.lastInboundAt === null ? null : now - c.lastInboundAt,
        lastPongAgoMs: c.lastPongAt === null ? null : now - c.lastPongAt, bufferedAmount: c.ws.bufferedAmount, unlinked: true,
      });
    }
    this.gone(c, code ?? 1006, reason, cause);
  }

  private gone(c: Client, code: number, reason: string, cause: EdgeCause | null): void {
    if (this.clients.get(c.id) !== c) return;
    this.clients.delete(c.id);
    this.toEngine({ t: "close", id: c.id, code, reason, cause: cause === "link-hold" || cause === "server-stopped" ? null : cause });
  }

  private preAuthCount(): number {
    let n = 0;
    for (const c of this.clients.values()) if (!c.authed && !c.cause) n++;
    return n;
  }

  private evictOldestPreAuth(): void {
    let oldest: Client | null = null;
    for (const c of this.clients.values()) if (!c.authed && !c.cause && (!oldest || c.openedAt < oldest.openedAt)) oldest = c;
    if (oldest) this.kick(oldest, "preauth-evicted", 1013, "Too many connections");
  }

  private sweepPreAuth(): void {
    if (!this.linkUp) return; // C3: the deadline pauses while unlinked (it restarts from the relink, `relinked`)
    if (!this.cfg) return;
    const cutoff = this.clock.now() - this.cfg.limits.preAuthDeadlineMs;
    for (const c of [...this.clients.values()]) if (!c.authed && !c.cause && c.openedAt <= cutoff) this.kick(c, "preauth-deadline", 1000, "Not signed in");
  }

  /**
   * C3.1: close every client held past LINK_HOLD_MAX_MS with no engine (1012: the client resumes or gives up as usual).
   * SYS-platform-beta/edge-hold-build-progress: not while a starting engine's beats keep coming (LINK_STARTING_HOLD_MS apart at
   * most): its ready gate opens the game when the build is done, stalls or runs past its backstop. Once the beats stop, every
   * client held that long goes; a starting engine that hangs up leaves the usual limit, from then.
   */
  private sweepHeld(): void {
    if (this.linkUp || this.stopped) return;
    const now = this.clock.now();
    if (this.startingAt !== null && now - this.startingAt < (this.o.linkStartingHoldMs ?? LINK_STARTING_HOLD_MS)) return;
    const cutoff = now - (this.o.linkHoldMaxMs ?? LINK_HOLD_MAX_MS);
    const expired = [...this.clients.values()].filter((c) => !c.cause && Math.max(this.unlinkedAt, c.openedAt) <= cutoff);
    if (expired.length === 0) return;
    log("warn", "link_hold_expired", { closed: expired.length, held: this.clients.size - expired.length, unlinkedMs: this.clock.now() - this.unlinkedAt });
    for (const c of expired) this.kick(c, "link-hold", 1012, "Server restarting");
  }

  // ---- plain HTTP ----

  /**
   * Every non-upgrade request goes to the engine's game HTTP (plan §4 "Plain HTTP"): X-Forwarded-For is set to the one client
   * address the edge trusted (overwritten, never appended), Host and Origin pass unchanged, hop-by-hop headers are dropped,
   * the body is capped, and the edge's own failures are a bare 502/503 with no engine detail.
   */
  private proxy(req: IncomingMessage, res: ServerResponse): void {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/healthz" && req.method === "GET") return this.health(res);
    if (!this.cfg) return bare(res, 503); // C4: no rules yet (which client address to trust)
    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP_BY_HOP.has(k) && k !== "x-forwarded-for" && v !== undefined) headers[k] = v;
    headers["x-forwarded-for"] = clientIp(req, this.cfg.trustProxy);
    const cap = this.o.maxBodyBytes ?? 64 * 1024;
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > cap) return bare(res, 413);
    // Framing is re-stated, never inherited: a chunked body keeps chunked framing upstream (transfer-encoding is hop-by-hop,
    // and Node would send a GET's body unframed), and no upstream socket is pooled, so a bad body can never desync the
    // next request on it (request smuggling).
    if (req.headers["transfer-encoding"] !== undefined) {
      delete headers["content-length"];
      headers["transfer-encoding"] = "chunked";
    }
    const up = http.request({ ...this.engineAt(), method: req.method, path: req.url, headers, agent: false, timeout: this.o.proxyTimeoutMs ?? 30_000 }, (er) => {
      const out: http.OutgoingHttpHeaders = {};
      for (const [k, v] of Object.entries(er.headers)) if (!HOP_BY_HOP.has(k) && v !== undefined) out[k] = v;
      res.writeHead(er.statusCode ?? 502, out);
      // edge-proxy-abort-teardown: an engine abort mid-body ends the client's response (destroyed, so it never hangs), and
      // a client abort mid-download frees the upstream socket (pipeline destroys both ends on either side's error)
      stream.pipeline(er, res, () => {});
    });
    // an engine that accepts and then says nothing frees both sockets (no response yet: a bare 504)
    up.on("timeout", () => {
      up.destroy();
      bare(res, 504);
    });
    up.on("error", () => bare(res, 502));
    res.on("close", () => {
      if (!res.writableFinished) up.destroy();
    });
    let seen = 0;
    req.on("data", (chunk: Buffer) => {
      seen += chunk.length;
      if (seen > cap) {
        up.destroy();
        bare(res, 413);
        req.destroy();
      }
    });
    stream.pipeline(req, up, () => {});
  }

  /** Where the engine's game HTTP is: its Unix socket, or its loopback port. */
  private engineAt(): http.RequestOptions {
    const e = this.o.engineHttp;
    return e.path ? { socketPath: e.path } : { host: e.host ?? "127.0.0.1", port: e.port };
  }

  /**
   * `/healthz` covers both processes: ok only while the engine answers 200 and the link is up. Public behind the tunnel, so
   * the body is `{"ok":true}` or `{"ok":false}` (SYS-platform-beta/edge-healthz-minimal): no link state or connection count.
   */
  private health(res: ServerResponse): void {
    const send = (status: number) => {
      if (res.headersSent) return;
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: status === 200 }));
    };
    const up = http.get({ ...this.engineAt(), path: "/healthz", timeout: 5000 }, (er) => {
      er.resume();
      er.on("end", () => send(this.linkUp ? (er.statusCode === 200 ? 200 : (er.statusCode ?? 502)) : 503));
      er.on("error", () => send(502));
    });
    up.on("timeout", () => up.destroy());
    up.on("error", () => send(503));
  }
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function bare(res: ServerResponse, status: number): void {
  if (res.headersSent) return void res.destroy();
  res.writeHead(status, { "Content-Type": "text/plain", Connection: "close" });
  res.end(String(status));
}
