/**
 * The client's own Help content (mmud/docs/ideas/new-player-help-assistant.md): FAQ answers and class stat advice. App text,
 * never the game's: it is shown tagged FAQ or App, apart from the game's help, which stays word for word (ADR-0021). It names
 * only what a player can already see (the manual, the game's help, the creation tables, the command list): no hidden numbers.
 * An entry shows only once the owner has approved it (`approved: true`).
 */

/** Where an answer's facts come from: a game help topic (its first keyword), a manual section id, or a client file for a button. */
export type HelpSource =
  | { kind: "game"; topic: string }
  | { kind: "manual"; id: string };

/** The FAQ's topic groups, in the order the Help page lists them. */
export type FaqGroup =
  | "Combat"
  | "Magic"
  | "Your character"
  | "Items and money"
  | "Getting around"
  | "Talking and parties"
  | "Death and danger"
  | "Stealth and thievery"
  | "The client and your account";

/** SYS-platform-beta/help-new-player-faq: one new-player question, answered once. */
export interface FaqEntry {
  /** Stable, lower-case, hyphenated. */
  id: string;
  /** The topic group the answer is filed under. */
  group: FaqGroup;
  /** The question as a new player would ask it. */
  q: string;
  /** The terminal way: what to type (vanilla command words only). Every command is a concrete example in `backticks`, in its full word. */
  terminal?: string;
  /** The app way: which button or panel, named by the style guide's glossary. */
  client?: string;
  /** Extra words that should find this entry (beyond the question's own). */
  words?: string[];
  /** Where to read more: shown as a link under the answer. */
  sources: HelpSource[];
  /** Owner-approved (only approved entries are shown). */
  approved: boolean;
  /** Shown only in the Lazarus interface (its own features, until the 1.5 ship gate: v15-manual-help-target-bar-sets). */
  only?: "lazarus";
  /** The app way in the Lazarus interface, where its buttons differ; used once approved, else `client` stays. */
  lazarus?: { client: string; approved: boolean };
}

/** SYS-platform-beta/help-class-stat-advice: a short stat suggestion for one class. Advice, not mechanics. */
export interface ClassAdvice {
  /** The class's id in the world (`classes.json`): what the advice is keyed on (client-class-gates-by-id). */
  classId: number;
  /** The class name as the game's class list prints it: the drafted (vanilla) word, the world's own once `adviceIn` names it. */
  className: string;
  /** Two or three short sentences: which stats matter most and why, in the words of the class's own help page. */
  advice: string;
  /** Optional race notes, only where the race help pages make it plain. */
  raceNotes?: string;
  sources: HelpSource[];
  approved: boolean;
}
