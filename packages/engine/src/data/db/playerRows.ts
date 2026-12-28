/**
 * A players row <-> Player: rowToPlayer, the column (de)serializers, gang bits, the reconcile fields and the
 * whole-table reads. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files);
 * database.ts re-exports every public name, so its importers change nothing.
 * The names database.ts does not re-export are PlayerDatabase's own (internal to data/).
 */
import Database from "better-sqlite3";
import { log } from "@lazarus/protocol/log";
import { chatPrefsFromBits } from "../../player/chatPrefs.js";
import { DEFAULT_PREF_BITS, PREF_DEFAULTS, loadMax, prefBits, prefFieldsFromBits } from "../../player/prefs.js";
import { MAX_ACTIVE_SPELLS, MAX_EQUIPMENT_SLOTS, MAX_INVENTORY_SLOTS, KEY_RING_SLOTS, MAX_SPELLBOOK_SLOTS } from "../../types/common.js";
import type { PrimaryStats, RoomCoords } from "../../types/common.js";
import { GRANT_SLOTS, type ActiveSpell, type Player, type ItemInstance, type GrantSlot } from "../../types/player.js";
import { PF_DEMOTED, PF_HOUSECLOSED, PF_LIEUTENANT, PF_PROMOTED, PF_SOLDDEED } from "../../world/gangs.js";
import type { PlayerRow, CharSlotRow } from "./rows.js";

/**
 * Called when a saved JSON column will not parse (SYS-platform-beta/player-row-corrupt-column-zeroed). The column then
 * reads as empty, and the next save writes over it, so the report logs the raw text first: an error the sysop sees, with
 * what the character held, for a hand restore.
 */
export type CorruptColumn = (column: string, raw: string, err: unknown) => void;

/** One error line per player and column while this process runs (admin lists re-read offline rows). */
const reportedCorrupt = new Set<string>(); // cap: standing reason: one entry per corrupt cell, which only a hand-edited or damaged DB holds

function corruptReporter(row: Pick<PlayerRow, "id" | "name">): CorruptColumn {
  return (column, raw, err) => {
    const key = `${row.id}:${column}`;
    if (reportedCorrupt.has(key)) return;
    reportedCorrupt.add(key);
    log("error", "player_column_corrupt", { playerId: row.id, player: row.name, column, raw, error: String(err) });
  };
}

/** The SET-preference columns of a save (player/prefs.ts); unset optional fields read their creation default. */
export function prefColumns(p: Player) {
  return {
    pref_bits: prefBits(p),
    max_pages: p.maxPages ?? PREF_DEFAULTS.maxPages,
    max_gossip: p.maxGossip ?? PREF_DEFAULTS.maxGossip,
    max_auction: p.maxAuction ?? PREF_DEFAULTS.maxAuction,
    messages_level: p.messageLevel ?? PREF_DEFAULTS.messageLevel,
    palette: p.palette ?? PREF_DEFAULTS.palette,
    broadcast_channel: p.broadcastChannel ?? PREF_DEFAULTS.broadcastChannel,
    statline_mode: p.statlineMode,
  };
}

/** The current stats' columns: natural plus what spells changed, saved as the DLL record does (SYS-persistence/relog-stat-spell-bonus). */
export function currentStatColumns(s: PrimaryStats) {
  return { cur_str: s.str, cur_int: s.int, cur_wil: s.wil, cur_hea: s.hea, cur_agi: s.agi, cur_chr: s.chr };
}

/** All twelve stat columns, natural and current: the one place a save (insert or update) builds them. */
export function statColumns(p: Pick<Player, "naturalStats" | "stats">) {
  const n = p.naturalStats;
  return { str: n.str, int: n.int, wil: n.wil, hea: n.hea, agi: n.agi, chr: n.chr, ...currentStatColumns(p.stats) };
}

const CURRENT_STAT_COLUMNS = ["cur_str", "cur_int", "cur_wil", "cur_hea", "cur_agi", "cur_chr"] as const;
export const CURRENT_STATS_UPDATE = `UPDATE players SET ${CURRENT_STAT_COLUMNS.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`;

