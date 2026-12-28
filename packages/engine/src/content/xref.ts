import { SCHEMAS, extractRefs, refSpecAt, type ContentKind, type RefRow } from "@lazarus/game-model";
import { scriptRefs } from "./scriptRefs.js";
import type { TextBlock } from "../types/templates.js";

/*
 * The cross-reference checker (ADR-0033 rule 4, ADR-0034 rule 4; SYS-platform-beta/editor-p1-xref-checker): the one
 * validator every route's draft passes before publish. Pure over its inputs, so the editor, MCP, API and the publish
 * worker all run the same checks.
 *
 * Baseline rule (s562): vanilla already has dangling references (content-editor.md §8 census). A world's own problems at
 * its base revision are its baseline: still reported, as warnings. A draft fails only on problems it ADDS (`compareToBase`),
 * so an author is never blocked by content they did not touch, and no new dangling id reaches the running world.
 */

export type IssueCode =
  /** A reference whose target record does not exist. */
  | "dangling-ref"
  /** A key exit whose key slot names an item that is not a key (use_no_target). */
  | "key-exit-not-key"
  | "item-exit-key"
  /** A Hidden exit that starts shut, can't be found by a search, and that no lever or script opens. */
  | "hidden-exit-shut"
  /** A Protected room that makes monsters: every attack there is refused. */
  | "protected-spawn"
  /** A room with a shop whose Room Type isn't Shop: every shop command but APPRAISE is refused there. */
  | "shop-shut"
  /** An exit to another map that is not a Map Change exit, or a Map Change whose setting 1 names another map than it leads to. */
  | "exit-crosses-maps"
  /** A script token the interpreter skips, or an op with no effect (ADR-0036). */
  | "script-op"
  /** A script block the engine will not run (`blockIsLive`: an op the port can't run). */
  | "script-not-run"
  /** A delete that live state still points at, with no replacement in the draft. */
  | "delete-in-use"
  /** A delete's replacement that is not a record of the same kind. */
  | "bad-replacement"
  /** The engine would refuse to load the world (a world.json anchor on a missing room). */
  | "world-load"
  /** A value outside its field's advisory span (game-model ADVISORY_RANGES): the DLL would load it; a warning only. */
  | "advisory-range";

export interface Issue {
  severity: "error" | "warning";
  code: IssueCode;
  kind: ContentKind;
  id: string;
  field?: string;
  refKind?: ContentKind;
  refId?: string;
  message: string;
}

/** Identity of an issue across revisions (severity and wording excluded). */
export const issueKey = (i: Issue): string => [i.code, i.kind, i.id, i.field ?? "", i.refKind ?? "", i.refId ?? ""].join("\t");

/** A reference edge whose target is missing (the store's `danglingRefs` query yields these). */
export interface DanglingEdge {
  kind: ContentKind;
  id: string;
  field: string;
  refKind: ContentKind;
  refId: string;
}

/**
 * A dangling ref is an error, except where the engine only compares the value (`RefSpec.compareOnly`: a missing class in an
 * item's class list just matches no one) or looks it up and skips it when absent (`RefSpec.nullChecked`: an exit's message),
 * which is a warning. The message says what the engine then does (`RefSpec.missing`).
 * A `RefSpec.fixedTable` id is never a dangle: it exists in the engine's own table, and its record only names it.
 */
export function danglingIssues(edges: readonly DanglingEdge[]): Issue[] {
  return edges.flatMap((e): Issue[] => {
    const spec = refSpecAt(e.kind, e.field, e.refKind);
    if (spec?.fixedTable) return []; // the id exists in the engine's own table; the record only names it
    return [{
      severity: spec?.compareOnly || spec?.nullChecked ? "warning" : "error",
      code: "dangling-ref",
      ...e,
      message:
        `${e.kind} ${e.id} ${e.field} points at ${e.refKind} ${e.refId}, which does not exist` +
        (spec?.missing ? `; the engine: ${spec.missing}` : ""),
    }];
  });
}

/** Issues left out when the base already had them: the original world has 1,459 rooms with an unused shop number, and they'd bury the rest. */
const NEW_ONLY: ReadonlySet<IssueCode> = new Set<IssueCode>(["shop-shut"]);

/**
 * Splits a draft's issues against its base revision's: an issue the base already had is a warning (baseline); a new one
 * keeps its severity (a baseline `NEW_ONLY` issue is dropped). `fixed` lists baseline issues the draft resolved.
 */
