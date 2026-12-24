/**
 * SYS-platform-beta/console-tunnel-socket-docker-desktop: the `doors` container's program (deploy/compose.desktop.yaml; Mac and
 * Windows hosts). It holds the two Unix sockets the tunnel's routes open and passes each visitor to the admin console over a
 * connection the console made to it. It reads nothing of what passes: every check (Cloudflare Access, the host name, sign-in)
 * is the console's, as on Linux. The link and its key: doorsLink.ts.
 */
import { chmodSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { join } from "node:path";
import type { TLSSocket } from "node:tls";
import { pathToFileURL } from "node:url";
import { log, logError } from "@lazarus/protocol/log";
import { DOORS, DOORS_HELLO_MS, DOORS_PING_MS, DOORS_PORT, DOORS_SECRET_MIN, DOORS_SPARES, DoorsLines, doorIdentity, doorKey, doorsLine, type Door } from "./doorsLink.js";
import { KeyedServer, Seldom } from "./keyedTls.js";

export interface DoorsLimits {
  /** Handshakes under way. One more closes the oldest, so a program that only holds connections open cannot keep the console out. */
  handshakes: number;
  /** Per door. */
  spares: number;
  waiting: number;
  joined: number;
  waitMs: number;
  openMs: number;
  helloMs: number;
  pingMs: number;
  /** After the console's last connection left a door: visitors still wait this long, then are turned away at once. */
  goneMs: number;
  /** One side has closed: the other has this long to take what is left. */
  lingerMs: number;
}
export const DOORS_LIMITS: DoorsLimits = {
  handshakes: 64, // cap: abuse unfinished handshakes, all doors
  spares: 2 * DOORS_SPARES, // cap: engineering a restarting console's old and new spares
  waiting: 64, // cap: abuse visitors waiting at one door
  joined: 256, // cap: abuse visitors at one door at once; the builders' door cannot use up the console's
  waitMs: 5_000, // cap: abuse a visitor's wait for a connection
  openMs: 2_000, // cap: engineering a spare that does not answer `open` is dead
  helloMs: DOORS_HELLO_MS, // cap: abuse unfinished handshake time
  pingMs: DOORS_PING_MS, // cap: engineering dead spare detection
  goneMs: 3_000, // cap: engineering longer than the console's longest wait between dials
  lingerMs: 30_000, // cap: abuse a side that never reads its last bytes
};

interface Visitor { sock: Socket; timer: NodeJS.Timeout }
interface Spare { sock: Socket; lines: DoorsLines; pinged: boolean }
interface DoorState {
  server: Server | null;
  spares: Set<Spare>;
  waiting: Visitor[];
  /** Visitors with a connection, or being given one. */
  joined: Set<Socket>;
  connected: boolean;
  lastSpareAt: number;
  noConsole: Seldom;
  busy: Seldom;
}

export class DoorsRelay {
  private tcp: Server | null = null;
  private readonly doors: Record<Door, DoorState>;
  /** Not proven yet, by the address they come from. */
  private keyed: KeyedServer | null = null;
  private readonly all = new Set<Socket>();
  private pinger: NodeJS.Timeout | null = null;
  private readonly refused: Seldom;
  private readonly limits: DoorsLimits;
  private readonly now: () => number;

  /** `dir`: where the sockets go. `listen`: 0.0.0.0 in the container, published on the computer's 127.0.0.1 only. */
  constructor(private readonly opts: { dir: string; secret: string; listen: { port: number; host: string }; limits?: Partial<DoorsLimits>; now?: () => number }) {
    if (opts.secret.length < DOORS_SECRET_MIN) throw new Error("doors: the secret is missing or too short");
    this.limits = { ...DOORS_LIMITS, ...opts.limits };
    this.now = opts.now ?? (() => performance.now());
    this.refused = new Seldom((f) => log("warn", "doors_refused", f), this.now);
    const state = (): DoorState => ({
      server: null, spares: new Set(), waiting: [], joined: new Set(), connected: false, lastSpareAt: -Infinity,
      noConsole: new Seldom((f) => log("warn", "doors_no_console", f), this.now), busy: new Seldom((f) => log("warn", "doors_busy", f), this.now),
    });
    this.doors = { console: state(), builders: state() };
  }

  async start(): Promise<void> {
    this.keyed = new KeyedServer({
      keyOf: (identity) => { const door = doorOf(identity); return door ? doorKey(this.opts.secret, door) : null; },
      helloMs: this.limits.helloMs, handshakes: this.limits.handshakes, allowHalfOpen: true,
      onProven: (identity, sock) => { const door = doorOf(identity); if (door) this.proven(door, sock); },
      onRefused: () => this.refused.note(),
    });
    this.tcp = this.keyed.tcp;
    this.tcp.on("connection", (sock: Socket) => this.track(sock));
    await listen(this.tcp, (srv, up) => srv.listen(this.opts.listen.port, this.opts.listen.host, up));
    for (const door of DOORS) {
      const path = doorSocketPath(this.opts.dir, door);
      rmSync(path, { force: true }); // a stopped container's leftover
      const srv = createServer({ allowHalfOpen: true, pauseOnConnect: true }, (sock) => this.visitor(door, sock));
      this.doors[door].server = srv;
      await listen(srv, (s, up) => s.listen(path, up));
      chmodSync(path, 0o666); // the tunnel runs as another user; only it and this container mount the folder
    }
    this.pinger = setInterval(() => this.ping(), this.limits.pingMs);
    log("info", "doors_up", { port: this.port });
  }

  get port(): number {
    return (this.tcp?.address() as AddressInfo).port;
  }

  async close(): Promise<void> {
    if (this.pinger) clearInterval(this.pinger);
    const servers = [this.tcp, ...DOORS.map((d) => this.doors[d].server)].filter((s): s is Server => !!s);
    const closed = servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve())));
    for (const d of DOORS) for (const v of this.doors[d].waiting) clearTimeout(v.timer);
    for (const s of this.all) s.destroy();
    await Promise.all(closed);
    for (const d of DOORS) rmSync(doorSocketPath(this.opts.dir, d), { force: true });
  }

  /** How many of each the relay holds (tests). */
  counts(): { handshakes: number } & Record<Door, { spares: number; waiting: number; joined: number }> {
    const of = (d: DoorState) => ({ spares: d.spares.size, waiting: d.waiting.length, joined: d.joined.size });
    return { handshakes: this.keyed?.pending ?? 0, console: of(this.doors.console), builders: of(this.doors.builders) };
  }

  private track(sock: Socket): void {
    this.all.add(sock);
    sock.on("error", () => sock.destroy());
    sock.on("close", () => this.all.delete(sock));
  }

  private proven(door: Door, sock: TLSSocket): void {
    this.track(sock);
    this.spare(door, { sock, lines: new DoorsLines(), pinged: false });
  }

  /** A connection of the console's waits here for a visitor. */
  private spare(door: Door, s: Spare): void {
    const d = this.doors[door];
    d.spares.add(s);
    d.lastSpareAt = this.now();
    if (!d.connected) {
      d.connected = true;
      log("info", "doors_console_connected", { door });
    }
    if (d.spares.size > this.limits.spares) for (const oldest of d.spares) { oldest.sock.destroy(); d.spares.delete(oldest); break; }
    const onData = (chunk: Buffer) => {
      const msgs = s.lines.push(chunk);
      if (!msgs?.every((m) => m.t === "pong")) { s.sock.destroy(); return; }
      if (msgs.length) s.pinged = false;
    };
    s.sock.on("data", onData);
    s.sock.on("end", () => { if (d.spares.has(s)) s.sock.destroy(); });
    s.sock.on("close", () => {
      if (d.spares.delete(s)) d.lastSpareAt = this.now();
      this.mayBeGone(door);
    });
    s.sock.once("taken", () => s.sock.off("data", onData));
    this.pump(door);
  }

  private mayBeGone(door: Door): void {
    const d = this.doors[door];
    if (!d.connected || d.spares.size) return;
    setTimeout(() => {
      if (!d.connected || d.spares.size) return;
      if (this.now() - d.lastSpareAt < this.limits.goneMs) { this.mayBeGone(door); return; }
      d.connected = false;
      if (this.tcp?.listening) log("info", "doors_console_gone", { door });
      for (const v of d.waiting.splice(0)) { clearTimeout(v.timer); v.sock.destroy(); d.noConsole.note({ door }); }
    }, this.limits.goneMs).unref();
  }

  private ping(): void {
    for (const door of DOORS) {
      for (const s of this.doors[door].spares) {
        if (s.pinged) s.sock.destroy();
        else { s.pinged = true; s.sock.write(doorsLine({ t: "ping" })); }
      }
    }
  }

  /** The tunnel opened a door's socket. Not read from until it has a connection to the console. */
  private visitor(door: Door, sock: Socket): void {
    const d = this.doors[door];
    this.track(sock);
    if (!d.connected) { d.noConsole.note({ door }); sock.destroy(); return; }
    if (d.waiting.length >= this.limits.waiting) { d.busy.note({ door }); sock.destroy(); return; }
    const v: Visitor = { sock, timer: setTimeout(() => { d.busy.note({ door }); sock.destroy(); }, this.limits.waitMs) };
    sock.on("close", () => {
      clearTimeout(v.timer);
      const i = d.waiting.indexOf(v);
      if (i >= 0) d.waiting.splice(i, 1);
      if (d.joined.delete(sock)) this.pump(door);
    });
    d.waiting.push(v);
    this.pump(door);
  }

  private pump(door: Door): void {
    const d = this.doors[door];
    while (d.waiting.length && d.joined.size < this.limits.joined) {
      const [s] = d.spares;
      if (!s) return;
      d.spares.delete(s);
      d.lastSpareAt = this.now();
      this.join(door, d.waiting.shift() as Visitor, s);
    }
  }

  /** `open`, and at the console's `go` the two become one connection. A spare that does not answer was dead: the next one. */
  private join(door: Door, v: Visitor, s: Spare): void {
    const d = this.doors[door];
    d.joined.add(v.sock);
    s.sock.emit("taken");
    const dead = () => {
      clearTimeout(slow);
      s.sock.destroy();
      if (v.sock.destroyed || !d.joined.delete(v.sock)) return;
      d.waiting.unshift(v);
      this.pump(door);
    };
    const slow = setTimeout(() => s.sock.destroy(), this.limits.openMs);
    const leave = () => s.sock.destroy(); // the visitor went away meanwhile
    v.sock.once("close", leave);
    s.sock.once("close", dead);
    const onData = (chunk: Buffer) => {
      const msgs = s.lines.push(chunk);
      if (!msgs?.every((m) => m.t === "pong" || m.t === "go")) { s.sock.destroy(); return; }
      if (!msgs.some((m) => m.t === "go")) return;
      clearTimeout(slow);
      clearTimeout(v.timer);
      s.sock.off("data", onData);
      s.sock.off("close", dead);
      v.sock.off("close", leave);
      const first = s.lines.rest();
      if (first.length) v.sock.write(first);
      couple(v.sock, s.sock, this.limits.lingerMs);
    };
    s.sock.on("data", onData);
    s.sock.write(doorsLine({ t: "open" }));
  }
}

