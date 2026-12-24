import { Icon } from "./Icon.js";
import { useMemo, useRef, useEffect, useState, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import type { RoomTracker, PositionedRoom } from "../stream/room-tracker.js";
import type { RoomExit, RoomNode } from "@lazarus/automation/model/stream/room-graph";
import { DIRECTIONS, SKIP_EXIT_TYPES, type Landmark } from "@lazarus/automation/model/stream/rooms-layout";
import { STEP } from "@lazarus/automation/model/stream/layout3d";
import { CELL, PANEL_VIEW, TILE, isFlat, projector, round, tile, type MapView, type Project } from "./mapProjection.js";
import { NorthMark } from "./NorthMark.js";

/** What the map may show, and what it marks: shared by the panel and the overlay (`MapOverlay.tsx`). */
export interface MapContent {
  /** The room (`map:room`) the character died in and has not recovered from: marked on the map. */
  deathRoom?: string | null;
  /** The marker's hover line: a hang-up's (runner-hangup-gear-recovery) differs from a death's. Default "You died here". */
  deathLabel?: string;
  /** Whether the map may draw this exit (`client-map-secrets-found`: hidden exits only once found). Default: all. */
  exitShown?: (room: RoomNode, exit: RoomExit) => boolean;
  /** Whether the map may show this room (`client-map-secrets-found`: not behind an unfound secret). Default: all. */
  roomShown?: (key: string) => boolean;
  /** Room pairs (`pairKey`) on the active travel route or loop: their drawn lines are marked, nothing else is added. */
  route?: ReadonlySet<string>;
  /** The rooms entered, oldest first (`nav/trail.ts` `walkedTo`): a chevron on each of the last five exits walked (`map-trail-heading`). */
  trail?: readonly string[];
}

interface MinimapProps extends MapContent {
  currentRoomId: string | null;
  roomTracker: RefObject<RoomTracker | null>;
  view?: MapView;
  /** Tapping the panel opens the overlay (`SYS-platform-beta/client-map-expand`); absent, the panel is inert. */
  onOpen?: () => void;
  /** The current room's area name (`nav/areaLabels.ts`), shown in a pill inside the map's top edge; absent, none. */
  area?: string | null;
  /** Its own zoom, kept under this key and starting at `startZoom` (the Vellum Map leaf, a larger box); absent, the panel's. */
  zoomStore?: { key: string; start: (typeof MINIMAP_ZOOMS)[number] };
}

/** The small map's zoom steps (SYS-platform-beta/client-minimap-facing-zoom): 1 = the cells the box's width fits. */
export const MINIMAP_ZOOMS = [0.5, 0.7, 1, 1.4, 2] as const;
const ZOOM_KEY = "lazarusmud.minimapZoom";
/** The step kept from the last visit (this browser only), else 1. */
function storedZoom(key = ZOOM_KEY, start = 1): number {
  try {
    const n = Number(localStorage.getItem(key));
    return (MINIMAP_ZOOMS as readonly number[]).includes(n) ? n : start;
  } catch {
    return 1;
  }
}

/** An exit whose room isn't drawn runs this far (cells) toward it. */
const STUB = 0.35;
/** Where a connector bends (cells along the exit's own direction), so it leaves the room the way the exit does. */
const BEND = 0.4;

/** The key of a pair of rooms, the same both ways round. */
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** The room pairs a walked path and a loop's lap step between (the lap closes on its first room). */
export function routePairs(path: readonly string[] = [], loop: readonly string[] = []): Set<string> {
  const out = new Set<string>();
  for (let i = 1; i < path.length; i++) if (path[i] !== path[i - 1]) out.add(pairKey(path[i - 1], path[i]));
  for (let i = 0; i < loop.length; i++) {
    const next = loop[(i + 1) % loop.length];
    if (next !== loop[i]) out.add(pairKey(loop[i], next));
  }
  return out;
}

/**
 * The panel map (`mmud/docs/systems/client-map.md` §5): the world map's fixed cells around the player in a fixed flat,
 * north-up view (`SYS-platform-beta/client-map-north-up`): the player's floor alone, a triangle badge on a room with a way
 * up or down. (An isometric `view` draws the floors just above and below faint.) On a move the view glides
 * along the line walked (a CSS transition on the camera), so a long connector reads as a corridor, not a skip.
 */
export function Minimap({ currentRoomId, roomTracker, view = PANEL_VIEW, onOpen, area, zoomStore, ...content }: MinimapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(300);
  const [containerHeight, setContainerHeight] = useState(0);
  /** A round panel (a skin sets `--minimap-round: 1` on `.mapbox`, hud does): the trail keeps inside its circle. */
  const [roundPanel, setRound] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
        setContainerHeight(entry.contentRect.height);
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Read after every render: a skin switch changes it without a resize (an unchanged value doesn't re-render).
  useEffect(() => {
    const el = containerRef.current;
    if (el) setRound(getComputedStyle(el).getPropertyValue("--minimap-round").trim() === "1");
  });

  const [zoom, setZoomState] = useState(() => storedZoom(zoomStore?.key, zoomStore?.start));
  const step = (dir: 1 | -1) => {
    const i = MINIMAP_ZOOMS.indexOf(zoom as (typeof MINIMAP_ZOOMS)[number]) + dir;
    const next = MINIMAP_ZOOMS[Math.max(0, Math.min(MINIMAP_ZOOMS.length - 1, i))];
    setZoomState(next);
    try {
      localStorage.setItem(zoomStore?.key ?? ZOOM_KEY, String(next));
    } catch {
      // A blocked store: the zoom lasts this visit only.
    }
  };
  // Zoomed out shows more rooms round the player; zoomed in, fewer and larger.
  const radius = Math.max(3, Math.min(14, Math.floor(containerWidth / (CELL * 2.2) / zoom)));
  const project = useMemo(() => projector(view), [view]);
  const { roomShown } = content;

  const tracker = roomTracker.current;
  const here = currentRoomId ? tracker?.currentRoom : undefined;
  const rooms = useMemo(
    () => (currentRoomId && tracker ? tracker.getNeighborhood(radius).filter((r) => r.isCurrent || !roomShown || roomShown(r.room.key)) : []),
    [currentRoomId, tracker, radius, roomShown],
  );

  const opens = onOpen
    ? {
        role: "button",
        tabIndex: 0,
        "aria-label": "Open the Map",
        title: "Open the Map",
        onClick: onOpen,
        onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen();
          } else if (e.key === "+" || e.key === "=" || e.key === "-") {
            e.preventDefault();
            step(e.key === "-" ? -1 : 1);
          }
        },
      }
    : {};

  if (!here || !tracker || rooms.length === 0) {
    return (
      <div ref={containerRef} className="minimap-container">
        <div className="panel-placeholder">Walk to fill in the map</div>
      </div>
    );
  }

  const size = ((Math.max(4, Math.min(8, Math.floor(containerWidth / (CELL * 2.2)))) * 2 + 1) * CELL * 1.2) / zoom;
  // The view keeps the box's shape at the width's scale, so the current room sits in the box's middle: a square view in a
  // short, wide box (the phone's Map tab at tablet width, bugs #9) ran past its bottom with the room below the fold.
  const tall = containerWidth > 0 && containerHeight > 0 ? size * (containerHeight / containerWidth) : size;
  const at = MINIMAP_ZOOMS.indexOf(zoom as (typeof MINIMAP_ZOOMS)[number]);
  // The circle the round panel shows, in view units: the box's short side at the width's scale, less a border's room.
  const circle = roundPanel && containerWidth > 0 ? (Math.min(containerWidth, containerHeight || containerWidth) / 2 - 4) * (size / containerWidth) : undefined;
  return (
    <>
      <div ref={containerRef} className={`minimap-container${onOpen ? " minimap-opens" : ""}`} {...opens}>
        <MapScene
          rooms={rooms} tracker={tracker} here={here} project={project} flat={isFlat(view)} {...content} fill trailWithin={circle}
          viewBox={`${round(-size / 2)} ${round(-tall / 2)} ${round(size)} ${round(tall)}`}
        />
      </div>
      <NorthMark view={view} className="minimap-north" />
      {area && <div className="minimap-area" title="The area you are in">{area}</div>}
      <div className="minimap-zoom">
        <button type="button" className="tbtn" aria-label="Zoom the Small Map Out" title="Zoom Out (-)" disabled={at <= 0} onClick={() => step(-1)}><Icon name="minus" className="zoom-icon" /></button>
        <button type="button" className="tbtn" aria-label="Zoom the Small Map In" title="Zoom In (+)" disabled={at >= MINIMAP_ZOOMS.length - 1} onClick={() => step(1)}><Icon name="plus" className="zoom-icon" /></button>
      </div>
    </>
  );
}

