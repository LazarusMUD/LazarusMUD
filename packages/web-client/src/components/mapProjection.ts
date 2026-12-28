/**
 * World cell → screen point for the map (`mmud/docs/systems/client-map.md` §5). The panel uses one fixed view: flat,
 * north up (`SYS-platform-beta/client-map-north-up`, owner s607). The overlay keeps the isometric view as an option; its
 * turn and tilt (`SYS-platform-beta/client-map-iso`) are the same projection with other parameters.
 */

export interface MapView {
  /** Quarter turns clockwise (0-3): which way north points. 0 = top right, or straight up in a flat view. */
  turn: number;
  /** 0 = straight down onto the map, 1 = isometric. */
  tilt: number;
  /** A flat, north-up view: no 45-degree turn, one floor at a time (`SYS-platform-beta/client-map-floor-stepper`). */
  flat?: boolean;
}

/** The flat view: north straight up, east right, the ground drawn as it lies. */
export const FLAT_VIEW: MapView = { turn: 0, tilt: 0, flat: true };
/** The isometric view: north toward the top right, the floors stacked. */
export const ISO_VIEW: MapView = { turn: 0, tilt: 1 };
/** The panel's view: always the same, flat and north up (client-map.md §2.4). */
export const PANEL_VIEW: MapView = FLAT_VIEW;

/** Whether a view is the flat, north-up one. */
export const isFlat = (view: MapView): boolean => view.flat === true;

/** Screen units per cell along the ground. */
export const CELL = 22;
/** Screen units one floor rises, at full tilt. */
const FLOOR_RISE = CELL * 1.6;

/** The ground plane's screen rotation and vertical squash for a view. */
function frame(view: MapView) {
  const angle = (isFlat(view) ? 0 : Math.PI / 4) + (((view.turn % 4) + 4) % 4) * (Math.PI / 2);
  return { cos: Math.cos(angle), sin: Math.sin(angle), squash: 1 - 0.5 * view.tilt, rise: FLOOR_RISE * view.tilt };
}

export type Project = (x: number, y: number, z: number) => [number, number];

/** A projector for a view: x east, y south, z up (cells) → SVG units, y down. */
export function projector(view: MapView): Project {
  const f = frame(view);
  return (x, y, z) => [
    CELL * (x * f.cos - y * f.sin),
    CELL * (x * f.sin + y * f.cos) * f.squash - z * f.rise,
  ];
}

/**
 * The inverse on one floor: a screen point (SVG units) → the world cell under it on floor `z` (x east, y south). The
 * overlay uses it to pick which rooms its panned view needs.
 */
export function unproject(view: MapView, sx: number, sy: number, z = 0): [x: number, y: number] {
  const f = frame(view);
  const u = sx / CELL;
  const v = (sy + z * f.rise) / (CELL * f.squash);
  return [u * f.cos + v * f.sin, -u * f.sin + v * f.cos];
}

/**
 * A zoom that keeps the point under the pointer still. `pan` is the view's centre (SVG units, from the player),
 * `offset` the pointer's distance from the view's centre in screen pixels, `zoom` pixels per SVG unit.
 */
export function zoomAbout(pan: { x: number; y: number }, zoom: number, next: number, offset: { x: number; y: number }) {
  const k = 1 / zoom - 1 / next;
  return { x: pan.x + offset.x * k, y: pan.y + offset.y * k };
}

/** The four corners of a room's tile (a square `size` cells wide on its floor), as an SVG points list. */
export function tile(project: Project, x: number, y: number, z: number, size: number): string {
  const h = size / 2;
  return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([dx, dy]) => project(x + dx, y + dy, z).map(round).join(",")).join(" ");
}

/** A room's tile, as a share of its cell. */
export const TILE = 0.46;
/** The way-up and way-down badges off a tile's corners reach this far past it (SVG units), as does a picked room's outline. */
const TILE_EDGE = 5;
/** Half the room a drawn tile takes on screen for a view, badges and outline included (SVG units). */
export function tileHalf(project: Project): { w: number; h: number } {
  const [ox, oy] = project(0, 0, 0);
  const h = TILE / 2;
  const at = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => project(x, y, 0));
  return { w: Math.max(...at.map((p) => Math.abs(p[0] - ox))) + TILE_EDGE, h: Math.max(...at.map((p) => Math.abs(p[1] - oy))) + TILE_EDGE };
}

export const round = (v: number) => Math.round(v * 10) / 10;

/** Where north points on screen for a view, in degrees clockwise from straight up. */
export function northAngle(view: MapView): number {
  const p = projector(view);
  const [ox, oy] = p(0, 0, 0);
  const [nx, ny] = p(0, -1, 0);
  return Math.round((Math.atan2(nx - ox, -(ny - oy)) * 180) / Math.PI) || 0;
}
