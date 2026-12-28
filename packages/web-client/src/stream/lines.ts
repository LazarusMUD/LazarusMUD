/**
 * Counts the `command` lines sent on each socket, so a line's number can be compared with the engine's `done`
 * count (SYS-platform-beta/nav-runner-sync). Every `command` send goes through `sendLine`; the engine counts the
 * same messages, so the two agree for the life of the connection.
 */
import type { ClientMessage } from "@lazarus/protocol/messages";
import { READ_PACK, READ_ROOM, isSilentRead } from "@lazarus/automation/automation/readPack";
import { signalFrame, type PartySignal } from "@lazarus/automation/model/partySignal";

/** The frame of a silent read (`READ_PACK`, `READ_ROOM`, `readWound`; protocol `query` with `line`); null for a line to type. */
export function readFrame(text: string): string | null {
  if (!isSilentRead(text)) return null;
  const frame: ClientMessage = text === READ_PACK ? { type: "query", what: "pack", line: true }
    : text === READ_ROOM ? { type: "query", what: "room", line: true }
    : { type: "query", what: "wound", line: true, name: text.slice(READ_ROOM.length + 1) };
  return JSON.stringify(frame);
}

const sent = new WeakMap<WebSocket, number>();
/** When the last line went out on a socket (hooks/linkWatch.ts). */
const sentAt = new WeakMap<WebSocket, number>();

/**
 * Sends one `command` line; returns its number on this socket (1 for the first), or 0 when there is no socket. A socket that
 * is no longer open (the link dropped, a resume is under way) sends nothing but still numbers the line, so a driver waits on
 * it rather than reading it as finished; a resume numbers on past it (`startLinesAt`), and a link that never comes back
 * ends in the driver's answer timeout (SYS-platform-beta/ws-resume-keeps-automation).
 */
export function sendLine(ws: WebSocket | null, text: string): number {
  if (!ws) return 0;
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "command", text }));
    sentAt.set(ws, Date.now());
  }
  const n = (sent.get(ws) ?? 0) + 1;
  sent.set(ws, n);
  return n;
}

/**
 * SYS-platform-beta/automation-inventory-silent, automation-look-silent: sends a silent read, numbered as a line is, so a runner waits
 * for it as for one. A link that is down numbers it too, as `sendLine`. Null = `text` is no silent read: nothing sent.
 */
export function sendRead(ws: WebSocket | null, text: string): number | null {
  const frame = readFrame(text);
  if (frame === null) return null;
  if (!ws) return 0;
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(frame);
    sentAt.set(ws, Date.now());
  }
  const n = (sent.get(ws) ?? 0) + 1;
  sent.set(ws, n);
  return n;
}

/**
 * Sends one party-channel signal (ADR-0032): `to` a given name, or the whole party when null. Not a `command` line, so it has
 * no number and the engine's `done` count never sees it; a socket that isn't open sends nothing (a signal isn't resent).
 */
export function sendSignal(ws: WebSocket | null, to: string | null, signal: PartySignal): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(signalFrame(to, signal));
}

/** When the last line went out on a socket; 0 = none yet. */
export function lastLineAt(ws: WebSocket): number {
  return sentAt.get(ws) ?? 0;
}

/** The `command` lines sent on a socket so far (0 for one never used). */
export function linesSentOn(ws: WebSocket): number {
  return sent.get(ws) ?? 0;
}

/**
 * SYS-platform-beta/ws-resume-keeps-automation: a resumed socket numbers its lines on from the dropped one's, so a driver's
 * pending line from before the drop reads as finished (it ran or it was lost with the link) and the next line is newer.
 * The engine's `done` count restarts at 0 on the new socket; the stream adds the same base (`StreamCore.beginSocket`).
 */
export function startLinesAt(ws: WebSocket, base: number): void {
  // Lines already sent on the new socket (a driver can send between its render and this call) number on past the base too.
  sent.set(ws, base + (sent.get(ws) ?? 0));
}
