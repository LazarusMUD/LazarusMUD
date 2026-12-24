// Bulk edit (SYS-platform-beta/editor-bulk-templates; ideas/editor-experience.md §4.4): set or modify fields on many records
// at once, only where conditions hold (Nightmare Redux's universal modifier). Pure and browser-safe: the engine's
// `bulk.modify` op writes from this plan, and the editor page shows the same plan as its preview.
import type { FieldSpec, KindSchema } from "./schema.js";
import { validateRecord } from "./validate.js";

type Rec = Record<string, unknown>;

/** Set To any value; Add (a negative subtracts) and Multiply By on number fields. */
export const BULK_HOWS = ["set", "add", "multiply"] as const;
export type BulkHow = (typeof BULK_HOWS)[number];
export interface BulkChange { field: string; how: BulkHow; value: unknown }

/** Only If tests: is / is not on any field; the four comparisons on numbers; contains (any case) on words. */
export const BULK_TESTS = ["is", "isNot", "atLeast", "atMost", "moreThan", "lessThan", "contains"] as const;
export type BulkTest = (typeof BULK_TESTS)[number];
export interface BulkCondition { field: string; test: BulkTest; value: unknown }

/** One bulk change: every change, on the records where every condition holds. */
export interface BulkSpec { changes: BulkChange[]; onlyIf?: BulkCondition[] }

/** A record the change alters: only the changed fields, before and after. `problems` = why the result can't be stored. */
export interface BulkRow { id: string; before: Rec; after: Rec; problems?: string[] }
export interface BulkPlan {
  /** Records that change. */
  change: BulkRow[];
  /** Records an Only If condition leaves alone. */
  leftAlone: string[];
  /** Records that pass but would come out the same (already that value). */
  same: string[];
  /** The rows with problems: a plan with any is refused whole. */
  problems: number;
}

/** At most this many changes or conditions in one bulk change (a form never needs more; keeps a request small). */
export const BULK_MAX_TERMS = 20; // cap: input changes or conditions per bulk change

const SCALAR = new Set(["int", "number", "string", "bool", "nullableString"]);
const NUMERIC = new Set(["int", "number"]);
const HOW_WORD: Record<BulkHow, string> = { set: "Set To", add: "Add", multiply: "Multiply By" };

function fieldOf(schema: KindSchema, field: unknown): FieldSpec | undefined {
  return typeof field === "string" && Object.prototype.hasOwnProperty.call(schema.fields, field) ? schema.fields[field] : undefined;
}

function fits(spec: FieldSpec, v: unknown): boolean {
  switch (spec.type) {
    case "int": return Number.isInteger(v);
    case "number": return typeof v === "number" && Number.isFinite(v);
    case "string": return typeof v === "string";
    case "nullableString": return v === null || typeof v === "string";
    case "bool": return typeof v === "boolean";
    default: return false;
  }
}

/**
 * Why a bulk change can't be planned on this kind (null = it can): a kind of single records, an unknown or nested field, an
 * id field, a value of the wrong type, Add / Multiply By or a comparison on a field that is not a number, contains on one
 * that is not words. Messages are the refusal's words.
 */
export function bulkSpecProblem(schema: KindSchema, spec: unknown): string | null {
  if (schema.shape !== "list") return `${schema.kind} is not a list of records: edit it in its form.`;
  if (!spec || typeof spec !== "object") return "Say what to change (changes: [{field, how, value}]).";
  const s = spec as { changes?: unknown; onlyIf?: unknown };
  if (!Array.isArray(s.changes) || s.changes.length === 0) return "Say what to change (changes: [{field, how, value}]).";
  if (s.onlyIf !== undefined && !Array.isArray(s.onlyIf)) return "Only If is a list of conditions (onlyIf: [{field, test, value}]).";
  const conds = (s.onlyIf ?? []) as unknown[];
  if (s.changes.length > BULK_MAX_TERMS || conds.length > BULK_MAX_TERMS) return `At most ${BULK_MAX_TERMS} changes and ${BULK_MAX_TERMS} conditions at once.`;
  const seen = new Set<string>();
  for (const c of s.changes as unknown[]) {
    const ch = (c ?? {}) as Partial<BulkChange>;
    const f = fieldOf(schema, ch.field);
    if (!f || !SCALAR.has(f.type)) return `${String(ch.field)} is not a field bulk edit can change on ${schema.kind}.`;
    if (schema.idFields?.includes(ch.field!)) return `${ch.field} is part of the record's id; a bulk edit cannot change it.`;
    if (seen.has(ch.field!)) return `${ch.field} is changed twice; say it once.`;
    seen.add(ch.field!);
    if (!(BULK_HOWS as readonly unknown[]).includes(ch.how)) return `Say how to change ${ch.field}: set, add or multiply.`;
    if (ch.how === "set") {
      if (!fits(f, ch.value)) return `${ch.field} takes ${f.type === "int" ? "a whole number" : f.type === "bool" ? "true or false" : f.type === "number" ? "a number" : "words"}.`;
    } else {
      if (!NUMERIC.has(f.type)) return `${HOW_WORD[ch.how as BulkHow]} works on numbers; ${ch.field} is not one.`;
      if (typeof ch.value !== "number" || !Number.isFinite(ch.value)) return `${HOW_WORD[ch.how as BulkHow]} needs a number.`;
      if (ch.how === "add" && f.type === "int" && !Number.isInteger(ch.value)) return `${ch.field} is a whole number: add a whole number.`;
    }
  }
  for (const c of conds) {
    const co = (c ?? {}) as Partial<BulkCondition>;
    const f = fieldOf(schema, co.field);
    if (!f || !SCALAR.has(f.type)) return `${String(co.field)} is not a field Only If can test on ${schema.kind}.`;
    if (!(BULK_TESTS as readonly unknown[]).includes(co.test)) return `Say how to test ${co.field}: is, isNot, atLeast, atMost, moreThan, lessThan or contains.`;
    if (co.test === "contains") {
      if (f.type !== "string" && f.type !== "nullableString") return `contains works on words; ${co.field} is not.`;
      if (typeof co.value !== "string" || co.value === "") return "contains needs some words.";
    } else if (co.test !== "is" && co.test !== "isNot") {
      if (!NUMERIC.has(f.type)) return `${co.test} compares numbers; ${co.field} is not one.`;
      if (typeof co.value !== "number" || !Number.isFinite(co.value)) return `${co.test} needs a number.`;
    } else if (!fits(f, co.value)) return `${co.field} is never ${JSON.stringify(co.value)}: give a value of its type.`;
  }
  return null;
}

