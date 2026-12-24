/**
 * Owner rule s650: in the app's own help text (FAQ answers, class advice) an in-game command is written in backticks
 * (`attack skeleton`) so the Help page can show it as a command, apart from the prose. Search and snippets read the words
 * without the marks.
 */
export interface TextPart {
  text: string;
  /** True for a command the player types. */
  cmd: boolean;
}

/** Split text on backtick pairs. An unpaired backtick stays as plain text. */
export function splitCommands(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const re = /`([^`]+)`/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index), cmd: false });
    parts.push({ text: m[1]!, cmd: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), cmd: false });
  return parts;
}

/** The text with its command marks removed, for search and snippets. */
export const plainCommands = (text: string): string => text.replace(/`([^`]+)`/g, "$1");
