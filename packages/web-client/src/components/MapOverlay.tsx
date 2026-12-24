import { NameForm } from "./NameForm.js";
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Icon } from "./Icon.js";
import { lethalLines, lethalOffer } from "./travel/travelText.js";
import { WayRoundBox } from "./travel/TravelBanners.js";
import { createPortal } from "react-dom";
import type { RoomTracker } from "../stream/room-tracker.js";
import type { Travel, TravelPlan } from "../nav/useTravel.js";
import { areaOf, fitView, groupVisited, layoutPills, openingZoom, pillSize, projectAreas, viewAnchors, type AreaRoom } from "../nav/areaLabels.js";
import type { RoomAreas } from "@lazarus/automation/nav/catalog";
import { AreaInBar, AreaPills } from "./AreaPills.js";
import { MapScene, type MapContent } from "./Minimap.js";

/** The large map names every visited area only below this zoom (px per map unit); above it, only one just tapped (b7). The area the character is in is always in the top bar. */
export const ALL_AREAS_BELOW_ZOOM = 1;
import { CELL, isFlat, northAngle, projector, round, tileHalf, unproject, zoomAbout, type MapView } from "./mapProjection.js";
import { floorLabel, floorsAround, keepMapStyle, mapStyleKey, mapStyleValue, offersBack, shownFloor, stepFloor, storedMapStyle, viewOf, type MapStyle } from "./mapFloors.js";
import { shareSave } from "../storage/storeSync.js";
import { NorthMark } from "./NorthMark.js";
import { useCoarsePointer } from "../layout/useCoarsePointer.js";
import { useVerbRing } from "../interface/VerbRing.js";
import { useTrip } from "../interface/tripContext.js";
import { asksOnTheWay, mapRoomDestination } from "../interface/travelSlot.js";
import { mapRoomTarget, type RingVerbId } from "../interface/ringVerbs.js";

/** Screen pixels per SVG unit: at the start, and the range the wheel and pinch keep to. */
export const ZOOM_START = 1.5;
/** The closest the opening zoom goes: a lone room or two would otherwise open huge. */
// cap: budget opening zoom of at most 3x so a lone room does not open huge
export const OPEN_ZOOM_MAX = 3;
// cap: budget zoom floor of 0.4x, where a large map still fits a phone
export const ZOOM_MIN = 0.4;
// cap: budget zoom ceiling of 5x, where one room fills the view
export const ZOOM_MAX = 5;
/** A press that moves less than this (pixels) is a tap, not a drag. */
const TAP_SLOP = 6;
/** The most cells the overlay gathers rooms from, around its centre. */
// cap: budget rooms are gathered within 80 cells of the centre (about 20,000 cells) to bound render cost
const RADIUS_MAX = 80;
/** The step a button or a key zooms by, and pans by (pixels). */
const ZOOM_STEP = 1.25;
const PAN_STEP = 80;

const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

interface MapOverlayProps extends MapContent {
  currentRoomId: string;
  roomTracker: RefObject<RoomTracker | null>;
  /** The page's runner (tap a room to travel there); null where none exists. */
  travel: Travel | null;
  onClose: () => void;
  /** Area names and the rooms this character has been in: the bar names the current area and the map hangs a pill on each other visited one (`nav/areaLabels.ts`). */
  roomAreas?: RoomAreas | null;
  visited?: ReadonlySet<string>;
  /** The signed-in account: the Flat/Angled choice is kept and synced under it (null: kept for this visit only). */
  account?: string | null;
}

/** How long a tapped area's rooms stay marked (ms). */
// cap: engineering flash length
const FLASH_MS = 1500;
const NO_VISITED: ReadonlySet<string> = new Set();

/**
 * A new view that keeps the same world point at the view's centre: `pan` is a screen offset, so it is turned and
 * tilted with the map (`SYS-platform-beta/client-map-iso`).
 */
export function reView(pan: { x: number; y: number }, from: MapView, to: MapView) {
  const [x, y] = unproject(from, pan.x, pan.y);
  const [sx, sy] = projector(to)(x, y, 0);
  return { x: sx, y: sy };
}

