import type { PackItemNumbers } from "@lazarus/protocol/messages";
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { equipQuietly, wearPlan, wieldPlan } from "../commands/equip.js";
import { findItemInInventory, FIND_UNWORN } from "../commands/items.js";
import { statusView, type StatusView } from "../commands/status.js";

/**
 * SYS-platform-beta/v15-pack-item-numbers-frame (ADR-0021 amendment "item numbers in the Pack", Q-ADR1): for each item in the
 * player's own pack, what they could measure by experiment with it there. Its weight (Encumbrance); for an item WEAR / WIELD would
 * put on, the change to `st`'s printed lines in `st`'s units; for an item the game refuses, the refusal only (the game's line,
 * colour stripped; "" = the game says nothing and nothing is worn). Weapon damage, speed and accuracy never appear: `st` prints none.
 *
 * Inert by construction: the live player is only read (a `structuredClone` and one `statusView`); the verb's own path runs on the
 * copy with its lines discarded (equipQuietly), and nothing here takes an RNG (packNumbers.test.ts proves both on a booted player).
 */

const ANSI = /\x1b\[[0-9;]*m/g;

/**
 * The `st` values compared: only what `st` prints for this class's magery. The current Hits and Mana are left out (regen moves them
 * every few ticks, and an item moves them only with their maximum, ability 88): the maximum carries the change.
 */
export function printed(v: StatusView): Record<string, number> {
  const out: Record<string, number> = {
    maxHp: v.maxHp,
    ac: v.ac,
    dr: v.dr,
    perception: v.perception,
    stealth: v.stealth,
    thievery: v.thievery,
    traps: v.traps,
    picklocks: v.picklocks,
    tracking: v.tracking,
    martialArts: v.martialArts,
    magicRes: v.magicRes,
    str: v.stats.str,
    int: v.stats.int,
    wil: v.stats.wil,
    agi: v.stats.agi,
    hea: v.stats.hea,
    chr: v.stats.chr,
  };
  if (v.magic !== "none") {
    out.maxSp = v.maxSp;
    out.manaMark = v.hasMana ? 1 : 0; // the red "*" before the pool (ABL_MANA)
  }
  if (v.magic === "mana") out.spellcasting = v.spellcasting;
  return out;
}

/** The distinct item names in the pack, then on the key ring, in carry order (the unworn items `_CMD_EQUIP` can find). */
function packNames(p: Player, gameData: GameData): string[] {
  const names: string[] = [];
  for (const item of [...p.inventory, ...(p.keyRing ?? [])]) {
    const name = item ? gameData.items.get(item.templateId)?.name : undefined;
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * The `st` values proved against the original game: the Hits and Mana maximum, Armour Class, the red mana "*" and Martial Arts
 * (SYS-platform-beta/v15-pack-st-delta-check, P58), then Damage Resistance, Perception, Stealth, Magic Resistance, Spellcasting,
 * Traps and Picklocks (SYS-platform-beta/v15-pack-st-delta-stats-skills, s726: a Mage, a Thief and a Ninja, packNumbersSkills.oracle.test.ts),
 * then Thievery (the thief's pouch on a level-35 Thief, SYS-platform-beta/v15-pack-st-delta-thievery, s730). Tracking never moved in a
 * capture (no-finding: no wearable item in the data carries Tracking 38).
 */
export const CHECKED_KEYS: ReadonlySet<string> = new Set([
  "maxHp", "maxSp", "ac", "manaMark", "martialArts", "dr", "perception", "stealth", "magicRes", "spellcasting", "traps", "picklocks",
  "thievery",
]);

/**
 * Item abilities no capture covered (main s704 screen rule, ui-v15-talk.md Q-ADR1): Alter Intellect/Wisdom/Strength/Health/
 * Agility/Charm (44-49), Stealth 102/103/186, Tracking 38 and Traps 40/41 (no-finding: no wearable item in the data carries one).
 * An item carrying one shows no prediction (nothing, never a guess). Picklocks 37 and Thievery 39 (the thief's pouch) are proved
 * (SYS-platform-beta/v15-pack-st-delta-thievery, s730).
 */
export const UNCHECKED_ABILITIES: ReadonlySet<number> = new Set([44, 45, 46, 47, 48, 49, 102, 103, 186, 38, 40, 41]);

/**
 * The covered skill abilities and the `st` value each moves. SYS-platform-beta/v15-pack-st-delta-skill-zero (s730 capture): a skill
 * pushed below zero prints negative (Perception 43 to -57, Martial Arts 13 to -4), and a lowering item on a class without the skill
 * leaves it at 0 (a Warrior's Stealth under a full plate corselet). SYS-platform-beta/v15-pack-st-delta-skill-raise-from-zero (s734
 * capture): a raising item on a skill printed at 0 leaves it at 0 (padded black boots and a black leather belt on a Warrior, bare
 * and over the corselet). Still unproven: a raising item on a skill printed BELOW zero, so that item shows no prediction
 * (no-finding: it needs a cursed L35 item such as the onyx earrings worn first; the Pack shows nothing there, never a guess).
 */
const ABILITY_SKILL: ReadonlyMap<number, string> = new Map([[27, "stealth"], [36, "magicRes"], [37, "picklocks"], [39, "thievery"], [70, "spellcasting"], [77, "perception"], [179, "traps"], [180, "picklocks"]]);

/**
 * True when an item's prediction goes past what a capture proved: an uncovered ability, a value no capture moved, or an ability that
 * raises a skill the character has below zero (a raise on a skill at 0 is proven: it stays 0).
 * `now` = the `st` values before the item goes on.
 */
export function isUnchecked(
  abilities: ReadonlyArray<{ id: number; value?: number }>,
  changes: Record<string, [number, number]>,
  now: Record<string, number>,
): boolean {
  if (abilities.some((a) => UNCHECKED_ABILITIES.has(a.id))) return true;
  if (abilities.some((a) => { const k = ABILITY_SKILL.get(a.id); return k !== undefined && k in now && now[k]! < 0 && (a.value ?? 0) > 0; })) return true;
  return Object.keys(changes).some((k) => !CHECKED_KEYS.has(k));
}

/**
 * What the Pack is sent (SYS-platform-beta/v15-pack-item-numbers-screen): every item's weight and refusal, and its `st` changes only
 * when the item's kind is one the check covered (no unchecked ability, every changed value a checked one). Otherwise `changes` is left
 * out: the item goes on, and the Pack says nothing about what it does.
 */
export function packNumbers(p: Player, gameData: GameData): PackItemNumbers[] {
  return predictNumbers(p, gameData, true);
}

/** Every item's prediction; `gate` = the check's gate above. The frame's own proof (packNumbers.test.ts) reads it ungated. */
export function predictNumbers(p: Player, gameData: GameData, gate = false): PackItemNumbers[] {
  const now = printed(statusView(p, gameData));
  const out: PackItemNumbers[] = [];
  for (const name of packNames(p, gameData)) {
    const copy = structuredClone(p);
    const { match } = findItemInInventory(copy, name, FIND_UNWORN, gameData);
    if (!match) continue;
    const t = match.template;
    const entry: PackItemNumbers = { name, weight: t.weight };
    const refused = t.type === 1 ? wieldPlan(copy, t, gameData).refused : refusedLine(wearPlan(copy, t, gameData).end);
    if (refused !== null) {
      entry.refused = refused.replace(ANSI, "");
    } else {
      equipQuietly(copy, gameData, match.index, t, match.item);
      const after = printed(statusView(copy, gameData));
      const changes: Record<string, [number, number]> = {};
      for (const k of Object.keys(now)) if (after[k] !== now[k]) changes[k] = [now[k]!, after[k]!];
      const unchecked = isUnchecked(t.abilities, changes, now);
      if (!gate || !unchecked) entry.changes = changes;
    }
    out.push(entry);
  }
  return out;
}

const refusedLine = (end: ReturnType<typeof wearPlan>["end"]): string | null => ("refused" in end ? end.refused ?? "" : null);

const ids = (list: readonly ({ templateId: number } | null | undefined)[]): (number | null)[] => list.map((i) => i?.templateId ?? null);

/**
 * The cheap resend key: every input the numbers read (the gates' class, race, level and alignment; the pack, ring, worn and wielded
 * items; the spells up; the printed `st` values). Unchanged key = unchanged numbers, so the build is skipped (Session.syncPackNumbers).
 */
export function packNumbersKey(p: Player, gameData: GameData): string {
  return JSON.stringify([
    p.classId, p.raceId, p.level, p.evilPoints,
    ids(p.inventory), ids(p.keyRing ?? []), ids(p.equipment), p.weapon?.templateId ?? null,
    p.activeSpells.map((a) => a?.spellId ?? null),
    printed(statusView(p, gameData)),
  ]);
}
