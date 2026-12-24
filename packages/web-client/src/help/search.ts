import { helpPlain } from "../pages/helpText.js";
import { MANUAL_SECTIONS } from "../manual/index.js";
import type { ManualBlock } from "../manual/types.js";
import { CLIENT_WORDS } from "../components/ClientWords.js";
import { expandQuery } from "./everyday.js";
import { FAQ } from "./faq.js";
import { CLASS_ADVICE } from "./classAdvice.js";
import type { WorldClass } from "@lazarus/automation/nav/classId";
import { magicName, magicRenamed, statName } from "@lazarus/automation/nav/kindNames";
import { STAT_KEYS } from "@lazarus/automation/nav/stats";
import type { WorldKindNames } from "@lazarus/protocol/messages";
import { plural } from "@lazarus/automation/nav/route";
import type { ClassAdvice, FaqEntry } from "./types.js";
import { plainCommands } from "./commandText.js";

/**
 * SYS-platform-beta/client-help-unified (owner pick s649: option A, one list tagged by source): the Help search over the game's
 * help topics (the server's `helpindex`, word for word), the client manual, and the owner-approved FAQ and class advice. One
 * scorer ranks them together, best match first; ties keep the game's file order, then the manual's, then the FAQ's.
 */

/** One game help topic as the server lists it (engine net/protocol.ts `HelpIndexRow`). */
export interface GameTopic {
  query: string;
  keywords: string;
  text: string;
}

export type HelpHit =
  | { tag: "game"; title: string; snippet: string; topic: string }
  | { tag: "app"; title: string; snippet: string; section: string }
  | { tag: "faq"; title: string; snippet: string; faq: FaqEntry | ClassAdvice };

export interface HelpDoc {
  hit: HelpHit;
  /** Words a title match counts for (the title, and for a game topic its keywords). */
  head: string[];
  /** The body as plain lines. */
  lines: string[];
}

const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean);

function manualText(b: ManualBlock): string[] {
  switch (b.kind) {
    case "p":
    case "h":
    case "see":
      return [b.text];
    case "list":
      return [...b.items];
    case "devices":
      return [b.phone, b.desktop];
    case "words":
      return CLIENT_WORDS.map((w) => `${w.word}: ${plainCommands(w.text)}`);
  }
}

/** The approved FAQ and class advice (help-new-player-faq, help-class-stat-advice): nothing shows before the owner approves it. */
export function approvedFaq(lazarus = false, classes?: readonly WorldClass[], kindNames?: WorldKindNames): { faq: FaqEntry[]; advice: ClassAdvice[] } {
  return { faq: FAQ.filter((f) => f.approved && (!f.only || lazarus)).map((f) => faqFor(f, lazarus)), advice: adviceIn(CLASS_ADVICE.filter((a) => a.approved), classes, kindNames) };
}

/**
 * The advice as this world has its classes (SYS-platform-beta/client-class-gates-by-id): each entry by its class id, named in the
 * world's word; an entry whose class the world doesn't have is left out. Without the world's list (an older server, signed out)
 * the drafted names stand.
 */
export function adviceIn(advice: readonly ClassAdvice[], classes?: readonly WorldClass[], kindNames?: WorldKindNames): ClassAdvice[] {
  const worded = kindNames ? advice.map((a) => withWorldWords(a, kindNames)) : [...advice];
  if (!classes) return worded;
  const byId = new Map(classes.map((c) => [c.id, c.name]));
  return worded.flatMap((a) => {
    const name = byId.get(a.classId);
    return name ? [name === a.className ? a : { ...a, className: name }] : [];
  });
}

/** The magic kinds the advice names as "<kind> spells" / "<kind> magic" (Mage, Priest, Druid, Bard). */
const ADVICE_MAGIC_KINDS = [1, 2, 3, 4] as const;

/**
 * SYS-platform-beta/world-kind-names-client: the advice in the world's words. The drafted text names stats by vanilla's words
 * (each capitalised stat word in it is the stat) and magic kinds only as "Mage spells", "Priest magic": a world that renames
 * one has its word there. Class names ("a Mage with low Intellect") are not magic kinds and stay for `adviceIn`'s class names.
 */
