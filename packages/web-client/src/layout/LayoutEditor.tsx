import { useRef, useState, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ModuleFrame } from "./ModuleFrame.js";
import { GEOMETRY, MODULES, ZONES, effectiveLayout, type ModuleId, type Zone } from "./registry.js";
import { hideModule, moveModule, placeOf, restoreModule, toggleCollapsed, type SavedLayout } from "./saved.js";

/** The layout editor's inputs (client-ui-spec §7.1). Every change is handed back at once; the page saves it. */
export interface LayoutEditing {
  layout: SavedLayout;
  onChange(layout: SavedLayout): void;
  onLock(): void;
  onReset(): void;
}

type RenderModule = (id: ModuleId, zone: Zone) => ReactNode;

const zoneId = (z: Zone) => `zone:${z}`;
const zoneOfId = (id: UniqueIdentifier): Zone | null => {
  const s = String(id);
  return s.startsWith("zone:") ? (s.slice(5) as Zone) : null;
};
const isModuleId = (id: UniqueIdentifier): id is ModuleId => String(id) in MODULES;

/**
 * The pointer picks the module under it, else its zone. The keyboard has no pointer: its point is the ghost's
 * top-left corner, which `keyboardSteps` puts inside the next target.
 */
const collide: CollisionDetection = (args) => {
  let hits = pointerWithin(args);
  if (!args.pointerCoordinates) {
    const p = { x: args.collisionRect.left + 1, y: args.collisionRect.top + 1 };
    hits = args.droppableContainers
      .filter((c) => {
        const r = args.droppableRects.get(c.id);
        return r && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
      })
      .map((c) => ({ id: c.id, data: { droppableContainer: c, value: 0 } }));
  }
  const mods = hits.filter((h) => !zoneOfId(h.id));
  return mods.length ? mods : hits;
};

/**
 * Keyboard moves, one slot per arrow (§7.1): in a column, Up/Down step through it (Down past the end goes to the
 * bottom row) and Left/Right cross to the other column; in the bottom row, Left/Right step through it and Up goes to
 * the left column. A zone the module doesn't allow still takes the ghost, showing the refusal. The coordinates put
 * the ghost's corner in the upper (or left) part of a module to land before it, the lower (or right) part to land after.
 */
const keyboardSteps = (layoutRef: { current: SavedLayout }): KeyboardCoordinateGetter => (event, { active, context }) => {
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) return undefined;
  event.preventDefault();
  const rect = (id: UniqueIdentifier) => context.droppableRects.get(id);
  // Only what's on screen: a module the state hides (the Party panel, solo) has no rect and takes no step.
  const saved = layoutRef.current;
  const shown = (ids: readonly ModuleId[]) => ids.filter((x) => x === active || context.droppableRects.has(x));
  const layout: SavedLayout = { ...saved, zones: { left: shown(saved.zones.left), right: shown(saved.zones.right), bottom: shown(saved.zones.bottom) } };
  if (!isModuleId(active)) return undefined;
  const at = placeOf(layout, active);
  if (!at) return undefined;
  const before = (id: UniqueIdentifier | undefined) => {
    const r = id === undefined ? undefined : rect(id);
    return r && { x: r.left + 2, y: r.top + 2 };
  };
  const after = (id: UniqueIdentifier, row: boolean) => {
    const r = rect(id);
    return r && (row ? { x: r.right - 3, y: r.top + 2 } : { x: r.left + 2, y: r.bottom - 3 });
  };
  const atEnd = (z: Zone) => {
    const last = layout.zones[z].filter((x) => x !== active).at(-1);
    return last ? after(last, z === "bottom") : before(zoneId(z));
  };
  const inOther = (z: Zone) => {
    const ids = layout.zones[z].filter((x) => x !== active);
    return at.index < ids.length ? before(ids[at.index]) : atEnd(z);
  };
  const list = layout.zones[at.zone];
  const prev = list[at.index - 1];
  const next = list[at.index + 1];
  if (at.zone === "bottom") {
    if (event.code === "ArrowLeft") return before(prev);
    if (event.code === "ArrowRight") return next ? after(next, true) : undefined;
    if (event.code === "ArrowUp") return atEnd("left");
    return undefined;
  }
  if (event.code === "ArrowUp") return before(prev);
  if (event.code === "ArrowDown") return next ? after(next, false) : atEnd("bottom");
  if (event.code === "ArrowLeft") return at.zone === "right" ? inOther("left") : undefined;
  return at.zone === "left" ? inOther("right") : undefined;
};

