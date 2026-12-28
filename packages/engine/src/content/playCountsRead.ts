// SYS-platform-beta/editor-telemetry-map T1b (design mmud/docs/ideas/editor-experience.md §19.3): the add-on API's read of a
// world's play counts (addon-api 2.11.0 PlayCountsService). Core owns the file (platform/playCounts.ts writes it); the editor
// asks through here, read-only, and turns rooms into its own areas itself.
import { existsSync } from "node:fs";
import type { PlayCount, PlayCountMeasure, PlayCountsAsk, PlayCountsService, WorldId } from "@lazarus/addon-api";
import { DAY, PLAY_MEASURES, PlayCountsStore, playCountsPathFor, type PlayRow } from "../platform/playCounts.js";

/** A stored row's bucket as the API's fields; undefined for a bucket that is not its measure's shape. */
export function playCountOf(r: PlayRow): PlayCount | undefined {
  const p = r.bucket.split(" ");
  const room = (s: string | undefined) => (s !== undefined && /^\d+\/\d+$/.test(s) ? s : undefined);
  const tagged = (s: string | undefined, tag: string) => (s !== undefined && new RegExp(`^${tag}\\d+$`).test(s) ? Number(s.slice(1)) : undefined);
  const base = { measure: r.measure, value: r.value };
  switch (r.measure) {
    case "visit": return p.length === 1 && room(p[0]) ? { ...base, room: p[0] } : undefined;
    case "kill": {
      const m = tagged(p[1], "m");
      return p.length === 2 && room(p[0]) && m !== undefined ? { ...base, room: p[0], monster: m } : undefined;
    }
    case "death": {
      if (p.length !== 2 || !room(p[0])) return undefined;
      if (p[1] === "other") return { ...base, room: p[0], other: true };
      const m = tagged(p[1], "m");
      return m !== undefined ? { ...base, room: p[0], monster: m } : undefined;
    }
    case "pickup": {
      const i = tagged(p[0], "i");
      return p.length === 2 && i !== undefined && room(p[1]) ? { ...base, item: i, room: p[1] } : undefined;
    }
    case "quest": {
      const b = tagged(p[0], "b");
      return p.length === 3 && b !== undefined && /^\d+$/.test(p[1]!) && /^\d+$/.test(p[2]!)
        ? { ...base, block: b, part: Number(p[1]), line: Number(p[2]) } : undefined;
    }
  }
}

/** Opens the world's file read-only for one read; null when the world has none yet. */
function open(dbOf: (w: WorldId) => string | undefined, world: WorldId): PlayCountsStore | null {
  const db = dbOf(world);
  if (!db) return null;
  const path = playCountsPathFor(db);
  if (!existsSync(path)) return null;
  return new PlayCountsStore(path, true);
}

export function playCountsService(dbOf: (w: WorldId) => string | undefined): PlayCountsService {
  return {
    read(world, ask: PlayCountsAsk = {}) {
      for (const d of [ask.from, ask.to]) if (d !== undefined && !DAY.test(d)) return { ok: false, message: `"${d}" is not a day. Write it as 2026-12-10.` };
      const bad = ask.measures?.find((m) => !PLAY_MEASURES.includes(m));
      if (bad !== undefined) return { ok: false, message: `"${bad}" is not a count. Ask for ${PLAY_MEASURES.join(", ")}.` };
      const store = open(dbOf, world);
      if (!store) return { ok: true, counts: [] };
      let rows: PlayRow[];
      try {
        rows = store.read({ from: ask.from, to: ask.to, measures: ask.measures as PlayCountMeasure[] | undefined });
      } finally {
        store.close();
      }
      const rooms = ask.rooms && new Set(ask.rooms);
      const items = ask.items && new Set(ask.items);
      const blocks = ask.blocks && new Set(ask.blocks);
      const counts: PlayCount[] = [];
      for (const r of rows) {
        const c = playCountOf(r);
        if (!c) continue;
        if (rooms && (c.room === undefined || !rooms.has(c.room))) continue;
        if (items && (c.item === undefined || !items.has(c.item))) continue;
        if (blocks && (c.block === undefined || !blocks.has(c.block))) continue;
        counts.push(c);
      }
      return { ok: true, counts };
    },
    days(world) {
      const store = open(dbOf, world);
      if (!store) return null;
      try { return store.days(); } finally { store.close(); }
    },
  };
}
