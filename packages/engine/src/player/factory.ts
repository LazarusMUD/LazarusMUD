/**
 * Player construction (P5.2) — extracted verbatim from `net/server.ts`.
 *
 * `createPlayer` builds a fresh level-1 character (creation wizard) and, when a
 * db is supplied, persists it to obtain an id. `rehydratePlayer` rebuilds a
 * Player from a stored row (login), clamping stats to race and recomputing
 * secondaries. Both are pure over `(gameData[, playerDb])` — no session or
 * server state — so they are unit-testable directly. Behaviour is identical to
 * the former server methods; F-### citations are the originals.
 */
import { isKey, placeItem } from "../commands/items.js";
import {
  AttackType,
  MAX_ACTIVE_SPELLS,
  MAX_EQUIPMENT_SLOTS,
  MAX_INVENTORY_SLOTS,
  KEY_RING_SLOTS,
  MAX_SPELLBOOK_SLOTS,
} from "../types/common.js";
import type { PrimaryStats } from "../types/common.js";
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { PlayerDatabase, rowToPlayer, type PlayerRow } from "../data/database.js";
import { calculateSecondaryStats } from "./stats.js";
import { repairUseCounts } from "./useCountRepair.js";
import { PREF_DEFAULTS } from "./prefs.js";
import { applyLoadValidation, loadClassId, loadRaceId } from "./loadValidation.js";
import { recheckWornItems } from "../combat/evilPoints.js";
import { worldAnchors } from "../data/worldData.js";
import { terminatePlayerSpell } from "../world/timedEffects.js";
import { defaultRng, type Rng } from "../util/rng.js";
import { refreshTitle } from "./titles.js";
import type { GangStore } from "../world/gangs.js";
import { reconcileSave, type ContentReconcileChange } from "./contentReconcile.js";

/**
 * `recast` runs a stats-reset termination's passed 151 recast (`_CAST_NO_TARGET(spell, usrnum, 2)`) inline, its text
 * appended to `loadLines`; without it (tests, tools) a passed recast is drawn but not cast.
 */
export function rehydratePlayer(
  gameData: GameData,
  row: PlayerRow,
  loadLines?: string[],
  rng: Rng = defaultRng,
  recast?: (player: Player, spellId: number, lines: string[]) => void,
  /** The gang records for load_player's gang check (the server's world store). */
  gangs?: GangStore,
  /** Receives what the content reconcile replaced (a publish deleted it while the save was offline), for the log. */
  reconciled?: ContentReconcileChange[],
): Player {
  const player = rowToPlayer(row);
  // ADR-0034 rule 6: a save that missed a publish gets its deletes' replacements before _LOAD_PLAYER's checks (no-op on vanilla).
  const changes = reconcileSave(player, gameData);
  reconciled?.push(...changes);
  refreshTitle(player, gameData); // load_player
  // A save from before the key ring (2026-10-17) holds its keys in carry slots: they move to the ring, as the DLL
  // would have filed them (`_ADD_ITEM_TO_INVENTORY`, SYS-inventory/key-ring). An engine-data migration, not DLL behaviour.
  for (let i = 0; i < player.inventory.length; i++) {
    const it = player.inventory[i];
    const t = it ? gameData.items.get(it.templateId) : undefined;
    if (it && t && isKey(t) && it.slot === undefined && placeItem(player, it, t)) player.inventory[i] = null;
  }
  // `load_player`: a readied slot that no longer holds a light item puts the light out.
  if (player.activeLightSlot !== null) {
    const it = player.inventory[player.activeLightSlot];
    if (!it || gameData.items.get(it.templateId)?.type !== 6) {
      player.activeLightSlot = null;
      player.equippedLightValue = 0;
    }
  }
  // _LOAD_PLAYER record validation in DLL order (player/loadValidation.ts, SYS-persistence/load-validation).
  player.raceId = loadRaceId(player.raceId, gameData.races) as Player["raceId"];
  player.classId = loadClassId(player.classId, gameData.classes) as Player["classId"];
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  const recompute = (): void => {
    if (race && cls) calculateSecondaryStats(player, race, cls, gameData);
  };
  const lines = applyLoadValidation(
    player, race, cls, { maxHp: row.max_hp ?? null, maxSp: row.max_sp ?? null }, recompute, rng,
    (send) => recheckWornItems(player, { gameData, send }),
    (slot, out) => {
      const t = terminatePlayerSpell(gameData, player, slot, { recast: true, rng });
      if (t.wearOff) out.push(t.wearOff);
      if (t.recastSpellId) recast?.(player, t.recastSpellId, out);
    },
    gangs,
    worldAnchors(gameData),
  );
  loadLines?.push(...lines);
  refreshTitle(player, gameData); // load_player sets the title last, after convert_old_abilities may have lowered the level
  // `load_player` -> `update_weight_carried` after `calculate_secondary_stats(unum, 2)`: the use-count repair
  repairUseCounts(player, gameData);
  return player;
}