/** Where a drop over `over` puts the dragged module: before or after the module under it, or at the end of a zone. */
function dropTarget(layout: SavedLayout, e: DragOverEvent | DragEndEvent): { zone: Zone; index: number } | null {
  const { active, over } = e;
  if (!over) return null;
  const z = zoneOfId(over.id);
  if (z) return { zone: z, index: layout.zones[z].filter((x) => x !== active.id).length };
  if (!isModuleId(over.id)) return null;
  const at = placeOf(layout, over.id);
  if (!at) return null;
  // Within its own zone a module takes the place of the one it is over, as the sortable shift showed it.
  if (isModuleId(active.id) && placeOf(layout, active.id)?.zone === at.zone) return at;
  const list = layout.zones[at.zone].filter((x) => x !== active.id);
  const i = list.indexOf(over.id);
  const p = dragPoint(e);
  const after = p
    ? at.zone === "bottom"
      ? p.x > over.rect.left + over.rect.width / 2
      : p.y > over.rect.top + over.rect.height / 2
    : false;
  return { zone: at.zone, index: i + (after ? 1 : 0) };
}

/**
 * The point that decides before or after: the pointer, or for the keyboard the ghost's top-left corner (the
 * keyboard moves it onto a target's corner). Not the ghost's centre: a lifted map is taller than what it is over.
 */
const isPointer = ({ activatorEvent }: DragOverEvent | DragEndEvent) => !!activatorEvent && "clientX" in activatorEvent;

function dragPoint(e: DragOverEvent | DragEndEvent): { x: number; y: number } | null {
  const { activatorEvent, delta, active } = e;
  if (isPointer(e)) {
    const ev = activatorEvent as PointerEvent;
    return { x: ev.clientX + delta.x, y: ev.clientY + delta.y };
  }
  const r = active.rect.current.translated;
  return r ? { x: r.left + 1, y: r.top + 1 } : null;
}

const title = (id: UniqueIdentifier) => (isModuleId(id) ? MODULES[id].title : String(id));
const ZONE_NAMES: Record<Zone, string> = { left: "the left column", right: "the right column", bottom: "the bottom row" };

/** Screen-reader lines. Over its own placeholder (where a keyboard step leaves it) a module reads out its slot. */
function announcer(layoutRef: { current: SavedLayout }): Announcements {
  const where = (active: UniqueIdentifier, over: UniqueIdentifier) => {
    const z = zoneOfId(over);
    if (z) return `over ${ZONE_NAMES[z]}`;
    if (over !== active || !isModuleId(active)) return `over ${title(over)}`;
    const at = placeOf(layoutRef.current, active);
    return at ? `in ${ZONE_NAMES[at.zone]}, ${at.index + 1} of ${layoutRef.current.zones[at.zone].length}` : `over ${title(over)}`;
  };
  return {
    onDragStart: ({ active }) => `Picked up ${title(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${title(active.id)} is ${where(active.id, over.id)}.` : `${title(active.id)} is not over a zone.`),
    onDragEnd: ({ active, over }) => (over ? `${title(active.id)} was dropped ${where(active.id, over.id)}.` : `${title(active.id)} was dropped.`),
    onDragCancel: ({ active }) => `Moving ${title(active.id)} was cancelled.`,
  };
}

/**
 * The three module zones in edit mode: each module can be dragged by its handle to any zone it allows (others
 * refuse the drop and show it), reordered, collapsed or hidden. During a drag a draft layout shows where the
 * module will land; the drop commits it, a cancel or a refused zone drops it.
 */
