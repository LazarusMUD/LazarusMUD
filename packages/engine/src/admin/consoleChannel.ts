/**
 * SYS-platform-beta/console-instant-reads: the admin console's private channel to the running engine, so a console page
 * reads in milliseconds instead of spawning the CLI (`docker exec ... cli.js`, 0.3-0.6 s) and riding the 3 s queue.
 *
 * Transport: the edge link's framing (length-prefixed messages, link.ts `LinkDecoder`, backpressure `LinkPressure`, the
 * hello deadline) on a Unix socket (`CONSOLE_CHANNEL_PATH`, mode 0600, under `db/run/`, which backups and restores skip) or,
 * where the console cannot reach a container's socket file (Docker Desktop), TCP on 127.0.0.1 only (`CONSOLE_CHANNEL_PORT`).
 * Auth: the link's mutual HMAC challenge on its own secret (`LAZARUSMUD_CONSOLE_SECRET`); the secret itself is never sent.
 * On TCP all of it runs inside TLS keyed by that secret (keyedTls.ts): any program can hold a port and pass a challenge on.
 * Consoles and engines from before that are refused on TCP, both ways round and for good: the console's commands then run in
 * the container (`docker exec`), and an update or the way back (deploy/update.mjs) never uses the channel.
 * One console at a time: a new authenticated connection replaces the old.
 *
 * Messages (JSON objects):
 *   engine -> console  {t:"hello", v, nonce}
 *   console -> engine  {t:"hello", v, nonce, proof}            proof = linkProof(secret, "console", engine nonce)
 *   engine -> console  {t:"ready", proof}                       proof = linkProof(secret, "engine", console nonce)
 *   console -> engine  {t:"req", id, args, stdin?}              args = a CLI command line (`--json`, `--from=` as the CLI)
 *   engine -> console  {t:"accepted", id, row}                  a write row queued for request `id` (pending at once)
 *   engine -> console  {t:"res", id, out, err, code}            the CLI's stdout, stderr and exit status, byte for byte
 *   engine -> console  {t:"done", row, verb, result, lookup?}   an admin row finished (any origin); lookup: a read that changed nothing
 *   engine -> console  {t:"state", engine:"stopping"}           the engine is shutting down (restart or stop)
 *   engine -> console  {t:"state", engine:"replaced"}           another console connected; this one stops reconnecting
 * The gossip relay (v2, addon-discord-gossip D1; commands/gossipRelay.ts):
 *   console -> engine  {t:"relay", gossip}                     gossip: true = relay players' gossip out (off again on a disconnect)
 *   engine -> console  {t:"gossip", who, text}                 a player's gossip, while the relay is on (never queued)
 *   console -> engine  {t:"gossip-post", id, who, text, from?} a Discord message into the game's gossip (from: the sender's id)
 *   engine -> console  {t:"gossip-res", id, result, why?}      result: sent | limited | refused (why: the reason)
 * Every command runs in a worker thread (consoleWorker.ts) on its own DB handle; only lookups that need the live server
 * (`status`, `bots`, ...) run on the game loop, through the same code as the admin poll but with no admin_commands row, so
 * they have no `done` either (SYS-platform-beta/admin-lookup-no-db).
 */
import { ADMIN_CLI_PROTOCOL } from "./cliProtocol.js";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { dirname } from "node:path";
import { Worker } from "node:worker_threads";
import { FROM_SOURCE } from "../platform/workerBundles.js";
import { endWorker, workerLoaded } from "../platform/endWorker.js";
import { trackWorker } from "../platform/threadStats.js";
import { log, logError } from "@lazarus/protocol/log";
import {
  LINK_HELLO_MS, LinkDecoder, LinkPressure, LinkProtocolError, decodeJsonBody, encodeJson, linkNonce, linkProof, linkProofOk,
} from "@lazarus/protocol/transports/link";
import { KeyedServer, Seldom, keyedKey } from "./keyedTls.js";
import { currentFactTables } from "../originals/factTables.js";
import type { FromConsoleWorker, ToConsoleWorker } from "./consoleWorker.js";
import type { DiscordPostResult } from "../commands/gossipRelay.js";

