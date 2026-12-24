/**
 * comments-cite-not-quote scanner (ADR-0040 rule 5; design note mmud/docs/ideas/dll-originals.md "Comments").
 * A comment cites its source (+ function, a DLL id, a message id) and never reproduces
 * the original text. This finds the comments that do. CLI: scripts/dll-codemod/codemod.ts --comments. No vitest import.
 *
 * Original text = the BYO DLL's strings plus the DAT message lines and text blocks (the import's sources). Each source
 * string is cut into segments at printf conversions, ANSI escapes and line breaks; whitespace collapses to one space.
 * A comment (markers stripped, lines joined) hits on a shared window with a segment (every window has a space and a
 * 3-letter word, the gate's fragment rule):
 *   - inside quote marks ("", “”, ``): QUOTED chars of a DLL string or message line, or a whole text-block segment of
 *     12+ chars (quote marks say it is a quote, so a short run counts);
 *   - anywhere: RUN chars of a DLL string or message line, PROSE_RUN chars of a text block (text blocks are long English
 *     prose: shorter runs are coincidence, a stock phrase about a room's rear).
 */
import ts from "typescript";

export const QUOTED = 12;
export const RUN = 20;
export const PROSE_RUN = 24;
const CONV = /%[-0]*\d*(?:\.\d+)?l?[sducx]/g;
const BREAK = /\x1b\[[0-9;]*[A-Za-z]|[\r\n\t\x00-\x1f]+|%%/g;

/** One original string. `prose`: a text block (room/help text), held to the longer run. `name`: a record's name, which counts with
 *  no space in it too (a long one-word name is as much the original's as a two-word one). */
export interface OriginalText { id: string; text: string; prose?: boolean; name?: boolean }

const norm = (s: string): string => s.replace(/\s+/g, " ").trim();
const lettered = (s: string): boolean => /[A-Za-z]{3}/.test(s);
const wordy = (s: string): boolean => s.includes(" ") && lettered(s);

/** The source segments of one original: split at breaks; each line kept whole (conversions in) and cut at them. */
function segments(text: string, keep: (s: string) => boolean): string[] {
  const out: string[] = [];
  for (const line of text.split(BREAK)) {
    const whole = norm(line);
    if (whole.length >= QUOTED && keep(whole)) out.push(whole);
    for (const p of line.split(CONV)) {
      const n = norm(p);
      if (n !== whole && n.length >= QUOTED && keep(n)) out.push(n);
    }
  }
  return out;
}

/** Quote-mark spans of a normalized comment, as [start, end) of the quoted text. */
function quoteSpans(t: string): [number, number][] {
  const out: [number, number][] = [];
  // capped: a stray backtick (`Alt+\``) would otherwise pair across a whole paragraph of prose
  const re = /"([^"]{1,200})"|“([^”]{1,200})”|`([^`]{1,200})`/g;
  // a span that starts or ends with a space is the gap between two marks paired off by one (an odd mark earlier), not a quote
  for (const m of t.matchAll(re)) if (!/^\s|\s$/.test(m[0].slice(1, -1))) out.push([m.index + 1, m.index + m[0].length - 1]);
  return out;
}

interface Seg { seg: string; id: string; prose: boolean }
export interface Match { start: number; len: number; id: string; prose: boolean; whole: boolean }

export class OriginalsIndex {
  private readonly segs: Seg[] = [];
  private readonly anchors = new Map<string, [number, number][]>(); // QUOTED window (DLL / message) -> [seg, offset]
  private readonly proseAnchors = new Map<string, [number, number]>(); // PROSE_RUN window (text block) -> first [seg, offset]
  private readonly proseWhole = new Map<string, number[]>(); // first QUOTED chars -> text-block segs (quoted whole)
  private readonly exact = new Map<string, string>(); // a whole normalized line -> first id (the auto rewrite's key)

