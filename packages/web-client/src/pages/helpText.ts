import { plainText } from "../components/RealmViews.js";

/**
 * The game's help text as page blocks (SYS-platform-beta/picker-native-views; owner s615: help is a help file, drawn as native
 * page text, not as a terminal). The words are the game's (ADR-0021: content, client-style-guide §1); only the layout is the
 * client's: the box art (╔═╗ ║ ╠ ╣ ╚ ╝) is dropped, its frame lines become section breaks, hard-wrapped prose is joined into
 * paragraphs, "Key: Value" lines become fields, term-dash-description lines definition lists, aligned columns a table.
 * Nothing but the frame, a table's dashed underline and blanks is dropped (helpText.test.ts proves it on every topic).
 */
export type HelpBlock =
  | { kind: "heading"; text: string }
  | { kind: "fields"; title?: string; items: { label: string; value: string }[] }
  | { kind: "defs"; items: { term: string; desc: string; dash?: boolean }[] }
  | { kind: "table"; head?: string[]; rows: string[][] }
  | { kind: "chips"; items: string[] }
  | { kind: "list"; items: string[] }
  | { kind: "topics"; items: { topic: string; desc: string }[] }
  | { kind: "links"; items: string[] }
  | { kind: "para"; text: string };

export interface HelpOptions {
  /** The overview: its name-dash-description lines are topics (tappable). Elsewhere they are plain definitions. */
  overview?: boolean;
}

const TOPIC_LINE = /^([A-Za-z][\w-]*)\s+- (.+)$/;
const LINK_LINE = /^[A-Za-z][A-Za-z'-]*(?: [A-Za-z][A-Za-z'-]*)?$/;
const DASH_LINE = /^(\S.*?)\s+-\s+(\S.*)$/;
const LABEL_LINE = /^(\s*)([A-Za-z][A-Za-z/ ]{0,22}):\s+(\S.*)$/;
const NUMBER_LINE = /^(\s*)(\d+[.)])\s+(\S.*)$/;
const KEY = /(?:^|\s)([A-Z][A-Za-z/]*:)(?=\s|$)/g;
const UNDERLINE = /^[\s-]*-{3,}[\s-]*$/;

