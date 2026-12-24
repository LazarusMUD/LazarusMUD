import type { KnownSpell } from "../model/stream/game-state.js";
import { isBuffCandidate } from "./buffs.js";
import { DEFAULT_PROFILE, type BuffRule, type CombatProfile } from "./profile.js";

/**
 * SYS-platform-beta/nav-caster-safe-defaults (owner 2026-12-22): what a caster plays by until the player sets it: the defensive
 * spells it knows kept up, a rest for mana, and an earlier leave mark. Measured over 2,070 loop runs
 * (docs/streams/P-caster-deaths-s877.md): together they cut a Mage's deaths to a third; none does it alone.
 */
export interface CasterDefaults extends Pick<CombatProfile, "runBelow" | "manaBelow" | "manaUntil"> { buffs: BuffRule[] }

type Marks = "runBelowSet" | "manaRestSet" | "buffsSet";
type Marked = Pick<CombatProfile, "restBelow" | "fightHealBelow" | "healItemBelow" | "runBelow" | "manaBelow" | "manaUntil" | "buffs" | Marks>;

/** Each mark with the settings it speaks for. */
const GROUPS: readonly [Marks, readonly (keyof CasterDefaults)[]][] = [
  ["runBelowSet", ["runBelow"]],
  ["manaRestSet", ["manaBelow", "manaUntil"]],
  ["buffsSet", ["buffs"]],
];

/** The defensive spells to keep up, costliest first; of two where one ends the other, the costlier. */
export function defensiveSpells(book: readonly KnownSpell[]): KnownSpell[] {
  const ends = (a: KnownSpell, b: KnownSpell) => a.ends?.some((n) => n.toLowerCase() === b.short.toLowerCase()) ?? false;
  const keep: KnownSpell[] = [];
  for (const k of book.filter((b) => b.defends && isBuffCandidate(b)).sort((a, b) => b.mana - a.mana)) {
    if (!keep.some((x) => ends(x, k) || ends(k, x))) keep.push(k);
  }
  return keep;
}

/** A caster's defaults: a character with mana (not kai) and a spell; null for any other, or before its spellbook is seen. */
export function casterDefaults(book: readonly KnownSpell[] | null, pool: "mana" | "kai" | null): CasterDefaults | null {
  if (pool !== "mana" || !book?.length) return null;
  return { runBelow: 30, manaBelow: 30, manaUntil: 90, buffs: defensiveSpells(book).map((k) => ({ spell: k.short, every: 0 })) };
}

/** The caster's leave mark kept in the marks' order (leave ≤ heal in a fight ≤ rest, leave < heal items), so no mark the player set moves for it. */
const leaveMark = (s: Marked, leave: number): number =>
  Math.max(s.runBelow, Math.min(leave, ...[s.fightHealBelow, s.restBelow, s.healItemBelow - 1].filter((n) => n > 0)));

/** The settings in use: `d` where the player never set them. `s` itself when there is nothing to fill. */
export function withCasterDefaults<S extends Marked>(s: S, d: CasterDefaults | null): S {
  if (!d || GROUPS.every(([mark]) => s[mark])) return s;
  const out: S = { ...s };
  for (const [mark, keys] of GROUPS) if (!s[mark]) for (const k of keys) Object.assign(out, { [k]: k === "runBelow" ? leaveMark(s, d.runBelow) : d[k] });
  return out;
}

/** `s` as it is stored: a setting never set holds the plain default, never the caster's one shown for it. */
export function asStored<S extends Marked>(s: S): S {
  const out: S = { ...s };
  for (const [mark, keys] of GROUPS) if (!s[mark]) for (const k of keys) Object.assign(out, { [k]: DEFAULT_PROFILE[k] });
  return out;
}

/** An edit of the settings in use (`shown`) as it is stored: what it changed is the player's from then on. */
export function editedSettings<S extends Marked>(shown: S, next: S): S {
  const out: S = { ...next };
  for (const [mark, keys] of GROUPS) {
    if (keys.some((k) => JSON.stringify(next[k]) !== JSON.stringify(shown[k]))) Object.assign(out, { [mark]: true });
  }
  return asStored(out);
}
