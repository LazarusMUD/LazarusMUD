import type { ServerOptions } from "@lazarus/automation/model/serverOptions";

/**
 * SYS-platform-beta/client-manual (mmud/docs/ideas/client-manual.md): the client's own manual, one page per section. The
 * game's HELP text stays vanilla and apart (ADR-0021); this is the app's. Rules: every statement traced to the code that does
 * it (a comment beside the text), plain language (one idea per sentence, no internal names), phone and desktop both where they
 * differ, server-dependent facts from the live options (never hard-coded), restyle never reveal.
 */
export type ManualBlock =
  /** A paragraph. */
  | { kind: "p"; text: string }
  /** A subheading inside the section. */
  | { kind: "h"; text: string }
  /** A bulleted list. `tags` puts a short word beside an item, keyed by the item's text (Changes in This Version: Fixed). */
  | { kind: "list"; items: string[]; tags?: Record<string, string> }
  /** One fact that differs by device: both are shown, labelled. */
  | { kind: "devices"; phone: string; desktop: string }
  /** A link to another section, by id. */
  | { kind: "see"; id: string; text: string }
  /** The glossary (`CLIENT_WORDS`). */
  | { kind: "words" };

export interface ManualContext {
  /** The server's options; null where the page cannot know them (before a character is in play). Text then says what to look for. */
  server: ServerOptions | null;
  /**
   * The Lazarus interface is showing (`useInterface() === "lazarus"`). Its own features (Action Bars, the Party view's own buttons, Help Target)
   * are described only then, until the 1.5 ship gate (SYS-platform-beta/v15-manual-help-target-bar-sets). Absent: Original.
   */
  lazarus?: boolean;
}

export interface ManualSection {
  /** The URL value (`?manual=<id>`): short, lower case, stable (Settings hints and tour steps link to it). */
  id: string;
  title: string;
  /** One sentence for the contents list. */
  summary: string;
  blocks: (ctx: ManualContext) => ManualBlock[];
}
