/**
 * SYS-platform-beta/nav-gated-loop-drop-steer (owner s763, via main): a gated loop's gate key may be fetched from a monster the
 * game's drop rows say drops it, even under LOOPDROPS `seen` ("allowed as an exception for gated-loop errands").
 *
 * - The catalogue marks each loop whose lap starts behind a gate (`FamilyWhy.behindGate`) with the monsters that drop a key
 *   that gate takes (`FamilyWhy.gateDrops`, `markGateDrops`), read from the game data when the catalogue is built.
 * - Under `seen` only, a run to that loop (its approach) and the Travel window's plan for it add those monsters' lairs as B
 *   offers (`gateDropOffers`). Under `data` the engine's drop rows already give them; under `off` there is no B for anything.
 * - Plain Travel, other loops and the loop's open side keep the option as set.
 *
 * SYS-platform-beta/nav-loop-key-drop-steer (owner s769, via main: "find all keys, whether it's 1 or 1000"): a loop run under
 * `seen` goes after every key it needs, not only its gate's: a lap key, a key on the way to another key's source, a key a
 * giving phrase takes (the Room Of Change's device). The catalogue carries the droppers of every key item once (`keyDrops`,
 * `keyDropRows`: each name `carriedNeedNames` wants, with a drop row above 0), and `gateDropOffers` offers them for any loop.
 * The planner fetches only what a way needs; there is no cap on how many.
 */

import { movesOf, type RoomGraph } from "../model/stream/room-graph.js";
import type { SpawnTable } from "./catalog.js";
import type { FamilyWhy } from "./families.js";
import { carriedNeedNames, lairOffers, type KeyOffer } from "./keyDetour.js";
import type { LoopEntry } from "./loops.js";
import type { LoopDrops } from "../model/serverOptions.js";

/** One drop row for a gate key: the key's name and the monster that drops it (both lower-cased). */
export type GateDrop = NonNullable<FamilyWhy["gateDrops"]>[number];

/** The most rooms the pocket in front of a gated part may hold (`gateKeys`); a bigger one is no pocket: direct doors only. */
// cap: measured s807 sweep (mmud/docs/unsourced-rules.md "Measured s807"): 50-200 change nothing, 500 flags one more loop
export const GATE_POCKET_MAX = 100;

/**
 * The items a way takes carried (lower-cased): a key exit's item, a door's key, and (nav-errand-opener-items) a concealed exit's
 * opener item and the carried items its opener, a typed phrase or a cast needs (the bloodstone orb rubbed at Lower Caverns 8:398).
 */
function wayItems(gate: ReturnType<typeof movesOf>[number]["gate"]): string[] {
  const g = gate;
  const carried = (needs: readonly { k: string; item?: string; has?: boolean }[] | undefined) =>
    (needs ?? []).flatMap((x) => (x.k === "carry" && x.has && x.item ? [x.item] : []));
  const items = g?.k === "key" ? [g.item]
    : (g?.k === "door" || g?.k === "locked") ? (g.key ? [g.key] : [])
    : g?.k === "command" || g?.k === "spell" ? carried(g.needs)
    : g?.k === "hidden" ? (g.open ?? []).flatMap((o) => [...(o.item ? [o.item] : []), ...carried(o.needs)])
    : [];
  return [...new Set(items.map((i) => i.toLowerCase()))];
}

/** Each room's ways in: the room they come from, and the items the way takes (`wayItems`), if any. Kept per graph. */
const waysInOf = new WeakMap<RoomGraph, Map<string, { from: string; keys?: string[] }[]>>();
function waysIn(graph: RoomGraph): Map<string, { from: string; keys?: string[] }[]> {
  let out = waysInOf.get(graph);
  if (!out) {
    out = new Map();
    for (const [key, room] of graph.rooms) {
      for (const e of movesOf(room)) {
        const keys = wayItems(e.gate);
        const list = out.get(e.destKey) ?? [];
        list.push(keys.length ? { from: key, keys } : { from: key });
        out.set(e.destKey, list);
      }
    }
    waysInOf.set(graph, out);
  }
  return out;
}

/**
 * The keys a loop's gate takes (lower-cased): the keyed doors (and ways taking an item carried, `wayItems`) into its gated rooms (those not on its open side), and into the
 * pocket of keyless rooms just in front of them (Limestone Caverns: the hydra key's door opens on the Huge Pit, which leads
 * into the gated rooms). A pocket of more than `GATE_POCKET_MAX` rooms is no pocket, so only the direct doors count. None for
 * a loop that isn't behind a gate or has no open side.
 */
