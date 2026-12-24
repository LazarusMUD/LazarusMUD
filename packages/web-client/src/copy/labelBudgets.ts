// Label budgets (owner s700; SYS-platform-beta/copy-concision-gate; hint budget from mmud/docs/writing-guide.md §2 rule 13
// since s856): which kind of label a client string is, and whether it fits that kind's budget. labelBudgets.test.ts runs it over web-client/src and automation/src.
import { readFileSync } from "node:fs";
import ts from "typescript";

export type LabelKind = "status-button" | "button" | "header" | "settings-label" | "hint" | "stop-line";

/** The budget table (the retired style guide §3.2's, hint row from writing-guide.md §2 rule 13). `sentences` and `chars` only where given. */
export const BUDGETS: Record<LabelKind, { words: number; sentences?: number; chars?: number; why: string }> = {
  "status-button": { words: 2, chars: 14, why: "Three buttons fit the 390 px running line" },
  button: { words: 3, why: "Scanned, not read" },
  header: { words: 3, why: "Names a group" },
  "settings-label": { words: 4, why: "Detail goes in its hint" },
  hint: { words: 11, sentences: 2, why: "The longest left after the s884 text pass (writing guide §2 rule 13)" },
  "stop-line": { words: 17, sentences: 2, why: "Read while playing; the longest left after the s884 text pass" },
};

/** Settings controls whose `label` is a settings label and whose `hint` is its hint. */
const SETTINGS_CONTROLS = new Set(["Num", "Check", "Switch", "ItemPicker", "MarkNumber", "NameList"]);
/** Elements and components whose text or `title` names a group. */
const HEADERS = new Set(["h1", "h2", "h3", "h4", "legend", "Section", "ModuleFrame"]);
/** The running line's buttons are an object table of `label`s (and `title` tooltips) in this file. */
const STATUS_LINE = /(^|\/)layout\/StatusLine\.tsx$/;

export const words = (s: string): number => s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
export const sentences = (s: string): string[] => s.split(/(?<=[.?!])\s+(?=[A-Z0-9"(])/).map((x) => x.trim()).filter(Boolean);

/** Why `text` is over its kind's budget, or null when it fits. */
export function overBudget(kind: LabelKind, text: string): string | null {
  const b = BUDGETS[kind];
  const out: string[] = [];
  if (words(text) > b.words) out.push(`${words(text)} words > ${b.words}`);
  if (b.sentences && sentences(text).length > b.sentences) out.push(`${sentences(text).length} sentences > ${b.sentences}`);
  if (b.chars && text.length > b.chars) out.push(`${text.length} chars > ${b.chars}`);
  return out.length ? out.join(", ") : null;
}

/** A string node's text; a template's `${...}` counts as one word. */
function textOf(n: ts.Node): string | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => `X${s.literal.text}`).join("");
  if (ts.isJsxExpression(n) && n.expression) return textOf(n.expression);
  return null;
}

const tagOf = (el: ts.JsxOpeningLikeElement): string => el.tagName.getText();

/** Every budgeted label in a file, by kind. Strings that are no label kind here (body text, aria-labels) are left out. */
export function labels(file: string, rel: string): { kind: LabelKind; line: number; text: string; continues?: true }[] {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: { kind: LabelKind; line: number; text: string; continues?: true }[] = [];
  const add = (kind: LabelKind, n: ts.Node, raw: string, continues = false) => {
    const text = raw.replace(/\s+/g, " ").trim();
    if (/[A-Za-z]/.test(text)) out.push({ kind, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, text, ...(continues ? { continues: true as const } : {}) });
  };
  const visit = (n: ts.Node) => {
    if (ts.isJsxAttribute(n) && n.initializer) {
      const text = textOf(n.initializer);
      const tag = tagOf(n.parent.parent as ts.JsxOpeningLikeElement);
      const name = n.name.getText();
      if (text !== null) {
        if (name === "hint") add("hint", n, text);
        else if (name === "title" && HEADERS.has(tag)) add("header", n, text);
        else if (name === "title") add("hint", n, text);
        else if (name === "label" && SETTINGS_CONTROLS.has(tag)) add("settings-label", n, text);
        else if (name === "label" && /Button$/.test(tag)) add("button", n, text);
      }
    } else if (ts.isJsxText(n) && ts.isJsxElement(n.parent)) {
      const tag = tagOf(n.parent.openingElement);
      // Text after an expression ("{name} for a Key") continues that expression's words, so it starts mid-title.
      const kids = n.parent.children;
      const continues = kids.indexOf(n) > 0 && !/^\s*\n/.test(n.text) && ts.isJsxExpression(kids[kids.indexOf(n) - 1]!);
      if (tag === "button" || /Button$/.test(tag)) add("button", n, n.text, continues);
      else if (HEADERS.has(tag)) add("header", n, n.text, continues);
    } else if (ts.isPropertyAssignment(n) && STATUS_LINE.test(rel)) {
      const text = textOf(n.initializer);
      const name = n.name.getText();
      if (text !== null && name === "label") add("status-button", n, text);
      else if (text !== null && name === "title") add("hint", n, text);
    } else if (ts.isCallExpression(n) && n.arguments.length > 0) {
      const callee = n.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.getText() : ts.isIdentifier(callee) ? callee.getText() : "";
      const text = name === "stop" ? textOf(n.arguments[0]!) : null;
      if (text !== null) add("stop-line", n, text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** writing-guide.md §2 rule 10: Title Case on controls and titles. Short joining words may stay lower case after the first word. */
const SMALL = new Set("a an and as at but by for from in into nor of on or per the to vs via with".split(" "));
/** The kinds that are controls or titles (a hint is a description: sentence case). */
export const TITLE_KINDS: ReadonlySet<LabelKind> = new Set(["status-button", "button", "header", "settings-label"]);
/**
 * The lower-case words that break Title Case in a label, or [] when it is Title Case. A parenthetical scope note, a word
 * that starts with no letter (a number, "%", an entity) and a capital "X" placeholder are set aside; a label that continues
 * another (a leading "…" chain, or JSX text after an expression) may start with a joining word.
 */
export function titleCaseMisses(text: string, continues = false): string[] {
  const chain = continues || /^\s*(…|\.\.\.)/.test(text);
  const ws = text.replace(/\([^)]*\)/g, " ").replace(/^\s*(…|\.\.\.)/, "").split(/\s+/).filter(Boolean);
  return ws.filter((w, i) => {
    const m = w.match(/^[^A-Za-z0-9&]*([A-Za-z])/);
    if (!m || /^[^A-Za-z]*[0-9]/.test(w)) return false;
    if (m[1] === m[1]!.toUpperCase()) return false;
    const bare = w.replace(/[^A-Za-z'’-]/g, "").toLowerCase();
    return !(SMALL.has(bare) && (i > 0 || chain));
  });
}
