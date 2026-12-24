/**
 * SYS-platform-beta/vellum-gap-exp-time-to-level (owner s807). The time-to-level card needs the experience each level takes, which
 * the game shows in `? exp`. The card sends it on its own and keeps the reply off the terminal (owner s769: the client fetches its
 * data silently), as Travel's own `st` (quietReply.ts). The stream parsers read the socket's frames themselves and still see the
 * table; only the terminal's write is skipped.
 *
 * The reply is two frames (engine commands/help.ts): the help file's experience topic, one line (`isExpTopicLine`), and then the
 * table (`parseExpTable`). While armed, a frame like the topic line is held back; the
 * table frame drops it and is itself hidden. Any other frame (a fight line, a tell, the prompt) lets the held one through first,
 * so nothing but the reply is ever left out. After the table, or after QUIET_EXP_MS with none, nothing is held or hidden.
 */
import { isExpTopicLine, parseExpTable } from "@lazarus/automation/model/stream/expTable";

/** How long after the card's `? exp` its reply may still be hidden. */
// cap: engineering quiet spell before a reply
export const QUIET_EXP_MS = 5_000;

/** The command the card sends: the help topic for experience. */
export const EXP_TABLE_COMMAND = "? exp";

const armed = new WeakMap<object, { until: number; held: string | null }>();

/** The connection's next `? exp` reply is hidden, if it arrives before `now + QUIET_EXP_MS`. */
export function armQuietExp(ws: object, now: number = Date.now()): void {
  armed.set(ws, { until: now + QUIET_EXP_MS, held: null });
}

/** What the terminal does with a narrative frame: write `before` (a frame held back earlier), then the frame itself if `pass`. */
export interface QuietExpStep {
  before: string[];
  pass: boolean;
}

/**
 * Pass one narrative frame through the quiet ask. Unarmed (or timed out): written as it is. Armed: the topic line is held, the
 * table and a held topic line are dropped, anything else goes out after whatever was held.
 */
export function quietExpFrame(ws: object, text: string, now: number = Date.now()): QuietExpStep {
  const a = armed.get(ws);
  if (!a) return { before: [], pass: true };
  const held = a.held !== null ? [a.held] : [];
  if (now > a.until) {
    armed.delete(ws);
    return { before: held, pass: true };
  }
  if (parseExpTable(text)) {
    armed.delete(ws);
    return { before: [], pass: false };
  }
  if (isExpTopicLine(text)) {
    a.held = text;
    return { before: held, pass: false };
  }
  a.held = null;
  return { before: held, pass: true };
}

/** A non-narrative frame (the prompt) arrived: a held topic line was not the reply's, write it now. */
export function releaseQuietExp(ws: object): string | null {
  const a = armed.get(ws);
  if (!a || a.held === null) return null;
  const held = a.held;
  a.held = null;
  return held;
}