/** Bumped on any change to the messages above; a console with another version is refused at hello. */
export const CONSOLE_CHANNEL_VERSION = 2;
/** Console messages are command lines and banner uploads (base64, a few MB at most). */
// cap: engineering console channel frame size
export const CONSOLE_MAX_MESSAGE_BYTES = 32 * 1024 * 1024;
/** Unread output past this (a console that stopped reading) drops the connection, as the link does. */
// cap: engineering console channel buffered bytes
export const CONSOLE_MAX_BUFFERED = 16 * 1024 * 1024;
/** A request still unanswered after this is answered with an error (the worker is stuck), never left hanging. */
// cap: engineering console request deadline
export const CONSOLE_REQ_TIMEOUT_MS = 60_000;
/** A command with a body on stdin (`mail notice`, its preview and copy) may mail many addresses: 2 min, as the CLI spawn
 *  gave it (consoleContainer.ts NOTICE_TIMEOUT; side finding 72, SYS-platform-beta/console-channel-notice-timeout). */
// cap: engineering stdin command deadline, as the old CLI spawn
export const CONSOLE_STDIN_TIMEOUT_MS = 120_000;
/** The engine's deadline for one request. */
export const consoleReqTimeoutMs = (stdin: string | undefined): number => (stdin !== undefined ? CONSOLE_STDIN_TIMEOUT_MS : CONSOLE_REQ_TIMEOUT_MS);
/** Before the handshake a connection may send one small hello, never a big frame (main s509: nothing before auth). */
// cap: abuse pre-auth frame limit: nothing before auth
export const CONSOLE_HELLO_MAX_BYTES = 4096;
/** TCP: what the console says its connection is for, and what its key is made for (keyedTls.ts). No version in it: the hello
 *  inside carries `v`, so two versions that both speak TLS can tell each other apart. */
export const CONSOLE_CHANNEL_IDENTITY = "lazarusmud-console-channel";
export const consoleChannelKey = (secret: string): Buffer => keyedKey(secret, CONSOLE_CHANNEL_IDENTITY);
/** TCP: handshakes under way; one more closes the oldest. */
// cap: abuse unfinished handshakes on the game server's own thread
export const CONSOLE_HANDSHAKES_MAX = 16;
/** A lookup run on the game loop over this is logged (`console_read_slow`): the guard on the tick core. */
// cap: engineering console loop-delay tripwire
export const CONSOLE_LOOP_TRIPWIRE_MS = 20;

/** What the channel needs from the game server. */
export interface ConsoleChannelServer {
  /** A lookup's text; throws for a verb that is not a lookup. */
  adminLookup(verb: string, arg: string): string | null | Promise<string | null>;
  readonly adminDoneListeners: Set<(id: number, verb: string, result: string, lookup?: boolean) => void>;
  /** The gossip relay (absent: `relay` and `gossip-post` are ignored / refused). */
  gossip?: {
    /** Relay players' gossip out, or stop (a console that goes away stops it). */
    setRelay(on: boolean): void;
    /** `from`: the sender's stable id at the add-on (the limit's key); absent = the name. */
    post(who: string, text: string, from?: string): DiscordPostResult;
  };
}

export interface ConsoleChannelOptions {
  /** Unix socket path, or a TCP port: on 127.0.0.1 unless `host` says otherwise (Docker Desktop: 0.0.0.0 in the container,
   *  published on the host's 127.0.0.1 only; deploy/compose.desktop.yaml). */
  listen: { path: string } | { port: number; host?: string };
  secret: string;
  dbPath: string;
  server: ConsoleChannelServer;
  /** Monotonic ms, for the loop tripwire. */
  now?: () => number;
}

/** The worker's module: the compiled `.js` beside this file, or the `.ts` source under tsx. */
function workerUrl(): URL {
  return new URL(FROM_SOURCE ? "./consoleWorker.ts" : "./consoleWorker.js", import.meta.url);
}

