/**
 * SYS-spawn/active-monster-persistence: the active monsters outlive a restart.
 *
 * The DLL keeps every active monster as a WCCACMSR record (`acmonbb`) written back from its cache by the
 * background saves, and the room records keep their monster lists. The boot pass `preload_and_generate_buffers`
 * (state INIT_ACTIVE) walks every record and keeps it: room, current HP, carried items, coins and name carry
 * over. Outside a crash recovery it changes only three things:
 *   - a record with no name is renamed "killme";
 *   - the +0x126 word (`mon->target`, the engine's `swungAt`) is set to -1; `_PRELOAD_AND_GENERATE_BUFFERS` 29663 is that
 *     statement. It is NOT the +0x1a lock name (the engine's `aggroTarget`): the pass never writes it, so a lock outlives the
 *     restart until the pursuit pass ages it out (`staleTicks`, world/pursuit.ts);
 *   - the fields that come from the known monster are copied again (max HP, energy, alignment, follow chance, HP regen,
 *     experience, type, group role and three unidentified words), in case the sysop edited it.
 * The engine reads alignment, type and group from the template already, so only max HP, max energy, follow, HP regen and
 * experience are copied again here. The level copy (+0x8, `expMulti`) is NOT re-copied: the pass keeps it, so a level a live
 * publish changed reaches a live monster only through a fresh spawn. A save written before the copies were kept has no
 * `expMulti`; it reads the template (SYS-platform-beta/editor-live-melee-kill-exp-instance).
 * Driven proof: `activeMonsters.drivenTrace.test.ts` against the DLL's own pass (`scripts/dll-driver/gen-init-active-cases.py`).
 *
 * A carried limited item keeps its WCCITOWN row and its share of the count (inventory.md, desk 2026-10-23), so a restored
 * monster's drops are not gated again: the count snapshot written with it already holds them.
 */
import type { GameData, MonsterTemplate } from "../types/templates.js";
import type { RoomCoords } from "../types/common.js";
import type { MonsterInstance } from "../types/world.js";
import type { WorldState } from "./state.js";
import { resetInstanceCounter, spawnMonster } from "./spawn.js";
import { monsterReplacement } from "./deletedRecords.js";
import { defaultRng, type Rng } from "../util/rng.js";
import { gateCarriedDrops, releaseItem } from "./itemLimits.js";
import { resolveReplacement } from "../content/contentDeletes.js";

/** An item with a record, or one a publish deleted and replaced (the replacement chain ends on a record). */
function hasItemOrReplacement(gd: GameData, id: number): boolean {
  const exists = (s: string) => gd.items.has(Number(s) as never);
  if (exists(String(id))) return true;
  return gd.content ? resolveReplacement(gd.content.deletes, "items", String(id), exists) !== undefined : false;
}

/** One saved monster: the instance as it stood, and the slot it held in its room's monster list. */
export interface SavedMonster {
  monster: MonsterInstance;
  slot: number;
}

/** The persistence seam (`PlayerDatabase` satisfies it structurally). */
export interface ActiveMonsterStore {
  /** True once a snapshot has been written (an empty one counts: every monster was dead). */
  hasActiveMonsterSnapshot(): boolean;
  loadActiveMonsters(): SavedMonster[];
}

/** Every active monster with its room slot (-1 when its room is unknown or does not list it). */
export function snapshotActiveMonsters(world: WorldState): SavedMonster[] {
  return world.allMonsters().map((monster) => {
    const room = world.getRoom(monster.room);
    return { monster, slot: room ? room.monsters.indexOf(monster.instanceId) : -1 };
  });
}

/**
 * Boot: put the saved monsters back, each into its saved room slot, with the INIT_ACTIVE refresh applied. Returns false
 * (and does nothing) when the store holds no snapshot, so the caller boots from the virgin spawn list instead.
 *
 * A monster whose template the data lost (a publish deleted it after this save) is what the live apply made of it: its
 * carried copies released, then a fresh spawn of the publish's replacement where it stood (keeping its home), or nothing
 * (SYS-platform-beta/editor-older-save-deleted-records; world/deletedRecords.ts). One whose room the data lost goes where
 * `lostRoom` says (the publish's replacement), else is dropped with its carried copies released. The instance counter
 * continues past the highest restored id; the fresh spawns take numbers after that, as the live apply's did. Vanilla data
 * loses neither a template nor a room.
 */