/** The drawing itself, around the player: lines first, then rooms in painter's order. */
export function MapScene({ rooms: all, tracker, here, project, viewBox, fill = false, deathRoom = null, deathLabel, exitShown, roomShown, route, selected = null, trail, highlight, flat = false, floorZ, trailWithin }: MapContent & {
  rooms: readonly PositionedRoom[];
  tracker: RoomTracker;
  here: RoomNode;
  project: Project;
  viewBox: string;
  /** The room picked in the overlay, marked. */
  selected?: string | null;
  /** Fill the container's height too (the minimap, whose view takes the box's shape). */
  fill?: boolean;
  /** Rooms marked for a moment (the overlay's area pill was tapped: the area's visited rooms). */
  highlight?: ReadonlySet<string>;
  /** A flat view (`client-map-floor-stepper`): one floor only, badges where a room has a way up or down, no vertical lines. */
  flat?: boolean;
  /** The floor the view is on (the focus floor of `rooms`); the player's own when absent. */
  floorZ?: number;
  /** A round panel's radius in view units round the player: a chevron that would cross it is left out (owner s629). */
  trailWithin?: number;
}) {
  const [cx, cy] = project(here.x, here.y, here.z);
  const z0 = floorZ ?? here.z;
  const rooms = flat ? all.filter((pr) => pr.floor === 0) : all;
  const lines = new Map<string, DrawnLine>();
  const edges = drawEdges(rooms, tracker.roomGraph.rooms, here, project, exitShown, roomShown, route, flat, z0, lines);
  const chevrons = trailChevrons(trail, lines, project, trailWithin === undefined ? undefined : { at: [cx, cy], r: trailWithin });
  // Painter's order: the faint floors first, then the player's; within a floor, back to front.
  const depth = (pr: PositionedRoom) => project(pr.room.x, pr.room.y, 0)[1];
  const order = [...rooms].sort((a, b) => Math.abs(b.floor) - Math.abs(a.floor) || a.floor - b.floor || depth(a) - depth(b));
  return (
    <svg width="100%" {...(fill ? { height: "100%" } : {})} viewBox={viewBox} className="minimap-svg" data-floor={z0}>
      <g className="minimap-camera" style={{ transform: `translate(${round(-cx)}px, ${round(-cy)}px)` }}>
        {edges}
        {order.map((pr) => (
          <MinimapNode key={pr.room.key} pr={pr} project={project} died={pr.room.key === deathRoom} diedLabel={deathLabel} selected={pr.room.key === selected} area={highlight?.has(pr.room.key) ?? false}
            ways={flat ? wayExits(pr.room, here, exitShown, roomShown) : undefined} />
        ))}
        {chevrons}
      </g>
    </svg>
  );
}