export function createPlayer(
  gameData: GameData,
  playerDb: PlayerDatabase | null,
  name: string,
  gender: 0 | 1,
  raceId: number,
  classId: number,
  lawful: boolean,
  accountId: number,
  allocatedStats?: PrimaryStats,
  cpRemaining?: number,
  hairLength?: string,
  hairColor?: string,
  eyeColor?: string,
  /** The character slot it is made in (`char_slots.id`, the vanilla user-id; ADR-0024 §7). */
  userId?: number,
): Player {
  const race = gameData.races.get(raceId)!;
  const stats = allocatedStats ?? { ...race.baseStats };

  const player: Player = {
    id: 0,
    accountId,
    name,
    raceId,
    classId,
    gender,
    level: 1,
    xp: 0,
    xpOverflow: 0,
    naturalStats: { ...stats },
    stats: { ...stats },
    statPointsRemaining: cpRemaining ?? race.statPointPool,
    hp: 0,
    maxHp: 0,
    ma: 0,
    maxMa: 0,
    sp: 0,
    maxSp: 0,
    spRegen: 0,
    energy: 1000, // full combat-energy pool at spawn; combat spends it (timing-and-ticks.md)
    maxEnergy: 1000,
    accuracy: 0,
    dodge: 0,
    perception: 0,
    stealth: 0,
    thievery: 0,
    tracking: 0,
    picklocks: 0,
    traps: 0,
    disarmTraps: 0,
    martialArts: 0,
    spellAccuracy: 0,
    spellcasting: 0,
    critBase: 0,
    critChance: 0,
    plusMinDamage: 0,
    plusMaxDamage: 0,
    encumbrance: 0,
    maxEncumbrance: 0,
    armorClass: 0,
    absorption: 0,
    weapon: null,
    equipment: new Array(MAX_EQUIPMENT_SLOTS).fill(null),
    inventory: new Array(MAX_INVENTORY_SLOTS).fill(null),
    keyRing: new Array(KEY_RING_SLOTS).fill(null),
    spellbook: new Array(MAX_SPELLBOOK_SLOTS).fill(null),
    activeSpells: new Array(MAX_ACTIVE_SPELLS).fill(null),
    room: { ...worldAnchors(gameData).startRoom },
    copper: 0,
    silver: 0,
    gold: 0,
    platinum: 0,
    runic: 0,
    alignment: 0,
    // Creation 'lawful' answer (SYS-character-creation/lawful-seed): the DLL's state-0x3a answer handler
    //  sets player+0x53e = 0xf6 (the lawful flag) AND player+0x53c (evil points, signed)
    // = 0xffcd = -51 on YES; NO sets +0x53e = 0 (and clamps a negative saved value to 0). A fresh account's
    // saved evil points are 0 (_GET_SAVED_EVIL_POINTS, SYS-persistence/bbsgen), so non-lawful starts at 0.
    // Live 2026-10-04 (fixtures/lawful/lawful-flag.json): fresh YES saves 0xf6 / -51, fresh NO saves 0 / 0.
    // The flag is `lawful` below; its readers go through `player/lawful.ts` (SYS-character-creation/lawful-flag).
    evilPoints: lawful ? -51 : 0,
    // F-100: `_CREATE_PLAYER` sets field_0x6ed |= 0x10 — warnings default ON.
    evilWarnings: true,
    lives: 9,
    initialHpModifier: 0,
    leaderId: null,
    partyMembers: [],
    gang: "",
    resting: false,
    meditating: false,
    hidden: false,
    sneaking: false, // F-112
    silenced: false,
    stunned: false,
    stunCounter: 0,
    aided: false,
    castAvailableThisRound: true, // F-097: granted per ENERGY tick; true so first cast after login is allowed
    hasQuickness: false,
    hasSlowness: false,
    perfectStealth: false, // F-112 (ability 186); recomputed in stats.ts
    activeLightSlot: null,
    equippedLightValue: 0,
    combatTarget: null,
    attackType: AttackType.Normal,
    autocombatMonster: null,
    autocombatPlayer: null,
    actionDelay: 0,
    consecutiveMoves: 0,
    idleAggroCount: 0, // F-126 transient idle-aggro suppression counter
    // Oracle (F-017): vanilla default talk mode is FAST (unrecognised input is
    // spoken). `set talk` toggles to SLOW.
    talkFast: true,
    lawful,
    hungUp: false,
    // `_CREATE_PLAYER`: statline Full (5eb = 2); the SET preference defaults (paging Ok, max 3/3/3, keep, ...).
    statlineMode: 2,
    ...PREF_DEFAULTS,
    customStatline: "",
    suicidePassword: "",
    hairLength: hairLength ?? "none",
    hairColor: hairColor ?? "black",
    eyeColor: eyeColor ?? "black",
    dirty: false,
  };

  const cls = gameData.classes.get(classId)!;
  player.initialHpModifier = cls.maxHpPerLevel;
  calculateSecondaryStats(player, race, cls, gameData);
  player.hp = player.maxHp;
  // Fresh characters start with a full spell pool (oracle: a new Mage shows
  // "Mana: 12/12", not 0/12). F-009.
  player.sp = player.maxSp;

  if (userId !== undefined) player.userId = userId;
  if (playerDb) {
    player.id = playerDb.createPlayer(player);
  }

  return player;
}
