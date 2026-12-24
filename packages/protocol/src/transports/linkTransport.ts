// SYS-platform-beta/edge-gateway-process: the engine end of the edge link (plan §4, ADR-0030 d1). The edge holds the client
// sockets and does what is about them (Origin, frame size and rate, keepalive, lag pings, the slow-client bound); each edge
// connection id is one `LinkTransport` here, and game code sees only `SessionTransport`. Host plumbing (ADR-0021).
import net from "node:net";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { log } from "../log.js";
import type { SessionTransport, TransportCause } from "./sessionTransport.js";
import { LINK_DRAIN_MS, LINK_HELLO_MS, LINK_MAX_BUFFERED, LINK_STARTING_BEAT_MS, LINK_VERSION, LinkDecoder, LinkPressure, encodeControl, encodeFrame, linkNonce, linkProof, linkProofOk, type EdgeLimits, type LinkControl, type LinkMessage } from "./link.js";

type CloseCb = (code: number, reason: string, cause: TransportCause | null) => void;

/** What a `LinkTransport` writes through: the one link socket, grouped per event-loop turn. */
interface LinkWriter {
  write(buf: Buffer): void;
  readonly up: boolean;
}

export class LinkTransport implements SessionTransport {
  private readonly frameCbs: ((frame: string) => void)[] = [];
  private readonly closeCbs: CloseCb[] = [];
  private readonly pongCbs: ((rttMs: number | null) => void)[] = [];
  private readonly probes = new Map<number, (ok: boolean) => void>();
  private nextProbe = 1;
  /** The engine asked to close (the client is closing; like a ws in CLOSING, nothing more is sent). */
  private closing = false;
  private fired = false;

  constructor(readonly id: number, readonly ip: string, readonly userAgent: string | undefined, private readonly link: LinkWriter, readonly held = false) {}

  get isOpen(): boolean {
    return !this.closing && !this.fired && this.link.up;
  }

  /** The edge owns the client's outbound buffer (and its slow-client bound); diagnostics read 0 here. */
  get buffered(): number {
    return 0;
  }

  send(frame: string): void {
    if (!this.isOpen) return;
    this.link.write(encodeFrame(this.id, frame));
  }

  /** Every write in one event-loop turn already goes out together (the link socket is corked per turn). */
  batch(fn: () => void): void {
    fn();
  }

  close(code?: number, reason?: string): void {
    if (this.closing || this.fired) return;
    this.closing = true;
    const msg: LinkControl = { t: "close", id: this.id };
    if (code !== undefined) msg.code = code;
    if (reason !== undefined) msg.reason = reason;
    if (this.link.up) this.link.write(encodeControl(msg));
  }

  terminate(): void {
    if (this.closing || this.fired) return;
    this.closing = true;
    if (this.link.up) this.link.write(encodeControl({ t: "close", id: this.id, terminate: true }));
  }

  probe(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (!this.isOpen) return resolve(false);
      const n = this.nextProbe++;
      const timer = setTimeout(() => {
        this.probes.delete(n);
        resolve(false);
      }, timeoutMs);
      this.probes.set(n, (ok) => {
        clearTimeout(timer);
        this.probes.delete(n);
        resolve(ok);
      });
      this.link.write(encodeControl({ t: "probe", id: this.id, n }));
    });
  }

  private authedAs: string | null | undefined = undefined;

  authed(account: string | null): void {
    if (!this.isOpen || account === this.authedAs) return;
    this.authedAs = account;
    this.link.write(encodeControl({ t: "authed", id: this.id, account }));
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

  /** Link side: one inbound client frame (dropped once the connection has ended; frames after the engine's own close() still arrive, as with a ws in CLOSING). */
  deliver(frame: string): void {
    if (this.fired) return;
    for (const cb of this.frameCbs) cb(frame);
  }

  pong(rtt: number | null): void {
    if (this.fired) return;
    for (const cb of this.pongCbs) cb(rtt);
  }

  probeAck(n: number): void {
    this.probes.get(n)?.(true);
  }

  /** Link side: the client connection is gone (the edge said so, or the link itself dropped). Fires once. */
  ended(code: number, reason: string, cause: TransportCause | null): void {
    if (this.fired) return;
    this.fired = true;
    for (const done of [...this.probes.values()]) done(false);
    for (const cb of this.closeCbs) cb(code, reason, cause);
  }
}

/** C4.1: a repeated link refusal is logged again every this many tries (the edge retries each second: about once a minute). */
export const LINK_REFUSED_EVERY = 60;

