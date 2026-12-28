/**
 * Login-time record validation — the observable checks of DLL `_LOAD_PLAYER` (
 * ) for a current-version record (version word player+0x709 = 0x16, the
 * only version the engine ever writes; the version-gated migrations at never run for it
 * no-finding: the engine has no record versions, D-004).
 *
 * Proof: scripts/dll-driver/configs/load_validation.json drives `_LOAD_PLAYER` end to end in
 * isolation over real WCCUSERS records (run-tile-sweep.py `userRecords`), diffed by
 * loadValidation.truthTable.test.ts. Manifest: SYS-persistence/load-validation.
 *
 * Not modelled here (tracked): the legacy-record experience migration `_RESTRUCTURE_EXPERIENCE`
 * (runs only while flag byte 0x7b8&0x20 is clear; no-finding: the engine never writes the
 * pre-0x46b exp layout); add-on map registration (the per-map predicates of): every add-on is unlocked
 * D-007 / ADR-0008 (SYS-doors/addon-gated-exits).
 */
import { GRANT_SLOTS } from "../types/player.js";
import type { ActiveSpell, Player } from "../types/player.js";
import type { PrimaryStats } from "../types/common.js";
import type { ClassTemplate, RaceTemplate } from "../types/templates.js";
import { C } from "../commands/colors.js";
import { dll, dllLine } from "../originals/text.js";
import { defaultRng, type Rng } from "../util/rng.js";
import { totalStatPoints, xpNeededSplit } from "./leveling.js";
import { stripLevelGatedGrants } from "./stats.js";
import { setXpPair, xpLexKey, xpPair } from "./xpPair.js";
import { VANILLA_WORLD, worldMapAllowed, type WorldData } from "../data/worldData.js";
import { loadPlayerGang, loadPlayerRankNotices, type GangStore } from "../world/gangs.js";
import { ABL_QUEST1 } from "@lazarus/game-model";
import { s16Biased } from "../util/int16.js";

const STAT_KEYS = ["str", "int", "wil", "hea", "agi", "chr"] as const;

/**
 *  /: an id outside 1..15 / 1..17 is replaced by race 10 / class 14. The DLL's
 * range does not follow its records (the vanilla data holds races 1..13 and classes 1..15, and ids up to 15 / 17 pass), so it
 * stays the floor: a world with higher ids widens it to its highest id (SYS-platform-beta/editor-world-anchors-build, audit
 * blocker 5). The replacement stays 10 / 14 where the data has that id, else the world's lowest id. No data = vanilla.
 */
function clampId(id: number, ids: Iterable<number> | undefined, vanillaMax: number, vanillaFallback: number): number {
  const list = ids ? [...ids] : [];
  if (list.length === 0) return id < 1 || id > vanillaMax ? vanillaFallback : id;
  const lo = Math.min(1, ...list);
  const hi = Math.max(vanillaMax, ...list);
  return id < lo || id > hi ? (list.includes(vanillaFallback) ? vanillaFallback : Math.min(...list)) : id;
}
export function loadRaceId(raceId: number, races?: ReadonlyMap<number, unknown>): number {
  return clampId(raceId, races?.keys(), 15, 10);
}
export function loadClassId(classId: number, classes?: ReadonlyMap<number, unknown>): number {
  return clampId(classId, classes?.keys(), 17, 14);
}

/**
 * Stat validation: a CURRENT stat above `race max + 50`, or below `race base - 30`
 * (floored to 5 whenever `base - 30 < 6`), fails the record. It is a reset, not a clamp. Natural
 * stats are not checked (driven: a natural-only out-of-range value loads unchanged).
 */
export function statsOutOfRaceBounds(stats: PrimaryStats, race: RaceTemplate): boolean {
  return STAT_KEYS.some((k) => {
    const { min, max } = loadedStatRange(race, k);
    return stats[k] < min || stats[k] > max;
  });
}
/** The values of one stat that check passes. */
export function loadedStatRange(race: RaceTemplate, k: keyof PrimaryStats): { min: number; max: number } {
  return { min: race.baseStats[k] - 30 < 6 ? 5 : race.baseStats[k] - 30, max: race.maxStats[k] + 50 };
}

