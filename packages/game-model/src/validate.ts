import { ANSI_CSI_FINALS, ANSI_ESC_FINALS, type StringLimit } from "./fieldTables.js";
import { refSpecs, type ContentKind, type FieldSpec, type KindSchema, type RefSpec } from "./schema.js";

/*
 * Schema checks and reference extraction for content records (ADR-0033 rule 2). Browser-safe: the editor's forms run the
 * same checks before a draft is saved.
 */

/** One edge of the reference index: record (kind, id) field -> (refKind, refId). */
export interface RefRow {
  kind: string;
  id: string;
  field: string;
  refKind: ContentKind;
  refId: string;
}

const isInt = (v: unknown): boolean => typeof v === "number" && Number.isInteger(v);

function checkRange(spec: FieldSpec, n: number, path: string, out: string[], warn: string[]): void {
  const outside = (r: { min: number; max: number } | undefined) => r !== undefined && (n < r.min || n > r.max);
  if (outside(spec.range)) out.push(`${path}: ${n} is outside ${spec.range!.min} to ${spec.range!.max}`);
  else if (outside(spec.advisory)) warn.push(`${path}: ${n} is outside ${spec.advisory!.min}..${spec.advisory!.max}`);
}

function checkLength(spec: FieldSpec, list: unknown[], path: string, out: string[]): void {
  const m = spec.maxItems;
  if (m && list.length > m.max) out.push(`${path}: ${list.length} entries, at most ${m.max}`);
}

const isControl = (c: number): boolean => c < 0x20 || (c >= 0x7f && c <= 0x9f);
const isBreak = (ch: string | undefined): boolean => ch === "\n" || ch === "\r";

/**
 * Where the escape at `i` ends (the index after it), or -1 if it is not one the vanilla text uses. A line break inside an
 * escape runs and the escape goes on (xterm.js), so it is skipped; a string end or a new ESC cuts a code short (vanilla
 * text blocks do both at a part end) and is inert.
 */
function vanillaEscapeEnd(s: string, i: number): number {
  let j = i + 1;
  while (isBreak(s[j])) j++;
  if (j >= s.length || s[j] === "\x1b") return j;
  if (s[j] !== "[") return ANSI_ESC_FINALS.includes(s[j]) ? j + 1 : -1;
  j++;
  while (j < s.length && (/[0-9;]/.test(s[j]) || isBreak(s[j]))) j++;
  if (j >= s.length || s[j] === "\x1b") return j;
  return ANSI_CSI_FINALS.includes(s[j]) ? j + 1 : -1;
}

/**
 * `text` less a cut-short escape at its end: an ESC, or ESC "[" and parameters, with only line breaks after it (vanilla
 * blocks 9369-9375 end "\e[\n"). The breaks stay. `vanillaEscapeEnd` lets one text end that way, so the next text sent
 * could finish the code into one no vanilla text holds ("\e" then "]0;..." = an OSC that eats every later line): the
 * server drops it at each send (SYS-platform-beta/content-text-cut-short-escape). The web client already cut it with the
 * next line's "\e[79D"; a code cut inside one text and finished by a later part of it is untouched.
 */
export function dropCutEscapeAtEnd(text: string): string {
  // A stacked tail ("\e[\e") drops whole: once the last is gone, the one before it would be the cut code.
  const m = /(?:\x1b[\r\n]*(?:\[[0-9;\r\n]*)?)+$/.exec(text);
  return m ? text.slice(0, m.index) + m[0].replace(/[^\r\n]/g, "") : text;
}

/** The index of the first control character `rule` does not allow, or -1. */
function badControlAt(s: string, rule: StringLimit["controls"]): number {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (!isControl(c)) continue;
    if (c === 0x0a && rule !== "none") continue;
    if (rule === "ansi") {
      if (c === 0x0d || c === 0x09) continue;
      if (c === 0x1b) {
        const end = vanillaEscapeEnd(s, i);
        if (end < 0) return i;
        i = end - 1;
        continue;
      }
    }
    return i;
  }
  return -1;
}