/** Whether one condition holds on a record. A field the record lacks holds only for isNot. */
export function bulkTestHolds(rec: Rec, c: BulkCondition): boolean {
  const has = Object.prototype.hasOwnProperty.call(rec, c.field);
  const v = rec[c.field];
  if (c.test === "isNot") return !has || v !== c.value;
  if (!has) return false;
  switch (c.test) {
    case "is": return v === c.value;
    case "contains": return typeof v === "string" && v.toLowerCase().includes(String(c.value).toLowerCase());
    default: {
      if (typeof v !== "number") return false;
      const n = c.value as number;
      return c.test === "atLeast" ? v >= n : c.test === "atMost" ? v <= n : c.test === "moreThan" ? v > n : v < n;
    }
  }
}

/** Half away from zero (-2.5 -> -3), so a multiply treats gains and losses alike. */
const roundWhole = (x: number): number => Math.sign(x) * Math.round(Math.abs(x)) || 0; // || 0: never -0

/** A field's value after one change; undefined = it can't be worked out (Add / Multiply By on a field the record lacks). */
function changed(spec: FieldSpec, cur: unknown, ch: BulkChange): unknown {
  if (ch.how === "set") return ch.value;
  if (typeof cur !== "number") return undefined;
  const n = ch.how === "add" ? cur + (ch.value as number) : cur * (ch.value as number);
  return spec.type === "int" ? roundWhole(n) : n;
}

/**
 * The plan for `spec` (checked first with bulkSpecProblem) over `records`: which change and how, which Only If leaves alone,
 * which come out the same. Each changed record is validated whole (a value past the field's limit is a problem on its row).
 */
export function planBulk(schema: KindSchema, records: readonly { id: string; rec: Rec }[], spec: BulkSpec): BulkPlan {
  const plan: BulkPlan = { change: [], leftAlone: [], same: [], problems: 0 };
  for (const { id, rec } of records) {
    if (!(spec.onlyIf ?? []).every((c) => bulkTestHolds(rec, c))) { plan.leftAlone.push(id); continue; }
    const before: Rec = {}, after: Rec = {}, problems: string[] = [];
    for (const ch of spec.changes) {
      const f = schema.fields[ch.field]!;
      const cur = rec[ch.field];
      const next = changed(f, cur, ch);
      if (next === undefined) { problems.push(`${ch.field}: the record has no value to ${ch.how === "add" ? "add to" : "multiply"}`); continue; }
      if (Object.is(next, cur)) continue;
      before[ch.field] = cur;
      after[ch.field] = next;
    }
    if (!problems.length && Object.keys(after).length === 0) { plan.same.push(id); continue; }
    if (!problems.length) problems.push(...validateRecord(schema, { ...rec, ...after }));
    const row: BulkRow = { id, before, after };
    if (problems.length) { row.problems = problems; plan.problems++; }
    plan.change.push(row);
  }
  return plan;
}

/** A field the Bulk Edit form offers: its type decides the hows and tests. */
export interface BulkField { field: string; type: "int" | "number" | "string" | "nullableString" | "bool"; changeable: boolean; numeric: boolean; words: boolean }

/** The fields Bulk Edit can test on a kind (top-level plain values); `changeable` = not an id field. Empty = not a list kind. */
export function bulkFields(schema: KindSchema): BulkField[] {
  if (schema.shape !== "list") return [];
  return Object.entries(schema.fields).filter(([, f]) => SCALAR.has(f.type)).map(([field, f]) => ({
    field, type: f.type as BulkField["type"], changeable: !schema.idFields?.includes(field),
    numeric: NUMERIC.has(f.type), words: f.type === "string" || f.type === "nullableString",
  }));
}

/** Whether Copy to New (editor-bulk-templates pick g) serves a kind: its id is one whole-number field. Rooms have Stamp. */
export function copyableKind(schema: KindSchema): boolean {
  const f = schema.idFields;
  return schema.kind !== "rooms" && f?.length === 1 && schema.fields[f[0]!]?.type === "int";
}
