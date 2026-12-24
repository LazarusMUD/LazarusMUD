import type { DropRow } from "./yield.js";

/**
 * The `dropsQuery` / `drops` pair (`SYS-platform-beta/loop-drops-option`; engine `net/protocol.ts`). The client asks only
 * when the sysop's LOOPDROPS option is `data`; the engine never answers in `seen` or `off`, so nothing waits on it.
 */
export interface DropsQuery {
  type: "dropsQuery";
  monsters: string[];
  /** Monster record numbers: same-name monsters drop different things (loop-drops-same-name-monsters). */
  ids?: number[];
}

export interface DropsMessage {
  type: "drops";
  monsters: Record<string, DropRow[]>;
  /** Each asked id's rows, key = the id as a decimal string; absent from an older engine. */
  ids?: Record<string, DropRow[]>;
}

/** The `ids` of a `drops` message: id (decimal string) to rows; a malformed entry is left out, anything else gives {}. */
export function parseDropsById(raw: unknown): Record<string, DropRow[]> {
  const out: Record<string, DropRow[]> = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [id, rows] of Object.entries(raw)) {
    if (!Array.isArray(rows)) continue;
    const ok = rows.filter((r): r is DropRow => typeof r?.item === "string" && typeof r?.chance === "number" && Number.isFinite(r.chance));
    out[id] = ok.map((r) => ({ item: r.item, chance: r.chance }));
  }
  return out;
}

/** The monsters of a `drops` message by lower-case name; a malformed entry is left out. */
export function parseDrops(raw: unknown): Record<string, DropRow[]> {
  const out: Record<string, DropRow[]> = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const [name, rows] of Object.entries(raw)) {
    if (!Array.isArray(rows)) continue;
    const ok = rows.filter((r): r is DropRow => typeof r?.item === "string" && typeof r?.chance === "number" && Number.isFinite(r.chance));
    out[name.toLowerCase()] = ok.map((r) => ({ item: r.item, chance: r.chance }));
  }
  return out;
}

/** The loop list's monsters not yet asked about, lower-cased and unique; `asked` is updated, so each is sent once per session. */
export function unaskedMonsters(monsters: readonly string[], asked: Set<string>): string[] {
  const fresh: string[] = [];
  for (const m of monsters) {
    const k = m.trim().toLowerCase();
    if (k && !asked.has(k)) {
      asked.add(k);
      fresh.push(k);
    }
  }
  return fresh;
}
