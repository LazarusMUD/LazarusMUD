/**
 * SYS-platform-beta/client-spell-icon-from-world: the Action Bar icon a world's sysop set on a spell (the editor's spells.icon,
 * game-model spellIcons.ts), for the web client's tiles. Ours, not the game's: the game never reads the field.
 */

/** FNV-1a of "short|name" in lower case: the key of the client's reviewed table (`scripts/spell-icons/emit.py` makes the same one). */
export function spellKey(short: string, name: string): string {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(`${short.toLowerCase()}|${name.toLowerCase()}`)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** nav.json `spellIcons`: spellKey(short name, name) -> the icon word, for each spell with an icon set. The client checks the word. */
export function buildSpellIcons(spells: readonly { shortName?: unknown; name?: unknown; icon?: unknown }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of spells) {
    if (typeof s.icon !== "string" || !s.icon || typeof s.shortName !== "string" || !s.shortName || typeof s.name !== "string") continue;
    out[spellKey(s.shortName, s.name)] = s.icon;
  }
  return out;
}
