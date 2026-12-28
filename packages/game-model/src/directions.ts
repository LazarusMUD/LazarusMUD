/**
 * The ten exit directions and their reverses: wiring, the same in every world (dirnames; fieldTables' exit
 * direction labels). The editor's copy (editor-addon-move M3 part 3a): the engine keeps its own in `src/shared/directions.ts`
 * (shared code imports nothing); the editor's import-boundary gate (engine content/ops/editorBoundary.test.ts) holds the two equal.
 */
export type Direction = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export const DIRECTION_NAMES = [
  "north",
  "south",
  "east",
  "west",
  "northeast",
  "northwest",
  "southeast",
  "southwest",
  "up",
  "down",
] as const;

export type DirectionName = (typeof DIRECTION_NAMES)[number];

const REVERSED_WORD: Record<string, string> = { north: "south", south: "north", east: "west", west: "east", up: "down", down: "up" };
/** Each direction's reverse, computed from its name (north<->south, east<->west, up<->down, word by word): wiring, the same in every world (O75). */
const OPPOSITE: readonly Direction[] = DIRECTION_NAMES.map(
  (n) => DIRECTION_NAMES.indexOf(n.replace(/north|south|east|west|up|down/g, (w) => REVERSED_WORD[w]!) as DirectionName) as Direction,
);

/** The direction back the way `d` went (southwest for northeast, down for up). A value outside 0..9 is returned as it is. */
export function oppositeDirection(d: number): Direction {
  return OPPOSITE[d] ?? (d as Direction);
}
