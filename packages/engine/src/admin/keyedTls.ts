/**
 * How the admin console proves itself on a port of 127.0.0.1 (Mac and Windows hosts, deploy/compose.desktop.yaml), shared by
 * the `doors` container (doorsLink.ts) and the console channel's TCP side (consoleChannel.ts).
 *
 * TLS with a key both ends make from a shared secret and the connection's name, and no certificate: finishing the handshake
 * is each end's proof, and everything after it is readable and changeable by those two only. A plain challenge and answer is
 * not enough on a port: a program that holds it can pass one on to the real server and then own the proven connection
 * (doors.test.ts "passes the proof on"; consoleChannel.test.ts, SYS-platform-beta/console-channel-relayed-handshake).
 *
 * Neither end ever goes back to a plain handshake, whatever the other says: an older peer is refused, not accommodated.
 */
import { constants, createHmac } from "node:crypto";
import type { Socket } from "node:net";
import { connect, createServer, type ConnectionOptions, type Server, type TLSSocket } from "node:tls";

/** Both ends, and nothing else is spoken: no suite with a certificate, which would prove nothing here. TLS 1.2 is where Node's
 *  key callback has suites of its own; this one makes a fresh key for each connection. */
export const KEYED_TLS = { ciphers: "ECDHE-PSK-CHACHA20-POLY1305", minVersion: "TLSv1.2", maxVersion: "TLSv1.2" } as const;

/** The key for one name: a proof for one connection never opens another. */
export const keyedKey = (secret: string, name: string): Buffer => createHmac("sha256", secret).update(name).digest();

/** A repeated log line: the first at once, then less and less often, with the count since. */
export class Seldom {
  private n = 0;
  private next = 0;
  private gap = 1_000;
  constructor(private readonly say: (fields: Record<string, unknown>) => void, private readonly now: () => number) {}
  note(fields: Record<string, unknown> = {}): void {
    this.n++;
    const at = this.now();
    if (at < this.next) return;
    if (at - this.next > 10 * 60_000) this.gap = 1_000; // cap: ui quiet for 10 minutes starts over
    this.say({ ...fields, times: this.n });
    this.n = 0;
    this.next = at + this.gap;
    this.gap = Math.min(this.gap * 2, 5 * 60_000); // cap: ui at most one line in 5 minutes
  }
}

const whence = (sock: Socket): string => `${sock.remoteAddress} ${sock.remotePort}`;

export interface KeyedServerOptions {
  /** The key for an identity, or null: not one of ours. */
  keyOf(identity: string): Buffer | null;
  /** An unfinished handshake is closed after this. */
  helloMs: number;
  /** Handshakes under way. One more closes the oldest, so a program that only holds connections open cannot keep the console out. */
  handshakes: number;
  allowHalfOpen?: boolean;
  /** A connection whose other end has the key. */
  onProven(identity: string, sock: TLSSocket): void;
  /** A wrong key or junk (`refused`), or one that did not finish in time (`silent`); one that only went away says nothing. */
  onRefused(why: "refused" | "silent"): void;
}

/** The listening end. */
export class KeyedServer {
  readonly tcp: Server;
  private readonly handshakes = new Map<string, Socket>();

  constructor(private readonly opts: KeyedServerOptions) {
    const asked = new WeakMap<Socket, string>();
    this.tcp = createServer({
      ...KEYED_TLS, allowHalfOpen: opts.allowHalfOpen ?? false, noDelay: true, handshakeTimeout: opts.helloMs,
      secureOptions: constants.SSL_OP_NO_TICKET, // each connection proves itself anew
      pskCallback: (sock, identity) => {
        const key = opts.keyOf(identity);
        if (key) asked.set(sock, identity);
        return key;
      },
    }, (sock) => this.proven(asked.get(sock), sock));
    this.tcp.on("connection", (sock: Socket) => this.hello(sock));
    this.tcp.on("tlsClientError", (e: NodeJS.ErrnoException, sock) => {
      sock.destroy();
      if (e.code !== "ECONNRESET") opts.onRefused(e.code === "ERR_TLS_HANDSHAKE_TIMEOUT" ? "silent" : "refused");
    });
  }

  /** Handshakes under way. */
  get pending(): number {
    return this.handshakes.size;
  }

  /** Drops the handshakes under way (the server is closing). */
  dropPending(): void {
    for (const s of this.handshakes.values()) s.destroy();
  }

  /** A connection on the port: until it proves it is the console (the TLS handshake) it is one of a capped few. */
  private hello(sock: Socket): void {
    const key = whence(sock);
    this.handshakes.set(key, sock);
    sock.on("error", () => sock.destroy());
    // Not "turn the address away for a while": behind Docker's port every program on the computer has one address, so junk
    // from any of them would keep the console out. The oldest goes first; a real handshake takes milliseconds.
    if (this.handshakes.size > this.opts.handshakes) for (const [k, oldest] of this.handshakes) { oldest.destroy(); this.handshakes.delete(k); break; }
    sock.on("close", () => { if (this.handshakes.get(key) === sock) this.handshakes.delete(key); });
  }

  private proven(identity: string | undefined, sock: TLSSocket): void {
    const key = whence(sock);
    if (identity === undefined || !this.handshakes.delete(key)) { sock.destroy(); return; } // pushed out as the oldest a moment ago
    this.opts.onProven(identity, sock);
  }
}

/** The dialing end: `secureConnect` = the other end has the key too. `answered`: something there speaks, whether or not it is
 *  ours with our secret (for telling "refused" from "nothing there"; read it after the close). */
export function dialKeyed(to: { port: number; host?: string; allowHalfOpen?: boolean }, identity: string, key: Buffer): { sock: TLSSocket; answered(): boolean } {
  let answered = false;
  const sock = connect({
    port: to.port, host: to.host ?? "127.0.0.1", ...KEYED_TLS,
    ...({ allowHalfOpen: to.allowHalfOpen ?? false, noDelay: true } as ConnectionOptions), // passed on to the connection; missing from the types
    pskCallback: () => { answered = true; return { identity, psk: key }; },
    checkServerIdentity: () => undefined, // there is no certificate: the key both ends hold is the proof
  });
  sock.on("error", (e: NodeJS.ErrnoException) => { if (e.code?.startsWith("ERR_SSL")) answered = true; sock.destroy(); });
  return { sock, answered: () => answered };
}
