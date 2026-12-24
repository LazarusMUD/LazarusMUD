/**
 * Area names on the maps (SYS-platform-beta/client-map-area-labels). The small map names the current room's area; the
 * large map hangs one pill on each visited area. ADR-0021: a pill names only an area holding a room the character has
 * been in (`GameState.visitedRooms`, the engine's `visited` push), and the small map only the current room's area.
 *
 * The current area's name sits in the large map's top bar (`MapOverlay`), off the drawing. The other areas' pills are laid out
 * in screen space after the projection (so a turn, a tilt, a pan or a zoom re-runs it): each takes the nearest spot clear of
 * the drawn rooms and the other pills, or is hidden when none is near enough, and a displaced pill is joined to its anchor
 * room by a leader line (`SYS-platform-beta/map-area-label-covers-rooms`, owner 2026-12-15: no label covers a drawn room).
 * All of it is pure and tested (`areaLabels.test.ts`).
 */
import { useEffect, useState } from "react";
import { loadGameData, gameDataVersion, useGameDataVersion } from "../gameData.js";
import type { RoomAreas } from "@lazarus/automation/nav/catalog";

export const areaOf = (ra: RoomAreas | null, key: string): string | undefined => {
  const i = ra?.rooms[key];
  return i === undefined ? undefined : ra!.names[i];
};

let loading: Promise<RoomAreas | null> | null = null;
let loadedAt = -1;
/** The area table from the nav catalogue, fetched once per map-data version; null until it arrives or when the data is absent. */
export function useRoomAreas(): RoomAreas | null {
  const [ra, setRa] = useState<RoomAreas | null>(null);
  const dataVersion = useGameDataVersion(); // client-map-refetch-after-publish
  useEffect(() => {
    let live = true;
    if (loadedAt !== dataVersion) { loading = null; loadedAt = dataVersion; }
    loading ??= loadGameData<{ roomAreas?: RoomAreas }>("/data/nav.json", {}).then((c) => c.roomAreas ?? null);
    loading.then((v) => live && setRa(v));
    return () => { live = false; };
  }, [dataVersion]);
  return ra;
}

/** A visited room, in world cells (x east, y south, floor z). */
export interface AreaRoom {
  key: string;
  x: number;
  y: number;
  z: number;
}

/**
 * The visited rooms of each area on one floor, from the visited set (plus the room the character is in, which the push may
 * not have reached yet). Areas with no visited room on this floor are absent: nothing unvisited is ever named.
 */
export function groupVisited(
  ra: RoomAreas | null,
  visited: ReadonlySet<string>,
  here: string | null,
  floor: number,
  room: (key: string) => AreaRoom | undefined,
): Map<string, AreaRoom[]> {
  const out = new Map<string, AreaRoom[]>();
  if (!ra) return out;
  const add = (key: string) => {
    const a = areaOf(ra, key);
    const r = a ? room(key) : undefined;
    if (!a || !r || r.z !== floor) return;
    const list = out.get(a);
    if (list) list.push(r);
    else out.set(a, [r]);
  };
  for (const key of visited) add(key);
  if (here && !visited.has(here)) add(here);
  return out;
}

/** Where an area's pill hangs: a real visited room of the area, in the map's own units (SVG units from the player). */
export interface Anchor {
  name: string;
  key: string;
  x: number;
  y: number;
  /** Visited rooms on this floor: the heavier areas win a free spot first. */
  count: number;
}

/**
 * Each area's anchor: the visited room nearest the centroid of the area's visited rooms, both as projected on screen (so the
 * choice follows a turn or a tilt). `project` maps a cell to screen units; `origin` is subtracted (the current room's cell).
 */
