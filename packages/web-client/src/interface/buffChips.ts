import type { GameState, KnownSpell } from "@lazarus/automation/model/stream/game-state";

/**
 * "Spells on you" (SYS-platform-beta/v15-buff-strip, owner s758): the chips under HP and mana, one per spell or item effect whose
 * line the game's `st` prints for you now. The server names the one behind each line (`upSpells`, buff-strip-server-names, ADR-0021
 * amendment 2026-12-15), so a spell you don't know has its name too, and two spells that share a line are two chips. Names only: no
 * timers, strength or caster. Spells on party members stay on the keys' tags (not here). Empty = no strip.
 *
 * An older server sends the lines alone: a line one of your own spells prints is that spell's chip, any other is the game's words.
 */
export interface BuffChip {
  line: string;
  /** The spell or item effect; `short` null = an item effect, shown by its full name. Null = not named: the game's own line. */
  spell: { short: string | null; name: string } | null;
}

export function buffChips({ upLines, upSpells, spells }: Pick<GameState, "upLines" | "upSpells" | "spells">): BuffChip[] {
  const named: BuffChip[] = upSpells
    ? upSpells.map(({ line, short, name }) => ({ line, spell: short || name ? { short, name: name || short! } : null }))
    : (upLines ?? []).map((line) => {
      const own = spells?.find((s) => s.upLine === line);
      return { line, spell: own ? { short: own.short, name: own.name } : null };
    });
  const seen = new Set<string>();
  return named.filter((c) => {
    const key = chipKey(c);
    if (!c.line.trim() || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What the game says is on you: the lines `st` prints and, from a server that names them, the spell behind each. */
export type OnYou = Pick<GameState, "upLines" | "upSpells">;

/**
 * Whether `spell`, one of your own, is on you now (live-keys-shared-line-names): an Action Bar key's ring and tag. The server's
 * names say which spell a shared line is; an older server sends the lines alone, so every spell that prints the line counts. A
 * spell with no `st` line is never known to be on.
 */
export function spellOnYou(spell: Pick<KnownSpell, "short" | "name" | "upLine">, { upLines, upSpells }: OnYou): boolean {
  if (!spell.upLine) return false;
  if (upSpells) return upSpells.some((u) => u.line === spell.upLine && u.short === spell.short && u.name === spell.name);
  return !!upLines?.includes(spell.upLine);
}

/** One chip per line and name: the same spell up twice is one chip. */
export const chipKey = (c: BuffChip): string => JSON.stringify([c.line, c.spell?.short, c.spell?.name]);

// cap: the phone strip's extra height while chips show: one 22 px chip row plus its gap (buffStrip.css `.lz-buff` min-height)
export const BUFF_ROW = 26;