export function adviceWords(text: string, k: WorldKindNames): string {
  // One pass over every renamed word, so a world that swaps two words never renames one twice.
  const to = new Map<string, string>();
  for (const key of STAT_KEYS) if (statName(k, key) !== statName(undefined, key)) to.set(statName(undefined, key), statName(k, key));
  for (const v of ADVICE_MAGIC_KINDS) {
    if (!magicRenamed(k, v)) continue;
    for (const what of ["spells", "magic"]) to.set(`${magicName(undefined, v)} ${what}`, `${magicName(k, v)} ${what}`);
  }
  if (to.size === 0) return text;
  const words = [...to.keys()].sort((x, y) => y.length - x.length); // "Mage spells" before any shorter word it holds
  return text.replace(new RegExp(`\\b(?:${words.join("|")})\\b`, "g"), (m) => to.get(m)!);
}

const withWorldWords = (a: ClassAdvice, k: WorldKindNames): ClassAdvice => {
  const advice = adviceWords(a.advice, k);
  const raceNotes = a.raceNotes === undefined ? undefined : adviceWords(a.raceNotes, k);
  return advice === a.advice && raceNotes === a.raceNotes ? a : { ...a, advice, ...(raceNotes !== undefined ? { raceNotes } : {}) };
};

/** An entry as the interface shows it: Lazarus's own app way once approved (v15-manual-help-target-bar-sets). */
export function faqFor(f: FaqEntry, lazarus: boolean): FaqEntry {
  return lazarus && f.lazarus?.approved ? { ...f, client: f.lazarus.client } : f;
}

/**
 * The class advice for a class topic the player has open, when approved: matched by the class name or the class's own help
 * topic (its first game source). The stat topics it also cites (Strength, Health) never show it.
 */
export function adviceForTopic(topic: string, classes?: readonly WorldClass[], kindNames?: WorldKindNames): ClassAdvice | undefined {
  const t = topic.trim().toLowerCase();
  if (!t) return undefined;
  return approvedFaq(false, classes, kindNames).advice.find((a) => {
    const own = a.sources.find((s) => s.kind === "game");
    return a.className.toLowerCase() === t || plural(a.className).toLowerCase() === t || (own?.kind === "game" && own.topic.toLowerCase() === t);
  });
}

export const adviceQuestion = (a: ClassAdvice): string => `What stats should a ${a.className} raise?`;

/** Builds the searchable documents. Game topics come first so ties keep the game's own order. */
export function helpDocs(game: readonly GameTopic[], content: { faq: readonly FaqEntry[]; advice: readonly ClassAdvice[] } = approvedFaq(), lazarus = false): HelpDoc[] {
  const docs: HelpDoc[] = [];
  for (const t of game) {
    const lines = helpPlain(t.text).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => /[a-z]{3}/i.test(l));
    docs.push({ hit: { tag: "game", title: t.query, snippet: "", topic: t.query }, head: wordsOf(t.keywords), lines });
  }
  for (const s of MANUAL_SECTIONS) {
    const lines = s.blocks({ server: null, lazarus }).flatMap(manualText).map(plainCommands);
    docs.push({ hit: { tag: "app", title: s.title, snippet: s.summary, section: s.id }, head: wordsOf(s.title), lines: [s.summary, ...lines] });
  }
  const { faq, advice } = content;
  for (const f of faq) {
    const answer = plainCommands([f.terminal, f.client].filter(Boolean).join(" "));
    docs.push({ hit: { tag: "faq", title: f.q, snippet: answer, faq: f }, head: wordsOf(`${f.q} ${(f.words ?? []).join(" ")}`), lines: [answer] });
  }
  for (const a of advice) {
    const q = adviceQuestion(a);
    const text = plainCommands(a.advice);
    docs.push({ hit: { tag: "faq", title: q, snippet: text, faq: a }, head: wordsOf(`${q} stats`), lines: [text, plainCommands(a.raceNotes ?? "")] });
  }
  return docs;
}

