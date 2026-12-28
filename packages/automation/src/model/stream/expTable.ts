/**
 * SYS-platform-beta/vellum-gap-exp-time-to-level (owner s807): the `? exp` table the time-to-level card reads. The engine sends the
 * table as one frame (engine commands/help.ts): a header line, the rule `----- ----------`, then one row per
 * level, the level and the experience it needs (billions written in front of the nine-digit remainder). The header's words are the
 * data's, so the rule is the mark. The help topic's own line goes first as a frame of its own (`isExpTopicLine`).
 */

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;
const RULE_RE = /^-+\s+-+$/;
const ROW_RE = /^(\d+)\s+(\d+)$/;

/** The table in this frame (level -> total experience it needs), or null when the frame isn't one. */
export function parseExpTable(text: string): Record<number, number> | null {
  const lines = text.replace(ANSI_RE, "").split(/\r\n|\r|\n/).map((l) => l.trim());
  const rule = lines.findIndex((l) => RULE_RE.test(l));
  if (rule < 1) return null;
  const table: Record<number, number> = {};
  let rows = 0;
  for (const line of lines.slice(rule + 1)) {
    if (!line) continue;
    const m = ROW_RE.exec(line);
    if (!m) return null; // anything else in the frame: not the table
    table[Number(m[1])] = Number(m[2]);
    rows++;
  }
  return rows > 0 ? table : null;
}

/**
 * The help topic's line before the table (the help file's experience topic, one line ending in a colon, naming experience). The quiet ask (web-client stream/quietExp.ts) holds a frame like it back until it sees
 * whether the table follows.
 */
export function isExpTopicLine(text: string): boolean {
  const lines = text.replace(ANSI_RE, "").split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length === 1 && /experience.*:$/i.test(lines[0]);
}
