import type { SpawnTable } from "./catalog.js";

/** Every room of the table by the set it lists (`SpawnTable.listed`, else its own), in the table's order, the rooms that make nothing last. */
export function listedRooms(table: Pick<SpawnTable, "rooms" | "listed">): [string, number][] {
  return Object.entries({ ...table.rooms, ...table.listed });
}