export { northAngle };

/** Starts the plan the map shows. Go Anyway stands under the deadly rooms' warning, so pressing it is the player's yes to them.
 * The verb ring has no room to warn: it gives `ask`, which a plan through deadly rooms opens instead of starting. A way that
 * needs a choice the map can't show (a drop, a jump, a spell, the dark, a fetch with no way out) opens Travel's confirmation
 * (`confirm`), as a Travel slot does (map-start-skips-warnings). */
export function startFromMap(travel: Pick<Travel, "start">, plan: TravelPlan, failed: (why: string) => void, started: () => void, confirm: () => void, ask?: () => void): void {
  if (asksOnTheWay(plan)) return confirm();
  if (plan.lethal && ask) return ask();
  const why = travel.start(plan, plan.noSafeWay ? { remember: false, deadlyOk: true } : { remember: false });
  if (why) failed(why);
  else started();
}

/** How the map is used, in the words of the device's own pointer. */
function WalkHint() {
  return useCoarsePointer() ? "Tap to walk · Drag to pan · Pinch to zoom" : "Click to walk · Drag to pan · Scroll to zoom";
}

/** The bar under the map: the picked room (null = none), how far it is, the deadly rooms on the way, Save This Place and Go. */
export function MapPick({ name, here, travel, plan, error, onGo, save }: {
  name: string | null; here: boolean; travel?: Pick<Travel, "blocked" | "settings" | "setAroundDeadly"> | null; plan: TravelPlan | string | null; error: string | null; onGo: () => void;
  /** Save This Place (client-my-paths-section): why the room can't be saved, and the save, which says why not. */
  save?: { refusal: () => string | null; place: (name: string) => string | null; naming: boolean; setNaming: (on: boolean) => void };
}) {
  const [said, setSaid] = useState<string | null>(null);
  if (name === null) return <span className="map-pick-note"><WalkHint /></span>;
  const open = !here && travel && !travel.blocked ? travel : null;
  const p = open && plan && typeof plan !== "string" ? plan : null;
  const steps = p ? Math.round(p.route.cost) : null;
  if (save?.naming) {
    return <NameForm label="Place Name" name={name} verb="Save" onCancel={() => save.setNaming(false)}
      onDone={(to) => { save.setNaming(false); setSaid(save.place(to) ?? "Saved to My Places"); }} />;
  }
  return (
    <>
      <span className="map-pick-name">{name}</span>
      <span className="map-pick-note">
        {error ?? said ?? (here ? "You are here" : !travel ? "" : travel.blocked ?? (typeof plan === "string" ? plan : steps !== null ? `${steps} step${steps === 1 ? "" : "s"}` : ""))}
      </span>
      {p?.lethal && <p className="map-pick-warn" role="alert">{lethalLines(p.lethal, lethalOffer(p)).join(" ")}</p>}
      {open && p?.wayRound && <WayRoundBox on={open.settings.aroundDeadly} onChange={open.setAroundDeadly} />}
      {save && travel && !travel.blocked && said === null && (
        <button type="button" className="chip map-save" onClick={() => { const no = save.refusal(); if (no) setSaid(no); else save.setNaming(true); }}>Save This Place</button>
      )}
      {open && (p?.noSafeWay && !asksOnTheWay(p)
        ? <button type="button" className="chip oneway-risk" onClick={onGo}>Go Anyway</button>
        : <button type="button" className="chip" disabled={!p} onClick={onGo}>Go</button>)}
    </>
  );
}

/**
 * The expanded map (`SYS-platform-beta/client-map-expand`, client-map.md §2.3, §5): the same drawing as the panel,
 * with the same filters (a secret exit stays hidden), larger, panned by drag or the arrows and zoomed by the wheel,
 * a pinch or the buttons, turned a quarter at a time and tilted from top-down to isometric (the panel's view never
 * changes: `SYS-platform-beta/client-map-iso`). A tap on a room picks it, and Go walks there with the travel runner; a tap elsewhere
 * clears the pick, or closes the map. The X and Esc close it too.
 */
