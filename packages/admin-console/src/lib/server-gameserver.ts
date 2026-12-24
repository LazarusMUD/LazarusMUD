// Server › Updates, the Game server card: its state line.
import { fmtTime, plural } from "./format";
import type { ContainerView, MapBuildView, MapDataView } from "./types";

/** The Game server card's state line: running or stopped, since when, and any countdown (s422 cold read: no Docker words). */
export function gameServerState(c: ContainerView | null | undefined): string {
  if (!c) return "Loading…";
  if (!c.exists) return c.detail ?? c.error ?? "The game server is not installed here.";
  const since = c.startedAt ? ` since ${fmtTime(c.startedAt)}` : "";
  let s = c.running ? `Running${since}.` : "Stopped. Press Start Game Server to bring it back.";
  // s430: Docker's RestartCount counts restart-policy restarts since the last start or recreate: a crash, and also a
  // `restart` typed on the server command line (exit 75). Console restarts and updates reset it to 0.
  if (c.running && c.restartCount) s += ` Since it was last started or updated from this console, it has restarted ${plural(c.restartCount, "time")}. Crashes count, and so does a restart typed on the server computer. If the count rises when nobody restarted it, check Logs.`;
  if (c.pendingStopAt) s += ` ${c.pendingStopApply ? "Restarts with the new settings" : "Stops"} at ${fmtTime(c.pendingStopAt)}.`;
  return s;
}

/**
 * SYS-platform-beta/edge-deploy (C4 e): the connection server's line on the Game server card. It holds every player's
 * connection, so a game server restart drops no one; empty on an install from before it.
 */
export function connectionServerState(c: ContainerView | null | undefined): string {
  const e = c?.exists ? c.edge : undefined;
  if (!c || !e) return "";
  if (!e.running) return "Connection server: stopped, so no one can connect. Press Start Game Server to bring it back.";
  const since = e.startedAt ? ` since ${fmtTime(e.startedAt)}` : "";
  // SYS-platform-beta/console-stopped-card-wording (s498 VPS): while the game server is stopped the edge holds no one; it
  // answers each new connection with SERVER_STOPPED_TEXT (packages/edge/src/edge.ts) and closes it.
  let s = c.running
    ? `Connection server: running${since}. Players stay connected while the game server restarts.`
    : `Connection server: running${since}. While the game server is stopped, players who connect are told so and turned away.`;
  if (e.health === "unhealthy") s += " It is failing its health check, so players may not get in. Check Logs.";
  if (e.restartCount) s += ` Since its last start, it has restarted on its own ${plural(e.restartCount, "time")}. Each restart disconnects every player. If the count goes up without anyone restarting it, check Logs.`;
  return s;
}

/**
 * SYS-platform-beta/map-data-ready-gate: the Game server card's line about the map data (engine platform/readyGate.ts, the
 * `status` verb's `host.mapData`). Nothing while all is well. `bad`: the game opened without it (players see no map and no
 * Travel until a retry builds it).
 */
export function mapDataState(m: MapDataView | null | undefined): { text: string; bad: boolean } | null {
  if (!m) return null;
  if (m.state === "waiting") {
    const p = m.progress;
    const pct = p && p.total > 0 ? ` (${Math.min(99, Math.floor((100 * p.done) / p.total))}%)` : "";
    return { text: `Building the map data${pct}. The game opens to players once it is built, and until then they wait on the restart screen.`, bad: false };
  }
  if (m.dataReady) return null;
  const why = m.reason === "stalled" ? "The map data build made no progress for 5 minutes."
    : m.reason === "timeout" ? "The map data took more than 30 minutes to build." : "The map data didn't build.";
  return { text: `${why} The game opened without it, so players see no map and can't use Travel. The game server keeps trying: open Logs to see why.`, bad: true };
}

/**
 * SYS-platform-beta/map-build-heap-scales-with-world: the Game server card's warning when the world has more rooms than the
 * game server's memory comfortably builds a map for (engine platform/mapBuildHeap.ts, the `status` verb's `host.mapBuild`).
 * Nothing while the world fits, or from an engine that doesn't say.
 */
export function mapBuildRoomState(m: MapBuildView | null | undefined): string | null {
  if (!m?.tight) return null;
  const n = (v: number) => v.toLocaleString("en-US");
  return `This world has ${n(m.rooms)} rooms. The game server has the memory to build the map for about ${n(m.roomsMax)}. Past that the map may stop building, and players would see no map and couldn't use Travel. Give the game server more memory before the world grows further.`;
}