export function EditableZones({ editing, debug, party, renderModule }: { editing: LayoutEditing; debug: boolean; party: boolean; renderModule: RenderModule }) {
  const { layout, onChange } = editing;
  const [draft, setDraft] = useState<SavedLayout | null>(null);
  const [activeId, setActiveId] = useState<ModuleId | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [overZone, setOverZone] = useState<{ zone: Zone; ok: boolean } | null>(null);
  const current = draft ?? layout;
  const currentRef = useRef(current);
  currentRef.current = current;
  const [coordinateGetter] = useState(() => keyboardSteps(currentRef));
  const [announcements] = useState(() => announcer(currentRef));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter }),
  );
  const zones = effectiveLayout(current.zones, debug, party); // what the screen shows: the Party panel while in a party

  const end = () => {
    setDraft(null);
    setActiveId(null);
    setOverZone(null);
  };
  const onDragStart = ({ active }: DragStartEvent) => {
    if (!isModuleId(active.id)) return;
    setActiveId(active.id);
    setDraft(layout);
    const r = document.querySelector(`.zone [data-module="${active.id}"]`)?.getBoundingClientRect();
    setSize(r ? { width: r.width, height: r.height } : null);
  };
  const onDragOver = (e: DragOverEvent) => {
    if (!draft || !isModuleId(e.active.id)) return;
    const t = dropTarget(draft, e);
    if (!t) return setOverZone(null);
    const ok = MODULES[e.active.id].zones.includes(t.zone);
    setOverZone({ zone: t.zone, ok });
    // A pointer drag moves the draft only on a zone change: within a zone the sortable shift shows the reorder
    // until the drop (moving frames under the pointer would make it flicker). A keyboard drag moves it every step,
    // so the next arrow starts from the new slot.
    const keyboard = !isPointer(e);
    if (ok && (keyboard || placeOf(draft, e.active.id)?.zone !== t.zone)) setDraft(moveModule(draft, e.active.id, t.zone, t.index));
  };
  const onDragEnd = (e: DragEndEvent) => {
    const base = draft;
    end();
    const { active, over } = e;
    if (!base || !over || !isModuleId(active.id)) return;
    let next: SavedLayout;
    if (over.id === active.id) {
      // Over its own placeholder: the module lands where the draft shows it.
      next = base;
    } else {
      // Against the draft, whose order the sortable shift is showing.
      const t = dropTarget(base, e);
      if (!t || !MODULES[active.id].zones.includes(t.zone)) return; // refused: the layout stays as it was
      next = moveModule(base, active.id, t.zone, t.index);
    }
    if (JSON.stringify(next) !== JSON.stringify(layout)) onChange(next);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collide}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={end}
      accessibility={{ announcements }}
    >
      {ZONES.map((zone) => (
        <DropZone key={zone} zone={zone} status={overZone?.zone === zone ? (overZone.ok ? "ok" : "no") : undefined}>
          <SortableContext
            id={zone}
            items={current.zones[zone] as ModuleId[]}
            strategy={zone === "bottom" ? horizontalListSortingStrategy : verticalListSortingStrategy}
          >
            {zones[zone].map((id) =>
              MODULES[id].debugOnly ? (
                <ModuleFrame key={id} id={id} zone={zone}>
                  {renderModule(id, zone)}
                </ModuleFrame>
              ) : (
                <SortableModule
                  key={id}
                  id={id}
                  zone={zone}
                  collapsed={current.collapsed.includes(id)}
                  onCollapse={() => onChange(toggleCollapsed(layout, id))}
                  onHide={() => onChange(hideModule(layout, id))}
                >
                  {renderModule(id, zone)}
                </SortableModule>
              ),
            )}
          </SortableContext>
        </DropZone>
      ))}
      <DragOverlay>
        {activeId && (
          <div className="mod lifted" style={{ width: size?.width, height: size?.height }}>
            <div className="mod-h" style={{ height: GEOMETRY.frameHeader }}>
              <span className="t">{MODULES[activeId].title}</span>
            </div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function DropZone({ zone, status, children }: { zone: Zone; status?: "ok" | "no"; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id: zoneId(zone), data: { zone } });
  return (
    <div
      ref={setNodeRef}
      className={status ? `zone ${status}` : "zone"}
      data-zone={zone}
      data-drop={status}
      style={{ gap: zone === "bottom" ? GEOMETRY.gap : GEOMETRY.stackGap }}
    >
      {children}
    </div>
  );
}

function SortableModule({ id, zone, collapsed, onCollapse, onHide, children }: { id: ModuleId; zone: Zone; collapsed: boolean; onCollapse(): void; onHide(): void; children: ReactNode }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id, data: { zone } });
  return (
    <ModuleFrame
      id={id}
      zone={zone}
      collapsed={collapsed}
      edit={{
        frameRef: setNodeRef,
        handleRef: setActivatorNodeRef,
        handleProps: { ...attributes, ...listeners },
        style: { transform: CSS.Translate.toString(transform), transition },
        dragging: isDragging,
        onCollapse,
        onHide,
      }}
    >
      {children}
    </ModuleFrame>
  );
}

/**
 * The edit bar over the top bar (§7.1): the hidden-module drawer, "Reset to default" with an in-UI confirm,
 * and "Lock".
 */
export function EditBar({ editing }: { editing: LayoutEditing }) {
  const { layout, onChange, onLock, onReset } = editing;
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="editbar" role="toolbar" aria-label="Layout Editor">
      {confirming ? (
        <>
          <span className="eb-msg">Put every panel back?</span>
          <div className="drawer" />
          <div className="eb-btns">
            <button
              type="button"
              className="tbtn primary"
              onClick={() => {
                setConfirming(false);
                onReset();
              }}
            >
              Reset Layout
            </button>
            <button type="button" className="tbtn" onClick={() => setConfirming(false)} autoFocus>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <span className="eb-msg">{layout.hidden.length ? "Hidden Panels:" : "Drag a panel by its handle"}</span>
          <div className="drawer" aria-label="Hidden Panels">
            {layout.hidden.map((id) => (
              <button key={id} type="button" className="dchip" title={`Show ${MODULES[id].title}`} onClick={() => onChange(restoreModule(layout, id))}>
                + {MODULES[id].title}
              </button>
            ))}
          </div>
          <div className="eb-btns">
            <button type="button" className="tbtn" onClick={() => setConfirming(true)}>
              Reset Layout
            </button>
            <button type="button" className="tbtn primary" onClick={onLock}>
              Done
            </button>
          </div>
        </>
      )}
    </div>
  );
}
