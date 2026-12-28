import { SCHEMAS, type ContentKind, type FieldSpec } from "./schema.js";

type Rec = Record<string, unknown>;

function startOf(fields: Record<string, FieldSpec>): Rec {
  const out: Rec = {};
  for (const [name, spec] of Object.entries(fields)) {
    if (spec.optional) continue;
    if (spec.type === "object") out[name] = startOf(spec.fields ?? {});
    else if (spec.start !== undefined) out[name] = structuredClone(spec.start);
  }
  return out;
}

/**
 * A new record of the kind, as "New Record" opens it (SYS-platform-beta/editor-first-record): every required field with a
 * starting value (startingValues.ts) holds it; the ones the builder is asked for (`ASKED_FIELDS`) are not there.
 */
export const startingRecord = (kind: ContentKind): Rec => startOf(SCHEMAS[kind].fields);

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const bitsIn = (n: number): number => { let c = 0; for (let m = n >>> 0; m; m &= m - 1) c++; return c; };
/** One bit per effect. The import sets the bit of each effect slot in use, and a record's list holds no empty slots. */
const maskOf = (effects: number): number => (1 << effects) - 1;

/**
 * Fills in what the game works out from the rest of the record, which no builder should have to know. `before` = the stored
 * record an edit began from; undefined = a new record. Returns the same record when there is nothing to fill in.
 * - spells.abilitySlotMask: with a spell's bits clear the game does not count its effects as present (engine player/stats.ts
 *   `slotFailing`; user_has_ability). Worked out for a new spell, and for an edit that adds or removes effects
 *   any other edit keeps the stored mask, and a mask the builder typed stays.
 * - monsters.physicalOrder: 0 would put every new monster first in the spawn order (engine world/respawn.ts); its number is
 *   the engine's own fallback.
 * - spells.description: the two description lines joined, as the import does.
 */
export function finishRecord(kind: ContentKind, rec: Rec, before?: Rec): Rec {
  if (kind === "monsters" && !before && rec.physicalOrder === 0 && typeof rec.id === "number") return { ...rec, physicalOrder: rec.id };
  if (kind !== "spells") return rec;
  const set: Rec = {};
  const effects = listOf(rec.abilities).length;
  const mask = rec.abilitySlotMask;
  const stale = before
    ? mask === before.abilitySlotMask && effects !== listOf(before.abilities).length
    : typeof mask === "number" && bitsIn(mask) !== effects;
  if (stale && typeof mask === "number") set.abilitySlotMask = maskOf(effects);
  if (!before && rec.description === "") {
    const joined = listOf(rec.descLines).filter((l) => typeof l === "string" && l.trim() !== "").join(" ").trim();
    if (joined) set.description = joined;
  }
  return Object.keys(set).length ? { ...rec, ...set } : rec;
}
