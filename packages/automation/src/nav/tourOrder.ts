/**
 * The lap order of a Complete loop (no step cap): owner s725 ("'better' is fine then") after the P91 step-count study
 * (docs/local/P91-tour-audit.txt). The greedy `tour` (always on to the nearest room left) walks 49,048 steps over the 256
 * Complete loops; this order walks 44,328 (-9.6%), never longer and never a room fewer, for about 4 s more catalogue build.
 * The 60-step parts stay greedy (no gain there).
 *
 * How: a cost table between the anchor and every target (planRoute's exit costs on a compact typed-array graph, so it is
 * cheap), three starting orders (a spanning-tree walk, nearest child first; nearest first on the table; greedy's own lap), each improved by 2-opt and
 * Or-opt moves; the cheaper one is walked with real `planRoute` legs (`realise`), so every step is one the runner takes.
 * Kept only when it covers as many rooms as greedy's lap and costs no more.
 */
import { exitLands, movesOf, type RoomGraph } from "../model/stream/room-graph.js";
import { isRoute, judgeExit, planRoute, type RouteStep, type Traveller } from "./route.js";

export type TourResult = { steps: RouteStep[]; cost: number };

const BIG = 1e9;
/** Neighbours per target that a 2-opt / Or-opt move may join it to. */
const NEIGHBOURS = 12;
/** Improvement passes per start: a bound, never reached on the shipped catalogue (it stops at a local best first). */
// cap: safety: the most any start used in the s807 sweep was 402 (mmud/docs/unsourced-rules.md "Measured s807")
const MAX_PASSES = 20_000;
// cap: engineering first size of a traveller's move arrays (they double as rooms are judged)
const MOVES_START = 256;

/**
 * A traveller's walkable graph: room ids, and each room's moves (judgeExit's costs and landings) judged the first time a search
 * leaves it. The moves of every judged room sit in one pair of growing arrays (`to`, `w`), room `u`'s at `at[u]` for `n[u]`
 * entries (`at[u]` -1 = not judged yet): a pair of small typed arrays per room cost the catalogue build ~90 MB on the vanilla
 * world (SYS-platform-beta/map-build-heap-scales-with-world).
 */
type Compact = { id: Map<string, number>; keys: string[]; at: Int32Array; n: Int32Array; to: Int32Array; w: Float64Array; used: number };
const compactCache = new WeakMap<RoomGraph, Map<string, Compact>>();
const idsCache = new WeakMap<RoomGraph, { id: Map<string, number>; keys: string[] }>();

function whoKey(who: Traveller): string {
  return JSON.stringify(who, (_k, v) => (v instanceof Set ? [...v].sort() : v instanceof Map ? [...v].sort() : v));
}

function compact(graph: RoomGraph, who: Traveller): Compact {
  let byWho = compactCache.get(graph);
  if (!byWho) compactCache.set(graph, (byWho = new Map()));
  const key = whoKey(who);
  const hit = byWho.get(key);
  if (hit) return hit;
  let ids = idsCache.get(graph);
  if (!ids) {
    const id = new Map<string, number>();
    for (const k of graph.rooms.keys()) id.set(k, id.size);
    idsCache.set(graph, (ids = { id, keys: [...graph.rooms.keys()] }));
  }
  const rooms = ids.keys.length;
  const c: Compact = { id: ids.id, keys: ids.keys, at: new Int32Array(rooms).fill(-1), n: new Int32Array(rooms), to: new Int32Array(MOVES_START), w: new Float64Array(MOVES_START), used: 0 };
  byWho.set(key, c);
  return c;
}

/** Judges room `u`'s moves for this traveller once, in exit order (the eager table's order, so every search settles alike); returns where they start in `c.to` / `c.w`. */
function outOf(graph: RoomGraph, c: Compact, u: number, who: Traveller): number {
  const hit = c.at[u];
  if (hit >= 0) return hit;
  const from = c.keys[u];
  const start = c.used;
  for (const exit of movesOf(graph.rooms.get(from)!)) {
    const t = exitLands(exit);
    if (t === from || !graph.rooms.has(t)) continue;
    const j = judgeExit(exit, who) as { move?: unknown; lands?: string; cost: number };
    if (!("move" in j)) continue;
    const at = j.lands ?? t;
    if (at === from || !c.id.has(at)) continue;
    if (c.used === c.to.length) {
      const to = new Int32Array(c.used * 2); to.set(c.to); c.to = to;
      const w = new Float64Array(c.used * 2); w.set(c.w); c.w = w;
    }
    c.to[c.used] = c.id.get(at)!;
    c.w[c.used++] = j.cost;
  }
  c.n[u] = c.used - start;
  return (c.at[u] = start);
}

