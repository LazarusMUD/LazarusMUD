import type { KnownSpell } from "../model/stream/game-state.js";
import { healsMembersOn, type CombatProfile } from "./profile.js";

/**
 * SYS-platform-beta/automation-heal-list-one-limit (owner s735/s736 "Yes, list for members"): a heal list (My List, by HP) is
 * the ONE limit for heals when set. Your own heals cast by the list alone (the HP bar's Heal in a Fight Below and Between
 * Fights Spell-Heal Below are ignored, and hidden in Settings); a party member is healed through the same list, each entry
 * due by the member's own H% (the party % fields are ignored and hidden). No list = today's automatic heals and fields.
 */
type ListSettings = Partial<Pick<CombatProfile, "healList" | "healListSeeded">>;
type Entry = CombatProfile["healList"][number];

/**
 * The list is the one limit for heals: it holds a row, or it was carried over from Best Heal Available (U47 healing layout A,
 * `healListSeeded`), after which an empty list means no spell heals. Unset and empty = the automatic heals, only until the
 * spellbook is seen (`withHealListCarry`).
 */
export const healListSet = (s: ListSettings): boolean => (s.healList?.length ?? 0) > 0 || s.healListSeeded === true;

/**
 * The list's entries that cast now (U47 healing layout A, owner s739): in a fight those ticked In Fights (`inCombat`), between
 * fights those ticked Resting (`resting`); absent = true for both. Neither ticked = the row never casts.
 */
export const listEntries = (s: ListSettings, fight: boolean): readonly Entry[] =>
  (s.healList ?? []).filter((e) => (fight ? e.inCombat !== false : e.resting !== false));

/** A heal's average amount (0 when the engine gave none). */
const avgHeal = (k: KnownSpell | undefined): number => (k?.heal ? (k.heal.min + k.heal.max) / 2 : 0);

/**
 * The list in the order it is tried (owner s737): by Below mark, lowest first; on the same mark the bigger heal first (by the
 * spellbook when known, else as stored). No hand order: the marks give it.
 */
export function sortHealList<E extends Entry>(list: readonly E[], spells: readonly KnownSpell[] = []): E[] {
  const amount = (e: Entry) => avgHeal(spells.find((k) => same(k, e)));
  return list.map((e, i) => ({ e, i })).sort((a, b) => a.e.below - b.e.below || amount(b.e) - amount(a.e) || a.i - b.i).map((x) => x.e);
}

type CarrySettings = ListSettings & Partial<Pick<CombatProfile, "fightHealBelow" | "restHealBelow" | "restUntil">>;

/**
 * Suggest a List (U47 healing layout A): a row for each heal you know that isn't listed, from the old automatic marks. The
 * biggest heal is ticked In Fights at Heal in a Fight Below (Resting too when it is your only heal); every other heal is ticked
 * Resting at the between-fights mark (Spell-Heal Below, absent = Rest Until). A mark of 0 (never) leaves its box unticked.
 */
export function suggestHealList(s: CarrySettings, spells: readonly KnownSpell[]): Entry[] {
  const listed = s.healList ?? [];
  const heals = spells.filter((k) => k.heals && !k.lasting && !listed.some((e) => same(k, e))).sort((a, b) => avgHeal(b) - avgHeal(a));
  const fightAt = s.fightHealBelow ?? 0;
  const restAt = s.restHealBelow ?? s.restUntil ?? 0;
  const pct = (n: number) => Math.min(100, Math.max(1, Math.round(n)));
  return heals.map((k, i) => {
    if (i === 0 && fightAt > 0) return { spell: k.short, below: pct(fightAt), inCombat: true, resting: heals.length === 1 && restAt > 0 };
    return { spell: k.short, below: pct(restAt > 0 ? restAt : fightAt), inCombat: false, resting: restAt > 0 };
  });
}

/**
 * The carry-over from Best Heal Available to the list (U47 healing layout A), once the spellbook is seen: a player with no list
 * and a heal they know gets `suggestHealList`; a player with a list keeps it, sorted by mark. Either way `healListSeeded` is
 * set, so the list is the one limit from then on. Returns `s` itself when nothing changes (no heal known yet, or done).
 */
export function withHealListCarry<S extends CarrySettings>(s: S, spells: readonly KnownSpell[]): S {
  if (s.healListSeeded === true) return s;
  const list = s.healList ?? [];
  if (list.length > 0) return { ...s, healList: sortHealList(list, spells), healListSeeded: true };
  if (!spells.some((k) => k.heals && !k.lasting)) return s;
  return { ...s, healList: sortHealList(suggestHealList(s, spells), spells), healListSeeded: true };
}

/** A heal that reaches another member: `c <spell> <player>` or `c <spell>` for the party, with an amount, never lasting. */
export const reachesMembers = (k: KnownSpell): boolean => !!k.healAmount && !k.lasting && (k.onUser === true || k.onParty === true);

const same = (k: KnownSpell, e: Entry) => k.short.toLowerCase() === e.spell.trim().toLowerCase();

/**
 * The list's heal for a member at `pct` H%: the first entry the H% is under whose spell you know, reaches a member and `ma`
 * (the mana it may spend) pays for. A self-only heal on the list is passed over for members, so the next entry is read.
 */
export function memberListHeal(s: ListSettings, spells: readonly KnownSpell[], pct: number, fight: boolean, ma: number): KnownSpell | undefined {
  for (const e of listEntries(s, fight)) {
    if (pct >= e.below) continue;
    const k = spells.find((x) => same(x, e) && reachesMembers(x) && x.mana <= ma);
    if (k) return k;
  }
  return undefined;
}

/** The highest H% the list heals a member under (0 = the list holds no heal that reaches members). */
export function memberListMark(s: ListSettings, spells: readonly KnownSpell[], fight: boolean): number {
  let mark = 0;
  for (const e of listEntries(s, fight)) if (spells.some((k) => same(k, e) && reachesMembers(k))) mark = Math.max(mark, e.below);
  return mark;
}

/**
 * This client heals members between fights (Heal With Spells and Heal Party Members on): with a list, an entry names a heal that reaches them; without, the Heal Members
 * Below mark is on and a heal reaches them (party-auto-aid-downed).
 */
export function healsMembers(s: ListSettings & Partial<Pick<CombatProfile, "partyHealBelow" | "healSpells" | "partyHeal">>, spells: readonly KnownSpell[], fallbackBelow: number): boolean {
  if (!healsMembersOn(s)) return false; // Heal Party Members off, or Heal With Spells off (U47 pick 3 F)
  if (healListSet(s)) return memberListMark(s, spells, false) > 0;
  return (s.partyHealBelow ?? fallbackBelow) > 0 && spells.some((k) => k.healAmount && (k.onUser || k.onParty));
}
