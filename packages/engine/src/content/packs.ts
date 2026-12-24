import type { PackRefusal } from "@lazarus/addon-api";
import { isOriginalsKind, type OriginalsKind } from "../originals/originalsEdits.js";
import { FACT_TABLE_NAMES } from "../originals/factTables.js";
import { CONTENT_KINDS, SCHEMAS, type ContentKind } from "@lazarus/game-model";
import { draftChanges, getDraft } from "./drafts.js";
import type { ContentStore, DraftKind } from "./store.js";

/*
 * Content packs (editor-packs-compare S1; ADR-0033 rule 6: packs are JSON exports; ideas/editor-experience.md §14). A pack is
 * some records of one world, and the deletes of a draft, as one JSON file: it travels to another world and comes in there as
 * a new draft (draft.create + records.take, one transaction), so nothing reaches a world except through a draft, reviewed
 * and published like any other. Host tooling (ADR-0021).
 *
 * Core's (ADR-0042 rule 3, `@lazarus/addon-api` Packs: a world add-on and a backup need packs without the editor): making,
 * reading and checking a pack. Bringing one in is the add-on's: it stages the records in a change set of its own (the
 * editor: draft.create + records.take, content/ops/packs.ts).
 *
 * A world's words and tables travel too (world-own-text-tables piece 4): `records.words` lists `{id, line}` and
 * `records.tables` lists `{name, data}`, and they come in as `{kind, id, record: {line} | {data}}` like any record, so the
 * stage checks each line against the engine's census. They are never deleted (a world has every line), so a pack's
 * deletes name content kinds only. A server older than this reads such a pack as a kind it does not know and refuses it.
 *
 * A record whose fields do not name it (a help topic or an ability name is known by its number, the world's settings are one
 * record) or that is not in a list of records (config) travels in `records.placed` as `{kind, id, record}`
 * (editor-local-app, addon-api 2.19.0). A pack that lists help topics plainly never said which ones they are, so it is refused;
 * a server older than this does not know `placed` and refuses the pack whole, so neither puts a change on another record.
 */

export const PACK_FORMAT = "lazarus-pack";
export const PACK_VERSION = 1;
/** The most records one pack carries (the API's PACK_MAX; the editor's records.take takes as many, TAKE_MAX). */
export const PACK_MAX = 5000;

/** One record a pack brings (`@lazarus/addon-api` PackRecord): null = delete it. */
export interface PackRecord {
  kind: DraftKind;
  id: string;
  record: Record<string, unknown> | null;
}

export interface Pack {
  format: typeof PACK_FORMAT;
  version: typeof PACK_VERSION;
  name: string;
  /** When it was made (ISO). */
  made: string;
  /** The world it was made from, as that world stood. */
  from: { world: string | null; revision: number; hash: string | null };
  records: Partial<Record<DraftKind | "placed", Record<string, unknown>[]>>;
  deletes: { kind: ContentKind; id: string }[];
}