  constructor(sources: Iterable<OriginalText>) {
    const seen = new Set<string>();
    for (const { id, text, prose, name } of sources) {
      for (const line of text.split(BREAK)) {
        const w = norm(line);
        if (w.length >= QUOTED && wordy(w) && !this.exact.has(w)) this.exact.set(w, id);
      }
      for (const seg of segments(text, name ? lettered : wordy)) {
        const key = `${prose ? "p" : "d"}${seg}`;
        if (seen.has(key)) continue; // a twin with the same text: the first id stands for both
        seen.add(key);
        const k = this.segs.push({ seg, id, prose: !!prose }) - 1;
        if (prose) {
          const list = this.proseWhole.get(seg.slice(0, QUOTED));
          if (list) list.push(k);
          else this.proseWhole.set(seg.slice(0, QUOTED), [k]);
          for (let i = 0; i + PROSE_RUN <= seg.length; i++) if (!this.proseAnchors.has(seg.slice(i, i + PROSE_RUN))) this.proseAnchors.set(seg.slice(i, i + PROSE_RUN), [k, i]);
        } else {
          for (let i = 0; i + QUOTED <= seg.length; i++) {
            const w = seg.slice(i, i + QUOTED);
            const list = this.anchors.get(w);
            if (list) list.push([k, i]);
            else this.anchors.set(w, [[k, i]]);
          }
        }
      }
    }
  }

  /** The id of the original whose whole line this is (normalized), if any. */
  whole(text: string): string | undefined {
    return this.exact.get(norm(text));
  }

  /**
   * Ids of the originals the comment text quotes (empty: none), best match first. Every shared run is extended to its
   * longest; overlapping runs keep the longest one, so a refusal opening many lines share never names a stranger.
   */
  quoted(comment: string): string[] {
    const ids: string[] = [];
    for (const m of this.runs(comment)) if (!ids.includes(m.id)) ids.push(m.id);
    return ids;
  }

  /** The runs quoted() names, longest first, each with its length and whether it sat inside quote marks. */
  runs(comment: string): (Match & { inQuote: boolean })[] {
    const taken: (Match & { inQuote: boolean })[] = [];
    for (const m of this.allRuns(comment).sort((a, b) => b.len - a.len || a.start - b.start)) {
      const overlaps = taken.some((x) => m.start < x.start + x.len && x.start < m.start + m.len);
      if (!overlaps) taken.push(m);
    }
    return taken;
  }

  /** Every run, overlapping ones too: what the export gate judges, so no run can hide another (exportGate.ts textHits). */
  allRuns(text: string): (Match & { inQuote: boolean })[] {
    const t = norm(text);
    const spans = quoteSpans(t);
    const inQuote = (a: number, n: number): boolean => spans.some(([s, e]) => a >= s && a + n <= e);
    const ext = (i: number, seg: string, off: number): number => {
      let n = 0;
      while (i + n < t.length && off + n < seg.length && t[i + n] === seg[off + n]) n++;
      return n;
    };
    const found: Match[] = [];
    for (let i = 0; i + QUOTED <= t.length; i++) {
      for (const [k, off] of this.anchors.get(t.slice(i, i + QUOTED)) ?? []) {
        const { seg, id, prose } = this.segs[k];
        if (i > 0 && off > 0 && t[i - 1] === seg[off - 1]) continue; // not the run's start
        const n = ext(i, seg, off);
        const run = t.slice(i, i + n);
        if (wordy(run) && (n >= RUN || inQuote(i, n))) found.push({ start: i, len: n, id, prose, whole: off === 0 && n === seg.length });
      }
      const pa = i + PROSE_RUN <= t.length ? this.proseAnchors.get(t.slice(i, i + PROSE_RUN)) : undefined;
      if (pa) {
        const { seg, id } = this.segs[pa[0]];
        const n = ext(i, seg, pa[1]);
        // a run with no word in it is a drawn frame or a rule of dashes, nobody's text; no space needed (a one-word name counts)
        if (!(i > 0 && pa[1] > 0 && t[i - 1] === seg[pa[1] - 1]) && lettered(t.slice(i, i + n))) found.push({ start: i, len: n, id, prose: true, whole: false });
      }
      for (const k of this.proseWhole.get(t.slice(i, i + QUOTED)) ?? []) {
        const { seg, id } = this.segs[k];
        if (t.startsWith(seg, i) && inQuote(i, seg.length)) found.push({ start: i, len: seg.length, id, prose: true, whole: true });
      }
    }
    return found.map((m) => ({ ...m, inQuote: inQuote(m.start, m.len) }));
  }
}

