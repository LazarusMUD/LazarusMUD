import { exitLands, type RoomGraph } from "../model/stream/room-graph.js";

/**
 * Paths for the loop runner (`SYS-platform-beta/client-automation`): what to send, room by room.
 * Client only; the game sees the same commands a player would type.
 */
export interface PathStep {
  /** The room (`roomKey`) the step is taken from: the runner sends nothing from any other room. */
  from: string;
  command: string;
  /**
   * Commands (comma-separated) for when the move is refused, e.g. `bash n` or `search n`: send `command`,
   * and if it is refused send these, then `command` again.
   */
  fallback?: string;
}

export interface SavedPath {
  id: string;
  name: string;
  /** The last step comes back to the first step's room, so the runner can go round again. */
  loop: boolean;
  /** A path saved by an older client may say another source; it loads and runs all the same. */
  source: "recorded";
  steps: PathStep[];
  /** An older path may carry the rooms (`roomKey`) it starts in and ends in. A loop ends where it starts. */
  start?: string;
  end?: string;
}

const MOVES: Record<string, string> = {
  n: "north", s: "south", e: "east", w: "west", u: "up", d: "down",
  ne: "northeast", nw: "northwest", se: "southeast", sw: "southwest",
};
for (const dir of Object.values(MOVES)) MOVES[dir] = dir;

/** The exit direction a command moves in ("n" → "north"), or null when it isn't a move. */
export function moveDirection(command: string): string | null {
  return MOVES[command.trim().toLowerCase()] ?? null;
}

const BACK: Record<string, string> = {
  north: "south", east: "west", up: "down", northeast: "southwest", northwest: "southeast",
};
for (const [way, back] of Object.entries(BACK)) BACK[back] = way;

/** The direction back from a move ("n" → "south"), or null when the command isn't a move. */
export function moveBack(command: string): string | null {
  return BACK[moveDirection(command) ?? ""] ?? null;
}

/** The room a move leads to on the room graph, or null when there's no such exit. */
export function moveDestination(graph: RoomGraph, from: string, command: string): string | null {
  const dir = moveDirection(command);
  const exit = dir ? graph.rooms.get(from)?.exits.find((e) => e.direction.toLowerCase() === dir) : undefined;
  return exit ? exitLands(exit) : null;
}

/** Commands a recording keeps besides moves: opening a door on the way. */
const RECORDED = /^(open|op)\s+\S/i;

/**
 * Records a path as the player walks it. A move is kept when the engine's `room` push shows the player
 * left the room it was typed in; a refused move (a closed door) leaves no step. Fights, pickups and
 * looks along the way are not path steps; `open <door>` is.
 */
export class PathRecorder {
  readonly steps: PathStep[] = [];
  readonly start: string;
  private room: string;
  private pendingMoves: PathStep[] = [];

  constructor(startRoom: string, private readonly graph?: RoomGraph) {
    this.start = startRoom;
    this.room = startRoom;
  }

  onCommand(command: string): void {
    const text = command.trim();
    if (moveDirection(text)) this.pendingMoves.push({ from: this.room, command: text.toLowerCase() });
    else if (RECORDED.test(text)) this.steps.push({ from: this.room, command: text });
  }

  onRoom(key: string): void {
    if (key === this.room) return;
    // The move whose exit leads here: one typed before it may have been refused (a closed door).
    const typed = this.pendingMoves.filter((m) => m.from === this.room);
    const move = typed.find((m) => this.graph && moveDestination(this.graph, m.from, m.command) === key) ?? typed.at(-1);
    // A room change with no move typed in that room (a teleport, a text exit): the recording can't
    // repeat it, so the path breaks here and the step list shows it.
    this.steps.push(move ?? { from: this.room, command: "" });
    this.pendingMoves = [];
    this.room = key;
  }

  get current(): string {
    return this.room;
  }

  /** The recording as a path; a loop when it ended where it started. */
  finish(name: string, id: string): SavedPath {
    return { id, name, loop: this.room === this.start && this.steps.length > 0, source: "recorded", steps: [...this.steps], end: this.room };
  }
}

/** The first step a path can't repeat (a room change no command explains), or -1. */
export function brokenStep(path: SavedPath): number {
  return path.steps.findIndex((s) => s.command === "");
}

/** Run/Resume's refusal when the player's room isn't on the path. */
export const OFF_PATH = "You're not on this path. Walk to one of its rooms first.";
/** The same for a path Add Bank and Training Trips takes: its run walks to the loop first. */
export const OFF_PATH_ADD_TO_LOOPS = "You're not on this path. Walk to one of its rooms first, or press Add Bank and Training Trips. Run then walks there for you.";

/**
 * Which off-path refusal a path gets (`SYS-platform-beta/paths-run-off-path-add-to-loops-hint`, owner s696): the Add Bank and
 * Training Trips pointer only for a path that button takes (a loop with no warning-sign step); a one-way or broken path keeps the plain text.
 */
export function offPathRefusal(path: SavedPath): string {
  return path.loop && brokenStep(path) < 0 ? OFF_PATH_ADD_TO_LOOPS : OFF_PATH;
}

/** The character's paths (owner s314); with no character, the account-wide list older clients kept. */
export const pathsKey = (account: string, character = "") =>
  character.trim() ? `lazarusmud.paths.${account}.${character.trim().toLowerCase()}` : `lazarusmud.paths.${account}`;

function isPath(p: unknown): p is SavedPath {
  const o = p as SavedPath;
  return !!o && typeof o.id === "string" && typeof o.name === "string" && typeof o.loop === "boolean" &&
    Array.isArray(o.steps) && o.steps.every((s) => typeof s?.from === "string" && typeof s?.command === "string");
}

/**
 * The saved paths: the character's, the first time the account-wide list (paths are map routes, so every character keeps
 * the ones it walked before the split); none when storage is missing, blocked or holds something else.
 */
export function loadPaths(account: string | null, storage: () => Storage, character = ""): SavedPath[] {
  if (!account) return [];
  try {
    const raw = JSON.parse(storage().getItem(pathsKey(account, character)) ?? storage().getItem(pathsKey(account)) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isPath) : [];
  } catch {
    return [];
  }
}

export function savePaths(account: string | null, paths: readonly SavedPath[], storage: () => Storage, character = ""): void {
  if (!account) return;
  try {
    storage().setItem(pathsKey(account, character), JSON.stringify(paths));
  } catch {
    // Private mode, blocked site data or a full quota: the paths last for this page only.
  }
}
