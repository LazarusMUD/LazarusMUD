/*
 * The current stats of a save from before the `cur_*` columns (SYS-persistence/relog-stat-spell-bonus). The original's record
 * holds natural and current stats as two fields, and so does the engine's since those columns; an older row holds the natural
 * ones only. Its current stats are natural plus what each running spell gave (abilities 44-49: the ability's own value, else
 * the slot's power), the same sum the spell's end takes off.
 */
import type { PlayerDatabase } from "../data/database.js";
import type { Player } from "../types/player.js";
import type { GameData, SpellTemplate } from "../types/templates.js";
import { slotGifts } from "../world/spellGave.js";
import { addGiftStats } from "../world/timedEffects.js";

/** Natural stats plus every running spell's. A spell a publish deleted counts as it was, since `reconcileSave` then swaps it. */
export function currentFromSpells(player: Player, gameData: Pick<GameData, "spells" | "content">): Player["stats"] {
  const out = { stats: { ...player.naturalStats } };
  for (const s of player.activeSpells) {
    if (!s) continue;
    const spell = gameData.spells.get(s.spellId)
      ?? (gameData.content?.deletes.deleted("spells", String(s.spellId))?.before as Partial<SpellTemplate> | null | undefined);
    addGiftStats(out, slotGifts(s, spell?.abilities ? { abilities: spell.abilities } : undefined), 1);
  }
  return out.stats;
}

/** Fill every older row, once, at boot, ahead of anything that reads a save (world/bootRestore.ts). Returns how many. */
export function fillCurrentStats(db: PlayerDatabase, gameData: GameData): number {
  return db.fillCurrentStats((p) => currentFromSpells(p, gameData));
}