/**
 * Every drawn exit, once per pair of rooms (client-map.md §3, I1): a straight line when the room sits one step
 * along the exit; otherwise a connector that leaves along the exit's direction and bends once to its room (drawn
 * even past the radius: the view clips it). An exit whose room is off the shown floors ends in a short stub.
 */
function drawEdges(
  rooms: readonly PositionedRoom[],
  all: ReadonlyMap<string, RoomNode>,
  here: RoomNode,
  project: Project,
  exitShown: MinimapProps["exitShown"],
  roomShown: MinimapProps["roomShown"],
  route: ReadonlySet<string> | undefined,
  flat = false,
  z0 = here.z,
  lines?: Map<string, DrawnLine>,
): ReactElement[] {
  const drawn = new Set<string>();
  const out: ReactElement[] = [];
  for (const pr of rooms) {
    const a = pr.room;
    for (const exit of a.exits) {
      const v = STEP[DIRECTIONS.indexOf(exit.direction)];
      if (!v || SKIP_EXIT_TYPES.has(exit.exitType) || exit.destKey === a.key) continue;
      // Flat: a way up or down is a badge on the room, not a line (it would draw as a point).
      if (flat && v[2] !== 0) continue;
      if (exitShown && !exitShown(a, exit)) continue;
      if (roomShown && exit.destKey !== here.key && !roomShown(exit.destKey)) continue;
      const pair = pairKey(a.key, exit.destKey);
      if (drawn.has(pair)) continue;
      drawn.add(pair);
      const dest = all.get(exit.destKey);
      const b = dest && (flat ? dest.z === z0 : Math.abs(dest.z - z0) <= 1) ? dest : undefined;
      const from = project(a.x, a.y, a.z);
      let points: [number, number][];
      let kind = "";
      if (!b) {
        points = [from, project(a.x + v[0] * STUB, a.y + v[1] * STUB, a.z + v[2] * STUB)];
        kind = " minimap-edge-stub";
      } else if (b.x - a.x === v[0] && b.y - a.y === v[1] && b.z - a.z === v[2]) {
        points = [from, project(b.x, b.y, b.z)];
      } else {
        points = [from, project(a.x + v[0] * BEND, a.y + v[1] * BEND, a.z + v[2] * BEND), project(b.x, b.y, b.z)];
        kind = " minimap-edge-connector";
      }
      // Faint when neither end is on the player's floor.
      const faint = a.z !== z0 && b?.z !== z0 ? " minimap-faint" : "";
      const onRoute = route?.has(pair) ? " minimap-edge-route" : "";
      if (b) lines?.set(pair, { from: a.key, points });
      out.push(
        <polyline
          key={pair}
          points={points.map((p) => p.map(round).join(",")).join(" ")}
          className={`minimap-edge ${exitTypeClass(exit)}${kind}${faint}${onRoute}`}
          data-exit={`${a.key}>${exit.destKey}`}
        />,
      );
    }
  }
  return out;
}