/** A slot row's saved worn items and weapon (the picker draws the gear without loading the character). */
export function slotWorn(row: Pick<CharSlotRow, "equipment" | "weapon">): { weapon: ItemInstance | null; equipment: (ItemInstance | null)[] } {
  let weapon: ItemInstance | null = null;
  try {
    const w = row.weapon ? (JSON.parse(row.weapon) as ItemInstance | null) : null;
    if (w && typeof w === "object" && "templateId" in w) weapon = w;
  } catch { /* corrupt: no weapon drawn */ }
  return { weapon, equipment: deserializeItems(row.equipment ?? undefined, MAX_EQUIPMENT_SLOTS) };
}

export function serializeItems(items: (ItemInstance | null)[]): string {
  const compact = items.map(i => i ? (i.slot === undefined ? [i.templateId, i.charges] : [i.templateId, i.charges, i.slot]) : null);
  return JSON.stringify(compact);
}

export function deserializeItems(json: string | undefined, size: number, corrupt?: CorruptColumn, column = "items"): (ItemInstance | null)[] {
  const result: (ItemInstance | null)[] = new Array(size).fill(null);
  if (!json || json === "[]") return result;
  try {
    const arr = JSON.parse(json) as (number[] | null)[];
    for (let i = 0; i < Math.min(arr.length, size); i++) {
      const entry = arr[i];
      if (entry) result[i] = entry[2] === undefined ? { templateId: entry[0], charges: entry[1] ?? 0 } : { templateId: entry[0], charges: entry[1] ?? 0, slot: entry[2] };
    }
  } catch (err) { corrupt?.(column, json, err); } // reads as empty; reported so the overwrite loses nothing unseen
  return result;
}

export function deserializeWeapon(json: string | undefined, corrupt?: CorruptColumn): ItemInstance | null {
  if (!json || json === "null") return null;
  try {
    const obj = JSON.parse(json);
    if (obj && typeof obj.templateId === "number") return obj as ItemInstance;
  } catch (err) { corrupt?.("weapon", json, err); }
  return null;
}

export function deserializeSpellbook(json: string | undefined, size: number, corrupt?: CorruptColumn): (number | null)[] {
  const result: (number | null)[] = new Array(size).fill(null);
  if (!json || json === "[]") return result;
  try {
    const arr = JSON.parse(json) as (number | null)[];
    for (let i = 0; i < Math.min(arr.length, size); i++) {
      result[i] = arr[i];
    }
  } catch (err) { corrupt?.("spellbook", json, err); }
  return result;
}

/** The record's +0x7b7 gang bits (world/gangs.ts PF_*). */
export function gangBits(p: Pick<Player, "gangLieutenant" | "gangPromoted" | "gangDemoted" | "soldDeed" | "houseClosed">): number {
  return (p.gangLieutenant ? PF_LIEUTENANT : 0) | (p.gangPromoted ? PF_PROMOTED : 0) | (p.gangDemoted ? PF_DEMOTED : 0) | (p.soldDeed ? PF_SOLDDEED : 0)
    | (p.houseClosed ? PF_HOUSECLOSED : 0);
}

export function gangFields(bits: number): Pick<Player, "gangLieutenant" | "gangPromoted" | "gangDemoted" | "soldDeed" | "houseClosed"> {
  const out: Pick<Player, "gangLieutenant" | "gangPromoted" | "gangDemoted" | "soldDeed" | "houseClosed"> = {};
  if (bits & PF_HOUSECLOSED) out.houseClosed = true;
  if (bits & PF_LIEUTENANT) out.gangLieutenant = true;
  if (bits & PF_PROMOTED) out.gangPromoted = true;
  if (bits & PF_DEMOTED) out.gangDemoted = true;
  if (bits & PF_SOLDDEED) out.soldDeed = true;
  return out;
}

