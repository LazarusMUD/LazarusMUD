import { formatToRegExp, fromOriginals, roleLine, roleList } from "@lazarus/automation/model/originals";
import type { OriginalsClientRole } from "@lazarus/protocol/originalsClient";

/**
 * SYS-platform-beta/vellum-shell: the margin beside the game text page (docs/streams/ui-study-vellum-greenlight.md "What
 * Vellum is"). A mark for the kind of line the game printed (a room's title, a voice, combat on/off) and, with Damage in the
 * Margin on (owner s765: off by default), the damage or healing figure the line already printed, repeated beside it.
 *
 * The client restyles what the game said, never reveals what it didn't: every mark and figure is read off text on the page,
 * with the world's own lines (the login roles) where the client has them.
 *
 * Read per visible row from the terminal's buffer (VellumMargin.tsx), not kept per written line: the buffer is what is on
 * screen after a rewrap or a fold opening, so the marks always match it, and the work is the ~34 visible rows per repaint.
 */

export type MarginMark = "place" | "voice" | "combat";
/** `pos` healing, `neg` damage to you, `out` damage you dealt. */
export type MarginFigure = { kind: "pos" | "neg" | "out"; text: string };

export interface MarginRow {
  /** The row's text, trailing blanks trimmed. */
  text: string;
  /** Every printed cell of the row is the room-title ink (bright cyan). */
  titleInk: boolean;
}

export interface MarginCell {
  mark: MarginMark | null;
  figure: MarginFigure | null;
}

const PROMPTS = /^(\[HP=[^\]]*\]:)+/;
const strip = (text: string) => text.replace(PROMPTS, "");

/** A role's line as an anchored test of a row's start (the lead only: a long line may wrap past the row); null while not sent. */
const leadOf = (role: OriginalsClientRole, index = 0) => fromOriginals((): RegExp | null => {
  const l = roleList(role)[index]?.trim();
  return l ? new RegExp(`^${formatToRegExp(l.replace(/%.*$/s, "")).trimEnd()}`) : null;
});
const wholeOf = (role: OriginalsClientRole) => fromOriginals((): RegExp | null => {
  const l = roleLine(role)?.trim();
  return l ? new RegExp(`^${formatToRegExp(l)}$`) : null;
});
const exitsLead = leadOf("exits");
const alsoHereLead = leadOf("alsoHere");
const groundLead = leadOf("itemsOnGround");
const combatOn = wholeOf("combatEngaged");
const combatOff = wholeOf("combatOff");
/** The player's own landed blow (role `ownHit`); its last number is the damage. */
const ownHit = wholeOf("ownHit");

/** The room display's description: the game indents it four spaces (matchers ROOM_DESC_RE, a layout row). */
const DESC_INDENT = /^ {4}(?! )/;
/** A voice: the chat verbs the engine prints after a name (commands/chat.ts, commands/talk.ts). */
const VOICE = /^\w+ (?:gossips|auctions|telepaths): |^\w+ says "/;
/** A blow that hurt you (matchers HURT_YOU_RE's shape, not the player's own "You ..." line). */
const HURT = /\byour?\b.* for (\d+) damage[!.]$/i;
/** A heal that landed: message table 15 line 1, 109 lines 1-2. */
const HEALED = /healing (\d+) damage!$/;

const test = (re: () => RegExp | null, t: string) => re()?.test(t) ?? false;

/** What follows a room title in the room display: the description, exits, who is here, items noticed. */
function afterTitle(t: string): boolean {
  return DESC_INDENT.test(t) || test(exitsLead, t) || test(alsoHereLead, t) || test(groundLead, t);
}

/** The mark for a row, given the next row (a title is a title only when the room display follows it). */
export function markFor(row: MarginRow, next: MarginRow | undefined): MarginMark | null {
  const t = strip(row.text);
  if (!t.trim()) return null;
  if (row.titleInk && next && afterTitle(strip(next.text))) return "place";
  if (VOICE.test(t)) return "voice";
  if (test(combatOn, t.trim()) || test(combatOff, t.trim())) return "combat";
  return null;
}

/** The figure a damage or healing line printed. */
export function figureFor(text: string): MarginFigure | null {
  const t = strip(text).trim();
  let m: RegExpExecArray | null;
  if ((m = HEALED.exec(t))) return { kind: "pos", text: `+${m[1]}` };
  if ((m = ownHit()?.exec(t) ?? null)) {
    const n = [...m].slice(1).reverse().find((g) => g !== undefined && /^-?\d+$/.test(g));
    return n ? { kind: "out", text: n } : null;
  }
  if (!/^you\b/i.test(t) && (m = HURT.exec(t))) return { kind: "neg", text: `\u2212${m[1]}` };
  return null;
}

/** The margin for the visible rows, plus the row after them (for a title on the last row); figures only when asked. */
export function marginCells(rows: readonly MarginRow[], figures: boolean): MarginCell[] {
  return rows.map((row, i) => ({ mark: markFor(row, rows[i + 1]), figure: figures ? figureFor(row.text) : null }));
}
