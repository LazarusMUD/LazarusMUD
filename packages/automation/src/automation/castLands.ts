import type { GameState, KnownSpell } from "../model/stream/game-state.js";

/**
 * SYS-platform-beta/automation-caster-attack-ladder: counting landed attack-spell casts from the lines the caster is shown
 * (the stream matcher calls `castLandedBy`; design `mmud/docs/ideas/caster-attack-controls.md` "Design (P18)").
 */
/** The spellbook's landed lines as patterns (`KnownSpell.castLine`), built once per spellbook push. */
const landPatterns = new WeakMap<readonly KnownSpell[], { short: string; re: RegExp }[]>();

/** A `castLine` template as a whole-line pattern: `%s` any text (room spells print an empty prefix slot, line 1, a room blast line), `%d` a number, other `%` codes any text. */
export function castLinePattern(template: string): RegExp {
  const parts = template.trim().split(/(%[-+ 0#]*\d*(?:\.\d+)?l?[a-zA-Z%])/);
  const body = parts.map((p, i) => (i % 2 === 0 ? p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : p === "%%" ? "%" : /d$/.test(p) ? "-?\\d+" : ".*?")).join("");
  return new RegExp(`^${body}$`);
}

/**
 * SYS-platform-beta/automation-caster-attack-ladder: the line is an attack spell's landed line (its `castLine`): every spell
 * whose line it is counts it once (spells sharing a line can't be told apart; only the one in play is read).
 */
export function castLandedBy(state: Pick<GameState, "spells" | "castLands">, line: string): Pick<GameState, "castLands"> | null {
  const book = state.spells;
  if (!book || !book.some((k) => k.castLine)) return null;
  let pats = landPatterns.get(book);
  if (!pats) {
    pats = book.filter((k) => k.castLine).map((k) => ({ short: k.short.toLowerCase(), re: castLinePattern(k.castLine!) }));
    landPatterns.set(book, pats);
  }
  const hit = pats.filter((p) => p.re.test(line));
  if (hit.length === 0) return null;
  const castLands = { ...state.castLands };
  for (const p of hit) castLands[p.short] = (castLands[p.short] ?? 0) + 1;
  return { castLands };
}