export interface LinkListenerOptions {
  /** A Unix socket path (compose) or a TCP port on `host` (default 127.0.0.1). */
  path?: string;
  port?: number;
  host?: string;
  /**
   * edge-link-auth (C4): the secret the edge must prove it knows (link.ts `linkProof`; never sent). Unset: a random one is made (read it from `secret`), so a
   * listener never takes an edge that does not know it. The process sets it from LINK_SECRET / LINK_SECRET_FILE (index.ts).
   */
  secret?: string;
  /** What the edge enforces in front of the engine, sent as `config` once the edge's hello is accepted. */
  edgeConfig?: () => EdgeConfig;
  /**
   * SYS-platform-beta/edge-hold-build-progress: the engine is not open to players yet (the ready gate). An edge that links
   * hears `starting`, not `config`, until `open()`; `starting()` beats keep it holding its clients.
   */
  gated?: boolean;
  onTransport: (t: SessionTransport) => void;
  /** edge-link-listen-fatal: the listener could not bind (EADDRINUSE and the like). Default: log and exit the process, since an
   * engine in link mode with no link can take no player. Tests pass their own. */
  onListenError?: (err: Error) => void;
  /** Tests: the hello deadline (LINK_HELLO_MS) and the unread-output bound (LINK_MAX_BUFFERED). */
  helloMs?: number;
  /** Tests: the drain wait (LINK_DRAIN_MS). */
  drainMs?: number;
  maxBufferedBytes?: number;
  stallMs?: number;
}

/**
 * C4: listen on a Unix socket only the owner and its group may use (mode 0660; the edge's container shares the gid). A stale
 * file from a killed engine is cleared first (else EADDRINUSE); anything else at that path is left alone and the listen fails.
 * The umask covers the moment between the bind and the chmod. Shared by the link and the game HTTP (HTTP_PATH).
 */
export function listenUnix(server: net.Server, path: string): void {
  try {
    if (fs.statSync(path).isSocket()) fs.unlinkSync(path);
  } catch {
    /* no file: nothing to clear */
  }
  const umask = process.umask(0o117);
  try {
    server.listen(path, () => fs.chmodSync(path, 0o660));
  } finally {
    process.umask(umask);
  }
}

/** The engine's settings the edge enforces (link `config`). */
export interface EdgeConfig {
  origin: string | null;
  trustProxy: boolean;
  limits: EdgeLimits;
}

/**
 * Listens for the edge. One edge at a time: a second connection is refused while one is up. When the link drops, every
 * connection it carried ends with 1006 (the edge, not a restart of the engine, is what went away).
 */
export class LinkListener {
  private readonly server: net.Server;
  private current: EdgeLink | null = null;
  /** The secret an edge must send (given, or made at random). */
  readonly secret: string;
  /** SYS-platform-beta/edge-hold-build-progress: shut until `open()` (an edge hears `starting`, then `config`). */
  private gated: boolean;
  private lastBeat = 0;

  constructor(private readonly o: LinkListenerOptions) {
    this.gated = o.gated === true;
    if (o.secret !== undefined && o.secret.length < 16) throw new Error("the link secret must be at least 16 characters");
    this.secret = o.secret ?? randomBytes(32).toString("base64url");
    this.server = net.createServer((socket) => this.accept(socket));
    this.server.on("error", (err) => {
      log("error", "link_listen_error", { error: err.message });
      if (o.onListenError) return o.onListenError(err);
      process.exit(1);
    });
    if (o.path) {
      // edge-link-auth (C4): only the owner and its group (the edge's container shares the gid) may connect; the hello secret
      // is the second lock
      listenUnix(this.server, o.path);
    } else {
      // The link carries trusted client IPs and sign-in state: TCP stays on loopback, and the hello secret is still asked.
      const host = o.host ?? "127.0.0.1";
      if (!["127.0.0.1", "::1", "localhost"].includes(host)) throw new Error(`link host must be loopback, got ${host}`);
      this.server.listen(o.port ?? 0, host);
    }
  }

  /** The bound TCP port (tests listen on port 0). */
  get port(): number | null {
    const a = this.server.address();
    return a && typeof a === "object" ? a.port : null;
  }

  listening(): Promise<void> {
    return this.server.listening ? Promise.resolve() : new Promise((r) => this.server.once("listening", () => r()));
  }

  private accept(socket: net.Socket): void {
    if (this.current) {
      this.refused("an edge is already linked");
      socket.destroy();
      return;
    }
    const link = new EdgeLink(socket, this.o, this.secret, () => this.gated, (reason) => this.refused(reason), () => (this.refusal = null), () => {
      if (this.current === link) this.current = null;
    });
    this.current = link;
  }

  /** SYS-platform-beta/edge-hold-build-progress: the gate opened. A linked edge gets its `config` now and opens its clients. */
  open(): void {
    if (!this.gated) return;
    this.gated = false;
    this.current?.sendConfig();
  }