/** Cost table between `nodes` (row = from): one Dijkstra per source, stopped once every node is settled. Guides the order only. */
function costTable(graph: RoomGraph, nodes: readonly string[], who: Traveller): Float64Array {
  const c = compact(graph, who);
  const n = nodes.length;
  const N = c.id.size;
  const D = new Float64Array(n * n).fill(BIG);
  const slot = new Int32Array(N).fill(-1);
  nodes.forEach((k, i) => {
    const v = c.id.get(k);
    if (v !== undefined) slot[v] = i;
  });
  const dist = new Float64Array(N).fill(Infinity);
  const touched: number[] = [];
  let hk = new Float64Array(1024);
  let hv = new Int32Array(1024);
  let hs = 0;
  const push = (k: number, v: number) => {
    if (hs === hk.length) {
      const a = new Float64Array(hs * 2); a.set(hk); hk = a;
      const b = new Int32Array(hs * 2); b.set(hv); hv = b;
    }
    let i = hs++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p] <= k) break;
      hk[i] = hk[p]; hv[i] = hv[p]; i = p;
    }
    hk[i] = k; hv[i] = v;
  };
  let k = 0, u = 0; // the entry `pop` took
  const pop = () => {
    k = hk[0]; u = hv[0];
    const lk = hk[--hs], lv = hv[hs];
    let i = 0;
    for (;;) {
      let m = 2 * i + 1;
      if (m >= hs) break;
      if (m + 1 < hs && hk[m + 1] < hk[m]) m++;
      if (hk[m] >= lk) break;
      hk[i] = hk[m]; hv[i] = hv[m]; i = m;
    }
    hk[i] = lk; hv[i] = lv;
  };
  let left0 = n;
  for (let s = 0; s < n; s++) {
    const src = c.id.get(nodes[s]);
    if (s === 1) {
      // Rows and columns of rooms the anchor can't reach are dropped (betterOrder), so later searches stop at the rest.
      left0 = 0;
      for (let i = 0; i < n; i++) {
        const v = c.id.get(nodes[i]);
        if (v === undefined) continue;
        if (D[i] < BIG) left0++;
        else slot[v] = -1;
      }
    }
    if (src === undefined) continue;
    if (s > 0 && !(D[s] < BIG)) continue;
    for (const t of touched) dist[t] = Infinity;
    touched.length = 0;
    hs = 0;
    dist[src] = 0; touched.push(src); push(0, src);
    let left = left0;
    while (hs > 0 && left > 0) {
      pop();
      if (k > dist[u]) continue;
      if (slot[u] >= 0) { D[s * n + slot[u]] = k; left--; }
      const first = outOf(graph, c, u, who);
      const to = c.to, w = c.w; // read after outOf: judging a room can grow them
      for (let e = first, end = first + c.n[u]; e < end; e++) {
        const v = to[e], nk = k + w[e];
        if (nk < dist[v]) {
          if (dist[v] === Infinity) touched.push(v);
          dist[v] = nk;
          push(nk, v);
        }
      }
    }
  }
  return D;
}

function orderCost(D: Float64Array, n: number, o: readonly number[]): number {
  let c = 0;
  for (let i = 0; i < o.length; i++) c += D[o[i] * n + o[(i + 1) % o.length]];
  return c;
}