/** A string's length cap, stored-line shape and control rule (SYS-platform-beta/editor-content-string-limits). */
function checkText(limit: StringLimit | undefined, s: string, path: string, out: string[]): void {
  if (!limit) return;
  if (s.length > limit.max) {
    out.push(`${path}: ${s.length} characters, at most ${limit.max}`);
    return;
  }
  if (limit.lines) {
    const lines = s.split("\n");
    if (lines.length > limit.lines.max) out.push(`${path}: ${lines.length} lines, at most ${limit.lines.max}`);
    const long = lines.findIndex((l) => l.length > limit.lines!.width);
    if (long >= 0) out.push(`${path}: line ${long + 1} is ${lines[long].length} characters, at most ${limit.lines.width}`);
  }
  const at = badControlAt(s, limit.controls);
  if (at >= 0) out.push(`${path}: control character U+${s.charCodeAt(at).toString(16).toUpperCase().padStart(4, "0")} at ${at}`);
}

function checkValue(spec: FieldSpec, v: unknown, path: string, out: string[], warn: string[]): void {
  const bad = (want: string) => out.push(`${path}: expected ${want}, got ${v === null ? "null" : typeof v}`);
  switch (spec.type) {
    case "int":
      if (!isInt(v)) bad("an integer");
      else checkRange(spec, v as number, path, out, warn);
      return;
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) bad("a number");
      return;
    case "string":
      if (typeof v !== "string") bad("a string");
      else if (spec.choices && !spec.choices.includes(v)) out.push(`${path}: "${v}" is not one of ${spec.choices.join(", ")}`);
      else checkText(spec.text, v, path, out);
      return;
    case "nullableString":
      if (v !== null && typeof v !== "string") bad("a string or null");
      else if (typeof v === "string") checkText(spec.text, v, path, out);
      return;
    case "bool":
      if (typeof v !== "boolean") bad("true/false");
      return;
    case "intList":
      if (!Array.isArray(v) || !v.every(isInt)) {
        bad("a list of integers");
        return;
      }
      checkLength(spec, v, path, out);
      v.forEach((n: number, i) => checkRange(spec, n, `${path}[${i}]`, out, warn));
      return;
    case "stringList":
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
        bad("a list of strings");
        return;
      }
      checkLength(spec, v, path, out);
      v.forEach((x: string, i) => checkText(spec.text, x, `${path}[${i}]`, out));
      return;
    case "object":
      if (typeof v !== "object" || v === null || Array.isArray(v)) {
        bad("an object");
        return;
      }
      checkFields(spec.fields ?? {}, v as Record<string, unknown>, `${path}.`, out, warn);
      return;
    case "objectList":
      if (!Array.isArray(v)) {
        bad("a list");
        return;
      }
      checkLength(spec, v, path, out);
      v.forEach((el, i) => {
        if (typeof el !== "object" || el === null || Array.isArray(el)) out.push(`${path}[${i}]: expected an object`);
        else checkFields(spec.fields ?? {}, el as Record<string, unknown>, `${path}[${i}].`, out, warn);
      });
      return;
    case "json":
      return;
  }
}

function checkFields(fields: Record<string, FieldSpec>, rec: Record<string, unknown>, prefix: string, out: string[], warn: string[]): void {
  for (const [name, spec] of Object.entries(fields)) {
    if (!(name in rec) || rec[name] === undefined) {
      if (!spec.optional) out.push(`${prefix}${name}: needs a value`);
      continue;
    }
    checkValue(spec, rec[name], `${prefix}${name}`, out, warn);
  }
  for (const name of Object.keys(rec)) if (!(name in fields)) out.push(`${prefix}${name}: not a field of this kind`);
}

/**
 * A record's errors (refused: wrong type, missing or unknown field, outside its stored width, an over-long list or string, a control character
 * its field does not allow) and
 * warnings (outside an advisory range: game meaning the DLL would still load, main s665; never a refusal).
 */
export function checkRecord(schema: KindSchema, rec: Record<string, unknown>): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  checkFields(schema.fields, rec, "", errors, warnings);
  // A text block's parts are sent as one stream, so a code cut at a part end and finished in the next is checked on the
  // joined text: the parts must join to it (every vanilla block does; security review O54).
  if (schema.kind === "textblocks" && Array.isArray(rec.partTexts) && typeof rec.text === "string" && rec.partTexts.join("") !== rec.text) {
    errors.push("partTexts: the parts must join to text");
  }
  return { errors, warnings };
}