export function rowToPlayer(row: PlayerRow): Player {
  const corrupt = corruptReporter(row);
  // Stats are whole: one saved as a fraction (before creation refused it) loads cut down, or the trainer's whole-only submit refuses it.
  const whole = Math.trunc;
  const naturalStats: PrimaryStats = {
    str: whole(row.str),
    int: whole(row.int),
    wil: whole(row.wil),
    hea: whole(row.hea),
    agi: whole(row.agi),
    chr: whole(row.chr),
  };
  const room: RoomCoords = {
    map: row.room_map,
    x: row.room_x,
    y: row.room_y,
    z: row.room_z,
  };

  return {
    id: row.id,
    accountId: row.account_id ?? 0,
    ...(row.user_id ? { userId: row.user_id } : {}),
    name: row.name,
    raceId: row.race_id,
    classId: row.class_id,
    gender: row.gender as 0 | 1,
    level: row.level,
    xp: row.xp,
    ...(row.xp_split !== null && row.xp_split !== undefined ? { xpSplit: row.xp_split } : {}),
    xpOverflow: row.xp_overflow,
    naturalStats,
    stats: {
      str: whole(row.cur_str ?? row.str), int: whole(row.cur_int ?? row.int), wil: whole(row.cur_wil ?? row.wil),
      hea: whole(row.cur_hea ?? row.hea), agi: whole(row.cur_agi ?? row.agi), chr: whole(row.cur_chr ?? row.chr),
    },
    statPointsRemaining: row.stat_points_remaining,
    hp: row.hp,
    maxHp: 0,
    ma: row.ma,
    maxMa: 0,
    sp: row.sp,
    maxSp: 0,
    spRegen: 0,
    energy: 1000, // start with a full combat-energy pool (stored Energy stat); combat spends it (timing-and-ticks.md)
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
    weapon: deserializeWeapon(row.weapon, corrupt),
    equipment: deserializeItems(row.equipment, MAX_EQUIPMENT_SLOTS, corrupt, "equipment"),
    inventory: deserializeItems(row.inventory, MAX_INVENTORY_SLOTS, corrupt, "inventory"),
    keyRing: deserializeItems(row.key_ring, KEY_RING_SLOTS, corrupt, "key_ring"),
    spellbook: deserializeSpellbook(row.spellbook, MAX_SPELLBOOK_SLOTS, corrupt),
    activeSpells: deserializeActiveSpells(row.active_spells, corrupt), // saved like the DLL record (SYS-status-effects/persistence)
    poison: row.poison ?? 0,
    arenaHp: row.arena_hp ?? 0,
    ...(row.content_revision != null ? { contentRevision: row.content_revision } : {}),
    room,
    copper: row.copper ?? 0,
    silver: row.silver ?? 0,
    gold: row.gold ?? 0,
    platinum: row.platinum ?? 0,
    runic: row.runic ?? 0,
    alignment: row.alignment,
    evilPoints: row.evil_points,
    // F-100: default ON when the column is absent (pre-migration rows / older DBs).
    evilWarnings: (row.evil_warnings ?? 1) !== 0,
    ...chatPrefsFromBits(row.chat_prefs ?? 0),
    ...prefFieldsFromBits(row.pref_bits ?? DEFAULT_PREF_BITS),
    maxPages: loadMax(row.max_pages), // `_LOAD_PLAYER` raises a zero max to 1
    maxGossip: loadMax(row.max_gossip),
    maxAuction: loadMax(row.max_auction),
    messageLevel: row.messages_level ?? PREF_DEFAULTS.messageLevel,
    palette: row.palette == null || row.palette > 3 ? PREF_DEFAULTS.palette : row.palette, // `_LOAD_PLAYER` resets a palette above 3 to 0
    broadcastChannel: row.broadcast_channel ?? PREF_DEFAULTS.broadcastChannel,
    lives: row.lives,
    initialHpModifier: row.initial_hp_modifier,
    leaderId: null,
    partyMembers: [],
    gang: row.gang ?? "",
    resting: false,
    meditating: false,
    immortal: (row.immortal ?? 0) !== 0, // +0x6EA, SYS-topten/trailing-cell
    hidden: (row.hidden ?? 0) !== 0, // load_player keeps +0x5EC (SYS-persistence/hangup-keeps-hidden)
    sneaking: false, // F-112: transient sneak primer; not persisted (resets each login)
    silenced: false,
    stunned: false,
    stunCounter: 0,
    aided: false,
    castAvailableThisRound: true, // F-097: per-ENERGY-tick cast allowance; true so first cast after login is allowed
    hasQuickness: false,
    hasSlowness: false,
    perfectStealth: false, // F-112: recomputed by recomputeStats on load
    activeLightSlot: row.light_slot ?? null,
    equippedLightValue: row.light_value ?? 0,
    noTopten: (row.no_topten ?? 0) !== 0,
    combatTarget: null,
    attackType: row.attack_type ?? 5,
    autocombatMonster: null,
    autocombatPlayer: null,
    actionDelay: 0,
    consecutiveMoves: 0,
    // Oracle (F-017): vanilla default talk mode is FAST — unrecognised input is spoken aloud. `set talk` toggles
    // to SLOW. Talk speed rides in `pref_bits` (spread above), statline mode in `statline_mode` (below).
    lawful: (row.lawful ?? 0) !== 0,
    hungUp: (row.hung_up ?? 0) !== 0,
    // `undefined` = the slot is not 0xffff (the mode-3 follow line reads it); `null` = 0xffff.
    dragging: (row.drag_slot_stale ?? 1) !== 0 ? undefined : null,
    halfMinutes: row.half_minutes ?? 0,
    lifetimeMinutes: row.lifetime_minutes ?? 0,
    evilGained: (row.evil_gained ?? 0) !== 0,
    gangItemsGone: (row.gang_items_gone ?? 0) !== 0,
    ...gangFields(row.gang_bits ?? 0),
    statlineMode: row.statline_mode ?? 2, // created Full; saved (+0x5eb)
    customStatline: row.custom_statline ?? "",
    abilityGrants: deserializeGrants(row.ability_grants, corrupt),
    roomHistory: deserializeRoomHistory(row.room_history, corrupt),
    suicidePassword: row.suicide_password ?? "",
    hairLength: row.hair_length ?? "none",
    hairColor: row.hair_color ?? "black",
    eyeColor: row.eye_color ?? "black",
    avatarCosmetics: row.avatar ?? "",
    dirty: false,
  };
}

