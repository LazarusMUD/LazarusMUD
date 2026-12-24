import type { StatSheetMessage } from "@lazarus/protocol/messages";

export type StatSheetFrame = Omit<StatSheetMessage, "type">;

const STATS = ["str", "int", "wil", "agi", "hea", "chr"] as const;
const NUMS = ["lives", "cp", "level", "hp", "maxHp", "ac", "dr", "perception", "stealth", "thievery", "traps", "picklocks", "tracking", "martialArts", "magicRes"] as const;
const isInt = (v: unknown): v is number => Number.isInteger(v);
const intOrNull = (v: unknown): number | null => (isInt(v) ? v : null);

/**
 * SYS-platform-beta/v15-statsheet-frame: the engine's `statSheet` frame (what `st` just printed), read defensively. A frame
 * missing a name, a printed figure, a stat or its mark is not a frame (null), so the Stat Sheet keeps the last good one and
 * never shows a half-read sheet. The magic figures stay null where the sheet had no magic line; a non-text line is dropped.
 */
export function parseStatSheet(raw: unknown): StatSheetFrame | null {
  const m = raw as Record<string, unknown> | null;
  if (!m || typeof m.name !== "string" || !m.name || typeof m.race !== "string" || typeof m.cls !== "string" || typeof m.exp !== "string") return null;
  if (m.magic !== "none" && m.magic !== "mana" && m.magic !== "kai") return null;
  for (const k of NUMS) if (!isInt(m[k])) return null;
  const s = m.stats as Record<string, unknown> | null;
  const mk = m.marked as Record<string, unknown> | null;
  if (!s || !mk || STATS.some((k) => !isInt(s[k]) || typeof mk[k] !== "boolean")) return null;
  const n = (k: (typeof NUMS)[number]) => m[k] as number;
  return {
    name: m.name, race: m.race, cls: m.cls, exp: m.exp,
    lives: n("lives"), cp: n("cp"), level: n("level"), hp: n("hp"), maxHp: n("maxHp"), ac: n("ac"), dr: n("dr"),
    magic: m.magic, manaMarked: m.manaMarked === true,
    sp: intOrNull(m.sp), maxSp: intOrNull(m.maxSp), spellcasting: intOrNull(m.spellcasting),
    perception: n("perception"), stealth: n("stealth"), thievery: n("thievery"), traps: n("traps"), picklocks: n("picklocks"),
    tracking: n("tracking"), martialArts: n("martialArts"), magicRes: n("magicRes"),
    stats: Object.fromEntries(STATS.map((k) => [k, s[k] as number])) as StatSheetFrame["stats"],
    marked: Object.fromEntries(STATS.map((k) => [k, mk[k] as boolean])) as StatSheetFrame["marked"],
    lines: Array.isArray(m.lines) ? m.lines.filter((l): l is string => typeof l === "string") : [],
  };
}