/** The errors in a raw record (empty = valid; warnings are `checkRecord`'s). Unknown fields are refused: no route may invent one. */
export function validateRecord(schema: KindSchema, rec: Record<string, unknown>): string[] {
  return checkRecord(schema, rec).errors;
}

/**
 * Why a record cannot be added on its own (null = it can): the kind's id must come from the record's fields
 * (`KindSchema.idFields`), each present, and the last one a whole number from 1 up (every reference to these kinds treats 0
 * as "none": `RefSpec.zeroIsNone`, a room's x > 0) or a name that is not blank. Field types are `validateRecord`'s.
 */
export function addableIdProblem(schema: KindSchema, rec: Record<string, unknown>): string | null {
  const f = schema.idFields;
  if (!f || f.length === 0) return `${schema.kind}: records are edited in place, not added or deleted one by one`;
  for (const name of f) if (rec[name] === undefined || rec[name] === null) return `${name}: the id needs this field`;
  const last = rec[f[f.length - 1]];
  if (typeof last === "number" && !(Number.isInteger(last) && last >= 1)) return `${f[f.length - 1]}: an id is a whole number from 1 up (0 means none)`;
  if (typeof last === "string" && last.trim() === "") return `${f[f.length - 1]}: an id cannot be blank`;
  return null;
}

/**
 * The record one value of a `ref` field points at: its spec (the alternative that matched), kind and id; null = none (no ref,
 * "0 is none", or no target any `idOf` can build). `rec` is the whole top-level record, `owner` the object holding the field
 * (`RefSpec.idOf`). Exported for the editor's form (editor-record-form): its links use the same rule as the reference index.
 * A `listIdsOf` field resolves from the whole list instead (`RefSpec.listIdsOf`).
 */
export function refOf(
  spec: FieldSpec, v: unknown, rec: Record<string, unknown>, owner?: Record<string, unknown>,
): { spec: RefSpec; kind: ContentKind; id: string } | null {
  for (const ref of refSpecs(spec)) {
    if (ref.listIdsOf) continue;
    const id = oneRefId(ref, v, rec, owner);
    if (id !== null) return { spec: ref, kind: ref.kind, id };
  }
  return null;
}

function oneRefId(ref: RefSpec, v: unknown, rec: Record<string, unknown>, owner?: Record<string, unknown>): string | null {
  if (ref.onlyWhen && !ref.onlyWhen(rec)) return null;
  if (ref.idOf) return ref.idOf(v, rec, owner);
  if (typeof v !== "number" && typeof v !== "string") return null;
  if (ref.zeroIsNone && typeof v === "number" && v <= 0) return null;
  return String(v);
}

function walk(
  fields: Record<string, FieldSpec>,
  rec: Record<string, unknown>,
  top: Record<string, unknown>,
  prefix: string,
  out: Omit<RefRow, "kind" | "id">[],
): void {
  for (const [name, spec] of Object.entries(fields)) {
    const v = rec[name];
    if (v === undefined || v === null) continue;
    const field = `${prefix}${name}`;
    if ((spec.type === "object") && spec.fields && typeof v === "object") {
      walk(spec.fields, v as Record<string, unknown>, top, `${field}.`, out);
    } else if (spec.type === "objectList" && spec.fields && Array.isArray(v)) {
      for (const el of v) if (el && typeof el === "object") walk(spec.fields, el as Record<string, unknown>, top, `${field}[].`, out);
    }
    const list = refSpecs(spec).find((r) => r.listIdsOf);
    if (list?.listIdsOf) {
      if (Array.isArray(v)) for (const refId of list.listIdsOf(v, top)) out.push({ field, refKind: list.kind, refId });
      continue;
    }
    if (!spec.ref) continue;
    const values = Array.isArray(v) && spec.type !== "objectList" ? v : [v];
    for (const one of values) {
      const hit = refOf(spec, one, top, rec);
      if (hit !== null) out.push({ field, refKind: hit.kind, refId: hit.id });
    }
  }
}

/** The references a record makes, per the schema's `ref` fields (de-duplicated per field). */
export function extractRefs(schema: KindSchema, rec: Record<string, unknown>): Omit<RefRow, "kind" | "id">[] {
  const out: Omit<RefRow, "kind" | "id">[] = [];
  walk(schema.fields, rec, rec, "", out);
  const seen = new Set<string>();
  return out.filter((r) => {
    const k = `${r.field}\t${r.refKind}\t${r.refId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