  /**
   * SYS-platform-beta/edge-hold-build-progress: the build moved (ReadyGate progress). While gated, a linked edge hears a
   * `starting` beat, at most every LINK_STARTING_BEAT_MS (`now`: the caller's clock, epoch ms).
   */
  starting(now: number): void {
    if (!this.gated || now - this.lastBeat < LINK_STARTING_BEAT_MS) return;
    if (this.current?.beatStarting()) this.lastBeat = now;
  }

  /** The last refusal logged and how many alike came since (C4.1 nit 4: an edge with a bad secret retries every second). */
  private refusal: { reason: string; repeats: number } | null = null;

  /** `link_refused` once per reason, then every LINK_REFUSED_EVERY repeats (with the count); a good link starts again. */
  private refused(reason: string): void {
    const r = this.refusal;
    if (r && r.reason === reason) {
      r.repeats++;
      if (r.repeats % LINK_REFUSED_EVERY === 0) log("warn", "link_refused", { reason, repeats: r.repeats });
      return;
    }
    this.refusal = { reason, repeats: 0 };
    log("warn", "link_refused", { reason });
  }

  /** C4.1 (edge-stop-holds-visitors): this stop is the sysop's real stop; tell the edge before the 1000 closes. */
  stopping(): void {
    this.current?.stopping();
  }

  /**
   * C3 (edge-restart-without-drop): the engine is about to stop for a restart. With an edge linked, ask it to drain and call
   * `done` once it answers `drained` (every client frame before that has been run), after LINK_DRAIN_MS, or when the link
   * drops, whichever is first. With no edge, `done` runs now (synchronously).
   */
  drain(done: () => void): void {
    if (!this.current) return done();
    this.current.drain(done, this.drainMs);
  }

  /** The whole budget of a restart's drain (LINK_DRAIN_MS): the edge's `drained`, then the sign-ins still in flight. */
  get drainMs(): number {
    return this.o.drainMs ?? LINK_DRAIN_MS;
  }

  close(done: () => void): void {
    this.current?.end();
    this.server.close(() => done());
  }
}

/** One edge connection: the handshake, the per-id transports and the per-turn write grouping. */
class EdgeLink implements LinkWriter {
  private readonly decoder = new LinkDecoder();
  private readonly conns = new Map<number, LinkTransport>();
  private helloOk = false;
  private corked = false;
  private readonly helloTimer: ReturnType<typeof setTimeout>;
  up = true;
  /** A `drain` is out: its callback runs once (on `drained`, its deadline, or the link's end). */
  private drainDone: (() => void) | null = null;

  private readonly onTransport: (t: SessionTransport) => void;
  private readonly pressure: LinkPressure;
  /** edge-link-auth: the challenge in our hello; the edge's proof must answer it. */
  private readonly nonce = linkNonce();
  /** The edge's challenge (its hello); our proof on it rides on the first `starting` and on `config`. */
  private edgeNonce = "";
  private configSent = false;

  constructor(
    private readonly socket: net.Socket,
    private readonly o: LinkListenerOptions,
    private readonly secret: string,
    private readonly gated: () => boolean,
    private readonly onRefused: (reason: string) => void,
    private readonly onLinked: () => void,
    private readonly onGone: () => void,
  ) {
    this.onTransport = o.onTransport;
    this.pressure = new LinkPressure(socket, o.maxBufferedBytes ?? LINK_MAX_BUFFERED, undefined, o.stallMs);
    const helloMs = o.helloMs ?? LINK_HELLO_MS;
    socket.setNoDelay(true);
    socket.on("data", (chunk: Buffer) => {
      let msgs: LinkMessage[];
      try {
        msgs = this.decoder.push(chunk);
      } catch (err) {
        return this.drop((err as Error).message);
      }
      for (const m of msgs) {
        if (!this.up) return;
        this.handle(m);
      }
    });
    socket.on("error", (err) => log("warn", "link_error", { error: err.message }));
    socket.on("close", () => this.gone());
    // edge-link-hello-deadline: the first local connector holds the one edge slot, so one that never says hello is dropped
    this.helloTimer = setTimeout(() => this.drop(`no hello within ${helloMs} ms`), helloMs);
    this.helloTimer.unref();
    this.write(encodeControl({ t: "hello", v: LINK_VERSION, nonce: this.nonce }));
  }

  /** The engine's settings, once per link; our answer to the edge's challenge rides on it (the edge trusts none of it without). */
  sendConfig(): void {
    if (!this.helloOk || this.configSent) return;
    this.configSent = true; // open from here (no edgeConfig: tests; nothing to send)
    const cfg = this.o.edgeConfig?.();
    if (cfg) this.write(encodeControl({ t: "config", origin: cfg.origin, trustProxy: cfg.trustProxy, limits: cfg.limits, proof: linkProof(this.secret, "engine", this.edgeNonce) }));
  }