/** The text with colour codes and cursor moves resolved: a cursor-forward (`ESC[nC`, the box art's padding) becomes blanks. */
export function helpPlain(text: string): string {
  // eslint-disable-next-line no-control-regex
  return plainText(text.replace(/\x1b\[(\d*)C/g, (_m, n: string) => " ".repeat(n === "" ? 1 : Number(n))));
}

const words = (s: string) => s.replace(/\s+/g, " ").trim();
const cellsOf = (line: string): { text: string; col: number }[] => {
  const out: { text: string; col: number }[] = [];
  for (const m of line.matchAll(/\S+(?: \S+)*/g)) out.push({ text: m[0], col: m.index! });
  return out;
};

/** "Key: v Key2: v2" as fields, or null when the text does not start with a key. */
export function parseFields(text: string): { label: string; value: string }[] | null {
  const t = words(text);
  const hits = [...t.matchAll(KEY)].map((m) => ({ label: m[1]!, at: m.index! + m[0].indexOf(m[1]!), end: m.index! + m[0].length }));
  if (hits.length === 0 || hits[0]!.at !== 0) return null;
  return hits.map((h, i) => ({ label: h.label, value: t.slice(h.end, i + 1 < hits.length ? hits[i + 1]!.at : undefined).trim() }));
}

/** Join hard-wrapped lines: all of them (`reflow`), or those after a line that ran to the wrap width. */
function joinLines(lines: string[], reflow: boolean): string {
  const ls = lines.map((l) => words(l));
  const max = Math.max(...ls.map((l) => l.length));
  const wrap = reflow ? 0 : max >= 60 ? 45 : Infinity;
  let out = ls[0]!;
  // a line with a column gap inside (an aligned list's row) is its own line, however long
  for (let i = 1; i < ls.length; i++) out += (ls[i - 1]!.length >= wrap && !/[^.!?\s] {2,}\S/.test(lines[i - 1]!.trim()) && !/^- /.test(ls[i]!) ? " " : "\n") + ls[i];
  return out;
}

function asDefs(lines: string[]): { term: string; desc: string; dash?: boolean }[] | null {
  const first = DASH_LINE.exec(lines[0]!);
  if (!first || /^\s/.test(lines[0]!) || first[1]!.length > 30 || /[.!?;]/.test(first[1]!)) return null;
  const items: { term: string; desc: string; dash?: boolean }[] = [];
  for (const line of lines) {
    const d = !/^\s/.test(line) ? DASH_LINE.exec(line) : null;
    // owner s615: the game's " - " between a term and its description stays visible
    if (d) items.push({ term: words(d[1]!), desc: words(d[2]!), dash: true });
    else if (/^\s/.test(line)) items[items.length - 1]!.desc += " " + words(line);
    else {
      const gap = /^(\S.*?)\s{2,}(\S.*)$/.exec(line); // "Force      land. ..." : another name for the term, and the description going on
      if (!gap) return null;
      const it = items[items.length - 1]!;
      it.term += "\n" + words(gap[1]!);
      it.desc += " " + words(gap[2]!);
    }
  }
  return items;
}

function asLabelled(lines: string[]): { term: string; desc: string }[] | null {
  const items: { term: string; desc: string }[] = [];
  let valueCol = Infinity;
  for (const line of lines) {
    const m = LABEL_LINE.exec(line) ?? NUMBER_LINE.exec(line);
    const indent = /^\s*/.exec(line)![0].length;
    if (m && (items.length === 0 || indent < valueCol)) {
      const label = m[2]!.includes(":") || /^\d/.test(m[2]!) ? m[2]! : m[2]! + ":";
      items.push({ term: label, desc: words(m[3]!) });
      valueCol = line.indexOf(m[3]!);
    } else if (items.length > 0 && indent >= 1) items[items.length - 1]!.desc += " " + words(line);
    else return null;
  }
  return items;
}

function asTable(lines: string[]): { head?: string[]; rows: string[][] } | null {
  if (lines.length < 2) return null;
  const rows = lines.map(cellsOf);
  const hasHead = lines.length > 2 && UNDERLINE.test(lines[1]!);
  const body = rows.filter((_r, i) => !(hasHead && i === 1));
  const n = body[0]!.length;
  if (n < 2 || body.some((r) => r.length !== n)) return null;
  for (let k = 1; k < n; k++) if (body.some((r) => r[k]!.col !== body[0]![k]!.col)) return null;
  const text = body.map((r) => r.map((c) => c.text));
  return hasHead ? { head: text[0]!, rows: text.slice(1) } : { rows: text };
}

function asChips(lines: string[]): string[] | null {
  const items: string[] = [];
  for (const [i, line] of lines.entries()) {
    if (/^\s/.test(line)) return null;
    const cells = line.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
    if (cells.some((c) => c.length > 22 || /[.:]$/.test(c))) return null;
    if (cells.length < 2 && !(i === lines.length - 1 && i > 0)) return null;
    items.push(...cells);
  }
  return items.length >= 3 ? items : null;
}

/** Text lines (blank-separated paragraphs) as blocks. `reflow`: every hard-wrapped line is joined (the box art's prose rows). */
export function textBlocks(lines: string[], opts: { overview?: boolean; reflow?: boolean; headed?: boolean } = {}): HelpBlock[] {
  const paras: string[][] = [[]];
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (line === "") {
      if (paras[paras.length - 1]!.length) paras.push([]);
    } else paras[paras.length - 1]!.push(line);
  }
  if (paras[paras.length - 1]!.length === 0) paras.pop();
  const blocks: HelpBlock[] = [];
  const push = (b: HelpBlock) => {
    const last = blocks[blocks.length - 1];
    if (last && last.kind === b.kind && (b.kind === "topics" || b.kind === "links" || b.kind === "defs" || b.kind === "chips" || b.kind === "list")) {
      (last as { items: unknown[] }).items.push(...(b as { items: unknown[] }).items);
    } else blocks.push(b);
  };
  paras.forEach((p, pi) => {
    if (opts.headed && pi === 0 && p.length === 1 && paras.length > 1 && p[0]!.trim().length <= 40 && !/[.:!?]$/.test(p[0]!.trim())) {
      return void push({ kind: "heading", text: words(p[0]!) });
    }
    if (opts.overview && p.length >= 3 && p.every((l) => TOPIC_LINE.test(l))) {
      return void push({ kind: "topics", items: p.map((l) => ({ topic: TOPIC_LINE.exec(l)![1]!, desc: TOPIC_LINE.exec(l)![2]!.trim() })) });
    }
    if (p.length >= 2 && p.every((l) => l.length <= 20 && LINK_LINE.test(l))) return void push({ kind: "links", items: p.map((l) => l.trim()) });
    const table = asTable(p);
    if (table) return void push({ kind: "table", ...table });
    const defs = asDefs(p) ?? asLabelled(p);
    if (defs) return void push({ kind: "defs", items: defs });
    const chips = asChips(p);
    if (chips) return void push({ kind: "chips", items: chips });
    // "- item" lines close a paragraph as a bullet list
    const at = p.findIndex((l) => /^\s*- /.test(l));
    const prose = at < 0 ? p : p.slice(0, at);
    if (prose.length) push({ kind: "para", text: joinLines(prose, !!opts.reflow) });
    if (at >= 0) {
      const items: string[] = [];
      for (const l of p.slice(at)) {
        if (/^\s*- /.test(l)) items.push(words(l.slice(2)));
        else items[items.length - 1] += " " + words(l);
      }
      push({ kind: "list", items });
    }
  });
  return blocks;
}

