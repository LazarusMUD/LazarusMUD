import { randomBytes } from "node:crypto";
import { ContentStore } from "./store.js";

/*
 * SYS-platform-beta/console-make-world-live (owner s824): when a world is made live, players keep their characters only if
 * that world is a copy of the live one. "A copy" is read from the data, never the name: every content.db carries a lineage
 * id (ContentStore.lineage), stamped once when the store is first made (an import, the example world, an empty world, or the
 * server's first boot on a store made before lineage was recorded) and carried unchanged by a copy (the copy's file is a
 * backup of its source), by a re-import over the store (importWorld keeps the replaced store's lineage) and by a make-live.
 * Two stores share a lineage only when one descends from the other's content, so their ids mean the same things.
 * A store with no lineage cannot show where it came from, and counts as a different world.
 */

/** A new lineage id: when the line started and 8 random bytes (not game logic, so no injected RNG). */
export function newLineage(now: Date): string {
  return `${now.toISOString()}-${randomBytes(8).toString("hex")}`;
}

/** The lineage of the store at `db` (null when it has none, or there is no such file). */
export function lineageOf(db: string): string | null {
  const s = ContentStore.open(db, { readonly: true });
  try {
    return s.lineage();
  } finally {
    s.close();
  }
}

/** Stamps a lineage on the store at `db` when it has none (an older store). True when it stamped one. */
export function ensureLineage(db: string, now: Date): boolean {
  const s = ContentStore.open(db, { existing: true });
  try {
    if (s.lineage()) return false;
    s.setLineage(newLineage(now));
    s.checkpoint();
    return true;
  } finally {
    s.close();
  }
}

/** What happens to the characters when a world is made live (MAKE_LIVE_CHARACTERS in admin/worldSwitch.ts). */
export type MakeLiveCharacters = "keep" | "fresh";

/** "keep" when both stores show one lineage (the world is the live one's content line), else "fresh". */
export function charactersFor(liveLineage: string | null, worldLineage: string | null): MakeLiveCharacters {
  return liveLineage && worldLineage && liveLineage === worldLineage ? "keep" : "fresh";
}
