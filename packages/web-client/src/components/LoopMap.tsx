import { useMemo } from "react";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { RouteStep } from "@lazarus/automation/nav/route";
import { shownRooms, useFoundExits } from "../nav/secrets.js";
import { ISO_VIEW, projector, round } from "./mapProjection.js";

/**
 * The run confirmation's map (SYS-platform-beta/ux-loop-confirm-layout; canvas *-LoopConfirm): the lap as a solid line through
 * its rooms, the walk there dashed, the lap's first room ringed and the player's room marked. It draws only rooms the panel
 * map would show (nav/secrets.ts `shownRooms`): a step into a room behind an unfound secret is left out, so it reveals nothing
 * the map does not. The view fits the lap; the player's room joins it only when that keeps the lap readable (`FIT_GROWTH`),
 * else the walk runs off the edge.
 */
export interface LoopMapProps {
  graph: RoomGraph;
  character: string;
  here: string | null;
  lap: readonly RouteStep[];
  walk: readonly RouteStep[];
  area?: string;
}

/** How far (per axis) the player's room may stretch the lap's box before it is left out of the view. */
export const FIT_GROWTH = 2.5;
/** Padding round the fitted box, in SVG units. */
const PAD = 18;

type Pt = [number, number];

/** The view box: the lap's bounds, grown to take in `extra` when no axis grows past `growth` times its size (at least 4 cells). */
// cap: internal the loop map's view box is at least 88 units across
export function fitBox(lap: readonly Pt[], extra: Pt | null, growth = FIT_GROWTH, min = 88): { x: number; y: number; w: number; h: number } {
  const xs = lap.map((p) => p[0]);
  const ys = lap.map((p) => p[1]);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (extra) {
    const w = Math.max(x1 - x0, min), h = Math.max(y1 - y0, min);
    const nx0 = Math.min(x0, extra[0]), nx1 = Math.max(x1, extra[0]), ny0 = Math.min(y0, extra[1]), ny1 = Math.max(y1, extra[1]);
    if (nx1 - nx0 <= w * growth && ny1 - ny0 <= h * growth) [x0, x1, y0, y1] = [nx0, nx1, ny0, ny1];
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const w = Math.max(x1 - x0, min) + PAD * 2, h = Math.max(y1 - y0, min) + PAD * 2;
  return { x: round(cx - w / 2), y: round(cy - h / 2), w: round(w), h: round(h) };
}

export function LoopMap({ graph, character, here, lap, walk, area }: LoopMapProps) {
  const found = useFoundExits(character);
  const shown = useMemo(() => shownRooms(graph, found, here), [graph, found, here]);
  const project = useMemo(() => projector(ISO_VIEW), []);
  const drawn = useMemo(() => {
    const at = (key: string): Pt | null => {
      const r = graph.rooms.get(key);
      return r && shown.has(key) ? project(r.x, r.y, r.z) : null;
    };
    const segs = (steps: readonly RouteStep[]) => steps.flatMap((s) => {
      const a = at(s.from), b = at(s.to);
      return a && b && s.from !== s.to ? [`M${round(a[0])} ${round(a[1])}L${round(b[0])} ${round(b[1])}`] : [];
    }).join("");
    const lapKeys = [...new Set(lap.flatMap((s) => [s.from, s.to]))];
    const rooms = lapKeys.map(at).filter((p): p is Pt => p !== null);
    return { lapPath: segs(lap), walkPath: segs(walk), rooms, start: lap[0] ? at(lap[0].from) : null, me: here ? at(here) : null };
  }, [graph, shown, project, lap, walk, here]);

  if (drawn.rooms.length === 0) return null;
  const box = fitBox(drawn.rooms, drawn.me);
  // Room marks keep their size on screen however far the view is zoomed (the box is about 320 x 360 px).
  const k = round(Math.max(box.w / 320, box.h / 360));
  const meIn = drawn.me && drawn.me[0] >= box.x && drawn.me[0] <= box.x + box.w && drawn.me[1] >= box.y && drawn.me[1] <= box.y + box.h;
  return (
    <figure className="loop-map" aria-label={`Map of the lap${area ? ` in ${area}` : ""}`}>
      <div className="loop-map-box">
        <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          {drawn.walkPath && <path className="loop-map-walk" d={drawn.walkPath} />}
          <path className="loop-map-lap" d={drawn.lapPath} />
          {drawn.rooms.map(([x, y], i) => <circle key={i} className="loop-map-room" cx={round(x)} cy={round(y)} r={round(4 * k)} />)}
          {drawn.start && <circle className="loop-map-start" cx={round(drawn.start[0])} cy={round(drawn.start[1])} r={round(7 * k)} />}
          {meIn && drawn.me && <rect className="loop-map-me" x={round(drawn.me[0] - 6 * k)} y={round(drawn.me[1] - 6 * k)} width={round(12 * k)} height={round(12 * k)} />}
        </svg>
        {area && <span className="loop-map-area">{area}</span>}
      </div>
      <figcaption className="loop-map-legend">
        {meIn && <span><i className="key-me" />You are here</span>}
        <span><i className="key-lap" />Lap</span>
        {drawn.walkPath && <span><i className="key-walk" />Walk There</span>}
      </figcaption>
    </figure>
  );
}