/** A spanning tree (Prim on the round-trip cost) walked depth first from the anchor, nearest child first. */
function treeOrder(D: Float64Array, n: number): number[] {
  const sym = (a: number, b: number) => Math.min(D[a * n + b] + D[b * n + a], BIG);
  const inTree = new Uint8Array(n);
  const key = new Float64Array(n).fill(Infinity);
  const par = new Int32Array(n).fill(-1);
  key[0] = 0;
  for (let it = 0; it < n; it++) {
    let u = -1, best = Infinity;
    for (let v = 0; v < n; v++) if (!inTree[v] && key[v] < best) { best = key[v]; u = v; }
    if (u < 0) break;
    inTree[u] = 1;
    for (let v = 0; v < n; v++) if (!inTree[v]) { const w = sym(u, v); if (w < key[v]) { key[v] = w; par[v] = u; } }
  }
  const kids: number[][] = Array.from({ length: n }, () => []);
  for (let v = 1; v < n; v++) if (par[v] >= 0) kids[par[v]].push(v);
  const out: number[] = [];
  const stack = [0];
  while (stack.length) {
    const u = stack.pop()!;
    out.push(u);
    stack.push(...kids[u].sort((a, b) => sym(u, b) - sym(u, a)));
  }
  return out;
}

/** Nearest first on the cost table. */
function nearestOrder(D: Float64Array, n: number): number[] {
  const seen = new Uint8Array(n);
  const o = [0];
  seen[0] = 1;
  let at = 0;
  for (let k = 1; k < n; k++) {
    let b = -1, bc = Infinity;
    for (let v = 0; v < n; v++) if (!seen[v] && D[at * n + v] < bc) { bc = D[at * n + v]; b = v; }
    seen[b] = 1; o.push(b); at = b;
  }
  return o;
}

/**
 * Each target's NEIGHBOURS nearest others by the cheaper way between them, nearest first, ties by index (what a stable
 * sort of every other target, then the first NEIGHBOURS, gives).
 */
function neighbours(D: Float64Array, n: number): Int32Array[] {
  const out: Int32Array[] = [];
  const k = Math.min(NEIGHBOURS, n - 1);
  const bv = new Int32Array(k);
  const bd = new Float64Array(k);
  for (let u = 0; u < n; u++) {
    let len = 0;
    for (let v = 0; v < n; v++) {
      if (v === u) continue;
      const x = Math.min(D[u * n + v], D[v * n + u]);
      if (len === k && !(x < bd[k - 1])) continue;
      let i = len < k ? len++ : k - 1;
      while (i > 0 && x < bd[i - 1]) { bd[i] = bd[i - 1]; bv[i] = bv[i - 1]; i--; }
      bd[i] = x; bv[i] = v;
    }
    out.push(bv.slice(0, len));
  }
  return out;
}

