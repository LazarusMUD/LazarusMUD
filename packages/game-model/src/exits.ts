/*
 * What a room's exit carries over when a builder changes its type or its destination: one rule for the room form, the map's
 * exit panel and the API (SYS-platform-beta/editor-exit-type-keeps-numbers, editor-link-across-maps-type).
 */
type Rec = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

export const EXIT_PARAS = ["para1", "para2", "para3", "para4"] as const;
export const NORMAL_EXIT = 0;
export const MAP_CHANGE_EXIT = 8;
/** Door and Gate read the same four settings (move_user). Every other type has its own. */
const DOORS: ReadonlySet<number> = new Set([7, 11]);

/** Do an exit's settings mean the same after its type goes from `from` to `to`? If not, the old numbers are not the new type's. */
export const sameExitSettings = (from: number, to: number): boolean => from === to || (DOORS.has(from) && DOORS.has(to));

/**
 * `exit` as a room on `map` holds it. In the original only a Map Change exit leaves the map, for the one in its setting 1; every
 * other type stays in its own (move_user -3626). So a Normal exit to another map becomes one, and a Map
 * Change's setting 1 is always the map it leads to. Other types are kept: the builder chose them, and Check says they don't cross.
 */
export function acrossMaps(map: number, exit: Rec): Rec {
  const to = num((exit.destination as { map?: unknown } | undefined)?.map);
  const type = num(exit.type) === NORMAL_EXIT && to > 0 && to !== map ? MAP_CHANGE_EXIT : exit.type;
  return type === MAP_CHANGE_EXIT && to > 0 ? { ...exit, type, para1: to } : exit;
}