  /** A `starting` beat (edge-hold-build-progress), once the edge's hello was accepted and before `config`. False: not sent. */
  beatStarting(): boolean {
    if (!this.up || !this.helloOk || this.configSent) return false;
    this.write(encodeControl({ t: "starting" }));
    return true;
  }

  write(buf: Buffer): void {
    if (!this.up) return;
    if (!this.corked) {
      this.corked = true;
      this.socket.cork();
      process.nextTick(() => {
        this.corked = false;
        this.socket.uncork();
      });
    }
    this.socket.write(buf);
    // edge-link-backpressure: an edge that stops reading must not make the engine hold every client's output without limit
    if (this.pressure.over()) this.drop(`edge not reading (${this.socket.writableLength} bytes queued)`);
  }

  drain(done: () => void, ms: number): void {
    if (!this.up || !this.helloOk) return done();
    if (this.drainDone) {
      // a second stop while one waits: both run when the first drain ends
      const first = this.drainDone;
      this.drainDone = () => {
        first();
        done();
      };
      return;
    }
    const timer = setTimeout(() => {
      log("warn", "link_drain_timeout", { ms });
      this.drainEnded();
    }, ms);
    timer.unref();
    this.drainDone = () => {
      clearTimeout(timer);
      done();
    };
    this.write(encodeControl({ t: "drain" }));
  }

  stopping(): void {
    if (this.up && this.helloOk) this.write(encodeControl({ t: "stopping" }));
  }

  private drainEnded(): void {
    const done = this.drainDone;
    this.drainDone = null;
    done?.();
  }

  /** The engine is stopping: flush what is queued (the shutdown closes), then end the link. */
  end(): void {
    if (!this.up) return;
    this.socket.end();
    // Its sessions end now, inside the stop, not on the socket's close later: the caller closes the DB once the stop is done
    // (the nightly restart), and a late hang-up would write to a closed DB.
    this.gone();
  }

  drop(why: string): void {
    if (!this.up) return;
    log("warn", "link_dropped", { reason: why });
    this.socket.destroy();
    this.gone();
  }

  private handle(m: LinkMessage): void {
    if (!this.helloOk) {
      if (m.t !== "hello") return this.drop(`expected hello, got ${m.t}`);
      if (m.v !== LINK_VERSION) return this.drop(`version ${m.v} (engine speaks ${LINK_VERSION})`);
      if (!m.nonce || !linkProofOk(this.secret, "edge", this.nonce, m.proof)) {
        // edge-link-auth (C4): the edge did not prove it knows the secret
        this.onRefused(m.proof === undefined || !m.nonce ? "no secret" : "wrong secret");
        this.socket.destroy();
        return this.gone();
      }
      this.helloOk = true;
      clearTimeout(this.helloTimer);
      this.onLinked();
      log("info", "link_up", {});
      this.edgeNonce = m.nonce;
      // edge-hold-build-progress: shut, the edge hears a proven `starting` (it holds its clients); `config` comes on open
      if (this.gated()) this.write(encodeControl({ t: "starting", proof: linkProof(this.secret, "engine", m.nonce) }));
      else this.sendConfig();
      return;
    }
    switch (m.t) {
      case "open": {
        if (!this.configSent) return this.drop(`open ${m.id} before config (the engine is not open to players)`);
        if (this.conns.has(m.id)) return this.drop(`open for a live id ${m.id}`);
        // C4 (main's condition 2): every IP-keyed limit keys on this; a blank one would put every such client under one key
        if (m.ip.trim() === "") return this.drop(`open ${m.id} with no client address`);
        const t = new LinkTransport(m.id, m.ip, m.ua, this, m.held === true);
        this.conns.set(m.id, t);
        t.onClose(() => this.conns.delete(m.id));
        this.onTransport(t);
        return;
      }
      case "frame":
        return this.conns.get(m.id)?.deliver(m.data);
      case "close":
        return this.conns.get(m.id)?.ended(m.code ?? 1005, m.reason ?? "", m.cause ?? null);
      case "pong":
        return this.conns.get(m.id)?.pong(m.rtt);
      case "probeAck":
        return this.conns.get(m.id)?.probeAck(m.n);
      case "drained":
        if (!this.drainDone) return this.drop("drained with no drain asked");
        return this.drainEnded();
      case "hello":
      case "config":
      case "starting":
      case "drain":
      case "stopping":
      case "probe":
      case "authed":
        return this.drop(`unexpected ${m.t} from the edge`);
    }
  }

  private gone(): void {
    if (!this.up) return;
    this.up = false;
    clearTimeout(this.helloTimer);
    if (this.helloOk) log("warn", "link_down", { connections: this.conns.size }); // a refused or silent connector was never up
    for (const t of [...this.conns.values()]) t.ended(1006, "", null);
    this.conns.clear();
    this.onGone();
    this.drainEnded();
  }
}