export function compareToBase(base: readonly Issue[], draft: readonly Issue[]): { issues: Issue[]; fixed: Issue[]; blocked: boolean } {
  const baseKeys = new Set(base.map(issueKey));
  const draftKeys = new Set(draft.map(issueKey));
  const issues = draft.filter((i) => !NEW_ONLY.has(i.code) || !baseKeys.has(issueKey(i)))
    .map((i) => (baseKeys.has(issueKey(i)) ? { ...i, severity: "warning" as const } : i));
  return {
    issues,
    fixed: base.filter((i) => !draftKeys.has(issueKey(i))),
    blocked: issues.some((i) => i.severity === "error"),
  };
}

/**
 * What live state still points at a record (ADR-0034 rule 4): players holding an item, monsters alive of a template,
 * players standing in a room, a script running in a block. Empty = unused. The world implements it; the checker only asks.
 */
export interface LiveUse {
  uses(kind: ContentKind, id: string): string[];
}

/** A record a draft deletes, and what replaces it in live state (an id of the same kind; for monsters "despawn"). */
export interface DraftDelete {
  kind: ContentKind;
  id: string;
  replacement?: string;
}

/**
 * Deletes checked against live state: one still in use needs a replacement, and the replacement must be a record of the
 * same kind that the draft keeps (`exists`), or "despawn" for a monster.
 */
export function checkDeletes(
  deletes: readonly DraftDelete[],
  live: LiveUse,
  exists: (kind: ContentKind, id: string) => boolean,
): Issue[] {
  const out: Issue[] = [];
  for (const d of deletes) {
    if (d.replacement !== undefined) {
      const despawn = d.kind === "monsters" && d.replacement === "despawn";
      if (!despawn && (d.replacement === d.id || !exists(d.kind, d.replacement))) {
        out.push({
          severity: "error",
          code: "bad-replacement",
          kind: d.kind,
          id: d.id,
          refKind: d.kind,
          refId: d.replacement,
          message: `${d.kind} ${d.id} is replaced by ${d.replacement}, which is not a ${d.kind} record the draft keeps`,
        });
      }
      continue;
    }
    const uses = live.uses(d.kind, d.id);
    if (uses.length) {
      const shown = uses.slice(0, 3).join("; ") + (uses.length > 3 ? `; and ${uses.length - 3} more` : "");
      out.push({
        severity: "error",
        code: "delete-in-use",
        kind: d.kind,
        id: d.id,
        message: `${d.kind} ${d.id} is still in use (${shown}): say what replaces it`,
      });
    }
  }
  return out;
}

/**
 * The references one record makes, as the store indexes them (store.ts `writeRow`: the schema's refs, then a text block's
 * script refs as field `script.<op>`, each op/target once). A read-side copy for records that are not in the index (a
 * draft's); `xref.test.ts` holds it equal to `store.refsFrom` over the example world, so the two cannot drift apart.
 */
export function recordRefs(kind: ContentKind, raw: Record<string, unknown>): Omit<RefRow, "kind" | "id">[] {
  const out = extractRefs(SCHEMAS[kind], raw);
  if (kind === "textblocks") {
    const seen = new Set<string>();
    for (const r of scriptRefs(raw as unknown as TextBlock).refs) {
      const k = `${r.op}\t${r.refKind}\t${r.refId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ field: `script.${r.op}`, refKind: r.refKind, refId: r.refId });
    }
  }
  return out;
}

/** A used-by edge; `fromDraft` = the referrer as the chosen draft has it (added or edited there). */
export interface UsedByRow extends RefRow {
  fromDraft?: true;
}

/**
 * What points at `kind`/`id` once a draft's changes are laid over the published index (SYS-platform-beta/editor-usedby-draft).
 * A referrer the draft changes (edits or deletes) loses its published edges; its draft version (if any) adds its own.
 * Read-only: `published` is `store.whereUsed(kind, id)`, `changes` the draft's (drafts.ts `draftChanges`).
 */
export function usedByInDraft(
  published: readonly RefRow[],
  changes: readonly { kind: ContentKind; id: string; after: Record<string, unknown> | null }[],
  kind: ContentKind,
  id: string,
): UsedByRow[] {
  const changed = new Set(changes.map((c) => `${c.kind}\t${c.id}`));
  const out: UsedByRow[] = published.filter((r) => !changed.has(`${r.kind}\t${r.id}`));
  for (const c of changes) {
    if (!c.after || !SCHEMAS[c.kind]) continue; // a world's words and tables (the Names page) have no schema and point at nothing
    for (const r of recordRefs(c.kind, c.after)) {
      if (r.refKind === kind && r.refId === id) out.push({ kind: c.kind, id: c.id, ...r, fromDraft: true });
    }
  }
  const key = (r: RefRow) => `${r.kind}\t${r.id}\t${r.field}`;
  return out.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}
