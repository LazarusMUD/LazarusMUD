import type { RoomExit, RoomGraph, RoomNode } from "@lazarus/automation/model/stream/room-graph";
import { SKIP_EXIT_TYPES } from "@lazarus/automation/model/stream/rooms-layout";

export const DIRECTION_VECTORS: Record<string, [number, number]> = {
  north: [0, -1],
  south: [0, 1],
  east: [1, 0],
  west: [-1, 0],
  northeast: [1, -1],
  northwest: [-1, -1],
  southeast: [1, 1],
  southwest: [-1, 1],
};

const DIRECTION_ALIASES: Record<string, string> = {
  n: "north", s: "south", e: "east", w: "west",
  ne: "northeast", nw: "northwest", se: "southeast", sw: "southwest",
  u: "up", d: "down",
};


export interface PositionedRoom {
  room: RoomNode;
  isCurrent: boolean;
  /** The room's floor relative to the player's: 0 the focus floor (solid), -1 or 1 faint (client-map.md §2.2). */
  floor: -1 | 0 | 1;
}

export class RoomTracker {
  private graph: RoomGraph;
  private _currentRoomKey: string | null = null;
  /** Rooms the sent moves lead to, oldest first: moves typed ahead of the screen each chain from the last one. */
  private pendingDestinations: string[] = [];
  /** The exit each pending move goes through, in step with `pendingDestinations`. */
  private pendingExits: { from: RoomNode; exit: RoomExit }[] = [];
  /** Whether the engine placed the player since the last prompt (a move that ends in no `room` push was refused). */
  private placedSincePrompt = false;
  /** Told when the engine places the player at the end of a sent move: that exit was used (`nav/secrets.ts`). */
  onExitUsed?: (from: RoomNode, exit: RoomExit) => void;

  constructor(graph: RoomGraph) {
    this.graph = graph;
  }

  /** The room graph the tracker places the player on (the loop runner's paths use it too). */
  get roomGraph(): RoomGraph {
    return this.graph;
  }

  get currentRoomKey(): string | null {
    return this._currentRoomKey;
  }

  /**
   * The direction the player faces (SYS-platform-beta/client-minimap-facing-zoom): the last level exit walked ("North",
   * "SouthEast"…). Up and down keep it; arriving some other way (teleported, summoned, a room guessed from its name) clears it.
   */
  get facing(): string | null {
    return this._facing;
  }
  private _facing: string | null = null;

  /** Placed by the room's name, not a move: a new room clears the facing (a `look` in the same room keeps it). */
  private guessed(key: string): void {
    if (key !== this._currentRoomKey) this._facing = null;
    this._currentRoomKey = key;
  }

  /** A move was credited to `exit`: it sets the facing, unless it went up or down. */
  private walked(exit: RoomExit): void {
    if (exit.direction !== "Up" && exit.direction !== "Down") this._facing = exit.direction;
  }

  /** The engine's own word on where the player is (its `room` message): no guessing from the name. */
  setCurrentRoom(key: string): void {
    if (key !== this._currentRoomKey && this.pendingDestinations[0] !== key) this._facing = null;
    this._currentRoomKey = key;
    this.placedSincePrompt = true;
    // The oldest move led here: its exit was used, and the moves typed after it still chain from here.
    if (this.pendingDestinations[0] === key) {
      const used = this.pendingExits[0];
      this.pendingDestinations.shift();
      this.pendingExits.shift();
      if (used) {
        this.walked(used.exit);
        this.onExitUsed?.(used.from, used.exit);
      }
      return;
    }
    this.clearPending();
  }

  /** A respawn: the character is somewhere the game hasn't shown (F-068), so no room, no facing, and no move under way leads on from here. */
  forget(): void {
    this._currentRoomKey = null;
    this._facing = null;
    this.placedSincePrompt = false;
    this.clearPending();
  }

  /**
   * A prompt: the engine has answered a command. Each move ends in its `room` push before its prompt (engine
   * `net/session.ts` sendPrompt), so a prompt with no push since the last one means the oldest move went nowhere;
   * the pending moves are dropped rather than credited to a later arrival.
   */
  onPrompt(): void {
    if (!this.placedSincePrompt) this.clearPending();
    this.placedSincePrompt = false;
  }