export interface Comment { line: number; endLine: number; pos: number; end: number; text: string; block: boolean }

/** A comment's words: markers and block-comment gutters stripped, lines joined, whitespace collapsed. */
function body(raw: string, block: boolean): string {
  return norm(block
    ? raw.replace(/^\/\*\*?/, "").replace(/\*\/$/, "").split("\n").map((l) => l.replace(/^\s*\*(?!\/)/, "")).join(" ")
    : raw.replace(/^\/\/\/?/, ""));
}

const TEXT_KINDS = new Set([ts.SyntaxKind.JsxText, ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail, ts.SyntaxKind.RegularExpressionLiteral]);

/** Every comment in the module, markers stripped, lines joined with a space. Template and JSX text is never read as one. */
export function commentsOf(sf: ts.SourceFile): Comment[] {
  const src = sf.text;
  const seen = new Set<number>();
  const out: Comment[] = [];
  const take = (ranges: ts.CommentRange[] | undefined): void => {
    for (const r of ranges ?? []) {
      if (seen.has(r.pos)) continue;
      seen.add(r.pos);
      const block = r.kind === ts.SyntaxKind.MultiLineCommentTrivia;
      out.push({ line: sf.getLineAndCharacterOfPosition(r.pos).line + 1, endLine: sf.getLineAndCharacterOfPosition(r.end).line + 1, pos: r.pos, end: r.end, text: body(src.slice(r.pos, r.end), block), block });
    }
  };
  // literal text (strings, templates, JSX text, regexes) is never a comment, though a token beside it can see one in
  // its trivia scan (the `>` before JSX text, a template's `${`): drop any range that starts inside literal text
  const zones: [number, number][] = [];
  const visit = (n: ts.Node): void => {
    if (TEXT_KINDS.has(n.kind)) zones.push([n.kind === ts.SyntaxKind.JsxText ? n.pos : n.getStart(sf), n.end]);
    take(ts.getLeadingCommentRanges(src, n.pos));
    take(ts.getTrailingCommentRanges(src, n.end));
    for (const c of n.getChildren(sf)) visit(c);
  };
  visit(sf);
  return out.filter((c) => !zones.some(([a, b]) => c.pos >= a && c.pos < b)).sort((a, b) => a.pos - b.pos);
}

export interface CommentEdit { start: number; end: number; id: string }

/**
 * The auto rewrite: inside a quoting comment, a quote-marked span on one source line whose text is a whole original line
 * becomes that id (quote marks and all). `clean` = the comment holds no quote after the edits; else it stays on the hand
 * list (its other quotes, or text a paraphrase owes).
 */
export function planComment(src: string, c: Comment, index: OriginalsIndex): { edits: CommentEdit[]; clean: boolean } {
  const edits: CommentEdit[] = [];
  const raw = src.slice(c.pos, c.end);
  for (const m of raw.matchAll(/"([^"\n]+)"|“([^”\n]+)”/g)) {
    const id = index.whole(m[1] ?? m[2]);
    if (id) edits.push({ start: c.pos + m.index, end: c.pos + m.index + m[0].length, id });
  }
  let after = raw;
  for (const e of [...edits].reverse()) after = after.slice(0, e.start - c.pos) + e.id + after.slice(e.end - c.pos);
  return { edits, clean: index.quoted(body(after, c.block)).length === 0 };
}

export interface QuotingComment { line: number; endLine: number; ids: string[]; edits: CommentEdit[]; clean: boolean }

/** The module's quoting comments: line span, the ids each one quotes, and the auto plan. */
export function quotingComments(sf: ts.SourceFile, index: OriginalsIndex): QuotingComment[] {
  const out: QuotingComment[] = [];
  for (const c of commentsOf(sf)) {
    const ids = index.quoted(c.text);
    if (ids.length) out.push({ line: c.line, endLine: c.endLine, ids, ...planComment(sf.text, c, index) });
  }
  return out;
}

/** The module text with every auto edit applied (quoted whole lines -> ids). */
export function applyCommentEdits(text: string, qs: readonly QuotingComment[]): string {
  const edits = qs.flatMap((q) => q.edits).sort((a, b) => b.start - a.start);
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.id + out.slice(e.end);
  return out;
}
