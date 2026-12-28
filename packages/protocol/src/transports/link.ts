// SYS-platform-beta/edge-gateway-process: the edge <-> engine link (plan mmud/docs/plans/edge-and-load.md §4, ADR-0030 d1).
// One local stream per engine (Unix socket or 127.0.0.1 TCP), multiplexed by a connection id the edge assigns.
// Host plumbing (ADR-0021: no game effect). The edge (packages/edge) and the engine (linkTransport.ts) both use this file.
//
// Wire: each message is [u32 BE length of what follows][u8 kind][body].
//   kind 1 (frame): [u32 BE id][UTF-8 frame]. The hot path: a client frame is already JSON, so it is not escaped again.
//   kind 0 (control): UTF-8 JSON, one of `LinkControl`.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Bumped on any wire change; a `hello` with another version is refused and logged at both ends. */
/** 2 (C3, edge-restart-without-drop): `drain` / `drained`, and a link drop no longer closes the clients. */
/** 3 (C4, edge-link-auth): a mutual challenge on the link secret (`hello` nonces and proofs); the engine's `config` ends it. */
/** 4 (C4.1, edge-stop-holds-visitors): `stopping`, the sysop's real stop (the edge then turns visitors away, not holds them). */
/** 5 (SYS-platform-beta/edge-hold-build-progress): `starting`, the engine's answer while its ready gate is shut (config follows on open). */
export const LINK_VERSION = 5;
/**
 * SYS-platform-beta/edge-hold-build-progress: the edge holds its clients while the engine's `starting` beats keep coming at most
 * this far apart. Past the ready gate's no-progress window (READY_GATE_STALL_MS, 5 min), so a stalled build opens the game
 * (fail open) before the edge gives up on it; a hung engine (no beats) still lets its players go.
 */
export const LINK_STARTING_HOLD_MS = 6 * 60_000; // cap: derived past READY_GATE_STALL_MS in packages/engine/src/platform/readyGate.ts
/** The engine sends a `starting` beat at most this often while its build reports progress (and once on each link). */
export const LINK_STARTING_BEAT_MS = 15_000; // cap: engineering engine starting beat interval
/** A message past this is a broken or hostile peer: the reader stops and the link is dropped (frames are capped far lower). */
export const MAX_LINK_MESSAGE_BYTES = 16 * 1024 * 1024; // cap: engineering link message size before a broken peer is dropped
/**
 * edge-link-backpressure: a link whose peer stops reading is dropped. Over this much unread (writableLength) the link counts
 * as stalled once it has not drained for LINK_STALL_MS: a burst of client traffic against a slow peer alone never drops
 * it. Past LINK_HARD_FACTOR times this, it drops at once (memory).
 */
export const LINK_MAX_BUFFERED = 64 * 1024 * 1024; // cap: engineering unread link bytes before the link counts as stalled
export const LINK_STALL_MS = 5_000; // cap: engineering how long a stalled link waits before it is dropped
export const LINK_HARD_FACTOR = 4;

/** Watches one link socket's backpressure: `over()` is true once it should be dropped. */
export class LinkPressure {
  private drainedAt: number;
  constructor(private readonly sock: { writableLength: number; on(e: "drain", f: () => void): unknown }, private readonly bound: number, private readonly now: () => number = () => performance.now(), private readonly stallMs = LINK_STALL_MS) {
    this.drainedAt = now();
    sock.on("drain", () => (this.drainedAt = this.now()));
  }
  /** Call after each write. Below the bound, the link counts as moving. */
  over(): boolean {
    const n = this.sock.writableLength;
    if (n <= this.bound) {
      this.drainedAt = this.now();
      return false;
    }
    return n > this.bound * LINK_HARD_FACTOR || this.now() - this.drainedAt >= this.stallMs;
  }
}
/** edge-link-hello-deadline: a link connection that sends no `hello` within this is dropped, so a silent local connector can't hold the slot. */
export const LINK_HELLO_MS = 5_000; // cap: engineering deadline for a connector's hello
/**
 * C3 (edge-restart-without-drop): how long a stopping engine waits for the edge's `drained` before it saves and drops the link
 * anyway. The edge answers at once (it only stops forwarding and tells its clients), so this bounds a stuck or dead edge, not
 * normal work; a stop then loses at most the frames in flight, and each of those clients hears `link up:false` from the edge.
 */