export function pickAnchors(groups: ReadonlyMap<string, readonly AreaRoom[]>, project: (x: number, y: number, z: number) => [number, number], origin: [number, number]): Anchor[] {
  const out: Anchor[] = [];
  for (const [name, rooms] of groups) {
    const pts = rooms.map((r) => project(r.x, r.y, r.z));
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    let best = 0;
    let bestD = Infinity;
    pts.forEach((p, i) => {
      const d = (p[0] - cx) ** 2 + (p[1] - cy) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    out.push({ name, key: rooms[best].key, x: pts[best][0] - origin[0], y: pts[best][1] - origin[1], count: rooms.length });
  }
  return out;
}

/**
 * An area's visited rooms on one floor as projected (relative to the origin), with its whole-area anchor (`pickAnchors`). Built
 * once per visited set, floor and turn or tilt; a pan or a zoom only reads it (`viewAnchors`).
 */
export interface ProjectedArea {
  name: string;
  keys: readonly string[];
  xs: Float64Array;
  ys: Float64Array;
  home: Anchor;
}

export function projectAreas(groups: ReadonlyMap<string, readonly AreaRoom[]>, project: (x: number, y: number, z: number) => [number, number], origin: [number, number]): ProjectedArea[] {
  const homes = pickAnchors(groups, project, origin);
  let i = 0;
  const out: ProjectedArea[] = [];
  for (const [name, rooms] of groups) {
    const xs = new Float64Array(rooms.length);
    const ys = new Float64Array(rooms.length);
    rooms.forEach((r, j) => {
      const [x, y] = project(r.x, r.y, r.z);
      xs[j] = x - origin[0];
      ys[j] = y - origin[1];
    });
    out.push({ name, keys: rooms.map((r) => r.key), xs, ys, home: homes[i++] });
  }
  return out;
}

/**
 * The anchors for one view (SYS-platform-beta/client-map-area-pill-anchor-on-screen, O15): an area with visited rooms inside
 * `rect` (map units, as `projectAreas`) hangs its pill on the one of them nearest their centroid, so a big or scattered area is
 * named where the player is looking. An area with none on screen keeps its whole-area anchor (the layout leaves it out). `count` stays the area's whole visited count (the layout's tie-break).
 * One pill per area per view: two clumps of one area both in view share the pill (no-finding: one pill per spatial cluster is
 * revisited only if this leaves gaps players notice, O15 s679).
 */
export function viewAnchors(areas: readonly ProjectedArea[], rect: { x0: number; y0: number; x1: number; y1: number }): Anchor[] {
  const { x0, y0, x1, y1 } = rect;
  const out: Anchor[] = [];
  for (const a of areas) {
    const { xs, ys } = a;
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let j = 0; j < xs.length; j++) {
      const x = xs[j];
      const y = ys[j];
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) {
        n++;
        sx += x;
        sy += y;
      }
    }
    if (n === 0 || n === xs.length) {
      out.push(a.home); // all on screen: the centroid is the whole area's, so the anchor is the same room
      continue;
    }
    const cx = sx / n;
    const cy = sy / n;
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < xs.length; j++) {
      const x = xs[j];
      const y = ys[j];
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    out.push({ name: a.name, key: a.keys[best], x: xs[best], y: ys[best], count: a.home.count });
  }
  return out;
}

/** A pill's size in pixels from its text (an estimate for the bold face: the layout only needs it close). */
export function pillSize(name: string, fontPx: number): { w: number; h: number } {
  return { w: Math.ceil(name.length * fontPx * 0.62 + fontPx * 1.6), h: Math.ceil(fontPx * 1.8) };
}

export interface PillIn {
  name: string;
  /** The anchor on screen (px, from the frame's top left). */
  ax: number;
  ay: number;
  w: number;
  h: number;
  /** Tie-break: the area with more visited rooms places first. */
  count: number;
}

export interface PillOut {
  name: string;
  /** The pill's centre (px). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Only when the pill sits away from its anchor: the line from the pill's edge to the anchor (px). */
  leader?: { x1: number; y1: number; x2: number; y2: number };
}

/** The rooms the map draws, as boxes on screen (px): their centres, and half the size every one takes up. */
export interface DrawnRooms {
  xs: ArrayLike<number>;
  ys: ArrayLike<number>;
  hw: number;
  hh: number;
  /** Where the map's own origin is on screen: the search grid moves with it, so a pan never changes which spots are clear. */
  origin: { x: number; y: number };
}

