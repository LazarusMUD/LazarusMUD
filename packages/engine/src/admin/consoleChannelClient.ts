/**
 * SYS-platform-beta/console-instant-reads: the admin console's end of the engine's console channel (consoleChannel.ts has
 * the messages). Connects, proves the secret, then runs CLI command lines in the engine and answers with the CLI's own
 * stdout/stderr/exit status. Reconnects on its own (250 ms, doubling to 2 s) while the engine restarts.
 */
import { readyCliProtocol } from "./cliProtocol.js";
import { connect, type Socket } from "node:net";
import { dialKeyed } from "./keyedTls.js";
import {
  LINK_HELLO_MS, LinkDecoder, LinkProtocolError, decodeJsonBody, encodeJson, linkNonce, linkProof, linkProofOk,
} from "@lazarus/protocol/transports/link";
import { CONSOLE_CHANNEL_IDENTITY, CONSOLE_CHANNEL_VERSION, consoleChannelKey, CONSOLE_MAX_MESSAGE_BYTES, consoleReqTimeoutMs } from "./consoleChannel.js";

// cap: engineering channel reconnect backoff start
export const CHANNEL_RETRY_FIRST_MS = 250;
// cap: engineering channel reconnect backoff ceiling
export const CHANNEL_RETRY_MAX_MS = 2_000;
/** What answers on the port cannot prove itself, or did not take our proof: an engine from before the TLS, or another program. */
// cap: abuse wait before another try after a wrong answer
export const CHANNEL_REFUSED_MAX_MS = 30_000;
/** A request with no answer after this fails (the caller may fall back to the CLI spawn): the engine's own deadline
 *  (consoleReqTimeoutMs: 60 s, 2 min with a stdin body) plus this margin, so the engine's "did not answer" arrives first. */
// cap: engineering margin over the engine's 60 s request deadline
export const CHANNEL_REQ_MARGIN_MS = 5_000;
export const CHANNEL_REQ_TIMEOUT_MS = consoleReqTimeoutMs(undefined) + CHANNEL_REQ_MARGIN_MS;

export interface ChannelResult { out: string; err: string; code: number }

/** A request the channel could not answer. `sent`: it reached the engine, which may have acted on it (a write may be queued). */
export class ChannelError extends Error {
  constructor(message: string, readonly sent: boolean) {
    super(message);
  }
}

/** `refused` (TCP): something answers and is not this console's engine, or runs a version from before the TLS. */
export type ChannelState = "up" | "stopping" | "down" | "replaced" | "refused";

export interface ChannelEvents {
  /** A write row queued for a request (`row`); the request's own answer follows. */
  onAccepted?(row: number, args: readonly string[]): void;
  /** Any admin row finished in the engine. */
  /** `lookup`: the row was a read that changed nothing (`isAdminLookup`): nothing to re-read. */
  onDone?(row: number, verb: string, result: string, lookup?: boolean): void;
  /** Up (authenticated), or down: `stopping` when the engine said it is shutting down, else `down`. */
  onState?(state: ChannelState): void;
  /** A player's gossip, while the relay is on (`setGossipRelay`; addon-discord-gossip D1). */
  onGossip?(who: string, text: string): void;
}

/** The engine's answer to `postGossip`: sent, limited (that Discord name's share of this window is used), or refused (why). */
export type GossipPostResult = { result: "sent" | "limited" } | { result: "refused"; why: string };

export class ConsoleChannelClient {
  private sock: Socket | null = null;
  private up = false;
  /** The connected engine's ADMIN_CLI_PROTOCOL, from its `ready` (console-engine-version-skew; cliProtocol.ts). */
  engineCli = 0;
  private closed = false;
  private retryMs = CHANNEL_RETRY_FIRST_MS;
  private retryTimer: NodeJS.Timeout | null = null;
  private nextId = 1;
  private pending = new Map<number, { args: readonly string[]; resolve(r: ChannelResult): void; reject(e: ChannelError): void; timer: NodeJS.Timeout }>();
  private state: ChannelState = "down";
  /** Whether the gossip relay is wanted: told to the engine now and again after every reconnect (the engine forgets it). */
  private gossipRelay = false;
  private gossipPending = new Map<number, { resolve(r: GossipPostResult): void; reject(e: ChannelError): void; timer: NodeJS.Timeout }>();

  constructor(private readonly target: { path: string } | { port: number; host?: string }, private readonly secret: string, private readonly events: ChannelEvents = {}) {}

  /** Starts connecting (and reconnecting until `close`). */
  start(): void {
    this.closed = false;
    this.dial();
  }

  get isUp(): boolean {
    return this.up;
  }

  /** "up", "stopping" (the engine said so, until the socket drops and while it is away) or "down". */
  get engineState(): ChannelState {
    return this.state;
  }