/** A drawn exit line between two rooms: its points run from the room `from`, the one whose exit drew it. */
export interface DrawnLine {
  from: string;
  points: readonly [number, number][];
}

/** The chevron's size in the SVG units of a 40-unit room pitch (owner s627, C2; enlarged and the faint end raised after the owner's look: the dim ones were hard to see); scaled to the projection's pitch. */
const CHEVRON = { pitch: 40, arm: 8, half: 7.5, stroke: 3.4, newest: { scale: 1.3, stroke: 4.4 } };
/** Opacity of the last five steps, oldest to newest. */
export const TRAIL_OPACITY = [0.62, 0.71, 0.8, 0.9, 1] as const;

/** The point half way along a drawn exit line, and the way the line runs there. */
function midpoint(points: readonly [number, number][]): { at: [number, number]; dir: [number, number] } | null {
  const lens = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  const total = lens.reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  let left = total / 2;
  for (let i = 0; i < lens.length; i++) {
    if (left <= lens[i] || i === lens.length - 1) {
      const t = lens[i] === 0 ? 0 : Math.min(1, left / lens[i]);
      const [a, b] = [points[i], points[i + 1]];
      return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / lens[i], (b[1] - a[1]) / lens[i]] };
    }
    left -= lens[i];
  }
  return null;
}

