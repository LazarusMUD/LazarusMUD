import type { SpellBookMessage, SpellBookRow } from "@lazarus/protocol/messages";

export type SpellBookFrame = Omit<SpellBookMessage, "type">;

/**
 * SYS-platform-beta/v15-spellbook-screen: the engine's `spellBook` frame (what `spells` / `powers` just printed), read
 * defensively. A frame without a known `kind` or a rows array is not a frame (null); a row that doesn't read (a non-whole level
 * or cost, no short or name) is dropped, so the Spell Book never draws a half-read row.
 */
export function parseSpellBook(raw: unknown): SpellBookFrame | null {
  const m = raw as Record<string, unknown> | null;
  if (!m || (m.kind !== "spells" && m.kind !== "powers") || !Array.isArray(m.rows)) return null;
  const rows: SpellBookRow[] = [];
  for (const r of m.rows as unknown[]) {
    const o = r as Record<string, unknown> | null;
    if (!o || !Number.isInteger(o.level) || !Number.isInteger(o.cost)) continue;
    if (typeof o.short !== "string" || !o.short.trim() || typeof o.name !== "string" || !o.name.trim()) continue;
    rows.push({ level: o.level as number, cost: o.cost as number, short: o.short.trim(), name: o.name.trim() });
  }
  return { kind: m.kind, rows };
}
