// SYS-platform-beta/copy-checks-whole-client (owner s759/s760; rules from mmud/docs/writing-guide.md since s856): the machine checks, one implementation for
// every place our words live (client and automation strings, the manual, the CHANGELOG, pick pages). copyChecks.test.ts
// gates the repo; scripts/copy-check.ts runs the same checks on any file (a pick page before the owner sees it).
// Game text stays vanilla (writing guide, "Game text is not ours"): it never reaches these checks because the client quotes it from the world's login set.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Read, not imported: scripts/inbox-apply.mjs loads this file under plain Node (type stripping), which refuses a JSON
// import without an attribute that this package's `module: ES2022` can't spell.
const json = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8"));
const banned = json("./copy-banned-phrases.json") as { phrases: unknown[]; allow: unknown[] };
const wordList = json("./copy-word-list.json") as { words: unknown[] };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** writing-guide.md §2 rule 2: sentences, split at . ? ! or : before a capital, digit, quote or bracket. */
export const sentences = (text: string): string[] =>
  text.replace(/\s+/g, " ").split(/(?<=[.?!:])\s+(?=[A-Z0-9"(])/).map((s) => s.trim()).filter(Boolean);
export const words = (s: string): number => s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;

/** A string is prose when it holds at least three lower-case words in a row (not a name list, a key, a class or code). */
export const isProse = (s: string): boolean => /\b[a-z]{2,} [a-z]{2,} [a-z]{2,}\b/.test(s) && !/[{}<>=;]|=>|\bhttps?:/.test(s);

/** writing-guide.md §2 rule 2: one cap for every sentence, a step or not (owner s856; it replaced 20 for a step, 25 else). */
// cap: source mmud/docs/writing-guide.md §2 rule 2 (owner s856) machine cap of 35 words for any sentence
export const MAX_SENTENCE = 35;
export function longSentences(text: string): string[] {
  return sentences(text).flatMap((s) => {
    const n = words(s);
    return n > MAX_SENTENCE ? [`(${n} > ${MAX_SENTENCE}) ${s}`] : [];
  });
}

/** client-style-guide.md §6 glossary names (`| **Name** |` rows; "A / B" rows give each), exempt from the word list (writing-guide.md §2 rule 5). "N" is any number. */
export function glossaryNames(guide = readFileSync(fileURLToPath(new URL("../../../../mmud/docs/client-style-guide.md", import.meta.url)), "utf8")): RegExp[] {
  const start = guide.indexOf("## 6. Glossary");
  const end = guide.indexOf("\n## 7.", start);
  const out: RegExp[] = [];
  for (const m of guide.slice(start, end).matchAll(/^\| \*\*([^*|]+)\*\*/gm)) {
    for (const name of m[1]!.split(" / ").map((n) => n.trim()).filter((n) => /\s/.test(n))) {
      out.push(new RegExp(`(?<![\\w])${escape(name).replace(/\bN\b/g, "[\\w%]+")}(?![\\w])`, "g"));
    }
  }
  return out;
}

type Word = { word: string; meaning: string; use: string; misuse: string; fine: string[]; why: string };
const WORDS = (wordList.words as Word[]).map((w) => ({ ...w, re: new RegExp(w.misuse, "gi"), fine: w.fine.map((f) => new RegExp(f, "gi")) }));

/** writing-guide.md §2 rule 5 (one name per thing): each use of a listed word in another meaning, as "word -> use (meaning)". */
export function wordMisuses(text: string, names: RegExp[]): string[] {
  const t = names.reduce((s, re) => s.replace(re, (m) => " ".repeat(m.length)), text);
  const out: string[] = [];
  for (const w of WORDS) {
    const u = w.fine.reduce((s, re) => s.replace(re, (m) => " ".repeat(m.length)), t);
    for (const m of u.matchAll(w.re)) out.push(`"${m[0]}" -> ${w.use} (${w.word} = ${w.meaning})`);
  }
  return out;
}

/** writing-guide.md §2 rules 3 and 4 (filler and coined phrases) and rule 11 (marks): banned phrases, after the list's allowed
 * texts are blanked, then the mark rules. Same list as bannedPhrases.test.ts. */
type Phrase = { phrase?: string; pattern?: string };
const PHRASES = (banned.phrases as Phrase[]).map((p) => ({
  name: p.phrase ?? p.pattern!,
  re: new RegExp(p.phrase ? `(?<![\\w'])${escape(p.phrase)}(?![\\w'])` : p.pattern!, "i"),
}));
const ALLOWED = (banned.allow as { text?: string }[]).flatMap((a) => (a.text ? [new RegExp(escape(a.text), "gi")] : []));
export function bannedHits(text: string): string[] {
  const t = ALLOWED.reduce((s, re) => s.replace(re, " "), text);
  return [...PHRASES.filter((p) => p.re.test(t)).map((p) => p.name), ...markMisuses(t)];
}

/** A list label at the start of a text: bold, or a Title Case phrase (small words lower case), then " — ". */
const LIST_LABEL = /^\s*(?:[-*•]\s+)?(?:\*\*[^*]+\*\*|[A-Z0-9][\w'’%/&.+-]*(?:\s+(?:[A-Z0-9][\w'’%/&.+-]*|a|an|and|as|at|by|for|from|in|into|of|on|or|per|the|to|vs|via|with))*)\s+—\s+(?=\S)/;
const EM_DASH = /[A-Za-z0-9,.] ?— ?[A-Za-z0-9]/;
export const EM_DASH_RULE = "em dash outside a list label (writing-guide §2 rule 11)";
export const AMPERSAND_RULE = "\"&\" outside a title (writing-guide §2 rule 11)";
/**
 * writing-guide.md §2 rule 11, where a test can tell: an em dash is allowed only between a list label and its description
 * ("**Glossary** — Definitions for ..."; a JSX text node that starts at the dash passes too, its label being markup), and
 * a lone dash for an empty value is no prose. "&" belongs to titles: it is a miss in prose (isProse: three lower-case
 * words in a row) after a leading "Title: " or "Title — " is set aside, never in a title, a label or a name
 * ("Death & Recovery", "Q&A"), and a title named in prose ("Under Health & Recovery, ...") is still a title.
 */
export function markMisuses(text: string): string[] {
  const out: string[] = [];
  if (EM_DASH.test(text.replace(LIST_LABEL, ""))) out.push(EM_DASH_RULE);
  const body = text.replace(/^[^:—]{1,40}(?::|\s—)\s/, "").replace(/\b[A-Z][\w'’]* & (?=[A-Z])/g, "Title ");
  if (/(^|\s)&(\s|$)/.test(body) && isProse(body)) out.push(AMPERSAND_RULE);
  return out;
}

/** Visible text of an HTML page (a pick page): scripts, styles and tags gone, one entry per block. */
export function htmlText(html: string): string[] {
  const decoded = html
    .replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?(p|div|li|h[1-6]|td|th|tr|section|article|br|button|label|figcaption|blockquote|pre)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;/g, "'")
    .replace(/&mdash;/g, "—").replace(/&rarr;/g, "->");
  return decoded.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => /[A-Za-z]/.test(l));
}
