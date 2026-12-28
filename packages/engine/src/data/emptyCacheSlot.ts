import type { ClassTemplate, GameData } from "../types/templates.js";
import { contentEpoch } from "./contentEpoch.js";

/**
 * `get_class_data(0)`: the cache probe starts at slot `classnum % classbuf` and returns the first slot whose number EQUALS the
 * one asked for, and an empty slot's number is 0. So the class of a wiped player record (class 0: `clear_player` zeroes every word)
 * resolves to the first EMPTY cache slot, a record of zeros, not to NULL. A caller that tests for NULL (`cast_no_target`) goes on.
 * This holds while the class cache has a spare slot: the shipped MCV buffers 16 classes (`classbuf` 16, so 17 slots) for 15 classes, so there always is
 * one. Reachable only through a record the death pipeline wiped mid-round (F-290: `monster_cast` and `attack_monster_user` keep their `plr` pointer).
 * The engine's tables have no entry 0 (and a listing of them must not show one), so this is the lookup the empty slot answers.
 * SYS-monster-spellcasting/cleared-record-lookups. Driven: combat/monsterCast.drivenTrace.test.ts (the second script cast over the wiped slot).
 */
const slots = new WeakMap<GameData, { epoch: number; slot: ClassTemplate }>();

const zeroed = <T>(v: T): T => {
  if (typeof v === "number") return 0 as T;
  if (typeof v === "string") return "" as T;
  if (typeof v === "boolean") return false as T;
  if (Array.isArray(v)) return v.map(zeroed) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, zeroed(x)])) as T;
  return v;
};

/** The class record `get_class_data(classId)` finds: the table's, or for class 0 the cache's empty slot (all zeros); undefined for any other id. */
export function classRecord(gd: GameData, classId: number): ClassTemplate | undefined {
  const found = gd.classes.get(classId);
  if (found || classId !== 0) return found;
  const hit = slots.get(gd);
  if (hit && hit.epoch === contentEpoch()) return hit.slot; // a publish (data/contentEpoch.ts) may have changed the first class
  const any = gd.classes.values().next().value;
  if (!any) return undefined;
  const slot = zeroed(any);
  slots.set(gd, { epoch: contentEpoch(), slot });
  return slot;
}