/** A pack refused (`@lazarus/addon-api` PackRefusal): `missing` = no such draft or record, else `invalid`. */
export class PackRefused extends Error implements PackRefusal {
  readonly refused = "pack" as const;
  constructor(
    message: string,
    readonly refusal: PackRefusal["refusal"] = "invalid",
  ) {
    super(message);
  }
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const NAME_MAX = 80;

/** What a pack carries: a draft's changes, or published records (picked ones, or whole kinds). */
export type PackSource = { draftId: number } | { records: { kind: DraftKind; id: string }[] } | { kinds: ContentKind[] };

/** A kind whose records travel in `records.placed`, their id beside them. */
const isPlaced = (kind: ContentKind): boolean => SCHEMAS[kind].shape !== "list" || !SCHEMAS[kind].idFields;

/** Lists one record in a pack so that its id can be read back from it. */
function addEntry(records: Pack["records"], kind: DraftKind, id: string, r: Record<string, unknown>): void {
  if (isOriginalsKind(kind)) (records[kind] ??= []).push(kind === "words" ? { id, line: r.line } : { name: id, data: r.data });
  else if (isPlaced(kind)) (records.placed ??= []).push({ kind, id, record: r });
  else (records[kind] ??= []).push(r);
}

export function exportPack(store: ContentStore, source: PackSource, o: { name: string; now: Date }): Pack {
  const name = o.name.replace(/\s+/g, " ").trim();
  if (!name || name.length > NAME_MAX) throw new PackRefused(`A pack needs a name of 1 to ${NAME_MAX} characters.`);
  const records: Pack["records"] = {};
  const deletes: Pack["deletes"] = [];
  const add = (kind: DraftKind, id: string, r: Record<string, unknown>) => addEntry(records, kind, id, r);
  if ("draftId" in source) {
    const d = getDraft(store, source.draftId);
    if (!d) throw new PackRefused(`There is no draft ${source.draftId}.`, "missing");
    for (const c of draftChanges(store, source.draftId)) {
      if (c.after === null) {
        if (isOriginalsKind(c.kind)) continue; // never staged: words and tables are changed, not deleted
        deletes.push({ kind: c.kind, id: c.id });
      } else add(c.kind, c.id, c.after as Record<string, unknown>);
    }
  } else if ("records" in source) {
    for (const { kind, id } of source.records) {
      const r = store.get(kind, id);
      if (!r) throw new PackRefused(isOriginalsKind(kind) ? `This world has no ${kind} ${id}.` : `There is no ${kind} record ${id}.`, "missing");
      add(kind, id, r);
    }
  } else {
    for (const kind of source.kinds) for (const { id, record } of store.entries(kind)) add(kind, id, record);
  }
  return packOf(name, records, deletes, o.now, { world: store.worldName(), revision: store.revision(), hash: store.contentHash() });
}

/**
 * editor-packs-compare S2 (Export Ticked as Pack): the picks as records.take would take them from a side (takeFrom), so a
 * draft side's records and a removed record's delete travel too. `from` = the side's world as it stood.
 */
export function packOfTake(take: readonly PackRecord[], o: { name: string; now: Date; from: Pack["from"] }): Pack {
  const name = o.name.replace(/\s+/g, " ").trim();
  if (!name || name.length > NAME_MAX) throw new PackRefused(`A pack needs a name of 1 to ${NAME_MAX} characters.`);
  const records: Pack["records"] = {};
  const deletes: Pack["deletes"] = [];
  for (const t of take) {
    if (t.record === null) {
      if (isOriginalsKind(t.kind)) throw new PackRefused(`A world's ${t.kind} are changed, never deleted (${t.id}).`);
      deletes.push({ kind: t.kind, id: t.id });
    } else addEntry(records, t.kind, t.id, t.record);
  }
  return packOf(name, records, deletes, o.now, o.from);
}

function packOf(name: string, records: Pack["records"], deletes: Pack["deletes"], now: Date, from: Pack["from"]): Pack {
  const count = Object.values(records).reduce((n, l) => n + l.length, 0) + deletes.length;
  if (count === 0) throw new PackRefused("There is nothing to put in the pack.");
  if (count > PACK_MAX) throw new PackRefused(`A pack carries at most ${PACK_MAX} records (this one would have ${count}).`);
  return { format: PACK_FORMAT, version: PACK_VERSION, name, made: now.toISOString(), from, records, deletes };
}

/** Checks a pack's shape (not its records' fields: the draft's schema check does that) and returns its records to take. */
export function checkPack(input: unknown): { pack: Pack; take: PackRecord[] } {
  if (!isRec(input) || input.format !== PACK_FORMAT) throw new PackRefused("This file is not a content pack.");
  if (input.version !== PACK_VERSION) throw new PackRefused(`This pack is version ${String(input.version)}; this server reads version ${PACK_VERSION}.`);
  if (typeof input.name !== "string" || !input.name.trim() || input.name.length > NAME_MAX) throw new PackRefused(`A pack needs a name of 1 to ${NAME_MAX} characters.`);
  if (!isRec(input.records) || !Array.isArray(input.deletes)) throw new PackRefused("A pack has records and deletes.");
  const take: PackRecord[] = [];
  const seen = new Set<string>();
  const once = (kind: DraftKind, id: string) => {
    const k = `${kind}\u0000${id}`;
    if (seen.has(k)) throw new PackRefused(`The pack has ${kind} ${id} twice.`);
    seen.add(k);
  };
  for (const [k, list] of Object.entries(input.records)) {
    if (isOriginalsKind(k)) {
      if (!Array.isArray(list)) throw new PackRefused(`The pack's ${k} are not a list.`);
      for (const e of list) {
        const t = originalsTake(k, e);
        once(k, t.id);
        take.push(t);
      }
      continue;
    }
    if (k === "placed") {
      if (!Array.isArray(list)) throw new PackRefused("The pack's placed records are not a list.");
      for (const e of list) {
        const t = placedTake(e);
        once(t.kind, t.id);
        take.push(t);
      }
      continue;
    }
    if (!(CONTENT_KINDS as readonly string[]).includes(k)) throw new PackRefused(`The pack has a kind this server does not know: ${k}.`);
    const kind = k as ContentKind;
    if (!Array.isArray(list)) throw new PackRefused(`The pack's ${kind} are not a list.`);
    const schema = SCHEMAS[kind];
    if (isPlaced(kind)) throw new PackRefused(`The pack does not say which ${kind} record is which. Make it again on an up-to-date server.`);
    for (const r of list) {
      if (!isRec(r)) throw new PackRefused(`The pack has a ${kind} record that is not an object.`);
      const id = schema.idOf(r, 0);
      once(kind, id);
      take.push({ kind, id, record: r });
    }
  }
  for (const d of input.deletes) {
    if (!isRec(d) || typeof d.id !== "string" || !(CONTENT_KINDS as readonly string[]).includes(d.kind as string)) throw new PackRefused("Each delete in a pack is {kind, id}.");
    const kind = d.kind as ContentKind;
    once(kind, d.id);
    take.push({ kind, id: d.id, record: null });
  }
  if (take.length === 0) throw new PackRefused("The pack is empty.");
  if (take.length > PACK_MAX) throw new PackRefused(`A pack carries at most ${PACK_MAX} records.`);
  return { pack: input as unknown as Pack, take };
}

/** One `records.placed` entry as a record to take: an id its record names itself must be that one. */
function placedTake(e: unknown): PackRecord {
  if (!isRec(e) || typeof e.id !== "string" || e.id === "" || !isRec(e.record)) throw new PackRefused("Each of a pack's placed records is {kind, id, record}.");
  const kind = e.kind as ContentKind;
  if (!(CONTENT_KINDS as readonly unknown[]).includes(kind) || !isPlaced(kind)) throw new PackRefused("The pack has a placed record of a kind this server does not know.");
  const schema = SCHEMAS[kind];
  if ((schema.idFields || schema.shape === "singleton") && schema.idOf(e.record, 0) !== e.id) throw new PackRefused(`The pack has a ${kind} record under another one's id (${e.id}).`);
  return { kind, id: e.id, record: e.record };
}

/** One `records.words` / `records.tables` entry of a pack as a record to take (its line or rows are checked when staged). */
function originalsTake(kind: OriginalsKind, e: unknown): PackRecord {
  if (kind === "words") {
    if (!isRec(e) || typeof e.id !== "string" || e.id === "" || typeof e.line !== "string") throw new PackRefused("Each of a pack's words is {id, line}.");
    return { kind, id: e.id, record: { line: e.line } };
  }
  if (!isRec(e) || typeof e.name !== "string" || !("data" in e)) throw new PackRefused("Each of a pack's tables is {name, data}.");
  if (!(FACT_TABLE_NAMES as readonly string[]).includes(e.name)) throw new PackRefused(`The pack has a table this server does not know: ${e.name}.`);
  return { kind, id: e.name, record: { data: e.data } };
}