/** The reset notice (PRF header + 542/576/5b3), one line per CR (542 leads with a CR). */
export const statsResetLines = (): string[] => [dllLine("1118:542").slice(1), dllLine("1118:576"), dllLine("1118:5b3")];

/** The hung-up notice (PRF header + 39a/3d3), printed when player+0x6e2 & 0x20 (39a leads with a CR). */
export const hungUpLines = (): string[] => [dllLine("1118:39a").slice(1), dllLine("1118:3d3")];

/** Gang-house items notice (PRF header + 48c), printed when player+0x7b7 & 0x1000 (set by
 *  the nightly cleanup, world/nightlyCleanup.ts). The DLL string ends in LF, not CR; its spelling is kept as is. */
export const gangItemsGoneLine = (): string => dll("1118:48c").slice(0, -1);
/** load_player's PF_HOUSECLOSED notice (ends in LF), produced by the nightly cleanup
 *  (SYS-gangs/ganghouse-cleanup). */
export const houseClosedLine = (): string => dll("1118:465").slice(0, -1);

/** the house-closed then the house-items notice, each flag cleared. Bare texts (the caller colours them). */
export function loadHouseNotices(p: { houseClosed?: boolean; gangItemsGone?: boolean }): string[] {
  const out: string[] = [];
  if (p.houseClosed) out.push(houseClosedLine());
  p.houseClosed = false;
  if (p.gangItemsGone) out.push(gangItemsGoneLine());
  p.gangItemsGone = false;
  return out;
}

/** Evil points above 312 are cut to 312 on every load. */
export const MAX_LOADED_EVIL = 0x138;
export function loadEvilPoints(evil: number): number {
  return Math.min(evil, MAX_LOADED_EVIL);
}

/**
 * `(map)` on the saved map: an 18-entry switch on the map
 * number. Maps 1/5/7/10/11 always pass, 4 and 13 always fail, anything not in 1..18 fails (the failing set and the 18 are
 * the world's `disabledMaps` / `maxMap`, data/worldData.ts; these are the vanilla values); the
 * other ten maps run an add-on registration check (an obfuscated per-map key + the host `bturno`,
 * codes from WCCADDON.SYS). Without codes they fail (driven here against a
 * module copy with no WCCADDON.SYS; seen live 2026-10-09). The oracle has had every add-on activated since
 * 2026-10-10. The engine unlocks every add-on, so they pass by default: D-007 / ADR-0008
 * (SYS-doors/addon-gated-exits).
 */
const ALWAYS_ENABLED_MAPS = new Set([1, 5, 7, 10, 11]);
export function loadMapEnabled(map: number, addonRegistered: (map: number) => boolean = () => true, world: WorldData = VANILLA_WORLD): boolean {
  if (!worldMapAllowed(world, map)) return false;
  if (ALWAYS_ENABLED_MAPS.has(map)) return true;
  return addonRegistered(map);
}

/**
 * called at : while the level is above 1 and the
 * experience is below `_NEW_CALC_EXP_NEEDED(level - 1, class + race exp)` (the engine's
 * `xpNeededSplit(level)`; (billions, remainder) compared in that order, which equals comparing the
 * totals except for a split pair, player/xpPair.ts), drop a level, set CP-remaining to -1 (which fires the stats reset) and zero the HP modifier
 * (which fires the reroll). Driven: load-validation.csv sweeps 11-12, need-1 drops and need holds at
 * every level tried.
 */
export function deLevelByExperience(player: Player, race: RaceTemplate, cls: ClassTemplate): void {
  const expTable = cls.expModifier + 100 + race.expModifier;
  // The pair compares lexicographically: a split pair (quest-131 take-back, player/xpPair.ts) is not its total.
  while (player.level > 1 && xpLexKey(xpPair(player)) < xpLexKey(xpNeededSplit(player.level, expTable))) {
    player.level -= 1;
    player.statPointsRemaining = -1;
    player.initialHpModifier = 0;
  }
}

