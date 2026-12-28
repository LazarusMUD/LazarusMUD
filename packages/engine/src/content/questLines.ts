/*
 * A quest script block as lines (SYS-platform-beta/editor-quests S1, design editor-experience.md §15): the editor's view of
 * a text block, parsed the way quests/script.ts reads it, and rendered back to the exact same text. The lines are a view;
 * the record's text stays the truth (ADR-0036 rule 3), so a structured edit rewrites one token's digits and nothing else.
 *
 * Parse = `performMatchedAction`: a record text (one part, `blockParts`) splits on "\n" into lines, a line on ":" into
 * tokens; `opOf` (SAMETO prefix, DLL chain order) names a token's op; its arguments are successive ATOL reads after the op
 * word (after the skill word too for testskill / checkskill: script.ts skillOp). Which argument is which kind is declared
 * once in shared/scriptText.ts `OP_ARGS`. A `\r` stays in its token, as the interpreter keeps it.
 *
 * How a block runs is not in the block (entries say: content/scriptEntries.ts), so a line's first token, when it names no
 * op and more tokens follow, is read as its head: a `threshold` when it is a bare number (performRandomBlock's `N:`), else a
 * `pattern` (performSpecialCommand). Browser-safe: no node:* import.
 */
import { roomId } from "@lazarus/game-model";
import { OP_ARGS, atol, blockParts, opOf, sameto, type ScriptArg, type ScriptOp, type ScriptRefKind } from "../shared/scriptText.js";
import { TELEPORT_AREAS } from "../quests/script.js";
import { s16, u16 } from "../util/int16.js";

/** One word after the op (or after the skill word), as the k-th ATOL read sees it. */
export interface TokenArg {
  /** The read's index (0-based, as OP_ARGS `pos`). */
  pos: number;
  /** The word as written. */
  word: string;
  /** Its ATOL value (0 for a word with no leading digits). */
  value: number;
  /** The word starts with digits (an optional sign then a digit): a number the editor may change. */
  numeric: boolean;
  /** Read after the skill word (testskill / checkskill). */
  afterSkillWord: boolean;
  /** An id argument (OP_ARGS): the record kind and the id it names, or null when it reads as "none". */
  ref?: { kind: ScriptRefKind; id: string | null; playerMap?: boolean };
}

export interface LineToken {
  /** The token's exact text (between colons). */
  text: string;
  /** This token is the line's head (a pattern or threshold), not an op. */
  head?: "pattern" | "threshold";
  op: ScriptOp | null;
  /** testskill / checkskill: the skill word. */
  skill?: string;
  /** teleport_<area>: the area name it matched (a random draw from fixed ranges), or the raw word when no area matches. */
  area?: string;
  args: TokenArg[];
}

export interface ScriptLine {
  /** The record (part) index, 0-based. */
  part: number;
  /** The line within the part, 1-based (as scriptRefs and the checker number them). */
  line: number;
  tokens: LineToken[];
}