export const LINK_DRAIN_MS = 2_000; // cap: engineering how long the engine waits for the edge to drain

const KIND_CONTROL = 0;
const KIND_FRAME = 1;

/** Why the edge closed a client by itself (the same causes the in-process transport reports). */
export type LinkCause = "keepalive" | "rate-limit" | "slow-client" | "preauth-evicted" | "preauth-deadline";

export type LinkControl =
  /**
   * First message both ways (edge-link-auth, C4: a mutual challenge, the secret itself never sent). The engine sends
   * `{v, nonce}` on connect; the edge answers `{v, nonce, proof}`, `proof` = linkProof(secret, "edge", the engine's nonce):
   * a wrong or missing one is logged `link_refused` and dropped. The engine's `config` carries linkProof(secret, "engine",
   * the edge's nonce), which the edge checks before it trusts anything; only then is the link up for clients.
   */
  | { t: "hello"; v: number; nonce?: string; proof?: string }
  /**
   * engine -> edge (C4): the engine accepted the edge's hello. Its settings the edge enforces in front of it, so the edge
   * (the internet-facing process) reads no settings file and holds no secret but the link's: the Origin players may come
   * from (null: any), whether to take the client IP from X-Forwarded-For (Caddy in front), and the per-socket limits.
   * Sent on every link, so a console change reaches the edge at the engine's next restart.
   */
  | { t: "config"; origin: string | null; trustProxy: boolean; limits: EdgeLimits; proof: string }
  /**
   * engine -> edge (SYS-platform-beta/edge-hold-build-progress): the engine accepted the edge's hello but is not open to
   * players yet (its ready gate: the world loading, the web page's map data building). The first one on a link carries the
   * engine's proof (as `config` would); later ones are beats, sent as the build reports progress. The edge holds its clients
   * while beats keep coming (LINK_STARTING_HOLD_MS) and opens them on the `config` that follows when the gate opens.
   */
  | { t: "starting"; proof?: string }
  /**
   * engine -> edge (C3): the engine is restarting. The edge stops forwarding client frames (each later one is answered to its
   * client as not sent), tells every client the link is down, and answers `drained`. Everything before `drained` is the
   * engine's to run; nothing after it reaches the engine. The clients stay open until the link is back.
   */
  | { t: "drain" }
  | { t: "drained" }
  /**
   * engine -> edge (C4.1, edge-stop-holds-visitors): the sysop's real stop, not a restart (the engine closes its clients 1000
   * next). Until the next link the edge holds no one: a client still open when the link ends, and every new socket, hears an
   * `error` frame saying the server is stopped and is closed 1000. A restart, a signal or a crash never sends it.
   */
  | { t: "stopping" }
  /**
   * edge -> engine: a client socket passed the edge's checks. `held` (SYS-platform-beta/edge-relink-preauth-cap): at a relink,
   * a client the edge had signed in on the last link, now resuming; the engine leaves it out of its pre-login cap (its
   * deadline still applies). An older edge never sends it.
   */
  | { t: "open"; id: number; ip: string; ua?: string; held?: true }
  /**
   * Either way: this connection is gone. edge -> engine: the code and reason the client's socket ended with, and `cause`
   * when the edge closed it itself. engine -> edge: close the client with `code`/`reason` (none: a bare close, the client
   * sees 1005), or `terminate` (no close frame, the client sees 1006).
   */
  | { t: "close"; id: number; code?: number; reason?: string; cause?: LinkCause | null; terminate?: boolean }
  /** engine -> edge: is this client still there? The edge pings it and answers `probeAck` with the same `n` on its pong. */
  | { t: "probe"; id: number; n: number }
  | { t: "probeAck"; id: number; n: number }
  /** edge -> engine: a keepalive or lag pong from the client; `rtt` (ms) set for a timed lag ping. */
  | { t: "pong"; id: number; rtt: number | null }
  /**
   * engine -> edge: this connection left the engine's pre-login state (signed in, or mid sign-in/creation): the edge lifts it
   * out of its pre-login cap and deadline. Sent again when the account name becomes known; `account` labels the edge's log
   * lines (`rate_limited` etc.). A later return to pre-login (a failed password) is the engine's backstop to police.
   */
  | { t: "authed"; id: number; account: string | null };