/** Box art (a topic drawn as ╔═╗ ║ ╠═╣ ╚═╝) as page blocks: a title, then sections split at the frame's dividers. */
function boxBlocks(lines: string[]): HelpBlock[] {
  const blocks: HelpBlock[] = [];
  // A box beside prose (a race's stat panel): the first divider line that closes a panel (`╠═══╗ text`) gives its column.
  let panelCol = -1;
  let panelSplit = -1;
  for (const l of lines) if (panelCol < 0 && l.startsWith("╠")) {
    const c = l.indexOf("╗");
    if (c > 0 && c < l.length - 3) panelCol = c;
  }
  if (panelCol > 0) for (const l of lines) if (panelSplit < 0 && l.startsWith("╠") && l.indexOf("╦") > 0) panelSplit = l.indexOf("╦");

  type Sec = { rows: string[] };
  const secs: Sec[] = [{ rows: [] }];
  const panelRows: string[][] = [];
  let inPanel = false;
  let proseSec = 0;
  for (const l of lines) {
    if (l.startsWith("╔")) continue;
    if (l.startsWith("╚")) break;
    const divider = l.startsWith("╠");
    if (panelCol > 0 && !inPanel && divider && l.indexOf("╗") === panelCol) {
      inPanel = true;
      proseSec = secs.length - 1;
    }
    if (inPanel) {
      const right = l.slice(panelCol + 1).replace(/[║╗╣╝]\s*$/, "").trim();
      if (right) secs[proseSec]!.rows.push(right); // the prose goes on beside the panel
      if (!divider || l.indexOf("╦") > 0) {
        const left = l.slice(1, panelCol);
        const cells = panelSplit > 0 ? [left.slice(0, panelSplit - 1), left.slice(panelSplit)] : [left];
        const c = cells.map((x) => words(x.replace(/[║╦╣╗╩╝═╔╠╚╬]/g, " ")));
        if (c.some(Boolean)) panelRows.push(c);
      }
      continue;
    }
    if (divider) {
      secs.push({ rows: [] });
      continue;
    }
    const m = /^║ ?(.*?) ?║?\s*$/.exec(l);
    if (m && m[1]!.trim()) secs[secs.length - 1]!.rows.push(m[1]!);
    else if (m) secs[secs.length - 1]!.rows.push("");
  }
  secs.forEach((s, si) => {
    const rows = s.rows;
    if (rows.length === 0) return;
    if (si === 0 && rows.length === 1) {
      const [title, ...rest] = rows[0]!.trim().split(/\s{2,}/);
      blocks.push({ kind: "heading", text: title! });
      const f = rest.length ? parseFields(rest.join(" ")) : null;
      if (f) blocks.push({ kind: "fields", items: f });
      else if (rest.length) blocks.push({ kind: "para", text: words(rest.join(" ")) });
      return;
    }
    const joined = rows.filter((r) => r.trim()).join(" ");
    const f = rows.length <= 3 ? parseFields(joined) : null;
    if (f) blocks.push({ kind: "fields", items: f });
    else blocks.push(...textBlocks(rows, { reflow: true }));
  });
  // The panel (a race's statistics and abilities), after the prose that runs beside it.
  const panel = panelRows;
  if (panel.length) {
    const head = panel[0]!;
    const rest = panel.slice(1);
    const stats = rest.map((r) => r[0]!).filter(Boolean).map((t) => {
      const m = /^(.*?)\s+(\S+)$/.exec(t);
      return m ? { label: m[1]!, value: m[2]! } : { label: t, value: "" };
    });
    blocks.push({ kind: "fields", title: head[0]!, items: stats });
    const abil = rest.map((r) => r[1] ?? "").filter(Boolean);
    if (abil.length) blocks.push({ kind: "fields", title: head[1] ?? "", items: abil.map((a) => ({ label: a, value: "" })) });
  }
  return blocks;
}

/** The help text as page blocks (pure; see the file comment). */
export function helpBlocks(text: string, opts: HelpOptions = {}): HelpBlock[] {
  const lines = helpPlain(text).split("\n");
  if (lines.some((l) => /^[╔║╠╚]/.test(l))) return boxBlocks(lines);
  return textBlocks(lines, { overview: opts.overview, headed: !opts.overview });
}
