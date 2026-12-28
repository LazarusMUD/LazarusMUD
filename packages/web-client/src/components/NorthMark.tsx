import { northAngle } from "./mapProjection.js";
import type { MapView } from "./mapProjection.js";

/**
 * Which way north points (`SYS-platform-beta/minimap-north-marker`, owner s607): an arrow and an N. The arrow turns with the
 * view, so in the flat view it points straight up and in an isometric one it leans to the top right (or wherever a turn put it).
 */
export function NorthMark({ view, className = "" }: { view: MapView; className?: string }) {
  const angle = northAngle(view);
  return (
    <span className={`map-north ${className}`.trim()} role="img" aria-label={angle === 0 ? "North is up" : `North points ${angle} degrees`} title="North">
      <svg viewBox="-6 -6 12 12" width="14" height="14" aria-hidden="true" style={{ transform: `rotate(${angle}deg)` }}>
        <path d="M0 -5.5 L3.5 4 L0 2 L-3.5 4 Z" fill="currentColor" />
      </svg>
      N
    </span>
  );
}
