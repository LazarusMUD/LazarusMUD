/**
 * The seamless 3D map layout (`mmud/docs/systems/client-map.md` §4, `SYS-platform-beta/client-map-layout3d`):
 * one `x, y, z` cell per room over the whole world, computed once at build time from the operator's BYO data.
 *
 * The rule (§3): a box is a room, and every line between two boxes is exactly one exit, whatever its length.
 * The game's geometry isn't a flat grid, so the world is cut into rigid pieces (every line inside a piece is one
 * cell long) and the pieces are stitched together along the exits between them; those exits become the longer
 * connector lines. Nothing is ever slid into a cell its exit doesn't point at.
 *
 * Pure and deterministic (I4): the same rooms in any order give the same cells.
 */
import { oppositeDirection } from "@lazarus/engine/src/shared/directions.js";

/** One exit the layout follows: compass or up/down, to a room that exists. */
export interface LayoutEdge {
  from: number;
  to: number;
  /** The exit's direction index (`rooms-layout.ts` DIRECTIONS). */
  direction: number;
}

export interface LayoutInput {
  /** One stable key per room (`map:room`), in any order. */
  keys: readonly string[];
  edges: readonly LayoutEdge[];
  /** Rooms whose piece is seeded first (town squares). */
  seedFirst?: ReadonlySet<number>;
  /** Each room's area name (`nav/areas.ts`): pieces of one area are stitched next to each other first. */
  area?: (room: number) => string | undefined;
}

export interface LayoutReport {
  rooms: number;
  pieces: number;
  /** Exits whose two rooms aren't exactly one step apart in the exit's direction: drawn longer or bent. */
  connectors: number;
  /** Sum over connectors of the extra cells the line runs (Chebyshev distance beyond one step). */
  stretch: number;
  /** I2: two rooms in one cell. */
  sharedCells: number;
  /** I3: a two-way compass pair inside one piece that is not exactly one cell apart. */
  brokenPairs: number;
}

export interface Layout3D {
  x: Int32Array;
  y: Int32Array;
  z: Int32Array;
  /** The rigid piece each room belongs to (stable ids, seed order). */
  piece: Int32Array;
  report: LayoutReport;
}

/** Cell step per exit direction index (x east, y south, z up). */
export const STEP: Record<number, readonly [number, number, number]> = {
  0: [0, -1, 0], 1: [0, 1, 0], 2: [1, 0, 0], 3: [-1, 0, 0],
  4: [1, -1, 0], 5: [-1, -1, 0], 6: [1, 1, 0], 7: [-1, 1, 0],
  8: [0, 0, 1], 9: [0, 0, -1],
};

/** Gap left between unconnected parts of the world. */
const ISLAND_GAP = 4;
/** How far the stitch searches around a piece's ideal offset before giving up and placing it beside the world. */
// cap: internal the 3D stitch looks at most 160 cells around a piece's ideal offset
const MAX_RING = 160;

/** The eight cells around one on its floor. */
const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

/** One number per cell, exact while |x|, |y| < 2^19 and |z| < 2^6 (under 2^47 in all): far faster than a string key. */
const cellKey = (x: number, y: number, z: number) => ((x + 0x80000) * 0x100000 + (y + 0x80000)) * 0x80 + (z + 0x40);

interface Link {
  to: number;
  v: readonly [number, number, number];
  /** A two-way consistent exit: A→B one way and B→A the opposite way. */
  strong: boolean;
}