/** The saved room history, `[[map, x, y, z], ...]` newest first. */
export function deserializeRoomHistory(raw: string | undefined, corrupt?: CorruptColumn): RoomCoords[] {
  if (!raw) return [];
  try {
    return (JSON.parse(raw) as number[][]).map(([map, x, y, z]) => ({ map, x, y, z }));
  } catch (err) {
    corrupt?.("room_history", raw, err);
    return [];
  }
}

/** The grant table as `[[id, value], ...]` in slot order (trailing empty slots dropped). */
type ActiveSpellRow = [slot: number, spellId: number, power: number, duration: number, gave?: ActiveSpell["gave"]];

/** Active-spell slots as `[slot, spellId, power, duration, gave?]` rows for the occupied slots only; an older version ignores the fifth. */
export function serializeActiveSpells(slots: (ActiveSpell | null)[]): string {
  const rows: ActiveSpellRow[] = [];
  slots.forEach((s, k) => { if (s) rows.push(s.gave ? [k, s.spellId, s.power, s.duration, s.gave] : [k, s.spellId, s.power, s.duration]); });
  return JSON.stringify(rows);
}

export function deserializeActiveSpells(raw: string | undefined, corrupt?: CorruptColumn): (ActiveSpell | null)[] {
  const out: (ActiveSpell | null)[] = new Array(MAX_ACTIVE_SPELLS).fill(null);
  try {
    for (const [k, spellId, power, duration, gave] of JSON.parse(raw ?? "[]") as ActiveSpellRow[]) {
      if (k >= 0 && k < MAX_ACTIVE_SPELLS) out[k] = { spellId, power, duration, ...(gave ? { gave } : {}) };
    }
  } catch (err) {
    corrupt?.("active_spells", raw ?? "", err); // reads as empty slots; reported, since the next save writes over it
  }
  return out;
}

