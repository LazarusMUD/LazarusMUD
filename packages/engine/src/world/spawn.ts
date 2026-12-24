import { MAX_MONSTER_SPELLS } from "../types/common.js";
import { boostedDropChance } from "./liveEvents.js";
import type { RoomCoords } from "../types/common.js";
import type { ItemInstance } from "../types/player.js";
import type { MonsterTemplate, SpawnMonster } from "../types/templates.js";
import type { Currency, MonsterInstance } from "../types/world.js";
import { defaultRng, type Rng } from "../util/rng.js";

let nextInstanceId = 1;
/**
 * The DLL's free list of active-monster numbers (`freehead`/`freetail`), oldest first: `check_kill_monster`
 *  and `remove_active_monster` (:4871) put a deleted monster's number at the head, and
 * `get_unique_active_monster_number` takes the TAIL (the oldest) before it issues a new one (SYS-spawn/active-number-reuse).
 */
let freeIds: number[] = [];

/** `start` = the next brand-new number; `free` = the numbers to reuse first, oldest first (`build_free_monster_list`). */
export function resetInstanceCounter(start: number = 1, free: number[] = []): void {
  nextInstanceId = start;
  freeIds = [...free];
}

/** `get_unique_active_monster_number`: the oldest freed number, else one above the highest issued. */
function issueInstanceId(): number {
  return freeIds.shift() ?? nextInstanceId++;
}

/** A deleted monster's number goes on the free list (the head; reused after every older one). */
export function releaseInstanceId(id: number): void {
  freeIds.push(id);
}

/**
 * Roll a monster's loot AT SPAWN, mirroring `_GENERATE_MONSTER` (F-056, oracle
 * byte-exact off the lngrnd/genrnd trace; fixtures/loot/cocoon-spawn.json).
 *
 * Currency: one draw per tier whose template max != 0, `lngrnd(0, max+1)` =
 * uniform `[0, max]` inclusive. DLL draw order is HIGH->LOW value
 * (runic, platinum, gold, silver, copper); zero tiers are skipped (no draw).
 *
 * Drops: one `genrnd(1,100)` (= `[1,99]`) per non-empty item slot; the item is
 * kept iff `roll <= ItemDropPer`. (Engine `genrnd(1,100)` == `rng.roll(1,99)`.)
 *
 * **F-085 — the drop roll is GATED.** The DLL only rolls when
 *   `template.GameLimit(0xa1) == 0  ||  template.DateKilled(0xae) != 0`
 * Otherwise — a population-LIMITED template that has NEVER been killed — every
 * non-empty slot is added with **no roll at all**, so a unique's first-ever spawn
 * carries its full inventory regardless of the per-slot chance. ORACLE A/B
 * (fixtures/loot/dropgate-ab.json, same DB-armed monster, 3 slots @ 1%):
 * DateKilled 0 → **zero** `genrnd(1,100)` draws and all 3 items carried;
 * DateKilled != 0 → **exactly 3** draws at retIP 0x0D6A, none kept. F-056's cocoon
 * (GameLimit 0) rolled all 5 slots, which is the same rule from the other side.
 */
function rollMonsterLoot(
  template: MonsterTemplate,
  rng: Rng,
  everKilled: boolean,
  dropBoost: number,
): { currency: Currency; drops: ItemInstance[] } {
  const c = template.currency;
  // Only draw when the tier max is non-zero, matching the DLL's skip-zero guard.
  const tier = (max: number): number => (max > 0 ? rng.roll(0, max) : 0);
  // Evaluated in source order = HIGH->LOW tier, matching the DLL draw sequence.
  const currency: Currency = {
    runic: tier(c.runic),
    platinum: tier(c.platinum),
    gold: tier(c.gold),
    silver: tier(c.silver),
    copper: tier(c.copper),
  };

  // DLL: `if (GameLimit == 0 || DateKilled != 0) { roll }` — when false the slot is
  // added unrolled. NB the roll is skipped ENTIRELY (no draw is consumed), which is
  // what the byte-exact A/B trace shows.
  const rollDrops = template.gameLimit === 0 || everKilled;
  const drops: ItemInstance[] = [];
  for (const d of template.drops) {
    if (d.itemId <= 0) continue;
    // genrnd(1,100) == rng.roll(1,99); keep iff roll <= dropPer.
    // D-031 / D-036 (live-events-more-effects, everyday-rates): the drop rate moves the bar, never the draw (x1 = vanilla).
    if (rollDrops && rng.roll(1, 99) > boostedDropChance(d.chance, dropBoost)) continue;
    drops.push({ templateId: d.itemId, charges: d.uses });
  }
  return { currency, drops };
}