export function layout3d(input: LayoutInput): Layout3D {
  const n = input.keys.length;
  // Work in a canonical order (by key) so the input order never matters.
  const order = [...input.keys.keys()].sort((a, b) => compareKeys(input.keys[a], input.keys[b]));

  const links: Link[][] = Array.from({ length: n }, () => []);
  const has = new Set<string>();
  for (const e of input.edges) {
    if (STEP[e.direction] && e.from !== e.to) has.add(`${e.from}>${e.to}>${e.direction}`);
  }
  for (const e of input.edges) {
    const v = STEP[e.direction];
    if (!v || e.from === e.to) continue;
    const strong = has.has(`${e.to}>${e.from}>${opposite(e.direction)}`);
    links[e.from].push({ to: e.to, v, strong });
    links[e.to].push({ to: e.from, v: [-v[0], -v[1], -v[2]], strong });
  }
  const rank = new Int32Array(n);
  order.forEach((i, r) => (rank[i] = r));
  for (const list of links) list.sort((a, b) => rank[a.to] - rank[b.to] || cmpVec(a.v, b.v));

  // ---- 1. Rigid pieces -------------------------------------------------------------------------------------
  const piece = new Int32Array(n).fill(-1);
  const lx = new Int32Array(n), ly = new Int32Array(n), lz = new Int32Array(n);
  const members: number[][] = [];
  const seeds = [...order.filter((i) => input.seedFirst?.has(i)), ...order.filter((i) => !input.seedFirst?.has(i))];
  for (const seed of seeds) {
    if (piece[seed] >= 0) continue;
    const id = members.length;
    const list: number[] = [];
    members.push(list);
    const cells = new Map<number, number>();
    const take = (i: number, x: number, y: number, z: number) => {
      piece[i] = id;
      lx[i] = x; ly[i] = y; lz[i] = z;
      cells.set(cellKey(x, y, z), i);
      list.push(i);
    };
    // Two queues: two-way consistent exits are expanded first so corridors come out straight.
    const strongQ: [number, Link][] = [];
    const weakQ: [number, Link][] = [];
    let sh = 0, wh = 0;
    const enqueue = (i: number) => {
      for (const l of links[i]) if (piece[l.to] < 0) (l.strong ? strongQ : weakQ).push([i, l]);
    };
    take(seed, 0, 0, 0);
    enqueue(seed);
    while (sh < strongQ.length || wh < weakQ.length) {
      const [from, l] = sh < strongQ.length ? strongQ[sh++] : weakQ[wh++];
      const to = l.to;
      if (piece[to] >= 0) continue;
      const x = lx[from] + l.v[0], y = ly[from] + l.v[1], z = lz[from] + l.v[2];
      if (cells.has(cellKey(x, y, z))) continue;
      // Not slid: a room whose two-way exits disagree with rooms already here is left for another piece.
      let fits = true;
      for (const m of links[to]) {
        if (!m.strong || piece[m.to] !== id) continue;
        if (lx[m.to] !== x + m.v[0] || ly[m.to] !== y + m.v[1] || lz[m.to] !== z + m.v[2]) { fits = false; break; }
      }
      if (!fits) continue;
      take(to, x, y, z);
      enqueue(to);
    }
  }

  // ---- 2. Stitch ---------------------------------------------------------------------------------------------
  const P = members.length;
  const size = members.map((m) => m.length);
  const pieceArea = members.map((m) => majority(m.map((i) => input.area?.(i)).filter((a): a is string => !!a)));
  // Exits between pieces, with the offset each would like: pos(b) = pos(a) + v.
  const joins: { a: number; b: number; v: readonly [number, number, number] }[][] = Array.from({ length: P }, () => []);
  for (const i of order) {
    for (const l of links[i]) if (piece[l.to] !== piece[i]) joins[piece[l.to]].push({ a: i, b: l.to, v: l.v });
  }

  const ox = new Int32Array(P), oy = new Int32Array(P), oz = new Int32Array(P);
  const placed = new Uint8Array(P);
  /** Cell → the room in it, over every placed piece. */
  const occupied = new Map<number, number>();
  const linked = (i: number, j: number) => links[i].some((l) => l.to === j);
  let minX = 0, maxX = 0, minY = 0, worldEmpty = true;
  // A piece may touch another only where an exit joins them: a room is never boxed against an unrelated place,
  // so separate areas read as separate (a one-cell margin, waived along the joining exits).
  // The test is an AND over the piece's rooms, so the order it asks them in never changes the answer: it asks the room that
  // failed last first (spiral tries neighbouring offsets, which usually fail on the same room), and every room's own cell
  // before any margin (SYS-platform-beta/nav-data-build-time).
  const lastMiss = new Int32Array(P);
  const fitsAt = (p: number, dx: number, dy: number, dz: number) => {
    const list = members[p];
    const len = list.length;
    const start = lastMiss[p];
    for (let k = 0; k < len; k++) {
      const m = start + k < len ? start + k : start + k - len;
      const i = list[m];
      if (occupied.has(cellKey(lx[i] + dx, ly[i] + dy, lz[i] + dz))) {
        lastMiss[p] = m;
        return false;
      }
    }
    for (let k = 0; k < len; k++) {
      const m = start + k < len ? start + k : start + k - len;
      const i = list[m];
      const x = lx[i] + dx, y = ly[i] + dy, z = lz[i] + dz;
      for (const [ax, ay] of AROUND) {
        const j = occupied.get(cellKey(x + ax, y + ay, z));
        if (j !== undefined && !linked(i, j)) {
          lastMiss[p] = m;
          return false;
        }
      }
    }
    return true;
  };
  const commit = (p: number, dx: number, dy: number, dz: number) => {
    placed[p] = 1;
    ox[p] = dx; oy[p] = dy; oz[p] = dz;
    for (const i of members[p]) {
      const x = lx[i] + dx, y = ly[i] + dy;
      occupied.set(cellKey(x, y, lz[i] + dz), i);
      if (worldEmpty) { minX = maxX = x; minY = y; worldEmpty = false; }
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y);
    }
  };
  const besideWorld = (p: number): [number, number, number] => {
    if (worldEmpty) return [0, 0, 0];
    let pminX = Infinity, pminY = Infinity;
    for (const i of members[p]) { pminX = Math.min(pminX, lx[i]); pminY = Math.min(pminY, ly[i]); }
    return [maxX + ISLAND_GAP - pminX, minY - pminY, 0];
  };

  // Largest first; a placed piece's neighbours queue up, the same area and then the larger first.
  const byPriority = (a: number, b: number) => size[b] - size[a] || a - b;
  const roots = [...Array(P).keys()].sort(byPriority);
  const frontier = new MaxHeap<{ p: number; same: number }>((a, b) => a.same - b.same || -byPriority(a.p, b.p));
  for (const root of roots) {
    if (placed[root]) continue;
    const [bx, by, bz] = besideWorld(root);
    commit(root, bx, by, bz);
    const push = (p: number) => {
      for (const j of joins[p]) {
        // joins[p] holds every link from another piece into p (links run both ways), so j.a's piece is a neighbour.
        const q = piece[j.a];
        if (!placed[q]) frontier.push({ p: q, same: pieceArea[q] !== undefined && pieceArea[q] === pieceArea[p] ? 1 : 0 });
      }
    };
    push(root);
    while (frontier.size) {
      const { p } = frontier.pop()!;
      if (placed[p]) continue;
      // The ideal offset: the one most joining exits agree on (first in stable order on a tie).
      const votes = new Map<string, { n: number; at: [number, number, number] }>();
      for (const j of joins[p]) {
        const q = piece[j.a];
        if (!placed[q]) continue;
        const at: [number, number, number] = [
          lx[j.a] + ox[q] + j.v[0] - lx[j.b],
          ly[j.a] + oy[q] + j.v[1] - ly[j.b],
          lz[j.a] + oz[q] + j.v[2] - lz[j.b],
        ];
        const k = at.join(",");
        const vote = votes.get(k);
        if (vote) vote.n++;
        else votes.set(k, { n: 1, at });
      }
      let ideal: [number, number, number] | undefined;
      let best = 0;
      for (const v of votes.values()) if (v.n > best) { best = v.n; ideal = v.at; }
      const spot = ideal ? spiral(ideal, (dx, dy) => fitsAt(p, dx, dy, ideal![2])) : undefined;
      const [dx, dy, dz] = spot ? [spot[0], spot[1], ideal![2]] : besideWorld(p);
      commit(p, dx, dy, dz);
      push(p);
    }
  }

  // ---- 3. Positions and report -------------------------------------------------------------------------------
  const x = new Int32Array(n), y = new Int32Array(n), z = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const p = piece[i];
    x[i] = lx[i] + ox[p]; y[i] = ly[i] + oy[p]; z[i] = lz[i] + oz[p];
  }
  const seen = new Set<number>();
  let sharedCells = 0;
  for (let i = 0; i < n; i++) {
    const k = cellKey(x[i], y[i], z[i]);
    if (seen.has(k)) sharedCells++;
    seen.add(k);
  }
  let connectors = 0, stretch = 0, brokenPairs = 0;
  for (const e of input.edges) {
    const v = STEP[e.direction];
    if (!v || e.from === e.to) continue;
    const [dx, dy, dz] = [x[e.to] - x[e.from], y[e.to] - y[e.from], z[e.to] - z[e.from]];
    if (dx === v[0] && dy === v[1] && dz === v[2]) continue;
    connectors++;
    stretch += Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) - 1;
    if (piece[e.from] === piece[e.to] && has.has(`${e.to}>${e.from}>${opposite(e.direction)}`)) brokenPairs++;
  }
  return { x, y, z, piece, report: { rooms: n, pieces: P, connectors, stretch, sharedCells, brokenPairs } };
}