/** SKPWRD + SKPWHT (script.ts skipWord): the index past the word at `i` and the blanks after it. */
function skipWordAt(s: string, i: number): number {
  while (i < s.length && s[i] !== " " && s[i] !== "\t") i++;
  while (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
  return i;
}

/** The start offsets of the six ATOL reads after the word at `from` (script.ts argsOf). */
function readStarts(s: string, from: number): number[] {
  const out: number[] = [];
  let i = skipWordAt(s, from);
  for (let k = 0; k < 6; k++) {
    out.push(i);
    i = skipWordAt(s, i);
  }
  return out;
}


/**
 * The id an OP_ARGS argument names, as the interpreter reads it, or null for "none". `read(k)` = the k-th ATOL read in the
 * argument's base. Not for `playerMap` (a room number on the player's map: a target, not an id). Shared with scriptRefs.ts.
 */
export function argRefId(arg: ScriptArg, read: (k: number) => number): string | null {
  const raw = read(arg.pos);
  if (arg.mapPos !== undefined) {
    const map = read(arg.mapPos);
    return raw !== 0 && map !== 0 ? roomId(map, raw) : null;
  }
  if (arg.narrow === "u16") return raw > 0 ? String(u16(raw)) : null;
  const id = arg.narrow === "i16" ? s16(raw) : raw;
  return id > 0 ? String(id) : null;
}

/** One token, read as the interpreter reads it. */
export function parseToken(text: string): LineToken {
  const op = opOf(text);
  const token: LineToken = { text, op, args: [] };
  if (op === null) return token;
  if (op === "teleport" && /^teleport_/i.test(text)) {
    const area = TELEPORT_AREAS.find(([name]) => sameto(name, text));
    token.area = area ? area[0] : text.split(/[ \t]/)[0];
    return token;
  }
  const skillOp = op === "testskill" || op === "checkskill";
  const opStarts = readStarts(text, 0);
  const starts = skillOp ? readStarts(text, opStarts[0]) : opStarts;
  if (skillOp) {
    const w = text.slice(opStarts[0], skipWordAt(text, opStarts[0])).trimEnd();
    if (w) token.skill = w;
  }
  const read = (k: number) => atol(text.slice(starts[k] ?? text.length));
  for (let k = 0; k < 6; k++) {
    const at = starts[k]!;
    if (at >= text.length) break;
    const word = text.slice(at, skipWordAt(text, at)).replace(/[ \t]+$/, "");
    if (word === "") break;
    token.args.push({ pos: k, word, value: read(k), numeric: /^[+-]?\d/.test(word), afterSkillWord: skillOp });
  }
  for (const arg of OP_ARGS[op]) {
    if (!!arg.afterSkillWord !== skillOp) continue;
    if (arg.when && read(arg.when[0]) !== arg.when[1]) continue;
    const slot = token.args.find((a) => a.pos === arg.pos);
    const ref = arg.playerMap
      ? { kind: arg.kind, id: read(arg.pos) > 0 ? String(read(arg.pos)) : null, playerMap: true }
      : { kind: arg.kind, id: argRefId(arg, read) };
    if (slot) slot.ref = ref;
  }
  return token;
}

/** One line of a part. */
export function parseLine(text: string, part: number, line: number): ScriptLine {
  const raw = text.split(":");
  const tokens = raw.map(parseToken);
  if (tokens.length > 1 && tokens[0]!.op === null) {
    tokens[0]!.head = /^[ \t]*[+-]?\d+[ \t\r]*$/.test(raw[0]!) ? "threshold" : "pattern";
  }
  return { part, line, tokens };
}

/** A block's lines, part by part (record order, `blockParts`). */
export function parseBlock(block: { text: string; partTexts?: string[] } | undefined): ScriptLine[][] {
  return blockParts(block).map((text, part) => text.split("\n").map((l, i) => parseLine(l, part, i + 1)));
}

export function renderLine(line: ScriptLine): string {
  return line.tokens.map((t) => t.text).join(":");
}

/** The part texts back, exactly: `renderBlock(parseBlock(b))` equals `blockParts(b)`. */
export function renderBlock(parts: ScriptLine[][]): string[] {
  return parts.map((lines) => lines.map(renderLine).join("\n"));
}

/**
 * The part texts with one argument changed: only that argument's sign and digits are rewritten, every other character of
 * the block stays. Refused (throws) when the place names no number (no such line/token/argument, or a word with no digits):
 * the editor changes words through the record's text.
 */
export function setArg(block: { text: string; partTexts?: string[] }, at: { part: number; line: number; token: number; pos: number }, value: number): string[] {
  if (!Number.isInteger(value)) throw new Error("the value must be a whole number");
  // The game reads each argument with ATOL (shared/scriptText.ts atol): a DOS 32-bit long, so a wider number cannot round-trip.
  if (value < -2147483648 || value > 2147483647) throw new Error("the value must be from -2147483648 to 2147483647");
  const parts = blockParts(block);
  const text = parts[at.part];
  if (text === undefined) throw new Error(`no part ${at.part}`);
  const lines = text.split("\n");
  const lineText = lines[at.line - 1];
  if (lineText === undefined) throw new Error(`no line ${at.line}`);
  const tokens = lineText.split(":");
  const tok = tokens[at.token];
  if (tok === undefined) throw new Error(`no token ${at.token}`);
  const op = opOf(tok);
  if (op === null) throw new Error("that token is not an op");
  const skillOp = op === "testskill" || op === "checkskill";
  const opStarts = readStarts(tok, 0);
  const starts = skillOp ? readStarts(tok, opStarts[0]) : opStarts;
  const start = starts[at.pos];
  if (start === undefined || start >= tok.length) throw new Error(`no argument ${at.pos}`);
  const m = /^[+-]?\d+/.exec(tok.slice(start));
  if (!m) throw new Error(`argument ${at.pos} is not a number`);
  tokens[at.token] = tok.slice(0, start) + String(value) + tok.slice(start + m[0].length);
  lines[at.line - 1] = tokens.join(":");
  const out = [...parts];
  out[at.part] = lines.join("\n");
  return out;
}

/** A text block record with new part texts (`text` stays their concatenation, as game-model validate.ts requires). */
export function withParts<T extends { text: string; partTexts?: string[] }>(block: T, parts: string[]): T {
  return block.partTexts ? { ...block, partTexts: parts, text: parts.join("") } : { ...block, text: parts[0] ?? "" };
}
