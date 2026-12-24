/*
 * The `content-publish` operator row: core's contract with the game server's LivePublisher, the publish gate (ADR-0034;
 * editor-addon-move M3 part 3b-ii, main s767: "editor owns the feature, core provides the reads/gate"). The content
 * service's live publish (content/service.ts `publishGate.publish`) runs `content publish <d>[,<d>...] --author <name>` on
 * the game server's CLI; the CLI queues the row `<d>[,<d>...] <author>`; net/server/admin.ts reads it back. Nothing here
 * reads an add-on's storage: who may publish is asked before the gate is called.
 */

/** The most an author name carries to `content publish --author` and history (as a draft name). */
export const AUTHOR_NAME_MAX = 80;

/** A publisher's name as a publish records it: spaces collapsed, no control characters; null = not usable. */
export function authorName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const n = name.replace(/\s+/g, " ").trim();
  // eslint-disable-next-line no-control-regex
  return n && n.length <= AUTHOR_NAME_MAX && !/[\x00-\x1f\x7f]/.test(n) ? n : null;
}

/** `<d>` or a bundle `<d>,<d>,...` (editor-review-flow S3): ids in publish order, undefined = not this shape. */
export function draftList(word: string): number[] | undefined {
  if (!/^\d{1,9}(?:,\d{1,9})*$/.test(word)) return undefined;
  return word.split(",").map(Number);
}

/**
 * The gate's own words after `content publish`: `<d>[,<d>...] --author <name...>`; undefined = not this shape (a publish
 * with no `--author` is an add-on's verb, not the gate's). A bad name throws.
 */
export function gatePublishArgs(words: readonly string[]): { draftIds: number[]; author: string } | undefined {
  const [d, flag, ...name] = words;
  const draftIds = d ? draftList(d) : undefined;
  if (!draftIds || flag !== "--author") return undefined;
  const author = authorName(name.join(" "));
  if (!author) throw new Error("--author needs a name (1-80 characters, no control characters).");
  return { draftIds, author };
}

/** The engine row's arg: `<d>[,<d>...] <author>`; a bare `<d>` is a row an older CLI queued (the console then). */
export const publishRowArg = (draftIds: readonly number[], author: string): string => `${draftIds.join(",")} ${author}`;

export function parsePublishRow(arg: string): { draftIds: number[]; author: string } | undefined {
  const m = /^(\S+)(?: (.+))?$/.exec(arg);
  const draftIds = m ? draftList(m[1]!) : undefined;
  if (!m || !draftIds) return undefined;
  const author = m[2] === undefined ? "console" : authorName(m[2]);
  return author ? { draftIds, author } : undefined;
}
