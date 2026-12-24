/**
 * The name a sysop DEBUG line prints for an ability id: `abilnames[id]`, the DLL's 189-entry table (188 names
 * and the NULL that ends it). The callers admit ids up to 190 (`room_cast_on_user`: "(sic)"), so
 * 188 reads the NULL and 189/190 read text bytes past the table as a far pointer. The oracle (MBBSEmu) prints
 * "Invalid Pointer" for all three, and so does the engine (no-finding: only sysop-edited spell data holds those ids;
 * the original's output there is a stray pointer, not game state).
 */
export function sysopAbilityName(names: readonly (string | null)[] | undefined, id: number): string | undefined {
  if (!names) return undefined;
  const n = names[id];
  if (typeof n === "string") return n;
  return id >= 188 && id <= 190 ? "Invalid Pointer" : undefined;
}