/**
 * Initial-HP-modifier revalidation: a modifier above `class+0x22 x level` is zeroed, and a
 * zero modifier is rebuilt as the class value plus one `GENRDN(0, class+0x22+1)` per level above 1 (the
 * byte sum; a draw that wraps the byte is discarded: the running value never drops below the last one).
 * Driven: load-validation.csv sweeps 6 and 12, draw count and values.
 */
export function revalidateHpModifier(player: Player, cls: ClassTemplate, rng: Rng): void {
  const perLevel = cls.maxHpPerLevel;
  if (perLevel * player.level < player.initialHpModifier) player.initialHpModifier = 0;
  if (player.initialHpModifier !== 0) return;
  let mod = perLevel & 0xff;
  let floor = 0;
  for (let l = 1; l < player.level; l++) {
    const hi = perLevel < -1 ? 0 : perLevel + 1;
    mod = (mod + rng.roll(0, hi - 1)) & 0xff;
    if (mod < floor) mod = floor;
    floor = mod;
  }
  player.initialHpModifier = mod;
}

/** The ability numbers `convert_old_abilities` empties from every grant slot: Alter Defence, Damage, AV Bless, Stealth, Dodge, Critical, Mana, Spellcasting, Backstab min / max. */
const OBSOLETE_GRANTS = new Set([2, 4, 22, 27, 34, 58, 69, 70, 117, 118]);

/** `add_user_ability`: raise every slot holding the ability, else fill the first free slot (id 0). */
function addUserAbility(slots: Player["abilityGrants"] & object, id: number, amount: number): void {
  let found = false;
  for (const g of slots) if (g.id === id) { found = true; g.value = s16Biased(g.value + amount); } // ability words are 16-bit signed (player+0x722 / +0x75E)
  if (found) return;
  const free = slots.find((g) => g.id === 0);
  if (free) { free.id = id; free.value = amount; }
}

/**
 * `convert_old_abilities`, run by `load_player` after the evil-point and record-version steps
 * every grant slot holding one of OBSOLETE_GRANTS is emptied (id and value), the quest values 125-132
 * noted, and the rewards rebuilt with `add_user_ability`. Quest seven at 2 takes its 35-million-experience penalty back (the
 * (billions, remainder) pair, with the original's 1,060,065,408 borrow), lowers the level to the experience (CP -1, HP
 * modifier 0: the retrain the notice announces) and removes the quest ability. Driven: load_convert_abilities.json
 * (SYS-stealth/convert-old-abilities, F-132).
 */