/**
 * The trail (SYS-platform-beta/map-trail-heading, owner s627 C2): a chevron on each of the last five steps, at the middle of
 * the exit line the map draws between the two rooms, pointing the way the step went, fainter the older it is; the newest is
 * the heading. A step with no drawn line between its rooms (a teleport, up or down, another floor of the flat view) gets none.
 * `lines` are the drawn lines by room pair, as `drawEdges` fills them. `within` (a round panel's circle) leaves out a chevron
 * the circle would cut (owner s629, client-map-flat-look-pick B).
 */
export function trailChevrons(trail: readonly string[] | undefined, lines: ReadonlyMap<string, DrawnLine>, project: Project, within?: { at: [number, number]; r: number }): ReactElement[] {
  if (!trail || trail.length < 2) return [];
  const steps = trail.slice(-6);
  const [ox, oy] = project(0, 0, 0);
  const [px, py] = project(1, 0, 0);
  const pitch = Math.hypot(px - ox, py - oy) || CELL;
  const k = pitch / CHEVRON.pitch;
  const out: ReactElement[] = [];
  for (let i = 1; i < steps.length; i++) {
    const [from, to] = [steps[i - 1], steps[i]];
    const line = lines.get(pairKey(from, to));
    const m = line && midpoint(line.points);
    if (!line || !m) continue;
    // The line runs from the room whose exit drew it: turn it round when the step went the other way.
    const sign = line.from === from ? 1 : -1;
    const [dx, dy] = [m.dir[0] * sign, m.dir[1] * sign];
    const newest = i === steps.length - 1;
    const s = k * (newest ? CHEVRON.newest.scale : 1);
    const a = CHEVRON.arm * s;
    const h = CHEVRON.half * s;
    // Tip forward of the middle, arms swept back to either side.
    const pts = [[m.at[0] - dx * a - dy * h, m.at[1] - dy * a + dx * h], [m.at[0] + dx * a, m.at[1] + dy * a], [m.at[0] - dx * a + dy * h, m.at[1] - dy * a - dx * h]];
    // A round panel (client-map-flat-look-pick B): a chevron the circle would cut is left out, not drawn half.
    if (within && pts.some(([x, y]) => Math.hypot(x - within.at[0], y - within.at[1]) > within.r)) continue;
    out.push(
      <polyline key={`trail-${i}`} points={pts.map((p) => p.map(round).join(",")).join(" ")} className={`minimap-trail${newest ? " minimap-trail-newest" : ""}`}
        data-step={`${from}>${to}`} opacity={TRAIL_OPACITY[TRAIL_OPACITY.length - (steps.length - i)]} strokeWidth={Math.round((newest ? CHEVRON.newest.stroke : CHEVRON.stroke) * k * 100) / 100} />,
    );
  }
  return out;
}

/** The glyph each landmark shows in its room, and its tooltip word. */
const LANDMARKS: Record<Landmark, { glyph: string; label: string }> = {
  bank: { glyph: "$", label: "Bank" },
  shop: { glyph: "S", label: "Shop" },
  trainer: { glyph: "T", label: "Trainer" },
  temple: { glyph: "+", label: "Temple" },
  square: { glyph: "*", label: "Town Square" },
};

/** Whether a room has a way up and a way down the map shows: the same exits and rooms the lines would be drawn for. */
export function wayExits(room: RoomNode, here: RoomNode, exitShown: MapContent["exitShown"], roomShown: MapContent["roomShown"]): { up: boolean; down: boolean } {
  const out = { up: false, down: false };
  for (const exit of room.exits) {
    if (exit.direction !== "Up" && exit.direction !== "Down") continue;
    if (SKIP_EXIT_TYPES.has(exit.exitType) || exit.destKey === room.key) continue;
    if (exitShown && !exitShown(room, exit)) continue;
    if (roomShown && exit.destKey !== here.key && !roomShown(exit.destKey)) continue;
    if (exit.direction === "Up") out.up = true;
    else out.down = true;
  }
  return out;
}

