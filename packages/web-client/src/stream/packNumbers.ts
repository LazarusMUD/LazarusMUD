import type { PackItemNumbers, PackMessage } from "@lazarus/protocol/messages";

/**
 * SYS-platform-beta/v15-pack-item-numbers-screen: the engine's `packNumbers` frame, read defensively. An entry with no name or a
 * weight that isn't a whole number is dropped; a refusal must be a string; a `changes` value must be two whole numbers. A bad
 * `changes` drops the prediction only (the item still shows its weight and refusal): the Pack never shows a half-read number.
 * Not an array = not a frame (null).
 */
export function parsePackNumbers(raw: unknown): PackItemNumbers[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PackItemNumbers[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r.name !== "string" || !r.name || !Number.isInteger(r.weight)) continue;
    const entry: PackItemNumbers = { name: r.name, weight: r.weight as number };
    if (typeof r.refused === "string") entry.refused = r.refused;
    else {
      const changes = changesOf(r.changes);
      if (changes) entry.changes = changes;
    }
    out.push(entry);
  }
  return out;
}

function changesOf(raw: unknown): Record<string, [number, number]> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, [number, number]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(v) || v.length !== 2 || !Number.isInteger(v[0]) || !Number.isInteger(v[1])) return null;
    out[k] = [v[0] as number, v[1] as number];
  }
  return out;
}

type PackFrame = Omit<PackMessage, "type">;
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/**
 * SYS-platform-beta/v15-pack-frame: the engine's `pack` frame (what `i` prints), read defensively. A coin, item or key with no
 * name or a bad count is dropped; an item's slot is its printed tag or null. A frame without its arrays, wealth or burden is
 * not a frame (null), so the Pack keeps the last good one and never shows a half-read purse.
 */
export function parsePack(raw: unknown): PackFrame | null {
  const m = raw as Record<string, unknown> | null;
  if (!m || !Array.isArray(m.coins) || !Array.isArray(m.items) || !Array.isArray(m.keys) || !isCount(m.wealth)) return null;
  const b = m.burden as Record<string, unknown> | null;
  if (!b || !isCount(b.carried) || !isCount(b.max) || typeof b.tier !== "string" || !Number.isInteger(b.percent)) return null;
  const coins: PackFrame["coins"] = [];
  for (const c of m.coins as Record<string, unknown>[]) if (c && typeof c.name === "string" && c.name && isCount(c.count)) coins.push({ name: c.name, count: c.count });
  const items: PackFrame["items"] = [];
  for (const i of m.items as Record<string, unknown>[]) {
    if (!i || typeof i.name !== "string" || !i.name || !isCount(i.count)) continue;
    const slot = typeof i.slot === "string" && i.slot ? i.slot : null;
    // A worn item's slot number (SYS-platform-beta/client-pack-worn-slot-by-number): only beside a slot word, only a whole number.
    const wornOn = slot && Number.isInteger(i.wornOn) && (i.wornOn as number) >= 0 ? { wornOn: i.wornOn as number } : {};
    items.push({ name: i.name, slot, count: i.count, ...wornOn });
  }
  const keys: PackFrame["keys"] = [];
  for (const k of m.keys as Record<string, unknown>[]) if (k && typeof k.name === "string" && k.name && isCount(k.count)) keys.push({ name: k.name, count: k.count });
  return { coins, items, keys, wealth: m.wealth, burden: { carried: b.carried, max: b.max, tier: b.tier, percent: b.percent as number } };
}