export function spawnMonster(
  template: MonsterTemplate,
  room: RoomCoords,
  rng: Rng = defaultRng,
  /** DLL `template.DateKilled != 0` — see the F-085 gate in `rollMonsterLoot`. */
  everKilled = false,
  /**
   * F-102 pursuit `follow` (instance field_0x108). Defaults to the template
   * value (the boot-resident reading), but the POST-BOOT `_GENERATE_MONSTER`
   * path (respawn / summon) MUST pass 0 — that field is reconciled from the
   * template at boot only; live spawns leave it 0 and never pursue.
   */
  follow: number = template.follow,
  /** D-031 / D-036: the everyday drop rate times the events' boost (1 = vanilla; only the live generator passes one). */
  dropBoost = 1,
): MonsterInstance {
  const loot = rollMonsterLoot(template, rng, everKilled, dropBoost);
  return {
    instanceId: issueInstanceId(),
    templateId: template.id,
    name: template.name,
    hp: template.maxHp,
    maxHp: template.maxHp,
    energy: template.maxEnergy,
    maxEnergy: template.maxEnergy,
    room: { ...room },
    accuracy: template.accuracy[0] ?? 0,
    defense: template.defense,
    ac: template.ac, // F-037: to-hit AC
    minDamage: [...template.minDamage],
    maxDamage: [...template.maxDamage],
    activeSpells: new Array(MAX_MONSTER_SPELLS).fill(null),
    aggroTarget: null,
    exemptPlayer: null,
    stunCounter: 0,
    poisonDamage: 0,
    hpRegen: template.hpRegen,
    expMulti: template.expMulti, // +0x8
    experience: template.experience, // +0x10e
    lostTargetCounter: 0,
    staleTicks: 0,
    follow, // F-102: 0 for post-boot spawns (respawn/summon), template value at boot
    previousDirection: null,
    docile: false,
    ghostFlag: false,
    patrolDestination: null,
    trail: [], // F-111: push-on-move breadcrumb trail for TRACK
    dirty: false,
    carriedCurrency: loot.currency,
    carriedDrops: loot.drops,
    homeRoom: { ...room },
  };
}

export function spawnFromInstance(
  base: MonsterTemplate,
  spawn: SpawnMonster,
  room: RoomCoords,
  rng: Rng = defaultRng,
  /** DLL `template.DateKilled != 0` — see the F-085 gate in `rollMonsterLoot`. */
  everKilled = false,
): MonsterInstance {
  const hp = spawn.maxHp > 0 ? spawn.maxHp : base.maxHp;
  const maxEnergy = spawn.maxEnergy > 0 ? spawn.maxEnergy : base.maxEnergy;
  const loot = rollMonsterLoot(base, rng, everKilled, 1); // the boot-resident path: no event boost (D-031 boosts live spawns only)
  return {
    instanceId: issueInstanceId(),
    templateId: base.id,
    name: spawn.variantName || base.name,
    hp,
    maxHp: hp,
    energy: maxEnergy,
    maxEnergy,
    room: { ...room },
    accuracy: base.accuracy[0] ?? 0,
    defense: spawn.defense > 0 ? spawn.defense : base.defense,
    ac: spawn.ac > 0 ? spawn.ac : base.ac, // F-037: to-hit AC (spawn-overridden like DR)
    minDamage: [...base.minDamage],
    maxDamage: [...base.maxDamage],
    activeSpells: new Array(MAX_MONSTER_SPELLS).fill(null),
    aggroTarget: null,
    exemptPlayer: null,
    stunCounter: 0,
    poisonDamage: 0,
    hpRegen: spawn.hpRegen > 0 ? spawn.hpRegen : base.hpRegen,
    expMulti: base.expMulti,
    experience: base.experience,
    lostTargetCounter: 0,
    staleTicks: 0,
    // F-102: boot-population is the ONE path that reconciles follow from the
    // template (DLL `_PRELOAD_AND_GENERATE_BUFFERS` :29685). Boot-resident
    // monsters pursue; post-boot respawns (spawnMonster w/ follow=0) do not.
    follow: base.follow,
    previousDirection: null,
    docile: false,
    ghostFlag: false,
    patrolDestination: null,
    trail: [], // F-111: push-on-move breadcrumb trail for TRACK
    dirty: false,
    carriedCurrency: loot.currency,
    carriedDrops: loot.drops,
    homeRoom: { ...room, x: spawn.homeRoom || room.x },
  };
}