/**
 * The up or down triangle off a corner of a room's tile (a flat map's way up or down): up off the top-left corner, down off
 * the bottom-right (owner s629, client-map-way-badge-trail-overlap D), clear of the four straight exit lines and the trail
 * chevrons on them. A diagonal exit through that corner can still meet it.
 */
function WayBadge({ at, up }: { at: [number, number]; up: boolean }) {
  const [x, y] = at;
  const r = 2.6;
  const off = (CELL * TILE) / 2 + 2.4;
  const [bx, cy] = up ? [x - off, y - off] : [x + off, y + off];
  const pts = up ? [[bx, cy - r], [bx + r, cy + r * 0.8], [bx - r, cy + r * 0.8]] : [[bx, cy + r], [bx + r, cy - r * 0.8], [bx - r, cy - r * 0.8]];
  return (
    <polygon points={pts.map((p) => p.map(round).join(",")).join(" ")} className={`minimap-way minimap-way-${up ? "up" : "down"}`}>
      <title>{up ? "A way up" : "A way down"}</title>
    </polygon>
  );
}

function MinimapNode({ pr, project, died, diedLabel, selected, area, ways }: { pr: PositionedRoom; project: Project; died: boolean; diedLabel?: string; selected: boolean; area: boolean; ways?: { up: boolean; down: boolean } }) {
  const { x, y, z } = pr.room;
  const mark = died ? { glyph: "☠", label: diedLabel ?? "You died here" } : pr.room.mark ? LANDMARKS[pr.room.mark] : undefined;
  const [tx, ty] = project(x, y, z);
  return (
    <g data-mark={died ? "death" : pr.room.mark} data-room={pr.room.key} className={pr.floor !== 0 ? "minimap-faint" : undefined}>
      <title>{mark ? `${pr.room.name} (${mark.label})` : pr.room.name}</title>
      <polygon
        points={tile(project, x, y, z, TILE)}
        className={`minimap-room ${pr.isCurrent ? "minimap-room-current" : ""}${mark ? " minimap-room-mark" : ""}${selected ? " minimap-room-selected" : ""}${area ? " minimap-room-area" : ""}`}
      />
      {mark && (
        <text x={round(tx)} y={round(ty)} className="minimap-mark" textAnchor="middle" dominantBaseline="central">
          {mark.glyph}
        </text>
      )}
      {ways?.up && <WayBadge at={[tx, ty]} up />}
      {ways?.down && <WayBadge at={[tx, ty]} up={false} />}
    </g>
  );
}

/**
 * The line's style, by the DAT exit type (EXIT_*; engine `ExitType`). A secret exit (drawn only once found
 * `nav/secrets.ts`) is dotted. Door style: the doors OPEN/CLOSE/BASH act on, 7 Door (wood bolt) and 11 Gate (iron bolt).
 * Locked style: 2 Key (picklock/bash/key) and 3 Item (needs a carried item). Toll (4) and Block Guard (19, which the
 * DLL lets through as open) get the plain line (SYS-platform-beta/client-map-exit-styles, s227).
 */
const DOOR_EXIT_TYPES = new Set([7, 11]);
const LOCKED_EXIT_TYPES = new Set([2, 3]);
export function exitTypeClass(exit: Pick<RoomExit, "exitType" | "hidden">): string {
  if (exit.hidden) return "minimap-edge-hidden";
  if (DOOR_EXIT_TYPES.has(exit.exitType)) return "minimap-edge-door";
  if (LOCKED_EXIT_TYPES.has(exit.exitType)) return "minimap-edge-locked";
  return "";
}
