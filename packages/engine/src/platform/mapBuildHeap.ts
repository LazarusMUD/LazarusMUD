import { totalmem } from "node:os";

/**
 * SYS-platform-beta/map-build-heap-scales-with-world: the map build worker's heap cap follows the world's size. The editor
 * and add-ons grow a sysop's world; under one flat cap a world past it failed every build (an empty map and "Nothing
 * matches" in Travel). Pure: the room count and the memory the engine's box has come from the caller.
 */

/**
 * SYS-platform-beta/engine-map-build-oom: the cap a world gets unless it asks for more or the box has no room for it.
 * Without a cap the worker took the engine's default heap and a cold build ran the whole container past its 1g `mem_limit`:
 * the kernel killed the engine (v0.1.26). A build past the cap ends the worker only (ERR_WORKER_OUT_OF_MEMORY) and the
 * attempt is retried. That clean failure needs a box with room for the cap beside the engine: a smaller box gets a
 * smaller cap (ENGINE_LEAST_MB).
 */
export const MAP_WORKER_HEAP_MB = 512; // cap: measured s603: the cap the 1536m container was sized around

/** What the build may use per room: the vanilla world (26,720 rooms) builds in a 136 MB heap, 5.2 KB a room (s890, Mac, Node). */
export const MAP_HEAP_KB_PER_ROOM = 6; // cap: measured s890: 5.2 KB a room on the vanilla world, plus 15%

/** A world's rooms may cost up to twice vanilla's (more exits a room, more loop families) before its build fails. */
export const MAP_HEAP_SPARE = 2; // cap: engineering: the cap over the per-room budget

/**
 * What the box keeps for everything that is not the build's heap: the engine itself, and the worker's memory outside its
 * old generation (the world's files as read, the built files, the young generation).
 */
export const ENGINE_RESERVE_MB = 1024; // cap: measured s603: the 1536m container less the 512 MB cap it was sized around

/**
 * SYS-platform-beta/map-build-clean-fail-below-limit: the least a box keeps beside the build's heap, where it has no room
 * for ENGINE_RESERVE_MB beside MAP_WORKER_HEAP_MB (a container under 1536m). With the 512 MB cap there, the container's
 * own limit came first and the kernel killed the engine (s892, Linux build box: 640m and 512m, exit 137; s604: 896m and 768m).
 * Measured s892 with the cap forced: a build that runs out of its cap peaks the container at 497 / 717 / 875 MB for a
 * 120 / 256 / 384 MB cap, and one that finishes at 726 / 844 MB for 160 / 256, so 380-590 MB beside the cap. With this
 * kept, the failure is the worker's (384 at 1g, 256 at 768m and 640m, 120 down to 384m: the engine stayed up and retried).
 */
export const ENGINE_LEAST_MB = 640; // cap: measured s892: at most 590 MB beside the cap, plus 8%

/** The heap the build of a world of `rooms` rooms is budgeted, in MB (clientGameData.test.ts holds the vanilla build to it). */
export function mapBuildBudgetMb(rooms: number): number {
  return Math.ceil((Math.max(0, rooms) * MAP_HEAP_KB_PER_ROOM) / 1024);
}

/** The memory the engine's box has, in MB: the container's limit when there is one, else the machine's memory. */
export function boxMemoryMb(constrained: number = process.constrainedMemory(), total: number = totalmem()): number {
  // No limit reads as 0 (or, on some Node versions, a number past the machine's memory).
  return Math.floor((constrained > 0 && constrained < total ? constrained : total) / 1048576);
}

export interface MapBuildHeap {
  rooms: number;
  /** The worker's heap cap for this world on this box. */
  capMb: number;
  /** The cap this world asks for: its budget with the spare. */
  wantMb: number;
  /** True when the box can't give the world the cap it asks for: its build is near (or past) what fits. */
  tight: boolean;
  /** The most rooms this box gives the cap they ask for. */
  roomsMax: number;
}

/**
 * The least cap a small box gives: the vanilla world's budget (157 MB) fits it. Under it every vanilla build would fail.
 * Vanilla built at this cap in 768m and 640m containers (s892; 19 s against 17 s, and 34 s on one core). At 512m one run
 * built and one was killed by the kernel, and at 448m both were: that is under what the engine itself needs, cap or no cap.
 */
export const MAP_SMALL_BOX_HEAP_MB = 160; // cap: measured s892: the vanilla build's 136 MB need, built live at this cap

/**
 * The most heap the box has for the build. A box with room for the usual cap beside the reserve gives the rest; a smaller
 * one keeps ENGINE_LEAST_MB and gives what is left, so a build that runs out fails before the box does.
 */
function boxHeapMb(boxMb: number): number {
  const spare = boxMb - ENGINE_RESERVE_MB;
  if (spare >= MAP_WORKER_HEAP_MB) return spare;
  return Math.max(MAP_SMALL_BOX_HEAP_MB, Math.min(MAP_WORKER_HEAP_MB, boxMb - ENGINE_LEAST_MB));
}

/** The worker's heap cap for a world of `rooms` rooms on a box with `boxMb` of memory. */
export function mapBuildHeap(rooms: number, boxMb: number = boxMemoryMb()): MapBuildHeap {
  const most = boxHeapMb(boxMb);
  const wantMb = mapBuildBudgetMb(rooms) * MAP_HEAP_SPARE;
  return {
    rooms,
    capMb: Math.min(Math.max(MAP_WORKER_HEAP_MB, wantMb), most),
    wantMb,
    tight: wantMb > most,
    roomsMax: Math.floor((most * 1024) / (MAP_HEAP_KB_PER_ROOM * MAP_HEAP_SPARE)),
  };
}