/** The engine's limits the edge enforces (a subset of the engine's RateLimitConfig). */
export interface EdgeLimits {
  maxConnectionsPerIp: number;
  maxPayloadBytes: number;
  messagesPerSecond: number;
  messageBurst: number;
  preAuthDeadlineMs: number;
  maxPreAuthSockets: number;
}

export type LinkMessage = LinkControl | { t: "frame"; id: number; data: string };

/** One frame message, ready to write. */
export function encodeFrame(id: number, data: string): Buffer {
  const n = Buffer.byteLength(data, "utf8");
  const buf = Buffer.allocUnsafe(9 + n);
  buf.writeUInt32BE(5 + n, 0);
  buf.writeUInt8(KIND_FRAME, 4);
  buf.writeUInt32BE(id >>> 0, 5);
  buf.write(data, 9, "utf8");
  return buf;
}

/** One control message, ready to write. */
export function encodeControl(msg: LinkControl): Buffer {
  return encodeJson(msg);
}

/** Any JSON value as one control-kind message (the console channel's every message, console-instant-reads). */
export function encodeJson(msg: unknown): Buffer {
  const json = JSON.stringify(msg);
  const n = Buffer.byteLength(json, "utf8");
  const buf = Buffer.allocUnsafe(5 + n);
  buf.writeUInt32BE(1 + n, 0);
  buf.writeUInt8(KIND_CONTROL, 4);
  buf.write(json, 5, "utf8");
  return buf;
}

export function encode(msg: LinkMessage): Buffer {
  return msg.t === "frame" ? encodeFrame(msg.id, msg.data) : encodeControl(msg);
}

/** Thrown by `LinkDecoder.push` on a malformed stream; the caller drops the link (nothing after it can be trusted). */
export class LinkProtocolError extends Error {}

/**
 * Reassembles messages from stream chunks. `decodeOne` reads one message body (kind byte first); the default is the edge
 * link's. The console channel passes `decodeJsonBody` (console-instant-reads), and raises `maxBytes` only after the
 * handshake (a stranger gets a few KB, never the 32 MB a banner upload needs).
 */
export class LinkDecoder<T = LinkMessage> {
  private chunks: Buffer[] = [];
  private have = 0;

  constructor(private readonly decodeOne: (body: Buffer) => T = decodeBody as (body: Buffer) => T, public maxBytes = MAX_LINK_MESSAGE_BYTES) {}

  /** Feed one chunk; returns every message it completes, in order. */
  push(chunk: Buffer): T[] {
    this.chunks.push(chunk);
    this.have += chunk.length;
    const out: T[] = [];
    while (this.have >= 4) {
      const head = this.peek(4);
      const len = head.readUInt32BE(0);
      if (len < 1 || len > this.maxBytes) throw new LinkProtocolError(`bad message length ${len}`);
      if (this.have < 4 + len) break;
      const body = this.take(4 + len).subarray(4);
      out.push(this.decodeOne(body));
    }
    return out;
  }

  /** The first `n` buffered bytes, without consuming them (joins the leading chunks only when they are split). */
  private peek(n: number): Buffer {
    if (this.chunks[0].length >= n) return this.chunks[0];
    const joined = Buffer.concat(this.chunks);
    this.chunks = [joined];
    return joined;
  }

  private take(n: number): Buffer {
    const first = this.chunks[0];
    let out: Buffer;
    if (first.length >= n) {
      out = first.subarray(0, n);
      if (first.length === n) this.chunks.shift();
      else this.chunks[0] = first.subarray(n);
    } else {
      const joined = Buffer.concat(this.chunks);
      out = joined.subarray(0, n);
      this.chunks = joined.length > n ? [joined.subarray(n)] : [];
    }
    this.have -= n;
    return out;
  }
}

function decodeBody(body: Buffer): LinkMessage {
  const kind = body.readUInt8(0);
  if (kind === KIND_FRAME) {
    if (body.length < 5) throw new LinkProtocolError("short frame message");
    return { t: "frame", id: body.readUInt32BE(1), data: body.toString("utf8", 5) };
  }
  if (kind !== KIND_CONTROL) throw new LinkProtocolError(`unknown message kind ${kind}`);
  let msg: unknown;
  try {
    msg = JSON.parse(body.toString("utf8", 1));
  } catch {
    throw new LinkProtocolError("control message is not JSON");
  }
  if (!isControl(msg)) throw new LinkProtocolError("unknown control message");
  return msg;
}

