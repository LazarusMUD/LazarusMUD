import { CONTENT_KINDS, type ContentKind } from "@lazarus/game-model";
import { ORIGINALS_KINDS } from "@lazarus/addon-api";
import type { Compare, CompareDifference, CompareKindCount, CompareSide, Comparison as ApiComparison, TakenRecord, WorldHandle } from "@lazarus/addon-api";

/*
 * Compare (editor-packs-compare S1; ideas/editor-experience.md §14). A side is a world's published records, or a world with
 * one of its open drafts applied (read inside a transaction that is always rolled back). Two sides compare record by record:
 * added (only in `from`), removed (only in `into`), changed (the top-level fields that differ). Read-only: nothing written,
 * nothing logged. Host tooling (ADR-0021): never loaded by the game boot or the tick.
 *
 * A side also carries the world's words and tables (SYS-platform-beta/world-text-compare) under `ORIGINALS_KINDS`, as a change
 * set stages them: `words` id = text id, record `{line}`; `tables` id = table name, record `{data}`. They are changed, never
 * deleted, so one only `into` has is left out (taking it would delete it); one only `from` has is added (a take stages it).
 * A word's name is its line, cut short, so the list reads as the words themselves.
 */

/** One side as read (addon-api 1.19.0 `CompareSide`): kind -> id -> the record's stored JSON text. */
export type Side = CompareSide<ContentKind>;
/** The kinds a comparison lists: content kinds, then words and tables (typed as K, as a change set stages them). */
const KINDS = [...CONTENT_KINDS, ...ORIGINALS_KINDS] as readonly ContentKind[];
const isOriginals = (k: string): boolean => (ORIGINALS_KINDS as readonly string[]).includes(k);
export type Difference = CompareDifference<ContentKind>;
export type KindCount = CompareKindCount<ContentKind>;
export type Comparison = ApiComparison<ContentKind>;

/** Reads a side: the store's published records, or (draftId) the world as that open draft would make it. */
export function readSide(h: WorldHandle<ContentKind>, label: string, draftId?: number): Side {
  const read = (): Side["records"] => {
    const out = new Map<ContentKind, Map<string, string>>();
    // By kind, then the kind's own order (a stable sort of the stored order: one kind's records are in its order).
    const rows = h.records.stored().sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
    for (const r of rows) {
      let m = out.get(r.kind as ContentKind);
      if (!m) out.set(r.kind as ContentKind, (m = new Map()));
      m.set(r.id, r.data);
    }
    // The world's words and tables, read as the change set (inside withApplied) or the store has them.
    const o = h.reads.originals();
    const words = new Map<string, string>();
    for (const w of o.words) if (w.line !== null) words.set(w.id, JSON.stringify({ line: w.line }));
    const tables = new Map<string, string>();
    for (const t of o.tables) if (t.data !== null) tables.set(t.name, JSON.stringify({ data: t.data }));
    if (words.size) out.set("words" as ContentKind, words);
    if (tables.size) out.set("tables" as ContentKind, tables);
    return out;
  };
  const world = { world: h.records.name(), revision: h.records.revision(), hash: h.records.hash() };
  if (draftId === undefined) return { label, records: read(), world };
  const d = h.changeSets.get(draftId);
  if (!d) throw new Error(`There is no draft ${draftId}.`);
  if (d.state !== "open") throw new Error(`The draft “${d.name}” is already ${d.state}. Only an open draft can be compared.`);
  return { label, records: h.changeSets.withApplied(draftId, read), world };
}

const parse = (t: string): Record<string, unknown> => JSON.parse(t) as Record<string, unknown>;
/** A word's name in the list: its line on one row, cut to this many characters. */
const WORD_NAME_MAX = 60; // cap: screen one list row
const nameOf = (t: string | undefined, kind?: string): string | null => {
  if (t === undefined) return null;
  const r = parse(t);
  if (kind === "words" && typeof r.line === "string") {
    const one = r.line.replace(/\s+/g, " ").trim();
    return one.length > WORD_NAME_MAX ? `${one.slice(0, WORD_NAME_MAX - 1)}…` : one || null;
  }
  return typeof r.name === "string" ? r.name : null;
};

/** The top-level fields whose values differ (a field only one side has counts), in `from`'s order then `into`'s. */
export function changedFields(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/** Ids in a stable order: numeric ids by number, then the rest as text. */
const byId = (x: string, y: string): number => {
  const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
  if (nx && ny) return Number(x) - Number(y);
  if (nx !== ny) return nx ? -1 : 1;
  return x < y ? -1 : x > y ? 1 : 0;
};

/** Compares `from` with `into`, by kind in CONTENT_KINDS order (then words, tables) then id. `kinds` narrows it. */
export function compareSides(from: Side, into: Side, o: { kinds?: readonly ContentKind[] } = {}): Comparison {
  const kinds: KindCount[] = [];
  const differences: Difference[] = [];
  for (const kind of KINDS) {
    if (o.kinds && !o.kinds.includes(kind)) continue;
    const a = from.records.get(kind) ?? new Map<string, string>();
    const b = into.records.get(kind) ?? new Map<string, string>();
    if (!a.size && !b.size) continue;
    const count: KindCount = { kind, added: 0, removed: 0, changed: 0, same: 0 };
    for (const id of [...new Set([...a.keys(), ...b.keys()])].sort(byId)) {
      const ta = a.get(id), tb = b.get(id);
      if (ta === tb) { count.same++; continue; }
      if (tb === undefined) { count.added++; differences.push({ kind, id, name: nameOf(ta, kind), is: "added" }); continue; }
      if (ta === undefined) {
        if (isOriginals(kind)) continue; // words and tables are never deleted: nothing to take, so not counted
        count.removed++; differences.push({ kind, id, name: nameOf(tb), is: "removed" }); continue;
      }
      const fields = changedFields(parse(ta), parse(tb));
      if (!fields.length) { count.same++; continue; } // the same record written with its keys in another order
      count.changed++;
      differences.push({ kind, id, name: nameOf(ta, kind) ?? nameOf(tb, kind), is: "changed", fields });
    }
    kinds.push(count);
  }
  return { from: from.label, into: into.label, kinds, differences };
}

/**
 * The records to take from `from` for these picks (records.take's input): each as `from` has it, null where `from` has none
 * (a removed record: take its delete). A pick that is not a record of either side is refused by name.
 */
export function takeFrom(from: Side, picks: readonly { kind: ContentKind; id: string }[], into?: Side): TakenRecord<ContentKind>[] {
  return picks.map(({ kind, id }) => {
    const t = from.records.get(kind)?.get(id);
    if (t === undefined && into && into.records.get(kind)?.get(id) === undefined) throw new Error(`Neither side has ${kind} ${id}.`);
    return { kind, id, record: t === undefined ? null : parse(t) };
  });
}

/** addon-api 1.19.0 `AddonContent.compare`: core's compare as a read every add-on gets (the editor's compare and take). */
export const compareReads: Compare<ContentKind> = { side: readSide, compare: compareSides, take: takeFrom };
