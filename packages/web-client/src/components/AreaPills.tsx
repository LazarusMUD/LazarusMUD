import type { PillOut } from "../nav/areaLabels.js";

const tapHint = (front: boolean) => (front ? "Tap again to fit the map" : "Tap to mark this area's rooms");

/** The area the character is in, named in the large map's top bar so it covers no rooms; a tap does what a pill's does. */
export function AreaInBar({ name, front, onTap }: { name: string; front: boolean; onTap: (name: string) => void }) {
  return (
    <button type="button" className="area-pill area-pill-now" data-area={name} aria-label={`${name}, area`} title={tapHint(front)} onClick={() => onTap(name)}>
      <span className="area-pill-name">{name}</span>
    </button>
  );
}

/**
 * The large map's area pills (`nav/areaLabels.ts` lays them out): real buttons over the drawing, in screen pixels so they stay
 * one size at every zoom. A pill away from its anchor room has a thin line and a dot to it. The area the character is in has no
 * pill here: its name is in the map's top bar (`AreaInBar`). A press on a pill stops there: it must not also pan the map or tap the room underneath.
 */
export function AreaPills({ pills, front, onTap }: { pills: readonly PillOut[]; front: string | null; onTap: (name: string) => void }) {
  if (pills.length === 0) return null;
  // The tapped pill is drawn last, on top.
  const ordered = [...pills].sort((a, b) => Number(a.name === front) - Number(b.name === front));
  return (
    <div className="area-pills">
      <svg className="area-leaders" aria-hidden="true">
        {pills.filter((p) => p.leader).map((p) => (
          <g key={p.name} className="area-leader" data-area={p.name}>
            <line x1={p.leader!.x1} y1={p.leader!.y1} x2={p.leader!.x2} y2={p.leader!.y2} />
            <circle cx={p.leader!.x2} cy={p.leader!.y2} r={3} />
          </g>
        ))}
      </svg>
      {ordered.map((p) => (
        <button
          key={p.name}
          type="button"
          className="area-pill"
          data-area={p.name}
          aria-label={`${p.name}, area`}
          title={tapHint(p.name === front)}
          style={{ left: p.x - p.w / 2, top: p.y - p.h / 2, width: p.w, height: p.h }}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onTap(p.name);
          }}
        >
          <span className="area-pill-name">{p.name}</span>
        </button>
      ))}
    </div>
  );
}
