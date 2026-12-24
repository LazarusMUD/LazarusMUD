/**
 * SYS-platform-beta/console-tunnel-socket-docker-desktop: what the `doors` container (doorsRelay.ts) and the admin console
 * (doorsClient.ts) say to each other on 127.0.0.1:3411. Mac and Windows hosts only, where the tunnel's container cannot open
 * a Unix socket the console made (deploy/compose.desktop.yaml). Design: mmud/docs/ideas/editor-experience.md "the `doors` container".
 *
 * The connection is TLS with a key both ends make from the shared secret, one key per door (keyedTls.ts has the why).
 * Inside it, one JSON object per line until a connection is joined to a visitor; from then on it is that visitor's bytes:
 *   relay -> console  ping {}   console -> relay  pong {}     while it waits (a spare connection)
 *   relay -> console  open {}   console -> relay  go {}       a visitor is here; after `go`, raw bytes both ways
 */
import { keyedKey } from "./keyedTls.js";

export const DOORS_PORT = 3411;
/** As the link and console secrets; the installer makes 43 characters. */
// cap: abuse a short secret could be guessed
export const DOORS_SECRET_MIN = 16;

/** The doors, as the socket files are named: `console.sock` (Remote access), `builders.sock` (Remote builders). */
export const DOORS = ["console", "builders"] as const;
export type Door = (typeof DOORS)[number];

/** What a console connection says it is for; a change to the messages above changes the number, and old and new refuse each other. */
export const doorIdentity = (door: Door): string => `lazarusmud-doors-1-${door}`;
/** A door's key: one door's never opens the other. */
export const doorKey = (secret: string, door: Door): Buffer => keyedKey(secret, `lazarusmud-doors|${door}`);

/** A handshake not finished by then is closed. */
// cap: abuse unfinished handshake time
export const DOORS_HELLO_MS = 5_000;
/** One line, until a connection is joined. */
// cap: abuse pre-join line length: nothing big before a visitor
export const DOORS_LINE_MAX_BYTES = 1024;
/** Spare connections the console keeps ready for each door; each one taken is replaced at once. */
// cap: engineering a page's parallel requests without a wait for a dial
export const DOORS_SPARES = 8;
/** The relay pings each spare this often; one that has not answered by the next ping is closed. */
// cap: engineering finds a connection the Docker VM lost (the computer slept)
export const DOORS_PING_MS = 20_000;

export type DoorsMsg = Record<string, unknown> & { t: string };
export const doorsLine = (msg: DoorsMsg): string => `${JSON.stringify(msg)}\n`;

/** Splits the lines off a connection; `null` = not our protocol (too long, not JSON): close it. */
export class DoorsLines {
  private held: Buffer = Buffer.alloc(0);

  /** The next whole messages in `chunk`. */
  push(chunk: Buffer): DoorsMsg[] | null {
    this.held = this.held.length ? Buffer.concat([this.held, chunk]) : chunk;
    const out: DoorsMsg[] = [];
    for (let m = this.next(); m !== undefined; m = this.next()) {
      if (m === null) return null;
      out.push(m);
      if (m.t === "go" || m.t === "open") break; // what follows is not ours
    }
    return out;
  }

  /** Bytes after the last message (after `go`: the first of the visitor's answer). */
  rest(): Buffer {
    const r = this.held;
    this.held = Buffer.alloc(0);
    return r;
  }

  private next(): DoorsMsg | null | undefined {
    const at = this.held.indexOf(10);
    if (at < 0) return this.held.length > DOORS_LINE_MAX_BYTES ? null : undefined;
    if (at > DOORS_LINE_MAX_BYTES) return null;
    const text = this.held.toString("utf8", 0, at);
    this.held = this.held.subarray(at + 1);
    try {
      const m = JSON.parse(text) as unknown;
      return m && typeof m === "object" && typeof (m as DoorsMsg).t === "string" ? (m as DoorsMsg) : null;
    } catch {
      return null;
    }
  }
}