export class ConsoleChannel {
  private netServer: Server | null = null;
  private keyed: KeyedServer | null = null;
  private worker: Worker | null = null;
  private workerReady: Promise<void> | null = null;
  private workerLoaded: Promise<void> = Promise.resolve();
  private current: Socket | null = null;
  /** Worker request id -> the console's request id on the socket that asked (a replaced socket's answers are dropped). */
  private pending = new Map<number, { sock: Socket; id: unknown; timer: NodeJS.Timeout }>();
  private nextReq = 1;
  private readonly onDone = (row: number, verb: string, result: string, lookup?: boolean) => {
    this.worker?.postMessage({ t: "done", id: row, result } satisfies ToConsoleWorker);
    this.send(this.current, { t: "done", row, verb, result, ...(lookup ? { lookup: true } : {}) });
  };
  private readonly now: () => number;

  constructor(private readonly opts: ConsoleChannelOptions) {
    this.now = opts.now ?? (() => performance.now());
    this.refused = new Seldom((f) => log("warn", "console_channel_refused", f), this.now);
    // a console from before the TLS waits for a hello that never comes; its commands run in the container (consoleContainer.ts)
    this.silent = new Seldom((f) => log("warn", "console_channel_silent", f), this.now);
  }

  /** Starts the worker and listens. Resolves once both are up. */
  async start(): Promise<void> {
    this.startWorker();
    this.opts.server.adminDoneListeners.add(this.onDone);
    const where = this.opts.listen;
    if (!("path" in where)) this.keyed = this.keyedServer();
    const srv = this.keyed?.tcp ?? createServer((sock) => this.accept(sock));
    this.netServer = srv;
    if ("path" in where) {
      // the kernel's sun_path: 108 bytes on Linux, 104 on macOS, with the trailing NUL
      if (Buffer.byteLength(where.path) > 103) throw new Error(`console channel: the socket path is too long for a Unix socket (${Buffer.byteLength(where.path)} bytes, at most 103): ${where.path}`);
      mkdirSync(dirname(where.path), { recursive: true, mode: 0o700 });
      rmSync(where.path, { force: true }); // a stale socket from a crash
    }
    await new Promise<void>((resolve, reject) => {
      srv.once("error", reject);
      if ("path" in where) srv.listen(where.path, () => resolve());
      else srv.listen(where.port, where.host ?? "127.0.0.1", () => resolve());
    });
    if ("path" in where) chmodSync(where.path, 0o600);
    await this.workerReady;
    const at = "path" in where ? { path: where.path } : { port: where.port, host: where.host ?? "127.0.0.1" };
    log("info", "console_channel_up", at);
  }

  /** SYS-platform-beta/console-channel-relayed-handshake: a port can be held by another program, so there the channel is TLS. */
  private keyedServer(): KeyedServer {
    return new KeyedServer({
      keyOf: (identity) => (identity === CONSOLE_CHANNEL_IDENTITY ? consoleChannelKey(this.opts.secret) : null),
      helloMs: LINK_HELLO_MS, handshakes: CONSOLE_HANDSHAKES_MAX,
      onProven: (_identity, sock) => this.accept(sock),
      onRefused: (why) => this[why].note(),
    });
  }

  /** The address it listens on (tests: an ephemeral port). */
  address(): ReturnType<Server["address"]> {
    return this.netServer?.address() ?? null;
  }

  /** A player's gossip, to the console while its relay is on (the game server calls this; nothing is kept when no console is up). */
  gossipOut(who: string, text: string): void {
    this.send(this.current, { t: "gossip", who, text });
  }

  /** Shutdown begins: the console shows "restarting" at once instead of waiting for the socket to drop. */
  stopping(): void {
    this.send(this.current, { t: "state", engine: "stopping" });
  }