export function restoreActiveMonsters(
  world: WorldState, gameData: GameData, store: ActiveMonsterStore | null,
  lostRoom: (c: RoomCoords) => RoomCoords | undefined = () => undefined,
  rng: Rng = defaultRng,
): boolean {
  if (!store?.hasActiveMonsterSnapshot()) return false;
  let maxId = 0;
  const used = new Set<number>();
  const moved: MonsterInstance[] = [];
  const replaced: { template: MonsterTemplate; room: RoomCoords; home: RoomCoords | undefined }[] = [];
  for (const { monster, slot } of store.loadActiveMonsters()) {
    used.add(monster.instanceId);
    maxId = Math.max(maxId, monster.instanceId);
    const base = gameData.monsters.get(monster.templateId);
    // SYS-platform-beta/editor-restart-before-drain-floor: a room the data lost (a publish deleted it after this save) sends
    // its monsters and its home share to the replacement, as the live apply did (content/liveApply.ts removeRoom); with no
    // replacement a monster standing there leaves with its carried copies released. Vanilla data never loses a room.
    if (monster.homeRoom && !world.getRoom(monster.homeRoom)) monster.homeRoom = lostRoom(monster.homeRoom);
    const relocated = !world.getRoom(monster.room);
    if (relocated) {
      const to = lostRoom(monster.room);
      if (!to) {
        for (const d of monster.carriedDrops ?? []) releaseItem(world, gameData, d.templateId);
        continue;
      }
      monster.room = to;
    }
    if (!base) {
      for (const d of monster.carriedDrops ?? []) releaseItem(world, gameData, d.templateId);
      const template = gameData.content ? monsterReplacement(gameData, gameData.content.deletes, monster.templateId) : undefined;
      if (template) replaced.push({ template, room: monster.room, home: monster.homeRoom });
      continue;
    }
    // SYS-platform-beta/beta-content-source-refused-dangling-item: a carried copy whose item has no record (a spawn from before the
    // drop gate, world/itemLimits.ts gateCarriedDrops) leaves its slot, as `_GENERATE_MONSTER` empties one (
    // generate_monster). A deleted item a publish replaced stays: the boot's replaceDeletedItems swaps it (world/bootRestore.ts).
    monster.carriedDrops = (monster.carriedDrops ?? []).filter((d) => hasItemOrReplacement(gameData, d.templateId));
    if (monster.name === "") monster.name = "killme";
    monster.swungAt = null; // +0x126 = -1; the +0x1a lock (`aggroTarget`) is left alone (driven: init-active.csv `lock_same`)
    monster.maxHp = base.maxHp;
    monster.maxEnergy = base.maxEnergy;
    monster.follow = base.follow;
    monster.hpRegen = base.hpRegen;
    monster.experience = base.experience; // +0x10e copied again (the exp arm of the known-monster refresh)
    world.monsterSlowPass.restored(monster);
    if (relocated) moved.push(monster);
    else world.addMonster(monster, slot);
  }
  // the moved ones take free slots after the replacement's own monsters hold theirs (the live apply's `relistMonster`)
  for (const m of moved) world.addMonster(m);
  // `build_free_monster_list`: every number below the highest on file with no record (65535 never), each linked
  // in at the head, so the lowest is the tail and is reused first; new numbers continue after the highest.
  const free: number[] = [];
  for (let n = 1; n < maxId; n++) if (!used.has(n) && n !== 0xffff) free.push(n);
  resetInstanceCounter(maxId + 1, free);
  for (const { template, room, home } of replaced) {
    const fresh = spawnMonster(template, room, rng, world.hasTemplateBeenKilled(template.id));
    // as world/generate.ts; the counts were loaded before the restore (bootRestore), so the kept copies count once
    // (SYS-platform-beta/replacement-spawn-drop-gate)
    gateCarriedDrops(world, gameData, fresh);
    if (home) fresh.homeRoom = home;
    world.addMonster(fresh);
  }
  return true;
}

/** The server_settings key the console's `world reset-monsters` sets; the next boot acts on it once. */
export const RESET_MONSTERS_KEY = "world.resetMonsters";

/**
 * The operator's monster reset (owner 2026-10-28), at boot before the restore: when asked for, the saved monsters' carried
 * limited items go back (their copies leave the counts) and the snapshot is dropped, so the boot runs as a first boot: empty,
 * then the boot fill (SYS-spawn/virgin-start-empty). The request is cleared. True = the reset ran.
 */
export function resetMonstersIfAsked(
  world: WorldState,
  gameData: GameData,
  store: ActiveMonsterStore & { settings: { serverSettings(): Record<string, string>; setServerSetting(key: string, value: string | null): void }; clearActiveMonsters(): void },
): boolean {
  if (store.settings.serverSettings()[RESET_MONSTERS_KEY] !== "1") return false;
  if (store.hasActiveMonsterSnapshot()) {
    for (const { monster } of store.loadActiveMonsters()) for (const d of monster.carriedDrops ?? []) releaseItem(world, gameData, d.templateId);
  }
  store.clearActiveMonsters();
  store.settings.setServerSetting(RESET_MONSTERS_KEY, null);
  return true;
}