export interface PillOptions {
  frame: { w: number; h: number };
  /** The drawn rooms no pill may cover; absent, none. */
  rooms?: DrawnRooms;
  /** The farthest a pill may be nudged from its home spot before it is hidden (px); 160 names six areas in ten in view with every room visited. */
  maxShift?: number;
  /** The gap kept between pills, and from the frame's edge (px). */
  gap?: number;
  /** A displacement of up to this much draws no leader (px). */
  leaderMin?: number;
}

const STEP = 8;
const ANGLES = 16;
/** The side of a square of the drawn-rooms grid (px): a room or a pill takes every square it touches, so the test errs on the clear side. */
const SQUARE = 4;

/**
 * Whether a box on screen is clear of every drawn room, in constant time: the rooms are marked on a grid of `SQUARE`s and
 * summed, so thousands of rooms cost one pass and each of the layout's few hundred tries reads four numbers.
 */
function roomsClear(rooms: DrawnRooms | undefined, frame: { w: number; h: number }): (x: number, y: number, w: number, h: number) => boolean {
  if (!rooms || rooms.xs.length === 0) return () => true;
  const phase = (v: number) => (((v % SQUARE) + SQUARE) % SQUARE) - SQUARE;
  const px = phase(rooms.origin.x);
  const py = phase(rooms.origin.y);
  const cols = Math.ceil((frame.w - px) / SQUARE) + 1;
  const rowsN = Math.ceil((frame.h - py) / SQUARE) + 1;
  const onGrid = (v: number, max: number) => Math.min(max, Math.max(0, v));
  // Marked as a difference (four corners a room), then summed twice: the first pass fills the rooms in, the second totals them.
  const wide = cols + 1;
  const sum = new Int32Array(wide * (rowsN + 1));
  for (let i = 0; i < rooms.xs.length; i++) {
    const x0 = Math.floor((rooms.xs[i] - rooms.hw - px) / SQUARE);
    const x1 = Math.ceil((rooms.xs[i] + rooms.hw - px) / SQUARE);
    const y0 = Math.floor((rooms.ys[i] - rooms.hh - py) / SQUARE);
    const y1 = Math.ceil((rooms.ys[i] + rooms.hh - py) / SQUARE);
    if (x1 <= 0 || y1 <= 0 || x0 >= cols || y0 >= rowsN) continue;
    const [a, b, c, d] = [onGrid(x0, cols), onGrid(x1, cols), onGrid(y0, rowsN), onGrid(y1, rowsN)];
    sum[c * wide + a]++;
    sum[c * wide + b]--;
    sum[d * wide + a]--;
    sum[d * wide + b]++;
  }
  const total = (taken: boolean) => {
    for (let y = 0; y <= rowsN; y++) {
      let row = 0;
      for (let x = 0; x <= cols; x++) {
        const k = y * wide + x;
        row += taken ? Number(sum[k] > 0) : sum[k];
        sum[k] = row;
      }
    }
    for (let y = 1; y <= rowsN; y++) for (let x = 0; x <= cols; x++) sum[y * wide + x] += sum[(y - 1) * wide + x];
  };
  total(false); // how many rooms take each square
  total(true); // how many taken squares lie up to and including each one
  const upTo = (x: number, y: number) => (x < 0 || y < 0 ? 0 : sum[y * wide + x]);
  return (x, y, w, h) => {
    const a = onGrid(Math.floor((x - w / 2 - px) / SQUARE), cols) - 1;
    const b = onGrid(Math.ceil((x + w / 2 - px) / SQUARE), cols) - 1;
    const c = onGrid(Math.floor((y - h / 2 - py) / SQUARE), rowsN) - 1;
    const d = onGrid(Math.ceil((y + h / 2 - py) / SQUARE), rowsN) - 1;
    return upTo(b, d) - upTo(a, d) - upTo(b, c) + upTo(a, c) === 0;
  };
}

/**
 * Places the pills, heaviest area first: each takes its home spot or the nearest free spot within `maxShift`, trying small
 * offsets round home; one with no room is hidden (it comes back once a zoom frees space) and one whose anchor is off screen is
 * left out. A pill never covers a drawn room, overlaps another or leaves the frame.
 */
