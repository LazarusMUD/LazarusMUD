/**
 * dll-text-codemod matcher (design note mmud/docs/ideas/dll-originals.md §e). Finds the string expressions in a module
 * whose text is a whole DLL string and rewrites them to `dll` / `dllf` / `dllLine` by id; anything that is only part of
 * a DLL string is reported for hand work. CLI: scripts/dll-codemod/codemod.ts. No vitest import: the gate test and the
 * CLI share it.
 *
 * A unit is a string literal, a template, or a `+` chain holding one. Its text is encoded with each non-literal part
 * (a template hole, a concatenated expression) as one private-use char. A DLL `%s` takes one hole or one inline ANSI
 * escape (the DLL passes colours as arguments); a number conversion takes one hole. Conversions with flags, width or
 * precision are never rewritten (padding is the module's own diff question): they are reported.
 */
import ts from "typescript";
import { CP437_HIGH } from "../util/cp437.js";

const HOLE0 = 0xe000;
const CONV = /%([-0]*)(\d*)(?:\.(\d+))?(l?)([sducx%])/g;
const ANSI = "\\x1b\\[[0-9;]*[A-Za-z]";
/** The gate's fragment rule (noOriginalText.test.ts): a static piece of 12+ chars with a space and a 3-letter word. */
const FRAGMENT_MIN = 12;

export interface DllString { id: string; text: string }
interface Shape extends DllString { anchor: string; body: string; line: boolean; convs: string[]; re: RegExp; plainConvs: boolean }

export function decodeCp437(b: Uint8Array): string {
  let s = "";
  for (const c of b) s += c < 0x80 ? String.fromCharCode(c) : CP437_HIGH[c - 0x80];
  return s;
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A matcher over the DLL's strings (the split runs: id -> bytes). */
export class DllIndex {
  private readonly byWindow = new Map<string, Shape[]>();
  private readonly pieces = new Map<string, string>(); // fragment piece -> id

  constructor(runs: ReadonlyMap<string, Uint8Array>) {
    for (const [id, bytes] of runs) {
      const text = decodeCp437(bytes);
      for (const piece of text.split(CONV)) {
        if (piece === undefined) continue;
        const p = piece.replace(/^[\r\n]+|[\r\n]+$/g, "");
        if (p.length >= FRAGMENT_MIN && p.includes(" ") && /[A-Za-z]{3}/.test(p) && !this.pieces.has(p)) this.pieces.set(p, id);
      }
      const line = text.endsWith("\r") && !text.endsWith("\n\r");
      for (const body of line ? [text.slice(0, -1), text] : [text]) this.add(id, text, body, line && body !== text);
    }
  }

  private add(id: string, text: string, body: string, line: boolean): void {
    const convs: string[] = [];
    let plainConvs = true;
    let re = "^";
    let last = 0;
    let longest = "";
    for (const m of body.matchAll(CONV)) {
      const stat = body.slice(last, m.index);
      if (stat.length > longest.length) longest = stat;
      re += esc(stat);
      last = m.index + m[0].length;
      if (m[5] === "%") { re += "%"; continue; }
      if (m[1] || m[2] || m[3] !== undefined) plainConvs = false;
      convs.push(m[0]);
      re += m[5] === "s" ? `([\\ue000-\\uefff]|${ANSI})` : "([\\ue000-\\uefff])";
    }
    const tail = body.slice(last);
    if (tail.length > longest.length) longest = tail;
    re += esc(tail) + "$";
    // too short to anchor a whole-string match; one-word runs are table words (command_words etc., note §c), not text
    if (longest.length < 8 || !longest.includes(" ") || !/[A-Za-z]{3}/.test(longest)) return;
    const anchor = longest.slice(0, 8);
    const shape: Shape = { id, text, anchor, body, line, convs, re: new RegExp(re), plainConvs };
    const list = this.byWindow.get(anchor);
    if (list) list.push(shape);
    else this.byWindow.set(anchor, [shape]);
  }

  /** Every DLL string the encoded unit is, whole. */
  whole(enc: string): Shape[] {
    const out: Shape[] = [];
    const seen = new Set<Shape>();
    for (let i = 0; i + 8 <= enc.length; i++) {
      for (const s of this.byWindow.get(enc.slice(i, i + 8)) ?? []) {
        if (seen.has(s)) continue;
        seen.add(s);
        if (s.re.test(enc)) out.push(s);
      }
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : Number(a.line) - Number(b.line)));
  }

  /** DLL pieces (the gate's rule) found inside the unit's static text. */
  fragments(enc: string): string[] {
    const stat = enc.replace(/[-]/g, "\0");
    const ids: string[] = [];
    for (const [p, id] of this.pieces) if (stat.includes(p) && !ids.includes(id)) ids.push(id);
    return ids;
  }
}