/** Tells the connections on the port apart, the same for a TLS socket and the plain one under it. */
const doorOf = (identity: string): Door | undefined => DOORS.find((d) => doorIdentity(d) === identity);

/** Two sockets as one: bytes and ends pass both ways; when one is gone, the other sends what it still holds and closes. */
function couple(a: Socket, b: Socket, lingerMs: number): void {
  for (const [from, to] of [[a, b], [b, a]] as const) {
    from.pipe(to);
    from.on("close", (hadError) => {
      if (hadError || !from.readableEnded) { to.destroy(); return; }
      to.destroySoon();
      const t = setTimeout(() => to.destroy(), lingerMs);
      to.on("close", () => clearTimeout(t));
    });
  }
}

export const doorSocketPath = (dir: string, door: Door): string => join(dir, `${door}.sock`);

function listen(srv: Server, go: (srv: Server, up: () => void) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    srv.once("error", reject);
    go(srv, () => { srv.off("error", reject); srv.on("error", (e) => logError("doors_failed", e)); resolve(); });
  });
}

/** The container's program. */
export async function runDoors(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const secret = env.LAZARUSMUD_DOORS_SECRET ?? "";
  if (secret.length < DOORS_SECRET_MIN) {
    // Waits instead of stopping: Docker would start it again for ever. The installer and an update save the secret.
    log("warn", "doors_no_secret", {});
    const idle = setInterval(() => undefined, 60 * 60_000); // cap: engineering keeps the process alive, does nothing
    process.once("SIGTERM", () => { clearInterval(idle); process.exit(0); });
    return;
  }
  const relay = new DoorsRelay({ dir: "/run/lazarusmud-console", secret, listen: { port: DOORS_PORT, host: "0.0.0.0" } });
  process.once("SIGTERM", () => void relay.close().finally(() => process.exit(0)));
  try {
    await relay.start();
  } catch (e) {
    logError("doors_failed", e);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void runDoors();
