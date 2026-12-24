import { formatToRegExp, fromOriginals, roleLines } from "../model/originals.js";
import type { OriginalsClientRole } from "@lazarus/protocol/originalsClient";
import { sameItem } from "./weapons.js";

/**
 * SYS-platform-beta/automation-no-effect-handling (owner s678 gap 2; design `mmud/docs/ideas/no-effect-handling.md`): the
 * game's lines that say an attack can never work on a monster, and what automation remembers from them.
 *
 * Weapon (all from `attack_user_monster`, told to the attacker only; the attack returns before, no round
 * no energy, so no autocombat forms):
 * - (the Magical gate; engine combat/hitMagic.ts, F-161)
 * - the unarmed no-effect lines, fists and feet (: unarmed, punch; kick, jumpkick)
 * - (`user_can_hit_monster`, ability 158
 *   no engine emitter yet: row SYS-combat/required-to-hit-weapon-gate)
 * Spell (`cast_monster_target`, a typed cast; returns before the mana is taken):
 * - the spell no-effect line that names the monster (spell immunity, 7140-7161 kill-dead / animal / living
 *   kinds; engine commands/castMonsterTarget.ts 314-339)
 * - (`spell_can_hit_monster`
 *   castMonsterTarget.ts 258)
 * None names the weapon, and the weapon lines don't name the monster: the combat layer knows what it sent at whom.
 * A resisted cast (the resisted-spell line) is a chance roll and is not one of these.
 */
/** Any of a group role's lines, whole (trimmed); null while none was sent (release-no-original-text: read from the login set). */
const anyLineRe = (role: OriginalsClientRole): (() => RegExp | null) =>
  fromOriginals(() => {
    const lines = [...roleLines(role)].map((l) => formatToRegExp(l.trim()));
    return lines.length ? new RegExp(`^(?:${lines.join("|")})$`) : null;
  });
const weaponRe = anyLineRe("weaponNoEffect");
const spellRe = anyLineRe("spellNoEffect");
/** One of the weapon lines above (originals role `weaponNoEffect`). */
export const isWeaponNoEffect = (line: string): boolean => weaponRe()?.test(line) ?? false;
/** One of the spell lines above (originals role `spellNoEffect`). */
export const isSpellNoEffect = (line: string): boolean => spellRe()?.test(line) ?? false;

/** The key of what is in hand: the weapon's lower-cased name, or "" for bare hands (and a Mystic's martial verb). */
export const handKey = (weapon: string | null | undefined, martial: boolean): string => (martial || !weapon ? "" : weapon.toLowerCase());

/**
 * What failed on which monster, by lower-cased monster name, for one connection (owner s683): the web client's and the
 * headless client's `StreamCore` holds one, shared by Travel, loops and Auto-Combat, and starts it over on a new connection. Only what the game said: no element or monster data is read.
 */
export class NoEffectMemory {
  private readonly hands = new Map<string, Set<string>>();
  private readonly spells = new Map<string, Set<string>>();

  addHand(foe: string, key: string): void {
    add(this.hands, foe, key);
  }

  addSpell(foe: string, short: string): void {
    add(this.spells, foe, short.toLowerCase());
  }

  /** The hand key (`handKey`) failed on this monster. */
  handFails(foe: string, key: string): boolean {
    return this.hands.get(foe.toLowerCase())?.has(key) ?? false;
  }

  /**
   * A weapon as the player types it to WIELD failed on this monster: a remembered name it matches (`sameItem`, as WIELD
   * would take it). "" (whatever is held) is never judged here.
   */
  typedFails(foe: string, typed: string): boolean {
    const t = typed.trim();
    if (!t) return false;
    for (const k of this.hands.get(foe.toLowerCase()) ?? []) if (k && sameItem(t, k)) return true;
    return false;
  }

  spellFails(foe: string, short: string): boolean {
    return this.spells.get(foe.toLowerCase())?.has(short.toLowerCase()) ?? false;
  }

  clear(): void {
    this.hands.clear();
    this.spells.clear();
  }
}

function add(m: Map<string, Set<string>>, foe: string, v: string): void {
  const k = foe.toLowerCase();
  const s = m.get(k) ?? new Set<string>();
  s.add(v);
  m.set(k, s);
}