export function serializeGrants(grants: GrantSlot[] | undefined): string {
  const rows = (grants ?? []).map((g) => [g.id, g.value]);
  while (rows.length && rows[rows.length - 1][0] === 0 && rows[rows.length - 1][1] === 0) rows.pop(); // a stripped slot keeps its value
  return JSON.stringify(rows);
}

export function deserializeGrants(raw: string | undefined, corrupt?: CorruptColumn): GrantSlot[] {
  const out: GrantSlot[] = Array.from({ length: GRANT_SLOTS }, () => ({ id: 0, value: 0 }));
  try {
    const rows = JSON.parse(raw ?? "[]") as [number, number][];
    rows.slice(0, GRANT_SLOTS).forEach(([id, value], k) => { out[k] = { id, value }; });
  } catch (err) {
    corrupt?.("ability_grants", raw ?? "", err); // reads as an empty table; reported, since the next save writes over it
  }
  return out;
}

/**
 * The players columns `reconcileSave` can change, as `saveContentReconcileFields` writes them. Shared with the publish
 * worker's offline pass (player/offlineReconcilePass.ts; SYS-platform-beta/editor-offline-reconcile-off-tick), whose
 * compare-and-swap reads and writes exactly these columns.
 */
export const RECONCILE_FIELD_COLUMNS = [
  "race_id", "class_id", "inventory", "key_ring", "equipment", "weapon", "spellbook", "active_spells",
  "room_map", "room_x", "room_y", "room_z", "room_history", "content_revision",
  ...CURRENT_STAT_COLUMNS, // a running spell swapped for its replacement changes what it gives
] as const;
export type ReconcileFieldColumn = (typeof RECONCILE_FIELD_COLUMNS)[number];

/** `UPDATE players SET <each reconciled column> = @<column> WHERE id = @id`. */
export const RECONCILE_FIELDS_UPDATE = `UPDATE players SET ${RECONCILE_FIELD_COLUMNS.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`;

/** The reconciled columns' values for `player`, serialized as the players table stores them. */
export function reconcileFieldValues(player: Player): Record<ReconcileFieldColumn, string | number | null> {
  return {
    race_id: player.raceId,
    class_id: player.classId,
    inventory: serializeItems(player.inventory),
    key_ring: serializeItems(player.keyRing ?? []),
    equipment: serializeItems(player.equipment),
    weapon: JSON.stringify(player.weapon),
    spellbook: JSON.stringify(player.spellbook),
    active_spells: serializeActiveSpells(player.activeSpells),
    room_map: player.room.map,
    room_x: player.room.x,
    room_y: player.room.y,
    room_z: player.room.z ?? 0,
    room_history: JSON.stringify((player.roomHistory ?? []).map((r) => [r.map, r.x, r.y, r.z])),
    content_revision: player.contentRevision ?? null,
    ...currentStatColumns(player.stats),
  };
}

/**
 * The two saved-state reads the content editor's live use makes, as plain functions over any connection to players.db, so the
 * publish worker's own read-only connection runs the same SQL as `loadAllRows` / `bankHoldersByShop`
 * (SYS-platform-beta/editor-liveuse-saves-large-roster). The caller owns the read barrier.
 */
export function selectAllPlayerRows(db: Database.Database): PlayerRow[] {
  return db.prepare("SELECT * FROM players ORDER BY id").all() as PlayerRow[];
}

/** Per bank (shop id), how many characters and users keep a non-zero balance there. */
export function selectBankHoldersByShop(db: Database.Database): Map<number, number> {
  const rows = db
    .prepare(
      `SELECT shop_id, COUNT(*) AS n FROM (
         SELECT shop_id FROM bank_accounts WHERE balance <> 0 UNION ALL SELECT shop_id FROM user_bankbooks WHERE balance <> 0
       ) GROUP BY shop_id`,
    )
    .all() as { shop_id: number; n: number }[];
  return new Map(rows.map((r) => [r.shop_id, r.n]));
}