export function gateKeys(graph: RoomGraph, entry: Pick<LoopEntry, "why">): string[] {
  const fam = entry.why?.family;
  const open = fam?.openSide;
  if (!fam?.behindGate || !open) return [];
  const openSet = new Set(open.why?.request.within ?? []);
  const gated = (entry.why?.request.within ?? []).filter((k) => !openSet.has(k));
  const ins = waysIn(graph);
  const doorsInto = (rooms: ReadonlySet<string>) => {
    const keys = new Set<string>();
    for (const r of rooms) for (const w of ins.get(r) ?? []) if (w.keys && !rooms.has(w.from)) for (const k of w.keys) keys.add(k);
    return keys;
  };
  const direct = new Set(gated);
  const pocket = new Set(gated);
  const queue = [...gated];
  while (queue.length && pocket.size <= GATE_POCKET_MAX) {
    const r = queue.pop()!;
    for (const w of ins.get(r) ?? []) {
      if (w.keys || pocket.has(w.from) || openSet.has(w.from)) continue;
      pocket.add(w.from);
      queue.push(w.from);
    }
  }
  return [...doorsInto(pocket.size <= GATE_POCKET_MAX ? pocket : direct)].sort();
}

/** A monster's drop slots as the data has them (`monsters.json` `drops`). */
export interface DropSlot {
  itemId: number;
  chance: number;
}

/**
 * Marks each gated loop with the monsters whose drop rows (chance above 0) include a key its gate takes. Monster and item
 * names are lower-cased; a loop with no such monster is left unmarked.
 */
export function markGateDrops(
  loops: readonly LoopEntry[], graph: RoomGraph,
  monsters: readonly { name: string; drops?: readonly DropSlot[] }[], itemName: ReadonlyMap<number, string>,
): void {
  const byItem = new Map<string, string[]>();
  for (const m of monsters) {
    for (const d of m.drops ?? []) {
      const item = d.chance > 0 ? itemName.get(d.itemId)?.toLowerCase() : undefined;
      if (!item) continue;
      const list = byItem.get(item) ?? [];
      const name = m.name.toLowerCase();
      if (!list.includes(name)) list.push(name);
      byItem.set(item, list);
    }
  }
  for (const l of loops) {
    const fam = l.why?.family;
    if (!fam) continue;
    const rows = gateKeys(graph, l).flatMap((item) => (byItem.get(item) ?? []).map((monster) => ({ item, monster })));
    if (rows.length) fam.gateDrops = rows;
  }
}

/**
 * Every key item's droppers (`carriedNeedNames`: door keys, opener items, what a phrase takes, in turn), from the drop rows with
 * a chance above 0, lower-cased and sorted (nav-loop-key-drop-steer). The catalogue keeps them once as `keyDrops`.
 */
export function keyDropRows(
  graph: RoomGraph, monsters: readonly { name: string; drops?: readonly DropSlot[] }[], itemName: ReadonlyMap<number, string>,
): GateDrop[] {
  const wanted = carriedNeedNames(graph);
  const seen = new Set<string>();
  const out: GateDrop[] = [];
  for (const m of monsters) {
    for (const d of m.drops ?? []) {
      const item = d.chance > 0 ? itemName.get(d.itemId)?.toLowerCase() : undefined;
      const monster = m.name.toLowerCase();
      if (!item || !wanted.has(item) || seen.has(`${item}|${monster}`)) continue;
      seen.add(`${item}|${monster}`);
      out.push({ item, monster });
    }
  }
  return out.sort((a, b) => a.item.localeCompare(b.item) || a.monster.localeCompare(b.monster));
}

/**
 * The lairs of a loop's key droppers as B offers, under LOOPDROPS `seen` only (`data` has them already, `off` none): a gated
 * loop's gate-key droppers, and every key item's (`keyDrops`, nav-loop-key-drop-steer, owner s769) for any loop. A monster
 * the player set to avoid, ignore or leave is left out, as `lairOffers` does.
 */
export function gateDropOffers(
  entry: Pick<LoopEntry, "why">, mode: LoopDrops, table: SpawnTable | undefined,
  rule: (monster: string) => string | undefined = () => undefined, keyDrops: readonly GateDrop[] = [],
): KeyOffer[] {
  const all = [...(entry.why?.family?.behindGate ? entry.why.family.gateDrops ?? [] : []), ...keyDrops];
  const rows = all.filter((r, i) => all.findIndex((x) => x.item === r.item && x.monster === r.monster) === i);
  if (mode !== "seen" || !rows.length) return [];
  const data: Record<string, { item: string; chance: number }[]> = {};
  for (const r of rows) (data[r.monster] ??= []).push({ item: r.item, chance: 1 });
  return lairOffers("data", new Set(rows.map((r) => r.item)), table, {}, data, rule);
}
