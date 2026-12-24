import "./actionBars.css"; // the key tiles' colours (.lz-tile fx-*); both before ItemCard, whose sheet adjusts the card (gameStyles.ts order)
import "./buffStrip.css";
import { useWorldSpellIcons } from "./spellIcons/useWorldSpellIcons.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { buffChips, chipKey, type BuffChip } from "./buffChips.js";
import { useNameCard } from "./ItemCard.js";
import { useInterface } from "./mode.js";
import { effectLook, type SpellLook } from "./spellIcons/slotIcon.js";
import { Glyph } from "./spellIcons/glyphs.js";

/**
 * SYS-platform-beta/v15-buff-strip (owner s758): "Spells on you", one row of chips under HP and mana (Lazarus only). A chip is the
 * spell's key icon and short name, an item effect's its full name; resting on it (a phone: tapping it) shows the full name and the
 * game's own line (buff-strip-server-names). A line nothing names shows the game's words. On a phone the row scrolls sideways.
 * Nothing shows while nothing is on you.
 */
export function BuffStrip({ state, phone = false }: { state: Pick<GameState, "upLines" | "upSpells" | "spells">; phone?: boolean }) {
  const lazarus = useInterface() === "lazarus";
  const world = useWorldSpellIcons();
  const chips = buffChips(state);
  if (!lazarus || chips.length === 0) return null;
  return (
    <ul className={`lz-buffs${phone ? " phone" : ""}`} aria-label="Spells on you">
      {chips.map((c) => (c.spell
        ? <li key={chipKey(c)}><SpellChip line={c.line} spell={c.spell} look={effectLook(c.spell, state.spells, world)} /></li>
        : <li key={chipKey(c)} className="lz-buff words">{c.line}</li>))}
    </ul>
  );
}

function SpellChip({ line, spell, look }: { line: string; spell: NonNullable<BuffChip["spell"]>; look: SpellLook }) {
  const { id, open, props, over } = useNameCard();
  return (
    <>
      {/* A press keeps the focus where it was: the command line, and a phone's keyboard, stay as they are. */}
      <button type="button" className="lz-buff" aria-label={spell.name} aria-describedby={open ? id : undefined} {...props} onMouseDown={(e) => e.preventDefault()}>
        <span className={`lz-tile fx-${look.fx}`} data-glyph={look.glyph} aria-hidden="true"><Glyph id={look.glyph} className="lz-glyph" /></span>
        <span aria-hidden="true">{spell.short ?? spell.name}</span>
      </button>
      {over({ title: spell.name, rows: [{ k: null, v: line }] })}
    </>
  );
}