interface Part { kind: "text"; text: string }
interface HolePart { kind: "hole"; node: ts.Expression }
type Leaf = Part | HolePart;

function strip(n: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
}

/** The unit's leaves when `n` is a string-valued literal or `+` chain, else null. */
function flat(n: ts.Expression): Leaf[] | null {
  n = strip(n);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return [{ kind: "text", text: n.text }];
  if (ts.isTemplateExpression(n)) {
    const out: Leaf[] = [{ kind: "text", text: n.head.text }];
    for (const span of n.templateSpans) out.push({ kind: "hole", node: span.expression }, { kind: "text", text: span.literal.text });
    return out;
  }
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const l = flat(n.left);
    const r = flat(n.right);
    if (!l && !r) return null;
    return [...(l ?? [{ kind: "hole", node: n.left } as HolePart]), ...(r ?? [{ kind: "hole", node: n.right } as HolePart])];
  }
  return null;
}

/** Parse a module for `units` / `planModule` (callers need not import typescript themselves). */
export function parseModule(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

export interface Unit { node: ts.Expression; line: number; enc: string; holes: ts.Expression[] }

/** The module's string units, outermost only (holes are searched for their own units). Import specifiers are skipped. */
export function units(sf: ts.SourceFile): Unit[] {
  const out: Unit[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isLiteralTypeNode(n)) return;
    if (ts.isExpression(n)) {
      const leaves = flat(n);
      if (leaves) {
        const holes: ts.Expression[] = [];
        let enc = "";
        for (const l of leaves) {
          if (l.kind === "text") enc += l.text;
          else { enc += String.fromCharCode(HOLE0 + holes.length); holes.push(l.node); }
        }
        out.push({ node: n, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, enc, holes });
        for (const h of holes) visit(h);
        return;
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const jsString = (s: string): string =>
  `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\x1b/g, "\\x1b").replace(/\r/g, "\\r").replace(/\n/g, "\\n")}"`;

/** True when the node runs only when called (inside a function body), not at import, before the text is installed. */
function runsLate(n: ts.Node): boolean {
  for (let a = n.parent; a; a = a.parent) {
    if (ts.isFunctionLike(a)) return true;
    if (ts.isPropertyDeclaration(a) && !a.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) return true;
  }
  return false;
}

export interface Rewrite { line: number; id: string; call: string; twins: string[]; start: number; end: number; fn: "dll" | "dllf" | "dllLine" }
interface Pending extends Rewrite { args: (ts.Expression | string)[] }
export interface Report { line: number; reason: string; ids: string[] }

/**
 * Shape check (§e step 4): the DLL string with each conversion replaced by its argument (no padding: plain conversions
 * only) equals the unit's encoded text, and the argument count equals the conversion count.
 */
function shapeArgs(s: Shape, enc: string): string[] | null {
  if (!s.plainConvs) return null;
  const m = s.re.exec(enc);
  if (!m) return null;
  const args = m.slice(1);
  if (args.length !== s.convs.length) return null;
  let i = 0;
  const rendered = s.body.replace(CONV, (c, _f, _w, _p, _l, conv: string) => (conv === "%" ? "%" : args[i++]));
  return rendered === enc ? args : null;
}

export function planModule(sf: ts.SourceFile, index: DllIndex): { rewrites: Rewrite[]; reports: Report[] } {
  const pending: Pending[] = [];
  const reports: Report[] = [];
  for (const u of units(sf)) {
    const whole = index.whole(u.enc);
    if (whole.length === 0) {
      const ids = index.fragments(u.enc);
      if (ids.length) reports.push({ line: u.line, reason: "part of a DLL string", ids });
      continue;
    }
    // A DLL string ending in CR matches without it (dllLine: the session adds the line end) or with it (dllf).
    const pick = whole.find((s) => shapeArgs(s, u.enc));
    if (!pick) {
      reports.push({ line: u.line, reason: "whole match, but a conversion has flags/width/precision (hand: padding)", ids: [...new Set(whole.map((s) => s.id))] });
      continue;
    }
    if (!runsLate(u.node)) {
      reports.push({ line: u.line, reason: "whole match at module scope: runs at import, before boot installs the text (hand: make it lazy)", ids: [pick.id] });
      continue;
    }
    const args = shapeArgs(pick, u.enc)!.map((a) => {
      const code = a.charCodeAt(0);
      return a.length === 1 && code >= HOLE0 && code <= 0xefff ? u.holes[code - HOLE0] : jsString(a);
    });
    const fn = pick.line ? "dllLine" : pick.convs.length ? "dllf" : "dll";
    const twins = [...new Set(whole.filter((s) => s.id !== pick.id).map((s) => s.id))];
    pending.push({ line: u.line, id: pick.id, call: "", twins, start: u.node.getStart(sf), end: u.node.getEnd(), fn, args });
  }
  // A hole can hold a unit of its own (units() searches holes): its rewrite sits inside the outer one's span. The outer
  // call renders each hole with the rewrites inside it applied, so one outer splice carries both (an outer splice over
  // an already-spliced inner one cut at stale offsets and dropped a paren: SYS-platform-beta/codemod-overlapping-rewrites).
  const render = (start: number, end: number): string => {
    let out = "";
    let at = start;
    for (const r of pending) {
      if (r.start < at || r.end > end) continue; // outside, or inside a rewrite already rendered
      out += sf.text.slice(at, r.start) + callOf(r);
      at = r.end;
    }
    return out + sf.text.slice(at, end);
  };
  const callOf = (r: Pending): string =>
    `${r.fn}(${[`"${r.id}"`, ...r.args.map((a) => (typeof a === "string" ? a : render(a.getStart(sf), a.getEnd())))].join(", ")})`;
  pending.sort((a, b) => a.start - b.start);
  const rewrites: Rewrite[] = pending.map(({ args: _args, ...r }) => ({ ...r, call: callOf({ ...r, args: _args }) }));
  return { rewrites, reports: reports.sort((a, b) => a.line - b.line) };
}

/** The module's source with the rewrites applied and the `originals/text.js` import added or extended. */
export function applyRewrites(sf: ts.SourceFile, rewrites: readonly Rewrite[], textImport: string): string {
  let src = sf.getFullText();
  // Outermost only: a nested rewrite is already inside its outer one's call (planModule renders it there).
  const outer = rewrites.filter((r) => !rewrites.some((o) => o !== r && o.start <= r.start && r.end <= o.end));
  for (const r of [...outer].sort((a, b) => b.start - a.start)) src = src.slice(0, r.start) + r.call + src.slice(r.end);
  const need = [...new Set(rewrites.map((r) => r.fn))].sort();
  if (!need.length) return src;
  const re = new RegExp(`import \\{([^}]*)\\} from "${esc(textImport)}";`);
  const m = re.exec(src);
  if (m) {
    const have = m[1].split(",").map((s) => s.trim()).filter(Boolean);
    const all = [...new Set([...have, ...need])].sort();
    return src.replace(re, `import { ${all.join(", ")} } from "${textImport}";`);
  }
  const imports = [...src.matchAll(/^import [^;]*;\n/gm)];
  const at = imports.length ? imports[imports.length - 1].index + imports[imports.length - 1][0].length : 0;
  return src.slice(0, at) + `import { ${need.join(", ")} } from "${textImport}";\n` + src.slice(at);
}
