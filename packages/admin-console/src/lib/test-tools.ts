// The Test tools section's replies (SYS-platform-beta/console-test-tools). The engine answers JSON: a move, give, teach or set (and a
// refused read) is `{ok, text}`, `text` a whole sentence; a read that worked is `ok: true` with what it found (engine
// admin/testToolReads.ts). Whether something was refused is `ok`, never a guess from the words.
import { cliResultAs } from "./api";
import { arrOf, either, isBool, isNum, isStr, lit, shape, type Guard, type Guarded } from "./reply";

const isRefused = shape({ ok: lit(false), text: isStr });
const isThing = shape({ name: isStr, count: isNum, note: isStr });
const isPlace = shape({ map: isNum, room: isNum, title: isStr, name: isStr, hint: isStr });
export const isShown = shape({
  ok: lit(true), online: isBool, marked: isBool, map: isNum, room: isNum, roomName: isStr, weight: isNum, maxWeight: isNum,
  carried: arrOf(isThing), spells: arrOf(shape({ name: isStr, level: isNum })), places: arrOf(isPlace),
  stats: arrOf(shape({ field: isStr, label: isStr, value: isNum, min: isNum, max: isNum })),
  abilities: arrOf(shape({ id: isNum, name: isStr, value: isNum })),
});
export type Shown = Guarded<typeof isShown>;
const isHit = shape({ id: isNum, name: isStr, line: isStr, note: isStr });
export type Hit = Guarded<typeof isHit>;
export const isFound = shape({ ok: lit(true), hits: arrOf(isHit), more: isBool });
export type Found = Guarded<typeof isFound>;

async function read<T extends { ok: true }>(g: Guard<T>, ...args: string[]): Promise<T> {
  const r = await cliResultAs(either(g, isRefused), "test-tools", ...args);
  if (!r) throw new Error("The game server did not answer. It may be stopped.");
  if (!r.ok) throw new Error((r as Guarded<typeof isRefused>).text);
  return r as T;
}

export type ThingKind = "item" | "spell" | "monster";
export const showCharacter = (name: string): Promise<Shown> => read(isShown, "show", name);
export const findThings = (name: string, kind: ThingKind | "room", text: string): Promise<Found> => read(isFound, "find", name, kind, text.trim());

/** A whole number from 1 up, or null. */
export const wholeNumber = (v: string): number | null => (/^\d{1,9}$/.test(v.trim()) && Number(v) >= 1 ? Number(v) : null);