/** A word of the text starts with the term (a search for "attack" finds "attacking"). */
const startsAt = (text: string, term: string): number => {
  const re = new RegExp(`(^|[^a-z0-9])${term.replace(/[^a-z0-9]/g, "")}`, "i");
  const m = re.exec(text);
  return m ? m.index + m[1]!.length : -1;
};

function scoreTerm(d: HelpDoc, term: string): { score: number; line?: string } {
  let score = 0;
  if (d.head.includes(term)) score += 40;
  else if (d.head.some((w) => w.startsWith(term))) score += 25;
  let line: string | undefined;
  let hits = 0;
  for (const l of d.lines) {
    if (startsAt(l, term) >= 0) {
      hits++;
      line ??= l;
    }
  }
  score += Math.min(hits, 3);
  return line !== undefined ? { score, line } : { score };
}

/** A matched line cut to about 110 characters around the match, with ellipses where it was cut (the words are left as they are). */
export function snippetOf(line: string, term: string): string {
  const at = Math.max(0, startsAt(line, term));
  if (line.length <= 110) return line;
  const from = Math.max(0, at - 40);
  const to = Math.min(line.length, from + 110);
  return `${from > 0 ? "…" : ""}${line.slice(from, to).trim()}${to < line.length ? "…" : ""}`;
}

/** Question words that say nothing about the topic ("how do I ..."): dropped unless the query is only these. */
const STOP = new Set([
  "a", "an", "and", "are", "am", "at", "be", "can", "do", "does", "for", "from", "get", "go", "how", "i", "if", "in", "is", "it", "me", "my", "of", "on", "or", "should", "so", "some", "the", "there", "this", "that", "to", "what", "when", "where", "which", "who", "why", "will", "with", "you", "your",
]);

/** A light stem, so "coins" finds "coin" and "fighting" finds "fight" (a word of the text must start with it). */
const stem = (w: string): string => (w.length > 5 && w.endsWith("ing") ? w.slice(0, -3) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/**
 * The ranked hits for a query (at most `limit`). Each word counts by how rare it is across the documents (a word in every
 * manual chapter says little), a title or keyword match counts most, and a whole-title match comes first. The everyday words
 * (everyday.ts) count for half the player's own.
 */
export function searchHelp(docs: readonly HelpDoc[], query: string, limit = 12): HelpHit[] {
  const { own: typed, extra: added } = expandQuery(query);
  const meaningful = typed.filter((w) => !STOP.has(w));
  const own = [...new Set((meaningful.length > 0 ? meaningful : typed).map(stem))];
  if (own.length === 0) return [];
  const extra = [...new Set(added.map(stem))].filter((t) => !own.includes(t));
  const whole = query.trim().toLowerCase();
  const terms = [...own.map((t) => ({ t, w: 1 })), ...extra.map((t) => ({ t, w: 0.5 }))];
  const results = terms.map(({ t }) => docs.map((d) => scoreTerm(d, t)));
  const idf = results.map((rs) => {
    const df = rs.filter((r) => r.score > 0).length;
    return df === 0 ? 0 : Math.log(1 + docs.length / df);
  });
  const scored: { hit: HelpHit; score: number; order: number }[] = [];
  docs.forEach((d, order) => {
    let score = 0;
    let covered = 0;
    let line: string | undefined;
    let lineTerm = own[0]!;
    terms.forEach(({ t, w }, k) => {
      const r = results[k]![order]!;
      if (r.score <= 0) return;
      covered += w;
      score += r.score * idf[k]! * w;
      if (r.line && line === undefined) {
        line = r.line;
        lineTerm = t;
      }
    });
    if (score <= 0) return;
    if (d.hit.title.toLowerCase() === whole) score += 1000;
    score *= (1 + covered) / (1 + own.length);
    const hit = d.hit.tag === "game" ? { ...d.hit, snippet: line ? snippetOf(line, lineTerm) : "" } : d.hit;
    scored.push({ hit, score, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map((s) => s.hit);
}