  async close(): Promise<void> {
    this.opts.server.adminDoneListeners.delete(this.onDone);
    this.current?.destroy();
    this.current = null;
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    const srv = this.netServer;
    this.netServer = null;
    this.keyed?.dropPending();
    this.keyed = null;
    if (srv) await new Promise<void>((resolve) => srv.close(() => resolve()));
    if ("path" in this.opts.listen) rmSync(this.opts.listen.path, { force: true });
    const worker = this.worker;
    this.worker = null; // first, so its exit is not taken for a crash
    if (worker) await endWorker(worker, this.workerLoaded); // its first message is `ready`: the database is open
  }

  private startWorker(): void {
    const worker = new Worker(workerUrl(), {
      workerData: { consoleWorker: true, dbPath: this.opts.dbPath, factTables: currentFactTables() },
      name: "console", // vps-engine-cpu-episodes: the profile's file name
      execArgv: FROM_SOURCE ? ["--import", "tsx"] : [],
    });
    this.worker = worker;
    trackWorker("console", worker);
    this.workerLoaded = workerLoaded(worker);
    this.workerReady = new Promise((resolve, reject) => {
      worker.once("error", reject);
      worker.on("message", (msg: FromConsoleWorker) => (msg.t === "ready" ? resolve() : this.fromWorker(msg)));
    });
    worker.on("error", (err) => logError("console_worker_failed", err));
    worker.on("exit", (code) => {
      if (this.worker !== worker) return;
      // A crashed worker is restarted; its open requests are answered with an error.
      log("warn", "console_worker_exit", { code });
      for (const [req, p] of this.pending) this.answer(req, { out: "", err: "The console worker stopped; try again.\n", code: 1 }, p);
      if (this.netServer) this.startWorker();
    });
  }

  private fromWorker(msg: FromConsoleWorker): void {
    if (msg.t === "run-now") {
      const t0 = this.now();
      // shutdown-console-read-after-db-close: a read can land while the engine stops; a throw before the promise exists
      // (the player DB already closed) is a failed read, never an uncaught exception that takes the crash path
      let run: Promise<string | null>;
      try {
        run = Promise.resolve(this.opts.server.adminLookup(msg.verb, msg.arg));
      } catch (err) {
        run = Promise.reject(err);
      }
      void run
        .catch((err) => { logError("console_read_failed", err, { verb: msg.verb }); return null; })
        .then((result) => this.worker?.postMessage({ t: "ran", ask: msg.ask, result } satisfies ToConsoleWorker));
      const ms = this.now() - t0;
      if (ms > CONSOLE_LOOP_TRIPWIRE_MS) log("warn", "console_read_slow", { verb: msg.verb, ms: Math.round(ms) });
      return;
    }
    if (msg.t === "ready") return;
    const p = this.pending.get(msg.req);
    if (!p) return;
    if (msg.t === "accepted") this.send(p.sock, { t: "accepted", id: p.id, row: msg.id });
    else if (msg.t === "res") this.answer(msg.req, msg, p);
  }

  private answer(req: number, r: { out: string; err: string; code: number }, p: { sock: Socket; id: unknown; timer: NodeJS.Timeout }): void {
    clearTimeout(p.timer);
    this.pending.delete(req);
    this.send(p.sock, { t: "res", id: p.id, out: r.out, err: r.err, code: r.code });
  }

  private send(sock: Socket | null, msg: unknown): void {
    if (!sock || sock.destroyed || sock !== this.current) return;
    sock.write(encodeJson(msg));
    if (this.pressure.get(sock)?.over()) {
      log("warn", "console_channel_slow", {});
      sock.destroy();
    }
  }

  private pressure = new WeakMap<Socket, LinkPressure>();

  private readonly refused: Seldom;
  private readonly silent: Seldom;

