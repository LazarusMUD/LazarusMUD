import { RecoveryContext, pickupCommands, setDeathMarker, useDeathMarker, wearCommands, type DeathMarker } from "../death/recovery.js";
import { clientLine } from "@lazarus/automation/automation/worldCommand";
import { useContext, useCallback, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { areaOf, useRoomAreas } from "../nav/areaLabels.js";
import { Minimap, routePairs } from "../components/Minimap.js";
import { MapOverlay } from "../components/MapOverlay.js";
import { useTravelContext } from "../nav/travelContext.js";
import { exitDrawable, roomShownBy, shownRooms, useFoundExits } from "../nav/secrets.js";
import type { RoomExit, RoomNode } from "@lazarus/automation/model/stream/room-graph";
import { exitDirection } from "../actions/filter.js";
import { bareName, hereList } from "@lazarus/automation/model/occupants";
import { OtherAvatar } from "../avatar/Avatar.js";
import { useAvatarsOn } from "../avatar/shown.js";
import type { ModuleProps } from "./types.js";
import { useInterface } from "../interface/mode.js";
import { groundEntry } from "@lazarus/automation/nav/loot";
import { coinEntry } from "@lazarus/automation/model/currency";
import { useHelp } from "../interface/helpTarget.js";
import { HelpTag } from "../interface/HelpTag.js";
import { ownerOf } from "../actions/layout.js";
import { useVerbRing } from "../interface/VerbRing.js";
import type { RingTarget } from "../interface/ringVerbs.js";

/**
 * A8 Look at (SYS-platform-beta/v15-look-at, Lazarus only): the line a click on a name sends, as the player would type it. The
 * name is the whole name the panel shows (an exact name wins in `_FIND_ACTION_TARGET`; two of the same name resolve as typing
 * does), and whatever the game answers (a description, the "which one" list, a refusal) is the game's own text in the terminal.
 */
export const lookLine = (name: string): string => `look ${name}`;

/** A ground entry's name for `look`: a stack prints as a count then the name (`groundEntry`), coin piles too. */
export const groundLookName = (entry: string): string => groundEntry(entry).name;

/** A name button that sends one typed line; the same look as a monster's attack button (dotted underline, 44 px on a phone). */
function LineButton({ line, label, send }: { line: string; label: string; send: (line: string) => void }) {
  return (
    <button className="tgt" title={`Sends: ${line}`} onMouseDown={(e) => { e.preventDefault(); send(line); }}>
      {label}
    </button>
  );
}

/** Map: the room graph around the player (`stream/room-graph`, room-tracker); a tap opens the large map. */
export function MapModule({ state, roomTracker, username }: ModuleProps) {
  const marker = useDeathMarker(state.characterName);
  // Secret exits and the rooms behind them wait until this character has found them (nav/secrets.ts).
  const found = useFoundExits(state.characterName);
  const graph = roomTracker.current?.roomGraph;
  const here = state.currentRoomId;
  const shown = useMemo(() => (graph ? shownRooms(graph, found, here) : undefined), [graph, found, here]);
  const exitShown = useCallback((room: RoomNode, exit: RoomExit) => exitDrawable(room, exit, found), [found]);
  const roomShown = useMemo(() => roomShownBy(shown), [shown]);
  // The running walk or loop: its lines are marked where the map already draws them (never a hidden one).
  const travel = useTravelContext();
  const status = travel?.status;
  const route = useMemo(() => (status?.running ? routePairs(status.path, status.loop) : undefined), [status]);
  const [open, setOpen] = useState(false);
  const content = { deathRoom: marker?.room ?? null, deathLabel: marker?.cause === "hangup" ? "You hung up here" : undefined, exitShown, roomShown, route, trail: travel?.walked };
  // Area names (client-map-area-labels): the small map names the current room's area, the large map each visited area.
  const roomAreas = useRoomAreas();
  const area = here ? areaOf(roomAreas, here) ?? null : null;
  return (
    <div className="mapbox">
      <Minimap currentRoomId={here} roomTracker={roomTracker} {...content} area={area} onOpen={here ? () => setOpen(true) : undefined} />
      {open && here && (
        <MapOverlay currentRoomId={here} roomTracker={roomTracker} travel={travel} onClose={() => setOpen(false)} {...content} roomAreas={roomAreas} visited={state.visitedRooms} account={username} />
      )}
    </div>
  );
}

/** The pad's "Up"/"Down" would push the tenth exit onto a third row. */
const SHORT: Record<string, string> = { u: "U", d: "D" };

/**
 * Exits: a chip per exit, sending its direction command (§4.2). Chips read as the direction alone ("NE"),
 * so the most exits a room can have fit the frame in every skin (owner, 2026-10-22). An exit with words
 * of its own (a secret-passage form) carries `data-qual`, which the sheet marks
 * and keeps its full text in the tooltip.
 */
export function ExitsModule({ state, send }: ModuleProps) {
  if (state.exits.length === 0) return <div className="empty">No exits seen yet</div>;
  return (
    <div className="chips">
      {state.exits.map((exit, i) => {
        const dir = exitDirection(exit);
        const command = dir?.command ?? exit.toLowerCase();
        const qualified = !!dir && exit.trim().includes(" ");
        return (
          <button
            key={i}
            className="chip"
            data-qual={qualified ? "" : undefined}
            title={`Sends: ${command}${dir ? ` (${exit})` : ""}`}
            aria-label={exit}
            onMouseDown={(e) => {
              e.preventDefault();
              send(command);
            }}
          >
            {dir ? SHORT[dir.command] ?? dir.label : exit}
          </button>
        );
      })}
    </div>
  );
}

/**
 * v15-verb-ring: what a monster's name does on a plain click. "attack" keeps today's one-tap attack (the ring opens on a
 * right-click or a long press); "ring" opens the ring like a player's name. Owner picked "attack" (1A, s718).
 */
export const MONSTER_CLICK: "attack" | "ring" = "attack";

/** A long press (touch) opens the ring: a held finger past this many ms. */
// cap: internal same hold as PEEK_MS in ActionBars
const LONG_PRESS_MS = 500;

/** A pointer's spot, or the element's centre when the event has none (keyboard). */
function spotOf(e: { clientX: number; clientY: number; currentTarget: Element }): { x: number; y: number } {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** Handlers that open the ring on a right-click or a long press, leaving the plain click to the caller. */
function useRingHold(target: RingTarget): { onContextMenu(e: ReactMouseEvent): void; onPointerDown(e: ReactPointerEvent): void; onPointerUp(): void; onPointerLeave(): void; held: () => boolean } {
  const ring = useVerbRing();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  return {
    onContextMenu(e) {
      if (!ring) return;
      e.preventDefault();
      stop();
      ring.open(target, spotOf(e));
    },
    onPointerDown(e) {
      fired.current = false;
      if (!ring || e.pointerType !== "touch") return;
      const spot = spotOf(e);
      stop();
      timer.current = setTimeout(() => { fired.current = true; ring.open(target, spot); }, LONG_PRESS_MS);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    held: () => fired.current,
  };
}

/** A player's name under Lazarus: opens the verb ring (Look is one of its verbs); without a ring, A8's `look <name>`. */
export function PlayerName({ name, send }: { name: string; send: (line: string) => void }) {
  const ring = useVerbRing();
  const target: RingTarget = { kind: "player", name: bareName(name) };
  if (!ring) return <LineButton line={lookLine(bareName(name))} label={name} send={send} />;
  const isOpen = ring.openOn?.kind === "player" && ring.openOn.name === target.name;
  return (
    <button className="tgt" title="Look, Telepath, Give and more" aria-haspopup="dialog" aria-expanded={isOpen}
      onMouseDown={(e) => e.preventDefault()} onClick={(e) => ring.open(target, spotOf(e))}>
      {name}
    </button>
  );
}

/** A monster's name: the attack line (or the ring, per MONSTER_CLICK); a right-click or long press opens the ring. */
export function MonsterName({ name, fighting, send }: { name: string; fighting: boolean; send: (line: string) => void }) {
  const ring = useVerbRing();
  const target: RingTarget = { kind: "monster", name };
  const hold = useRingHold(target);
  const ringClick = ring !== null && MONSTER_CLICK === "ring";
  return (
    <button
      className={`tgt${fighting ? " fighting" : ""}`}
      title={ringClick ? "Look, Attack, Give" : `Sends: a ${name}`}
      aria-haspopup={ring ? "dialog" : undefined}
      onContextMenu={hold.onContextMenu}
      onPointerDown={hold.onPointerDown}
      onPointerUp={hold.onPointerUp}
      onPointerLeave={hold.onPointerLeave}
      onMouseDown={(e) => {
        e.preventDefault();
        if (ring && (e.button !== 0 || ringClick || hold.held())) return;
        send(clientLine(`a ${name}`));
      }}
      onClick={(e) => { if (ringClick && !hold.held()) ring.open(target, spotOf(e)); }}
    >
      {name}
    </button>
  );
}

/**
 * Here: the engine's occupants (§6.4), players first, as on the line. A monster is a button
 * that sends `a <name>`: the same line the player would type, so same-named monsters resolve to
 * the first one, as typing does (`_FIND_ACTION_TARGET`). Players aren't buttons (no one-tap PvP). Each player has a small avatar of
 * what `look <player>` shows (SYS-platform-beta/avatar-others-look); `look <player>` opens the large card (LookCard). Under Lazarus a
 * player's name is a button that sends `look <name>` (A8, v15-look-at); a monster's stays the attack line.
 */
export function HereModule({ state, send }: ModuleProps) {
  const here = hereList(state);
  const avatars = useAvatarsOn();
  const lookAt = useInterface() === "lazarus";
  const helpName = useHelp(ownerOf(state.characterName ?? "")).name?.toLowerCase(); // v15-help-target: their mark in Here
  if (here.players.length + here.monsters.length === 0) return <div className="empty">Nobody else here</div>;
  return (
    <ul className="list">
      {here.players.map((name, i) => (
        <li key={`p${i}`} className={`player${helpName === bareName(name).toLowerCase() ? " help-target" : ""}`} data-kind="player">
          {/* what `look <player>` would show of them (avatar-others-look); none before the engine's first list */}
          {here.looks && avatars && <OtherAvatar look={here.looks[i]} name={bareName(name)} className="here-avatar" />}
          {lookAt ? (
            <PlayerName name={name} send={send} />
          ) : (
            <span className="here-name" title={name}>{name}</span>
          )}
          {helpName === bareName(name).toLowerCase() && <HelpTag />}
        </li>
      ))}
      {here.monsters.map((name, i) => (
        <li key={`m${i}`} className="npc" data-kind="monster">
          <MonsterName name={name} fighting={here.fighting === i} send={send} />
          {here.fighting === i && <i>fighting</i>}
        </li>
      ))}
    </ul>
  );
}

/** The On the Ground line for a marker: where the character died, or where the game punished a lost connection. */
export function markerLine(marker: DeathMarker, here: boolean): string {
  const where = marker.roomName || "an unknown room";
  if (marker.cause === "hangup") return here ? "You hung up here" : `You hung up at ${where}`;
  return here ? "You died here" : `You died at ${where}`;
}

/**
 * On the Ground: the room's "You notice … here." items and coins, with the recovery buttons: Pick Up All (everything on the
 * floor, coins up to the carry cap) and, after a death, Wear All (the gear worn at the last `i` before it). Both send their
 * lines one at a time (`death/recovery.ts`). Under Lazarus each entry is a button that sends `look <name>` (A8, v15-look-at).
 */
export function GroundModule({ state, send }: ModuleProps) {
  const lookAt = useInterface() === "lazarus";
  const marker = useDeathMarker(state.characterName);
  const recover = useContext(RecoveryContext);
  const pickup = pickupCommands(state);
  const wear = marker ? wearCommands(marker.gear, state.inventory) : [];
  const here = marker !== null && marker.room === state.currentRoomId;
  return (
    <>
      {marker && (
        <div className="recover-note">
          {markerLine(marker, here)}{" "}
          <button className="chip" title={"Clears the map marker"} onMouseDown={(e) => { e.preventDefault(); setDeathMarker(state.characterName, null); }}>{marker.cause === "hangup" ? "Forget Hang-Up Spot" : "Forget Death Spot"}</button>
        </div>
      )}
      {(pickup.length > 0 || wear.length > 0) && (
        <div className="chips">
          {pickup.length > 0 && (
            <button className="chip" title={`Sends: ${pickup.length} get line${pickup.length === 1 ? "" : "s"}, one at a time`}
              onMouseDown={(e) => { e.preventDefault(); recover([...pickup, "i"]); }}>Pick Up All</button>
          )}
          {wear.length > 0 && (
            <button className="chip" title={`Sends: ${wear.join(", ")}`}
              onMouseDown={(e) => { e.preventDefault(); recover([...wear, "i"]); }}>Wear All</button>
          )}
        </div>
      )}
      <GroundItems items={state.itemsOnGround} lookAt={lookAt} send={send} />
    </>
  );
}

/**
 * One ground entry under Lazarus: a plain click sends `look <name>` (A8); a right-click or long press opens the verb ring (Look,
 * Get) where there is one (SYS-platform-beta/mudplay-name-verbs-ring). Coins keep the plain button: Pick Up All takes them.
 */
function GroundItem({ entry, send }: { entry: string; send: (line: string) => void }) {
  const ring = useVerbRing();
  const name = groundLookName(entry);
  const hold = useRingHold({ kind: "item", name });
  const line = lookLine(name);
  if (!ring || coinEntry(entry)) return <LineButton line={line} label={entry} send={send} />;
  return (
    <button className="tgt" title={`Sends: ${line}`} aria-haspopup="dialog"
      onContextMenu={hold.onContextMenu} onPointerDown={hold.onPointerDown} onPointerUp={hold.onPointerUp} onPointerLeave={hold.onPointerLeave}
      onMouseDown={(e) => { e.preventDefault(); if (e.button !== 0 || hold.held()) return; send(line); }}>
      {entry}
    </button>
  );
}

/** On the Ground's list; under Lazarus each entry is a `look` button (A8), with the ring on a right-click or long press. */
export function GroundItems({ items, lookAt, send }: { items: readonly string[]; lookAt: boolean; send: (line: string) => void }) {
  if (items.length === 0) return <div className="empty">Nothing here</div>;
  return (
    <ul className="list">
      {items.map((item, i) => (
        <li key={i} title={item}>
          {lookAt ? <GroundItem entry={item} send={send} /> : <span className="nm">{item}</span>}
        </li>
      ))}
    </ul>
  );
}