  /** Resolves once up, or false after `ms`. */
  waitUp(ms: number): Promise<boolean> {
    if (this.up) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t0 = Date.now();
      const tick = () => (this.up ? resolve(true) : Date.now() - t0 >= ms || this.closed ? resolve(false) : setTimeout(tick, 20));
      tick();
    });
  }

  /** Runs one CLI command line in the engine. Rejects at once when the channel is not up. */
  run(args: readonly string[], stdin?: string): Promise<ChannelResult> {
    const sock = this.sock;
    if (!this.up || !sock) return Promise.reject(new ChannelError("console channel down", false));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ChannelError("console channel: no answer", true));
      }, consoleReqTimeoutMs(stdin) + CHANNEL_REQ_MARGIN_MS);
      this.pending.set(id, { args, resolve, reject, timer });
      sock.write(encodeJson({ t: "req", id, args, ...(stdin !== undefined ? { stdin } : {}) }));
    });
  }

  /** Turn the gossip relay on or off (kept across reconnects). */
  setGossipRelay(on: boolean): void {
    this.gossipRelay = on;
    if (this.up && this.sock) this.sock.write(encodeJson({ t: "relay", gossip: on }));
  }

  /** A Discord message into the game's gossip. Rejects at once when the channel is not up. */
  postGossip(who: string, text: string, from?: string): Promise<GossipPostResult> {
    const sock = this.sock;
    if (!this.up || !sock) return Promise.reject(new ChannelError("console channel down", false));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.gossipPending.delete(id);
        reject(new ChannelError("console channel: no answer", true));
      }, CHANNEL_REQ_TIMEOUT_MS);
      this.gossipPending.set(id, { resolve, reject, timer });
      sock.write(encodeJson({ t: "gossip-post", id, who, text, ...(from !== undefined ? { from } : {}) }));
    });
  }

  close(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.sock?.destroy();
  }

  private setState(s: ChannelState): void {
    if (s === this.state) return;
    this.state = s;
    this.events.onState?.(s);
  }

  private dial(): void {
    if (this.closed) return;
    const keyed = "path" in this.target ? null : dialKeyed(this.target, CONSOLE_CHANNEL_IDENTITY, consoleChannelKey(this.secret));
    const sock = keyed?.sock ?? connect((this.target as { path: string }).path);
    this.sock = sock;
    let wasUp = false;
    // a port can be held by a program that says nothing; a Unix socket (0600) is the engine's
    const deadline = keyed && setTimeout(() => { if (!this.up) sock.destroy(); }, LINK_HELLO_MS);
    const decoder = new LinkDecoder(decodeJsonBody, CONSOLE_MAX_MESSAGE_BYTES);
    let myNonce = "";
    sock.on("data", (chunk: Buffer) => {
      let msgs: Record<string, unknown>[];
      try {
        msgs = decoder.push(chunk);
      } catch (err) {
        if (err instanceof LinkProtocolError) sock.destroy();
        return;
      }
      for (const m of msgs) this.message(sock, m, myNonce, (n) => (myNonce = n));
      wasUp ||= this.up;
    });
    sock.on("error", () => sock.destroy());
    sock.on("close", () => {
      if (deadline) clearTimeout(deadline);
      if (this.sock !== sock) return;
      this.sock = null;
      this.up = false;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new ChannelError("console channel closed", true));
      }
      this.pending.clear();
      for (const p of this.gossipPending.values()) {
        clearTimeout(p.timer);
        p.reject(new ChannelError("console channel closed", true));
      }
      this.gossipPending.clear();
      // a stop the engine announced reads "stopping" until it is back; anything else is "down"
      const refused = !wasUp && keyed?.answered() === true;
      if (refused && this.state !== "replaced") this.setState("refused");
      else if (this.state !== "stopping" && this.state !== "replaced") this.setState("down");
      if (this.closed) return;
      this.retryTimer = setTimeout(() => this.dial(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, refused ? CHANNEL_REFUSED_MAX_MS : CHANNEL_RETRY_MAX_MS);
    });
  }

  private message(sock: Socket, m: Record<string, unknown>, myNonce: string, setNonce: (n: string) => void): void {
    if (m.t === "hello" && typeof m.nonce === "string") {
      const nonce = linkNonce();
      setNonce(nonce);
      sock.write(encodeJson({ t: "hello", v: CONSOLE_CHANNEL_VERSION, nonce, proof: linkProof(this.secret, "console", m.nonce) }));
      return;
    }
    if (m.t === "ready") {
      // the engine proves it knows the secret too: a stranger on the socket path gets nothing from us
      if (!linkProofOk(this.secret, "engine", myNonce, typeof m.proof === "string" ? m.proof : undefined)) {
        sock.destroy();
        return;
      }
      this.up = true;
      this.engineCli = readyCliProtocol(m);
      this.retryMs = CHANNEL_RETRY_FIRST_MS;
      if (this.gossipRelay) sock.write(encodeJson({ t: "relay", gossip: true })); // a new connection starts with the relay off
      this.setState("up");
      return;
    }
    if (!this.up) return;
    if (m.t === "res" && typeof m.id === "number") {
      const p = this.pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(m.id);
      p.resolve({ out: String(m.out ?? ""), err: String(m.err ?? ""), code: Number(m.code ?? 1) });
    } else if (m.t === "accepted" && typeof m.id === "number" && typeof m.row === "number") {
      const p = this.pending.get(m.id);
      if (p) this.events.onAccepted?.(m.row, p.args);
    } else if (m.t === "done" && typeof m.row === "number") {
      this.events.onDone?.(m.row, String(m.verb ?? ""), String(m.result ?? ""), m.lookup === true);
    } else if (m.t === "gossip" && typeof m.who === "string" && typeof m.text === "string") {
      this.events.onGossip?.(m.who, m.text);
    } else if (m.t === "gossip-res" && typeof m.id === "number") {
      const p = this.gossipPending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.gossipPending.delete(m.id);
      p.resolve(m.result === "sent" || m.result === "limited" ? { result: m.result } : { result: "refused", why: String(m.why ?? "refused") });
    } else if (m.t === "state" && m.engine === "stopping") {
      this.setState("stopping");
    } else if (m.t === "state" && m.engine === "replaced") {
      this.closed = true; // another console took the channel: stay off (the caller falls back to the CLI spawn)
      this.setState("replaced");
    }
  }
}