export function MapOverlay({ currentRoomId, roomTracker, travel, onClose, roomAreas = null, visited = NO_VISITED, account = null, ...content }: MapOverlayProps) {
  // The synced copy of the look is written to storage as it arrives and read when the map opens; an open map is never flipped.
  const origin = useRef<object>({}).current;
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 600, h: 420 });
  /** The frame has been measured once; the opening zoom waits for it and then runs once (a later resize keeps the camera). */
  const measured = useRef(false);
  const opened = useRef(false);
  /** `pan`: the view's centre in SVG units from the player; `zoom`: pixels per unit. */
  const [cam, setCam] = useState(() => ({ pan: { x: 0, y: 0 }, zoom: ZOOM_START, view: viewOf(storedMapStyle(account)) }));
  const view = cam.view;
  const flat = isFlat(view);
  /** The floor stepped to by hand (flat view); null follows the player (`client-map-floor-stepper`). */
  const [picked, setPicked] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The room whose name box is open in the bar below the map (Save This Place, there or on the verb ring). */
  const [naming, setNaming] = useState<string | null>(null);
  /** The box goes away with the focus it had, so the map takes it: its keys and Esc go on working. */
  const nameRoom = (key: string | null) => {
    setNaming(key);
    if (key === null) dialogRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const obs = new ResizeObserver(([entry]) => {
      measured.current = true;
      setBox({ w: entry.contentRect.width || 600, h: entry.contentRect.height || 420 });
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // The wheel zooms about the pointer. React's wheel listener is passive, so the page would scroll too.
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const offset = { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
      setCam((c) => {
        // cap: budget zoom range is ZOOM_MIN..ZOOM_MAX, 0.4x to 5x
        const zoom = clampZoom(c.zoom * Math.exp(-e.deltaY * 0.0015));
        return { ...c, pan: zoomAbout(c.pan, c.zoom, zoom, offset), zoom };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const project = useMemo(() => projector(view), [view]);
  const tracker = roomTracker.current;
  const here = tracker?.currentRoom;
  const { roomShown } = content;
  const hereZ = here?.z ?? 0;
  // The flat view shows one floor: the player's, or the one stepped to. The isometric view stacks them round the player's.
  const zShown = flat ? shownFloor(picked, hereZ) : hereZ;

  // The rooms the view needs: a square around its centre, in coarse steps so a drag doesn't re-gather every frame.
  const unit = 1 / cam.zoom;
  const w = box.w * unit;
  const h = box.h * unit;
  const [dx, dy] = unproject(view, cam.pan.x, cam.pan.y);
  const reach = Math.hypot(w, h) / 2 / (CELL * (1 - 0.5 * view.tilt));
  const radius = Math.min(RADIUS_MAX, Math.ceil(reach / 4) * 4 + 2);
  const qx = here ? Math.round((here.x + dx) / 4) * 4 : 0;
  const qy = here ? Math.round((here.y + dy) / 4) * 4 : 0;
  const rooms = useMemo(
    () => (tracker && here ? tracker.getNeighborhood(radius, { x: qx, y: qy }, zShown).filter((r) => r.isCurrent || !roomShown || roomShown(r.room.key)) : []),
    [tracker, here, radius, qx, qy, roomShown, currentRoomId, zShown], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const floors = useMemo(
    () => (tracker && here ? floorsAround(tracker.roomGraph.floors, { x: qx, y: qy }, radius, hereZ, roomShown) : [hereZ]),
    [tracker, here, qx, qy, radius, hereZ, roomShown],
  );

  // Area pills (client-map-area-labels). The visited rooms of each area and their anchors are worked out once per visited set,
  // floor and view; the layout itself is a few dozen pills and runs on a pan or a zoom.
  const hereKey = here?.key ?? null;
  const floor = zShown;
  const groups = useMemo(
    () => (tracker ? groupVisited(roomAreas, visited, hereKey, floor, (k) => tracker.roomGraph.rooms.get(k)) : new Map<string, AreaRoom[]>()),
    [tracker, roomAreas, visited, hereKey, floor],
  );
  const areaPoints = useMemo(() => (here ? projectAreas(groups, project, project(here.x, here.y, here.z)) : []), [groups, project, here]);
  // Each pill hangs on its area's rooms in view (client-map-area-pill-anchor-on-screen): a pan or a zoom re-picks, nothing projects.
  const anchors = useMemo(
    () => viewAnchors(areaPoints, { x0: cam.pan.x - box.w / 2 / cam.zoom, x1: cam.pan.x + box.w / 2 / cam.zoom, y0: cam.pan.y - box.h / 2 / cam.zoom, y1: cam.pan.y + box.h / 2 / cam.zoom }),
    [areaPoints, cam.pan.x, cam.pan.y, cam.zoom, box],
  );
  const currentArea = hereKey ? areaOf(roomAreas, hereKey) : undefined;
  // The opening zoom (owner s629, client-map-flat-look-pick B): a small explored patch fills the window, player centred.
  useEffect(() => {
    if (opened.current || !measured.current || !here) return;
    opened.current = true;
    const o = project(here.x, here.y, here.z);
    const pts = (currentArea ? groups.get(currentArea) ?? [] : []).map((r) => project(r.x, r.y, r.z)).map(([x, y]) => ({ x: x - o[0], y: y - o[1] }));
    const zoom = openingZoom(pts, box, { margin: CELL, floor: ZOOM_START, ceiling: OPEN_ZOOM_MAX });
    setCam((c) => ({ ...c, zoom }));
  }, [box, here, groups, currentArea, project]);
  const fontPx = box.w < 500 ? 14 : 15;
  const [front, setFront] = useState<string | null>(null);
  // Owner pick b7 (s472): zoomed in, only a pill just tapped (so a fit keeps it); zoomed out past ALL_AREAS_BELOW_ZOOM, every
  // visited area. The current area's name is in the top bar at every zoom (map-area-label-covers-rooms).
  const shown = anchors.filter((a) => a.name !== currentArea && (cam.zoom < ALL_AREAS_BELOW_ZOOM || a.name === front));
  // The rooms the scene draws, which no pill may cover: projected once per gathered set and view; a pan or a zoom only scales them.
  const drawn = useMemo(() => {
    if (!here) return null;
    const o = project(here.x, here.y, here.z);
    const on = flat ? rooms.filter((r) => r.floor === 0) : rooms;
    const pts = on.map((r) => project(r.room.x, r.room.y, r.room.z));
    return { xs: pts.map((p) => p[0] - o[0]), ys: pts.map((p) => p[1] - o[1]), half: tileHalf(project) };
  }, [rooms, project, here, flat]);
  const pills = useMemo(
    () => {
      if (shown.length === 0 || !drawn) return [];
      const at = { x: box.w / 2 - cam.pan.x * cam.zoom, y: box.h / 2 - cam.pan.y * cam.zoom };
      return layoutPills(
        shown.map((a) => ({ name: a.name, count: a.count, ...pillSize(a.name, fontPx), ax: a.x * cam.zoom + at.x, ay: a.y * cam.zoom + at.y })),
        {
          frame: box,
          rooms: { xs: drawn.xs.map((x) => x * cam.zoom + at.x), ys: drawn.ys.map((y) => y * cam.zoom + at.y), hw: drawn.half.w * cam.zoom, hh: drawn.half.h * cam.zoom, origin: at },
        },
      );
    },
    [anchors, currentArea, front, fontPx, cam.pan.x, cam.pan.y, cam.zoom, box, drawn], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // A tap on a pill brings it to the front and marks its area's rooms for a moment; a second tap fits the map to the area.
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
  const tapPill = (name: string) => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
    if (front === name) {
      const mine = groups.get(name);
      if (mine && here) {
        const o = project(here.x, here.y, here.z);
        const pts = mine.map((r) => project(r.x, r.y, r.z)).map(([x, y]) => ({ x: x - o[0], y: y - o[1] }));
        const next = fitView(pts, box, { minZoom: ZOOM_MIN, maxZoom: ZOOM_MAX, fitMax: 3 });
        setCam((c) => ({ ...c, ...next }));
      }
      // The fit zooms in past ALL_AREAS_BELOW_ZOOM: the area asked for keeps its pill (it stays in front).
      setFlash(null);
      return;
    }
    setFront(name);
    setFlash(name);
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
  };
  const highlight = useMemo(() => (flash ? new Set(groups.get(flash)?.map((r) => r.key)) : undefined), [flash, groups]);

  const pickedName = selected ? tracker?.roomGraph.rooms.get(selected)?.name ?? selected : null;
  const plan = useMemo<TravelPlan | string | null>(
    () => (selected && travel && selected !== currentRoomId ? travel.plan({ kind: "destination", entry: mapRoomDestination(selected, pickedName ?? selected) }) : null),
    [selected, travel?.plan, currentRoomId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => { setError(null); setNaming((n) => (n === selected ? n : null)); }, [selected]);
  // The pack is read as the map opens too: the verb ring's Travel Here is judged once, at the tap.
  useEffect(() => travel?.checkPack(), [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lazarus (v15-verb-ring-map-room, owner s727 option a): a tapped room also opens the verb ring at the tap: Travel Here (the
  // Go below) on every room but the player's, Save This Place (its box opens below the map), Pin where the room is a Travel catalogue place. Original has no ring (null).
  const ring = useVerbRing();
  const trip = useTrip();
  /** Travel opens on the room's confirmation, in the large map's place. */
  const confirmInTravel = (p: TravelPlan) => {
    if (!trip || p.kind !== "destination") return;
    onClose();
    trip.confirm({ kind: "destination", entry: p.entry });
  };
  const openRoomRing = (key: string, point: { x: number; y: number }) => {
    if (!ring) return;
    const name = tracker?.roomGraph.rooms.get(key)?.name ?? key;
    const here = key === currentRoomId;
    const p = !here && travel ? travel.plan({ kind: "destination", entry: mapRoomDestination(key, name) }) : null;
    const travelBlocked = here ? undefined : !travel ? "No travel here" : travel.blocked ?? (typeof p === "string" ? p : undefined);
    const cantSave = travel && !travel.blocked ? travel.cantSavePlace(key) : undefined;
    const target = mapRoomTarget({ key, name, here, travelBlocked, save: cantSave === null ? true : cantSave }, travel ? { destinations: travel.catalog?.destinations ?? [], pins: travel.pins, canPin: travel.canPin } : null);
    if (here && !target.place && target.save !== true) return; // nothing to offer on the player's own room
    ring.open(target, point, (id: RingVerbId) => {
      if (id === "pin" && travel && target.place) travel.togglePin({ kind: "destination", id: target.place.id });
      if (id === "save") {
        setSelected(key);
        nameRoom(key);
      }
      if (id === "travel" && travel && p && typeof p !== "string") {
        startFromMap(travel, p, setError, onClose, () => confirmInTravel(p), () => setSelected(key));
      }
    });
  };

  // Pointers: one drags, two pinch; a press that hardly moves is a tap.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const press = useRef<{ x: number; y: number; moved: boolean; room: string | null } | null>(null);

  const centreOffset = (x: number, y: number) => {
    const r = viewRef.current!.getBoundingClientRect();
    return { x: x - r.left - r.width / 2, y: y - r.top - r.height / 2 };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (pointers.current.size === 1) {
      const room = (e.target as Element).closest?.("[data-room]")?.getAttribute("data-room") ?? null;
      press.current = { x: e.clientX, y: e.clientY, moved: false, room };
    } else if (press.current) press.current.moved = true;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(e.pointerId);
    if (!last) return;
    const now = { x: e.clientX, y: e.clientY };
    if (pointers.current.size === 1) {
      const p = press.current;
      if (p && !p.moved && Math.hypot(now.x - p.x, now.y - p.y) > TAP_SLOP) p.moved = true;
      if (p?.moved) setCam((c) => ({ ...c, pan: { x: c.pan.x - (now.x - last.x) / c.zoom, y: c.pan.y - (now.y - last.y) / c.zoom } }));
    } else if (pointers.current.size === 2) {
      const [other] = [...pointers.current].filter(([id]) => id !== e.pointerId).map(([, v]) => v);
      const before = Math.hypot(last.x - other.x, last.y - other.y);
      const after = Math.hypot(now.x - other.x, now.y - other.y);
      const mid = centreOffset((now.x + other.x) / 2, (now.y + other.y) / 2);
      const shift = { x: (now.x - last.x) / 2, y: (now.y - last.y) / 2 };
      setCam((c) => {
        const zoom = before > 0 ? clampZoom(c.zoom * (after / before)) : c.zoom;
        const pan = zoomAbout(c.pan, c.zoom, zoom, mid);
        return { ...c, pan: { x: pan.x - shift.x / zoom, y: pan.y - shift.y / zoom }, zoom };
      });
    }
    pointers.current.set(e.pointerId, now);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const p = press.current;
    if (pointers.current.size > 0 || !p) return;
    press.current = null;
    if (p.moved || e.type === "pointercancel") return;
    if (p.room) {
      setSelected(p.room);
      openRoomRing(p.room, { x: e.clientX, y: e.clientY });
    } else if (selected) setSelected(null);
    else onClose();
  };

  const zoomBy = (k: number) => setCam((c) => ({ ...c, zoom: clampZoom(c.zoom * k) }));
  const panBy = (x: number, y: number) => setCam((c) => ({ ...c, pan: { x: c.pan.x + x / c.zoom, y: c.pan.y + y / c.zoom } }));
  const recentre = () => setCam((c) => ({ ...c, pan: { x: 0, y: 0 } }));
  /** Turns and tilts keep the view's centre on the same place. */
  const setView = (next: (v: MapView) => MapView) =>
    setCam((c) => {
      const v = next(c.view);
      return { ...c, view: v, pan: reView(c.pan, c.view, v) };
    });
  const turnBy = (q: number) => setView((v) => ({ ...v, turn: (((v.turn + q) % 4) + 4) % 4 }));
  /** Flat or angled: the choice is kept for next time (synced with the account). */
  const setStyle = (style: MapStyle) => {
    if ((style === "flat") === flat) return;
    setView(() => viewOf(style));
    keepMapStyle(account, style);
    shareSave(account ? mapStyleKey(account) : null, mapStyleValue(style), origin);
  };
  const stepBy = (dir: 1 | -1) => {
    if (!flat) return;
    const to = stepFloor(floors, zShown, dir, hereZ);
    if (to !== undefined) setPicked(to);
  };

  const go = () => {
    if (!travel || !plan || typeof plan === "string") return;
    startFromMap(travel, plan, setError, onClose, () => confirmInTravel(plan));
  };

  const viewBox = `${round(cam.pan.x - w / 2)} ${round(cam.pan.y - h / 2)} ${round(w)} ${round(h)}`;

  return createPortal(
    <div
      className="term-overlay controls-overlay map-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(e) => {
        // A press on the dimmed backdrop, outside the card, closes the map.
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        const keys: Record<string, () => void> = {
          Escape: onClose,
          "+": () => zoomBy(ZOOM_STEP), "=": () => zoomBy(ZOOM_STEP), "-": () => zoomBy(1 / ZOOM_STEP), "0": recentre,
          ArrowLeft: () => panBy(-PAN_STEP, 0), ArrowRight: () => panBy(PAN_STEP, 0),
          ArrowUp: () => panBy(0, -PAN_STEP), ArrowDown: () => panBy(0, PAN_STEP),
          "[": () => turnBy(-1), "]": () => turnBy(1),
          PageUp: () => stepBy(1), PageDown: () => stepBy(-1),
        };
        const act = keys[e.key];
        // The tilt slider keeps its own arrows.
        if (!act || ((e.target as Element).matches?.("input[type=range]") && e.key.startsWith("Arrow"))) return;
        e.preventDefault();
        e.stopPropagation();
        act();
      }}
    >
      <div ref={dialogRef} className="card map-card" tabIndex={-1}>
        <header className="travel-head map-head">
          <p id={titleId}>Map</p>
          {currentArea && <AreaInBar name={currentArea} front={front === currentArea} onTap={tapPill} />}
          <div className="map-tools">
            <NorthMark view={view} />
            <div className="map-style" role="group" aria-label="View">
              <button type="button" className="tbtn" aria-pressed={flat} title="One floor, north up" onClick={() => setStyle("flat")}>Flat</button>
              <button type="button" className="tbtn" aria-pressed={!flat} title="All floors, turn and tilt" onClick={() => setStyle("angled")}>Angled</button>
            </div>
            {flat ? (
              <div className="map-floors" role="group" aria-label="Floor">
                <button type="button" className="tbtn" aria-label="Floor Up" title="Floor Up (Page Up)" disabled={stepFloor(floors, zShown, 1, hereZ) === undefined} onClick={() => stepBy(1)}><Icon name="up" size={16} /></button>
                <span className="map-floor-name" aria-live="polite">{floorLabel(zShown, hereZ)}</span>
                <button type="button" className="tbtn" aria-label="Floor Down" title="Floor Down (Page Down)" disabled={stepFloor(floors, zShown, -1, hereZ) === undefined} onClick={() => stepBy(-1)}><Icon name="down" size={16} /></button>
                {offersBack(picked, hereZ) && <button type="button" className="chip map-floor-back" onClick={() => setPicked(null)}>Back to Me</button>}
              </div>
            ) : (
              <>
                <button type="button" className="tbtn" aria-label="Turn Left" title="Turn Left ([)" onClick={() => turnBy(-1)}><Icon name="turnLeft" size={18} /></button>
                <button type="button" className="tbtn" aria-label="Turn Right" title="Turn Right (])" onClick={() => turnBy(1)}><Icon name="turnRight" size={18} /></button>
                <label className="map-tilt">
                  <span>Tilt</span>
                  <input
                    // cap: budget tilt is a slider position of 0 to 1, not a count
                    type="range" min={0} max={1} step={0.05} value={view.tilt} aria-label="Tilt"
                    onChange={(e) => {
                      const tilt = Number(e.target.value);
                      setView((v) => ({ ...v, tilt }));
                    }}
                  />
                </label>
              </>
            )}
            <button type="button" className="tbtn" aria-label="Zoom Out" title="Zoom Out (-)" onClick={() => zoomBy(1 / ZOOM_STEP)}><Icon name="minus" size={16} /></button>
            <button type="button" className="tbtn" aria-label="Zoom In" title="Zoom In (+)" onClick={() => zoomBy(ZOOM_STEP)}><Icon name="plus" size={16} /></button>
            <button type="button" className="tbtn" aria-label="Centre on You" title="Centre on You (0)" onClick={recentre}><Icon name="target" size={16} /></button>
            <button type="button" className="tbtn" aria-label="Close" title="Close" onClick={onClose}><Icon name="x" size={16} /></button>
          </div>
        </header>
        <div
          ref={viewRef}
          className="map-view"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {tracker && here ? (
            <MapScene rooms={rooms} tracker={tracker} here={here} project={project} viewBox={viewBox} selected={selected} highlight={highlight} flat={flat} floorZ={zShown} {...content} />
          ) : (
            <div className="panel-placeholder">Walk to fill in the map</div>
          )}
          {tracker && here && <AreaPills pills={pills} front={front} onTap={tapPill} />}
        </div>
        <div className="map-pick" aria-live="polite">
          <MapPick key={selected ?? ""} name={selected ? pickedName : null} here={selected === currentRoomId} travel={travel} plan={plan} error={error} onGo={go}
            save={selected && travel ? {
              refusal: () => travel.cantSavePlace(selected),
              place: (name) => { const r = travel.savePlace(selected, name); return typeof r === "string" ? r : null; },
              naming: naming === selected, setNaming: (on) => nameRoom(on ? selected : null),
            } : undefined} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