  /** A connection that may speak: on a Unix socket (0600) its owner's, on TCP one that has proven the key. */
  private accept(sock: Socket): void {
    // a fresh challenge per connection, so a recorded answer never opens another (replay)
    const decoder = new LinkDecoder(decodeJsonBody, CONSOLE_HELLO_MAX_BYTES);
    const nonce = linkNonce();
    let authed = false;
    const deadline = setTimeout(() => sock.destroy(), LINK_HELLO_MS);
    sock.on("close", () => {
      clearTimeout(deadline);
      if (this.current === sock) {
        this.current = null;
        this.opts.server.gossip?.setRelay(false); // no console to relay to: a gossip said now is never relayed
      }
    });
    sock.on("error", () => sock.destroy());
    sock.write(encodeJson({ t: "hello", v: CONSOLE_CHANNEL_VERSION, nonce }));
    sock.on("data", (chunk: Buffer) => {
      let msgs: Record<string, unknown>[];
      try {
        msgs = decoder.push(chunk);
      } catch (err) {
        if (err instanceof LinkProtocolError) log("warn", "console_channel_protocol", { error: err.message });
        sock.destroy();
        return;
      }
      for (const m of msgs) {
        if (sock.destroyed) return;
        if (!authed) {
          const ok = m.t === "hello" && m.v === CONSOLE_CHANNEL_VERSION && typeof m.nonce === "string"
            && linkProofOk(this.opts.secret, "console", nonce, typeof m.proof === "string" ? m.proof : undefined);
          if (!ok) {
            this.refused.note(); // the first bad answer closes the socket
            sock.destroy();
            return;
          }
          authed = true;
          decoder.maxBytes = CONSOLE_MAX_MESSAGE_BYTES;
          clearTimeout(deadline);
          // one console: the newest wins; the old one is told, so it stops reconnecting (no two consoles taking turns)
          if (this.current) {
            this.send(this.current, { t: "state", engine: "replaced" });
            this.current.end();
          }
          this.current = sock;
          this.opts.server.gossip?.setRelay(false); // a new console turns the relay on itself, when an add-on asks for it
          this.pressure.set(sock, new LinkPressure(sock, CONSOLE_MAX_BUFFERED));
          // cli: the engine's ADMIN_CLI_PROTOCOL (console-engine-version-skew); an extra field, so the channel version stays
          this.send(sock, { t: "ready", proof: linkProof(this.opts.secret, "engine", m.nonce as string), cli: ADMIN_CLI_PROTOCOL });
          continue;
        }
        if (m.t === "req" && Array.isArray(m.args) && m.args.every((a) => typeof a === "string")) {
          this.request(sock, m.id, m.args as string[], typeof m.stdin === "string" ? m.stdin : undefined);
        } else if (m.t === "relay" && typeof m.gossip === "boolean") {
          this.opts.server.gossip?.setRelay(m.gossip);
        } else if (m.t === "gossip-post") {
          this.gossipPost(sock, m);
        }
      }
    });
  }

  /** A Discord message into the game (on the game loop: it sends lines to players at once, as a player's gossip does). */
  private gossipPost(sock: Socket, m: Record<string, unknown>): void {
    const gossip = this.opts.server.gossip;
    let r: DiscordPostResult;
    if (typeof m.who !== "string" || typeof m.text !== "string") r = { refused: "A Discord message needs a name and a text." };
    else if (!gossip) r = { refused: "This game server does not take Discord messages." };
    else {
      try {
        r = gossip.post(m.who, m.text, typeof m.from === "string" ? m.from : undefined);
      } catch (err) {
        logError("gossip_post_failed", err);
        r = { refused: "The game server could not send it." };
      }
    }
    this.send(sock, typeof r === "string" ? { t: "gossip-res", id: m.id, result: r } : { t: "gossip-res", id: m.id, result: "refused", why: r.refused });
  }

  private request(sock: Socket, id: unknown, args: string[], stdin: string | undefined): void {
    const req = this.nextReq++;
    const timer = setTimeout(() => {
      const p = this.pending.get(req);
      if (p) this.answer(req, { out: "", err: "The engine did not answer in time.\n", code: 1 }, p);
    }, consoleReqTimeoutMs(stdin));
    this.pending.set(req, { sock, id, timer });
    this.worker?.postMessage({ t: "req", req, args, stdin } satisfies ToConsoleWorker);
  }
}