export function convertOldAbilities(player: Player, race: RaceTemplate | undefined, cls: ClassTemplate | undefined, lines: string[]): void {
  const slots = player.abilityGrants;
  if (!slots) return;
  while (slots.length < GRANT_SLOTS) slots.push({ id: 0, value: 0 });
  const quest = new Array<number>(8).fill(0);
  for (const g of slots) {
    if (OBSOLETE_GRANTS.has(g.id)) { g.id = 0; g.value = 0; }
    else if (g.id >= ABL_QUEST1 && g.id < ABL_QUEST1 + 8) quest[g.id - ABL_QUEST1] = g.value;
  }
  const [q1, q2, q3, q4, q5, q6, q7, q8] = quest;
  const add = (id: number, n: number): void => addUserAbility(slots, id, n);
  if (q1 === 2) add(2, 1);
  if (q2 >= 8 || q3 >= 8 || q4 >= 4) {
    switch (player.classId as number) {
      case 1: case 2: case 3: case 15: add(4, 1); break;
      case 4: case 11: add(2, 1); add(69, 6); break;
      case 5: case 12: case 13: add(70, 1); add(69, 10); break;
      case 6: case 9: case 10: add(117, 6); add(118, 6); add(27, 1); add(69, 4); break;
      case 7: case 8: case 14: add(117, 10); add(118, 10); add(27, 2); break;
      default: break;
    }
  }
  if (q5 === 2) add(70, 1);
  if (q6 === 2) add(22, 3);
  if (q7 === 3) { add(58, 1); add(70, 2); }
  if (q7 === 2) {
    let { billions: bil, remainder: rem } = xpPair(player);
    const strip = (): void => {
      lines.push(`${C.bWhiteNb}${dllLine("1118:2cb")}`);
      lines.push(`${C.bWhiteNb}${dll("1118:328")}`); // has no CR
    };
    if (rem > 35_000_000) { strip(); rem -= 35_000_000; } // exprem is the part below a billion (unsigned long)
    else if (bil >= 1) { strip(); bil -= 1; rem += 1_060_065_408; } // (sic) not 965,000,000: the original's constant
    // The borrow can leave the remainder above a billion: kept as the DLL pair until the next gain (SYS-stealth/convert-abilities-xp-split).
    setXpPair(player, { billions: bil, remainder: rem });
    // reduce_level_to_exp: compares (billions, remainder) in that order; the remainder may now top a billion.
    // It also runs when no experience was taken (the bil == 0, rem <= 35,000,000 case) -- a level above the experience drops.
    if (race && cls && player.level > 1) {
      const table = cls.expModifier + 100 + race.expModifier;
      for (;;) {
        const need = xpNeededSplit(player.level, table);
        if (need.billions > bil || (need.billions === bil && need.remainder > rem)) {
          player.level -= 1;
          player.statPointsRemaining = -1;
          player.initialHpModifier = 0;
          if (player.level <= 1) break;
        } else break;
      }
    }
    for (const g of slots) if (g.id === ABL_QUEST1 + 6) { g.id = 0; g.value = 0; }
  }
  if (q8 === 2) add(34, 1);
}

/** One `prf(ANSI_WHITE); prf(text)` notice as a load line: the leading / closing line ends are the session's. */
const whiteText = (t: string): string => `${C.bWhiteNb}${t.replace(/^\r/, "").replace(/[\r\n]$/, "")}`;

/** What the record held for the maxima before the load recompute (null = not stored). */
export interface StoredMaxima {
  maxHp: number | null;
  maxSp: number | null;
}

/**
 * Apply the `_LOAD_PLAYER` checks in DLL order to a freshly read player. `recompute` re-derives
 * current stats and maxima (the engine's `_CALCULATE_SECONDARY_STATS`). Returns the lines the DLL
 * prints during the load (before the lives line, which server.ts sends).
 */
