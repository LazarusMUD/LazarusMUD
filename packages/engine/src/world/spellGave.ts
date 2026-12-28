/**
 * What a running spell gave (SYS-persistence/stat-spell-value-edited-while-on). A few abilities write the player's record once,
 * and the spell's end takes the same amount off: 19 poison, 44-49 the six stats, 88 the HP, 160 the spell in the book. In the
 * original the spell's record cannot change while it runs; here a publish can change it. So the slot keeps the values it was
 * written with (`ActiveSpell.gave`), and its end reads those and not the record as it is by then.
 *
 * An entry holds the ability's value as the record has it: 0 = the slot's stored power, read at the end. That keeps vanilla's
 * drift: a refresh may store a new power without adding the stat again, and the end then takes the new power off.
 */
import type { ActiveSpell, Player, SpellGift } from "../types/player.js";
import type { SpellTemplate } from "../types/templates.js";

type Abilities = Pick<SpellTemplate, "abilities">;

const GRANT = 160;
const POISON = 19;
export const isStatAbility = (id: number): boolean => id >= 44 && id <= 49;
const isGift = (id: number): boolean => id === POISON || isStatAbility(id) || id === 88 || id === GRANT;

/** The gifts of a spell's record as it is now. */
export const giftsOf = (spell: Abilities): SpellGift[] => spell.abilities.filter((a) => isGift(a.id)).map((a) => [a.id, a.value]);

/** What a slot's end takes off: its own gifts, or (a save from before the stamp) the record's. Values are resolved. */
export function slotGifts(slot: Pick<ActiveSpell, "power" | "gave">, spell: Abilities | undefined): SpellGift[] {
  const gave = slot.gave ?? (spell ? giftsOf(spell) : []);
  return gave.map(([id, value]) => [id, value !== 0 ? value : slot.power]);
}

const sameGifts = (a: readonly SpellGift[], b: readonly SpellGift[]): boolean =>
  a.length === b.length && a.every(([id, v], k) => id === b[k][0] && v === b[k][1]);

/**
 * The slot a cast writes over `prev` (null = an empty slot). A refresh keeps what the slot gave before: the stat handlers may
 * not write again (`noteGiven` tells when they do). Where the record was edited since, an old "the slot's power" is fixed at the
 * old power, and the poison is the larger of the two, as the write itself is (poison = max).
 */
export function writtenSlot(prev: ActiveSpell | null | undefined, spell: Abilities, next: Omit<ActiveSpell, "gave">): ActiveSpell {
  const now = giftsOf(spell);
  if (!prev?.gave || sameGifts(prev.gave, now)) return { ...next, gave: now };
  const gave = slotGifts(prev, undefined);
  const newPoison = Math.max(0, ...slotGifts({ power: next.power, gave: now }, undefined).filter(([id]) => id === POISON).map(([, v]) => v));
  const oldPoison = Math.max(0, ...gave.filter(([id]) => id === POISON).map(([, v]) => v));
  const kept = gave.filter(([id]) => id !== POISON);
  const poison = Math.max(newPoison, oldPoison);
  return { ...next, gave: poison ? [...kept, [POISON, poison]] : kept };
}

/**
 * A cast handler has just written ability `id` (44-49, 88, 160) for `spell`: its running slot, if any, now owes the record's value.
 * Adding again replaces the entry, since the end takes one application off (vanilla); a spell put in the book joins the earlier one.
 */
export function noteGiven(player: Pick<Player, "activeSpells">, spellId: number, spell: Abilities, id: number): void {
  const slot = player.activeSpells.find((s) => s != null && s.spellId === spellId);
  if (!slot?.gave) return;
  const now = giftsOf(spell);
  if (sameGifts(slot.gave, now)) return;
  const fresh = now.filter(([a]) => a === id);
  const kept = slot.gave.filter(([a, v]) => a !== id || (id === GRANT && !fresh.some(([, f]) => f === v)));
  slot.gave = [...kept, ...fresh];
}
