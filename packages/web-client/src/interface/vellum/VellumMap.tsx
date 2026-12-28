import { useCallback, useMemo, useState, type ReactNode, type RefObject } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomExit, RoomNode } from "@lazarus/automation/model/stream/room-graph";
import type { RoomTracker } from "../../stream/room-tracker.js";
import { Minimap, routePairs } from "../../components/Minimap.js";
import { MapOverlay } from "../../components/MapOverlay.js";
import { useDeathMarker } from "../../death/recovery.js";
import { exitDrawable, roomShownBy, shownRooms, useFoundExits } from "../../nav/secrets.js";
import { useTravelContext } from "../../nav/travelContext.js";
import { areaOf, useRoomAreas } from "../../nav/areaLabels.js";
import { Rub } from "./VellumLeaves.js";

/** The leaf's own map zoom (this browser): it starts closer than the small panel's, its box being larger. */
const LEAF_ZOOM = { key: "lazarusmud.vellum.mapZoom", start: 2 } as const;
import { trailStops } from "./mapLeaf.js";

/**
 * What the book's map draws, shared by the Map leaf and the Place leaf's Map view: the whole map, as Original's Map panel draws
 * it (vellum-map-whole, owner s801: "Show everything"; rooms behind an unfound secret wait, nav/secrets.ts), the death marker,
 * a running route, the area, and the large map's open state.
 */
function useBookMap(state: GameState, roomTracker: RefObject<RoomTracker | null>) {
  const marker = useDeathMarker(state.characterName);
  const found = useFoundExits(state.characterName);
  const graph = roomTracker.current?.roomGraph;
  const here = state.currentRoomId;
  const shown = useMemo(() => (graph ? shownRooms(graph, found, here) : undefined), [graph, found, here]);
  const exitShown = useCallback((room: RoomNode, exit: RoomExit) => exitDrawable(room, exit, found), [found]);
  const roomShown = useMemo(() => roomShownBy(shown), [shown]);
  const travel = useTravelContext();
  const status = travel?.status;
  const route = useMemo(() => (status?.running ? routePairs(status.path, status.loop) : undefined), [status]);
  const [open, setOpen] = useState(false);
  const content = { deathRoom: marker?.room ?? null, deathLabel: marker?.cause === "hangup" ? "You hung up here" : undefined, exitShown, roomShown, route, trail: travel?.walked };
  const roomAreas = useRoomAreas();
  const area = here ? areaOf(roomAreas, here) ?? null : null;
  return { graph, here, travel, content, roomAreas, area, open, setOpen };
}

/** The map in its box, with the large map behind a tap. */
function BookMap({ state, roomTracker, username }: { state: GameState; roomTracker: RefObject<RoomTracker | null>; username: string }) {
  const { here, travel, content, roomAreas, area, open, setOpen } = useBookMap(state, roomTracker);
  return (
    <div className="mapbox vl-mapbox">
      <Minimap currentRoomId={here} roomTracker={roomTracker} {...content} area={area} zoomStore={LEAF_ZOOM} onOpen={here ? () => setOpen(true) : undefined} />
      {open && here && (
        <MapOverlay currentRoomId={here} roomTracker={roomTracker} travel={travel} onClose={() => setOpen(false)} {...content} roomAreas={roomAreas} visited={state.visitedRooms} account={username} />
      )}
    </div>
  );
}

/**
 * SYS-platform-beta/vellum-map-leaf: the book's Map leaf (mockup ui-study v2/vellum, round 12): the client's own map, the whole
 * map as Original draws it (vellum-map-whole, owner s801), its key, and Your Trail (owner copy pick 4B). A tap on the map opens
 * the large map (floors, turn, tilt).
 */
export function MapLeaf({ state, roomTracker, username }: { state: GameState; roomTracker: RefObject<RoomTracker | null>; username: string }) {
  const travel = useTravelContext();
  const stops = trailStops(travel?.walked ?? [], roomTracker.current?.roomGraph);
  return (
    <div className="vl-map">
      <BookMap state={state} roomTracker={roomTracker} username={username} />
      <MapKey />
      {stops.length > 1 && (
        <>
          <Rub>Your Trail</Rub>
          <p className="vl-trail">
            {stops.map((s, i) => (
              <span key={`${i}:${s.key}`}>
                {s.via && <i>{s.via}</i>}
                <span className={i === stops.length - 1 ? "here" : undefined}>{s.name}</span>
              </span>
            ))}
          </p>
        </>
      )}
    </div>
  );
}

/**
 * SYS-platform-beta/vellum-picture-map-switch (mockup 6b): the Place leaf's frame on Map: the same map as the Map leaf,
 * centred where you stand (the map follows the current room), with whoever is here on a slip at its foot inside the frame,
 * never on map ground. Shares the Map leaf's zoom.
 */
export function PlaceMap({ state, roomTracker, username, markers }: { state: GameState; roomTracker: RefObject<RoomTracker | null>; username: string; markers?: ReactNode }) {
  return (
    <div className="vl-map vl-placemap">
      <BookMap state={state} roomTracker={roomTracker} username={username} />
      {markers}
    </div>
  );
}

/** The map's key, drawn with the map's own classes so each swatch looks as the map does. */
function MapKey() {
  const room = (cls: string) => (
    <svg viewBox="0 0 26 26" aria-hidden="true" className="minimap-svg">
      <rect x="6" y="6" width="14" height="14" rx="2" className={`minimap-room ${cls}`} />
    </svg>
  );
  const line = (cls: string, short = false) => (
    <svg viewBox="0 0 34 26" aria-hidden="true" className="minimap-svg">
      <polyline points={`3,13 ${short ? 20 : 31},13`} className={`minimap-edge ${cls}`} />
    </svg>
  );
  return (
    <ul className="vl-mapkey" aria-label="Map Key">
      <li>{room("minimap-room-current")}You are here</li>
      <li>{room("")}A room</li>
      <li>
        <svg viewBox="0 0 34 26" aria-hidden="true" className="minimap-svg">
          <polyline points="3,13 31,13" className="minimap-edge" />
          <polyline points="14,7 21,13 14,19" className="minimap-trail" />
        </svg>
        A move you made
      </li>
      <li>{line("")}A way between rooms</li>
      <li>{line("minimap-edge-door")}A door or gate</li>
      <li>
        <svg viewBox="0 0 26 26" aria-hidden="true" className="minimap-svg">
          <path d="M5 18 L13 6 L21 18 Z" className="minimap-way" />
        </svg>
        A way up or down
      </li>
    </ul>
  );
}