export function applyLoadValidation(
  player: Player,
  race: RaceTemplate | undefined,
  cls: ClassTemplate | undefined,
  stored: StoredMaxima,
  recompute: () => void,
  rng: Rng = defaultRng,
  recheckWorn?: (send: (line: string) => void) => void,
  /** `_PERFORM_SPELL_TERMINATION_PLAYER(.., 1)` for one cleared slot of the stats reset; writes its text into `lines`. */
  endSpell?: (slot: ActiveSpell, lines: string[]) => void,
  /** The gang records, for the gang check; without them (tools, tests) the check is skipped. */
  gangs?: GangStore,
  /** The world's anchors (recall rooms, map rules); absent = vanilla's. */
  world: WorldData = VANILLA_WORLD,
): string[] {
  const lines: string[] = [];
  // ahead of the de-level: unqualified 0x20 / 0xba / 0xbb grants are zeroed (F-174).
  stripLevelGatedGrants(player);
  if (race && cls) deLevelByExperience(player, race, cls);
  // the hung-up notice (flag set by `_LJNGAME_HUPROU`), then the whole 0x6e2 word is
  // zeroed. It prints whatever PUNHUP is (NONE included: the oracle prints it with no penalty, 2026-10-10).
  if (player.hungUp) lines.push(...hungUpLines().map((l) => `${C.bWhiteNb}${l}`));
  player.hungUp = false;
  // the offline PROMOTE / DEMOTE notices (SYS-gangs/offline-rank-notices), then the 0x0800 "ganghouse
  // closed" leader notice and the 0x1000 house-items notice (both from the nightly cleanup, SYS-gangs/ganghouse-cleanup).
  for (const t of loadPlayerRankNotices(player)) lines.push(whiteText(t));
  for (const t of loadHouseNotices(player)) lines.push(`${C.bWhiteNb}${t}`);
  // after the chat-rate defaults and the readied-light check: is the gang still there?
  // (SYS-gangs/disband-lazy-cleanup)
  if (gangs) {
    const gangLines = loadPlayerGang(gangs, player);
    for (const t of gangLines) lines.push(whiteText(t));
    if (gangLines.length) player.dirty = true;
  }
  // HP/SP are capped against the STORED maxima before the recompute: a recompute
  // that lowers the maximum leaves the current value above it (driven).
  if (stored.maxSp !== null && player.sp > stored.maxSp) player.sp = stored.maxSp;
  if (stored.maxHp !== null && player.hp > stored.maxHp) player.hp = stored.maxHp;
  recompute();
  if (stored.maxHp === null && player.hp > player.maxHp) player.hp = player.maxHp; // legacy rows

  // A stats failure sets CP-remaining to -1; a stored negative CP word fails the same way.
  if (race && (statsOutOfRaceBounds(player.stats, race) || player.statPointsRemaining < 0)) {
    // notice, recall room by evil points (005a when > 39), spells
    // terminated, _ROLL_STATS (race base), CP = race pool + per-level CP.
    lines.push(...statsResetLines().map((l) => `${C.bWhiteNb}${l}`));
    player.room = { ...(player.evilPoints > 0x27 ? world.evilRecallRoom : world.recallRoom) };
    // each occupied slot is cleared, then `_PERFORM_SPELL_TERMINATION_PLAYER(.., 1)` (wear-off text
    // reversals, the recast draw and its `_CAST_NO_TARGET`), slot by slot, in the new room (driven: load_validation.json
    // sweep 14, SYS-status-effects/termination).
    for (let i = 0; i < player.activeSpells.length; i++) {
      const slot = player.activeSpells[i];
      player.activeSpells[i] = null;
      if (slot) endSpell?.(slot, lines);
    }
    player.naturalStats = { ...race.baseStats };
    player.stats = { ...race.baseStats };
    player.statPointsRemaining = totalStatPoints(player.level, race.statPointPool);
    // _ROLL_STATS: below level 2 the HP modifier restarts at the class value (+0x22)
    // and its _CALCULATE_SECONDARY_STATS mode 0 refills HP and SP to the new maxima.
    if (player.level < 2 && cls) player.initialHpModifier = cls.maxHpPerLevel;
    recompute();
    player.hp = player.maxHp;
    player.sp = player.maxSp;
  }

  // After the reset's refill, so a de-levelled character keeps the HP of a zero modifier (driven).
  if (cls) {
    const before = player.initialHpModifier;
    revalidateHpModifier(player, cls, rng);
    if (player.initialHpModifier !== before) recompute();
  }

  // v2.c / : `convert_old_abilities`, after the secondary-stats recompute and ahead of the evil clamp.
  convertOldAbilities(player, race, cls, lines);

  player.evilPoints = loadEvilPoints(player.evilPoints);
  // `_UPDATE_ALLOWED_WORN_ITEMS` after the evil-points clamp — every worn item then the
  // weapon the user may no longer use comes off with. Live
  // 2026-10-11: a Witchunter DB-provisioned wearing ability-28 gear (fixtures/f160/witch-p2.json).
  recheckWorn?.((line) => lines.push(line));
  if (!loadMapEnabled(player.room.map, undefined, world)) {
    player.room = { ...world.recallRoom };
  }
  return lines;
}