/** A control-kind body as plain JSON (any object); a frame-kind or non-JSON body is a protocol error. */
export function decodeJsonBody(body: Buffer): Record<string, unknown> {
  if (body.readUInt8(0) !== KIND_CONTROL) throw new LinkProtocolError("not a JSON message");
  let msg: unknown;
  try {
    msg = JSON.parse(body.toString("utf8", 1));
  } catch {
    throw new LinkProtocolError("message is not JSON");
  }
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) throw new LinkProtocolError("message is not an object");
  return msg as Record<string, unknown>;
}

const LIMIT_KEYS: (keyof EdgeLimits)[] = ["maxConnectionsPerIp", "maxPayloadBytes", "messagesPerSecond", "messageBurst", "preAuthDeadlineMs", "maxPreAuthSockets"];
function isLimits(l: unknown): l is EdgeLimits {
  if (!l || typeof l !== "object") return false;
  const o = l as Record<string, unknown>;
  return LIMIT_KEYS.every((k) => typeof o[k] === "number" && Number.isFinite(o[k]) && (o[k] as number) >= 0);
}

/** Who proves: the edge link's two ends, or the console on its channel (console-instant-reads; its own secret). */
export type LinkRole = "edge" | "engine" | "console";

/** A fresh challenge for the other end of the link. */
export function linkNonce(): string {
  return randomBytes(18).toString("base64url");
}

/**
 * edge-link-auth (C4): proves knowledge of the link secret without sending it: an HMAC of the other end's nonce, bound to
 * the prover's role, so one end's proof can never be replayed as the other's.
 */
export function linkProof(secret: string, role: LinkRole, nonce: string): string {
  return createHmac("sha256", secret).update(`lazarusmud-link|${role}|${nonce}`).digest("base64url");
}

/** Checks a proof in constant time (a missing or malformed one is simply wrong). */
export function linkProofOk(secret: string, role: LinkRole, nonce: string | undefined, proof: string | undefined): boolean {
  if (!nonce || !proof) return false;
  const want = Buffer.from(linkProof(secret, role, nonce));
  const got = Buffer.from(proof);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The edge's answer to the engine's hello: its own challenge and its proof. Keep `nonce` to check the engine's `config`. */
export function edgeHello(secret: string, engineNonce: string): { msg: LinkControl; nonce: string } {
  const nonce = linkNonce();
  return { msg: { t: "hello", v: LINK_VERSION, nonce, proof: linkProof(secret, "edge", engineNonce) }, nonce };
}

/** The edge's share of the engine's limits. */
export function edgeLimitsOf(l: EdgeLimits): EdgeLimits {
  return Object.fromEntries(LIMIT_KEYS.map((k) => [k, l[k]])) as unknown as EdgeLimits;
}

function isControl(m: unknown): m is LinkControl {
  if (!m || typeof m !== "object") return false;
  const o = m as Record<string, unknown>;
  const id = typeof o.id === "number" && Number.isInteger(o.id) && o.id >= 0;
  switch (o.t) {
    case "hello":
      return typeof o.v === "number" && (o.nonce === undefined || typeof o.nonce === "string") && (o.proof === undefined || typeof o.proof === "string");
    case "config":
      return (o.origin === null || typeof o.origin === "string") && typeof o.trustProxy === "boolean" && isLimits(o.limits) && typeof o.proof === "string";
    case "starting":
      return o.proof === undefined || typeof o.proof === "string";
    case "drain":
    case "drained":
    case "stopping":
      return true;
    case "open":
      return id && typeof o.ip === "string" && (o.ua === undefined || typeof o.ua === "string") && (o.held === undefined || o.held === true);
    case "close":
      return id;
    case "probe":
    case "probeAck":
      return id && typeof o.n === "number";
    case "pong":
      return id && (o.rtt === null || typeof o.rtt === "number");
    case "authed":
      return id && (o.account === null || typeof o.account === "string");
    default:
      return false;
  }
}