export function layoutPills(items: readonly PillIn[], { frame, rooms, maxShift = 160, gap = 4, leaderMin = 6 }: PillOptions): PillOut[] {
  const placed: PillOut[] = [];
  const clear = roomsClear(items.length ? rooms : undefined, frame);
  const free = (x: number, y: number, w: number, h: number) =>
    x - w / 2 >= gap && x + w / 2 <= frame.w - gap && y - h / 2 >= gap && y + h / 2 <= frame.h - gap && clear(x, y, w, h) &&
    placed.every((p) => Math.abs(p.x - x) >= (p.w + w) / 2 + gap || Math.abs(p.y - y) >= (p.h + h) / 2 + gap);
  const clampIn = (v: number, size: number, max: number) => Math.min(max - gap - size / 2, Math.max(gap + size / 2, v));
  const order = [...items].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  for (const it of order) {
    if (it.ax < 0 || it.ax > frame.w || it.ay < 0 || it.ay > frame.h) continue;
    let spot: { x: number; y: number } | null = null;
    const home = { x: clampIn(it.ax, it.w, frame.w), y: clampIn(it.ay, it.h, frame.h) };
    search: for (let r = 0; r <= maxShift; r += STEP) {
      const n = r === 0 ? 1 : ANGLES;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const x = home.x + Math.cos(a) * r;
        const y = home.y + Math.sin(a) * r;
        if (free(x, y, it.w, it.h)) {
          spot = { x, y };
          break search;
        }
      }
    }
    if (!spot) continue;
    const out: PillOut = { name: it.name, x: spot.x, y: spot.y, w: it.w, h: it.h };
    // The pill's edge point nearest the anchor; no leader when the anchor lies under the pill or the pill is on its spot.
    const ex = Math.min(spot.x + it.w / 2, Math.max(spot.x - it.w / 2, it.ax));
    const ey = Math.min(spot.y + it.h / 2, Math.max(spot.y - it.h / 2, it.ay));
    const away = Math.hypot(spot.x - it.ax, spot.y - it.ay) > leaderMin;
    if (away && (ex !== it.ax || ey !== it.ay)) out.leader = { x1: ex, y1: ey, x2: it.ax, y2: it.ay };
    placed.push(out);
  }
  return placed;
}

/**
 * The large map's opening zoom (owner s629, `client-map-flat-look-pick` B): the player stays centred and the view zooms in
 * until the farthest of `points` (SVG units from the player) sits inside the frame's padding, so a small explored patch
 * fills a large window. `margin` (SVG units) is added to the reach, so a drawn room one step past the visited ones isn't cut
 * at the edge. It never opens wider than `floor` (a big area keeps today's start) nor closer than `ceiling`.
 */
export function openingZoom(points: readonly { x: number; y: number }[], frame: { w: number; h: number }, opts: { pad?: number; margin?: number; floor: number; ceiling: number }): number {
  const pad = opts.pad ?? 56;
  const margin = opts.margin ?? 0;
  let reachX = 0;
  let reachY = 0;
  for (const p of points) {
    reachX = Math.max(reachX, Math.abs(p.x));
    reachY = Math.max(reachY, Math.abs(p.y));
  }
  const fit = Math.min((frame.w / 2 - pad) / Math.max(reachX + margin, 1), (frame.h / 2 - pad) / Math.max(reachY + margin, 1));
  return Math.min(opts.ceiling, Math.max(opts.floor, fit));
}

/**
 * The pan (SVG units from the player) and zoom (px per unit) that fit a set of points in a frame, with padding. A single
 * room (or a tight cluster) stops at `maxZoom` rather than filling the frame.
 */
export function fitView(points: readonly { x: number; y: number }[], frame: { w: number; h: number }, opts: { pad?: number; minZoom: number; maxZoom: number; fitMax?: number }): { pan: { x: number; y: number }; zoom: number } {
  const pad = opts.pad ?? 56;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const fit = Math.min((frame.w - 2 * pad) / Math.max(x1 - x0, 1), (frame.h - 2 * pad) / Math.max(y1 - y0, 1));
  const zoom = Math.min(opts.fitMax ?? opts.maxZoom, opts.maxZoom, Math.max(opts.minZoom, fit));
  return { pan: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, zoom };
}