const RINGS: (readonly [number, number])[][] = [];
/** The cells of ring `r` around a point, nearest first (Euclidean), then a fixed order. */
function ring(r: number): readonly (readonly [number, number])[] {
  if (RINGS[r]) return RINGS[r];
  const cells: [number, number][] = [];
  for (let d = -r; d <= r; d++) {
    cells.push([d, -r], [d, r]);
    if (d !== -r && d !== r) cells.push([-r, d], [r, d]);
  }
  cells.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]) || a[1] - b[1] || a[0] - b[0]);
  return (RINGS[r] = cells);
}

/** The offset nearest `at` (ring by ring, a fixed order within a ring) where `ok` holds. */
function spiral(at: readonly [number, number, number], ok: (dx: number, dy: number) => boolean): [number, number] | undefined {
  const [cx, cy] = at;
  if (ok(cx, cy)) return [cx, cy];
  for (let r = 1; r <= MAX_RING; r++) for (const [dx, dy] of ring(r)) if (ok(cx + dx, cy + dy)) return [cx + dx, cy + dy];
  return undefined;
}

/** N↔S, E↔W, NE↔SW, NW↔SE, Up↔Down (the engine's name-derived reversal); -1 outside 0..9. */
function opposite(direction: number): number {
  return Number.isInteger(direction) && direction >= 0 && direction <= 9 ? oppositeDirection(direction) : -1;
}

function compareKeys(a: string, b: string): number {
  const [am, ar] = a.split(":").map(Number);
  const [bm, br] = b.split(":").map(Number);
  return am - bm || ar - br || (a < b ? -1 : a > b ? 1 : 0);
}

function cmpVec(a: readonly number[], b: readonly number[]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function majority(values: readonly string[]): string | undefined {
  const count = new Map<string, number>();
  let best: string | undefined, n = 0;
  for (const v of values) {
    const c = (count.get(v) ?? 0) + 1;
    count.set(v, c);
    if (c > n || (c === n && best !== undefined && v < best)) { best = v; n = c; }
  }
  return best;
}

/** A small binary max-heap. */
class MaxHeap<T> {
  private items: T[] = [];
  constructor(private readonly cmp: (a: T, b: T) => number) {}
  get size() { return this.items.length; }
  push(item: T) {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.cmp(a[i], a[p]) <= 0) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop(): T | undefined {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && this.cmp(a[l], a[m]) > 0) m = l;
        if (r < a.length && this.cmp(a[r], a[m]) > 0) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}