  private clearPending(): void {
    this.pendingDestinations = [];
    this.pendingExits = [];
  }

  onMovement(command: string): void {
    const dir = this.normalizeDirection(command.trim().toLowerCase());
    const fromKey = this.pendingDestinations.at(-1) ?? this._currentRoomKey;
    if (!dir || !fromKey) return;

    const from = this.graph.rooms.get(fromKey);
    if (!from) return;

    const exit = from.exits.find(
      (e) => e.direction.toLowerCase() === dir && !SKIP_EXIT_TYPES.has(e.exitType),
    );
    if (exit) {
      this.pendingDestinations.push(exit.destKey);
      this.pendingExits.push({ from, exit });
    }
  }

  onRoomDetected(roomName: string, exits: string[], currentMap: number | null): void {
    const next = this.pendingDestinations.shift();
    if (next) {
      const dest = this.graph.rooms.get(next);
      const used = this.pendingExits.shift();
      if (dest && dest.name.toLowerCase() === roomName.toLowerCase()) {
        this._currentRoomKey = next;
        if (used) this.walked(used.exit);
        return;
      }
    }
    // The room isn't the one the next move leads to (a move was refused, or the player was moved): start over.
    this.clearPending();

    const candidates = this.graph.nameIndex.get(roomName.toLowerCase());
    if (!candidates || candidates.length === 0) return;

    const mapHint = currentMap ?? this.getCurrentMap();
    let filtered = candidates;
    if (mapHint !== null) {
      const samemap = candidates.filter((k) => {
        const node = this.graph.rooms.get(k);
        return node && node.map === mapHint;
      });
      if (samemap.length > 0) filtered = samemap;
    }

    if (filtered.length === 1) {
      this.guessed(filtered[0]);
      return;
    }

    const normalizedExits = new Set(exits.map((e) => e.toLowerCase()));
    let best: string | null = null;
    let bestScore = -Infinity;

    for (const key of filtered) {
      const node = this.graph.rooms.get(key)!;
      const nodeExitDirs = new Set(
        node.exits
          .filter((e) => !SKIP_EXIT_TYPES.has(e.exitType))
          .map((e) => e.direction.toLowerCase()),
      );
      let score = 0;
      for (const dir of normalizedExits) {
        if (nodeExitDirs.has(dir)) score++;
      }
      for (const dir of nodeExitDirs) {
        if (!normalizedExits.has(dir)) score--;
      }
      if (score > bestScore) {
        bestScore = score;
        best = key;
      }
    }

    if (best !== null) this.guessed(best);
  }

  /**
   * The rooms within `radius` cells of the player on their floor and the floors just above and below, at their
   * fixed cells on the world map (`rooms-layout.ts`): the map pans as they move and never lays itself out again.
   * `centre` (a world cell) moves the square off the player, for the panned overlay; the floors stay the player's unless `floorZ` names the focus floor (the flat map's floor stepper).
   */
  getNeighborhood(radius: number, centre?: { x: number; y: number }, floorZ?: number): PositionedRoom[] {
    const here = this.currentRoom;
    if (!here) return [];
    const cx = centre?.x ?? here.x;
    const cy = centre?.y ?? here.y;
    const base = floorZ ?? here.z;
    const result: PositionedRoom[] = [];
    for (const floor of [-1, 0, 1] as const) {
      for (const node of this.graph.floors.get(base + floor) ?? []) {
        if (Math.abs(node.x - cx) > radius || Math.abs(node.y - cy) > radius) continue;
        result.push({ room: node, isCurrent: node === here, floor });
      }
    }
    return result;
  }

  /** The room the player is in, when the tracker knows it. */
  get currentRoom(): RoomNode | undefined {
    return this._currentRoomKey ? this.graph.rooms.get(this._currentRoomKey) : undefined;
  }

  private getCurrentMap(): number | null {
    if (!this._currentRoomKey) return null;
    const node = this.graph.rooms.get(this._currentRoomKey);
    return node ? node.map : null;
  }

  private normalizeDirection(input: string): string | null {
    const alias = DIRECTION_ALIASES[input];
    if (alias) return alias;
    if (DIRECTION_VECTORS[input] || input === "up" || input === "down") return input;
    return null;
  }
}