/** 2-opt (asymmetric: a reversed stretch is costed both ways) and Or-opt (move 1-3 targets), first improvement, anchor fixed first. */
function improve(D: Float64Array, n: number, order: readonly number[], nb: readonly Int32Array[]): number[] {
  const o = order.slice();
  const m = o.length;
  if (m < 4) return o;
  const d = (a: number, b: number) => D[a * n + b];
  const pos = new Int32Array(n);
  const F = new Float64Array(m + 1); // forward cost along o up to i
  const B = new Float64Array(m + 1); // the same stretch walked backwards
  const rebuild = () => {
    for (let i = 0; i < m; i++) pos[o[i]] = i;
    for (let i = 0; i < m - 1; i++) { F[i + 1] = F[i] + d(o[i], o[i + 1]); B[i + 1] = B[i] + d(o[i + 1], o[i]); }
  };
  const at = (i: number) => o[(i + m) % m];
  rebuild();
  let improved = true;
  for (let pass = 0; improved && pass < MAX_PASSES; pass++) {
    improved = false;
    for (let i = 0; i < m && !improved; i++) {
      const a = o[i], a1 = at(i + 1);
      for (const c of nb[a]) {
        const j = pos[c];
        if (j <= i + 1 || j > m - 1) continue;
        const c1 = at(j + 1);
        const delta = d(a, c) + d(a1, c1) - d(a, a1) - d(c, c1) + (B[j] - B[i + 1]) - (F[j] - F[i + 1]);
        if (delta < -1e-9) {
          const seg = o.slice(i + 1, j + 1).reverse();
          o.splice(i + 1, seg.length, ...seg);
          rebuild();
          improved = true;
          break;
        }
      }
    }
    if (improved) continue;
    for (let L = 1; L <= 3 && !improved; L++) {
      for (let s = 1; s + L - 1 < m && !improved; s++) {
        const e = s + L - 1;
        const p = o[s - 1], q = at(e + 1), x = o[s], y = o[e];
        const segF = F[e] - F[s], segB = B[e] - B[s];
        const removeGain = d(p, x) + d(y, q) - d(p, q);
        for (const c of new Set([...nb[x], ...nb[y]])) {
          for (const j of [pos[c], pos[c] - 1]) {
            if (j < 0 || (j >= s - 1 && j <= e)) continue;
            const u = o[j], w = at(j + 1);
            const add1 = d(u, x) + d(y, w) - d(u, w);
            const add2 = d(u, y) + d(x, w) - d(u, w) + (segB - segF);
            if (Math.min(add1, add2) - removeGain < -1e-9) {
              const seg = o.slice(s, e + 1);
              const ins = add2 < add1 ? seg.reverse() : seg;
              o.splice(s, L);
              o.splice((j > e ? j - L : j) + 1, 0, ...ins);
              rebuild();
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
      }
    }
  }
  return o;
}

/** Walks an order of target rooms with planRoute legs, skipping targets already passed, then home. */
export function realise(graph: RoomGraph, anchor: string, order: readonly string[], who: Traveller): TourResult | null {
  const seen = new Set([anchor]);
  const steps: RouteStep[] = [];
  let cost = 0;
  let at = anchor;
  for (const t of order) {
    if (seen.has(t)) continue;
    const leg = planRoute(graph, at, t, who);
    if (!isRoute(leg)) continue;
    steps.push(...leg.steps);
    cost += leg.cost;
    for (const s of leg.steps) seen.add(s.to);
    at = t;
  }
  if (at === anchor) return null;
  const home = planRoute(graph, at, anchor, who);
  if (!isRoute(home)) return null;
  steps.push(...home.steps);
  return { steps, cost: cost + home.cost };
}

/** The better order of `rooms` from `anchor` (targets reachable both ways only), seeded with greedy's order when given. */
export function betterOrder(graph: RoomGraph, anchor: string, rooms: readonly string[], who: Traveller, seed?: readonly string[]): string[] {
  const nodes = [anchor, ...new Set(rooms.filter((r) => r !== anchor))];
  const D0 = costTable(graph, nodes, who);
  const n0 = nodes.length;
  const keep = [0];
  for (let i = 1; i < n0; i++) if (D0[i] < BIG && D0[i * n0] < BIG) keep.push(i);
  const kept = keep.map((i) => nodes[i]);
  const n = keep.length;
  const D = new Float64Array(n * n);
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) D[a * n + b] = D0[keep[a] * n0 + keep[b]];
  const starts = [treeOrder(D, n), nearestOrder(D, n)];
  if (seed) {
    const idx = new Map(kept.map((k, i) => [k, i]));
    const o = [0];
    const has = new Uint8Array(n);
    has[0] = 1;
    for (const k of seed) { const i = idx.get(k); if (i !== undefined && !has[i]) { has[i] = 1; o.push(i); } }
    for (let i = 0; i < n; i++) if (!has[i]) o.push(i);
    starts.push(o);
  }
  let best = starts[0];
  let bestCost = Infinity;
  const nb = n >= 4 ? neighbours(D, n) : [];
  for (const s of starts) {
    const o = improve(D, n, s, nb);
    const c = orderCost(D, n, o);
    if (c < bestCost) { bestCost = c; best = o; }
  }
  return best.slice(1).map((i) => kept[i]);
}

/** The better lap, or greedy's when that covers more of `rooms` or costs less. */
export function betterTour(graph: RoomGraph, anchor: string, rooms: readonly string[], who: Traveller, greedy: TourResult | null): TourResult | null {
  const set = new Set(rooms);
  const seed = greedy ? [...new Set(greedy.steps.map((s) => s.to))].filter((k) => set.has(k)) : undefined;
  const mine = realise(graph, anchor, betterOrder(graph, anchor, rooms, who, seed), who);
  if (!greedy) return mine;
  if (!mine) return greedy;
  const cover = (r: TourResult) => new Set(r.steps.map((s) => s.to).filter((k) => set.has(k))).size;
  return cover(mine) >= cover(greedy) && mine.cost <= greedy.cost ? mine : greedy;
}
