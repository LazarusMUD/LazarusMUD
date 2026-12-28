import type { GameData, MonsterTemplate } from "../types/templates.js";
import type { Currency, MonsterInstance } from "../types/world.js";
import type { WorldState } from "./state.js";
import { formatMonsterDeath } from "../data/messages.js";
import { releaseItem } from "./itemLimits.js";
import { defaultRng, type Rng } from "../util/rng.js";
import type { Player } from "../types/player.js";
import type { MonsterHitSpellOutcome } from "../combat/monsterHitSpell.js";
import { scaleCurrency } from "./operatorOptions.js";
import { disposeItemInRoom } from "./disposeItem.js";
import { dosDateTime } from "./shopRestock.js";
import { spawnTime } from "../util/spawnClock.js";

/**
 * The kill stamp `_CHECK_KILL_MONSTER` writes (4858: `killdate = today`, `killtime = now`), as the minutes the engine keeps.
 * A kill whose packed DOS time is 0 (local 00:00:00-00:00:01) leaves `killtime` 0: the unique cooldown (`killdate != 0 &&
 * killtime != 0`) then skips its jitter draw and the cooldown, while the drop gate (`killdate` only) still sees a kill. The
 * store's 0 is exactly that state ("killed, when unknown": `hasTemplateBeenKilled` true, `templateKillMinute` 0).
 * SYS-spawn/unique-cooldown-midnight-stamp.
 */
export function killStampMinute(epochMs: number): number {
  const at = spawnTime(epochMs);
  return dosDateTime(at).time === 0 ? 0 : Math.floor(at / 60_000);
}

/**
 * The ONE monster death path (F-084) — the engine's `_CHECK_KILL_MONSTER`.
 *
 * The DLL has a single death routine that every caller shares, and the only thing that
 * varies is the killer argument: `_ATTACK_USER_MONSTER` passes the attacking user, while
 * `_MEDIUM_UPDATE_MONSTER`, `_ATTACK_MONSTER_MONSTER` and `_PRELOAD_AND_GENERATE_BUFFERS`
 * all pass -1. The engine used to implement death INLINE in `combat/autocombat.ts`, so a
 * monster killed by any cause but a player's swing was never collected at all — it
 * sat at negative HP as a permanent room fixture.
 *
 * ORACLE (fixtures/death/noncombat-death.json, 2026-07-27; a DB-armed poisoned beggar
 * carrying coins and an item, dying with nobody in combat with it):
 *   - the monster is REMOVED;
 *   - its coins AND its carried items go to the room FLOOR, exactly as in a credited kill
 *     (22 gold / 23 silver / 5 copper + chainmail hauberk into an empty room);
 *   - the room SEES the template's DeathMsg (line 3, the beggar's), so a killerless
 *     death is not silent;
 *   - no tier-drop line appears (the DLL builds one per non-zero tier and
 *     then `CLRPRF()`s the whole message when there is no killer to send it to);
 *   - nobody gains experience (576 -> 576 across the death).
 * The credited-kill control in the same rig shows the difference is exactly the XP line:
 * swings -> DeathMsg -> the experience line (2) -> *Combat Off*.
 *
 * XP is deliberately NOT handled here. The DLL awards it in `_DISTRIBUTE_EXPERIENCE`, which
 * the caller invokes after `_CHECK_KILL_MONSTER` returns — with -1 for a killerless death.
 * Keeping that split means the medium-tier reaper cannot accidentally pay anyone.
 */
export interface MonsterDeathResult {
  /** The death spell's outcome (SYS-monster-spellcasting/create-death-spells), when the template has one that cast. */
  spellOutcome?: MonsterHitSpellOutcome;
  /** The room-visible death line (template DeathMsg line3), or null when the template has none. */
  deathText: string | null;
  /**
   * The currency this instance actually carried onto the floor — F-094.
   *
   * Returned rather than re-read by the caller because `killMonster` removes the monster:
   * after this call there is nothing left to ask. It is the INSTANCE's rolled amount
   * (F-056 rolls loot at spawn via `lngrnd(0,max)`), not the template maximum, and the
   * announcement must use it. Vanilla was captured announcing exactly what landed —
   * the silver line (17) with the floor going 23 -> 40 against a template
   * maximum of 40, and again at 26 on a second run.
   */
  droppedCurrency: Currency;
}

/** What a death spell needs: the draws and, for a driven gate, the text and the room's players made explicit. */
export interface MonsterDeathOptions {
  /** The RNG the death spell draws on; default the engine's `defaultRng`. */
  rng?: Rng;
  /** Collect the spell's text for the room (print order) instead of telling it. */
  collect?: string[];
  /** The players in the death room, for an area death spell (default the world's). */
  occupants?: Player[];
}

export function killMonster(
  world: WorldState,
  monster: MonsterInstance,
  template: MonsterTemplate,
  gameData: GameData,
  killMinute: number,
  opts: MonsterDeathOptions = {},
): MonsterDeathResult {
  const deathRoom = world.getRoom(monster.room);
  // `_CHECK_KILL_MONSTER`: first the home room's numMons / killedMinute and its control
  // room's areaCount (F-172), then the death room's monster list drops the monster and its regeneration clock restarts.
  world.generator?.onMonsterKilled(monster);
  if (deathRoom) {
    for (let i = 0; i < deathRoom.monsters.length; i++) {
      if (deathRoom.monsters[i] === monster.instanceId) {
        deathRoom.monsters[i] = null;
        deathRoom.monsterCount--;
        break;
      }
    }
  }
  // The operator's cash multiplier (ADR-0014, D-010) times any running event's (ADR-0025, D-029) scales the drop, not the
  // spawn roll, so the draws stay vanilla; 1 = vanilla.
  const dropped = scaleCurrency(monster.carriedCurrency, world.effectiveOptions().cashMultiplier);
  if (deathRoom) {
    // The coins go to the floor (the killer's lines are the caller's).
    const cur = dropped;
    deathRoom.groundCurrency.copper += cur.copper;
    deathRoom.groundCurrency.silver += cur.silver;
    deathRoom.groundCurrency.gold += cur.gold;
    deathRoom.groundCurrency.platinum += cur.platinum;
    deathRoom.groundCurrency.runic += cur.runic;
  }

  // SYS-monster-spellcasting/create-death-spells: the template's death spell, cast at level 1 by the dying
  // monster at no player, BEFORE the death message and while the template still counts the monster alive (`curalive--` and
  // the kill stamp come last), so a summon of its own kind meets the unique's limit.
  let spellOutcome: MonsterHitSpellOutcome | undefined;
  if (deathRoom && template.deathSpellNumber && world.generator) {
    spellOutcome = world.generator.castLifecycleSpell(monster, template, deathRoom, opts.rng ?? defaultRng, template.deathSpellNumber, opts.collect, opts.occupants);
  }

  if (deathRoom) {
    // F-056: loot was rolled AT SPAWN and is carried on the instance; death just transfers
    // it to the room. No rolls here — the DLL moves what `_GENERATE_MONSTER` already rolled.
    // `_CHECK_KILL_MONSTER`: each carried copy leaves the monster (`_REMOVE_LOGICAL_FROM_MONSTER`)
    // then `_DISPOSE_OF_ITEM_IN_ROOM` puts it down through the gated `_ADD_ITEM_TO_ROOM`: the death room's visible slots, else the
    // rooms its exits lead to, six deep; a copy no room takes is gone (SYS-inventory/limited-items).
    for (const drop of monster.carriedDrops) {
      releaseItem(world, gameData, drop.templateId);
      disposeItemInRoom(world, gameData, deathRoom, { templateId: drop.templateId, charges: drop.charges });
    }
  }

  // F-085/F-088: the DLL stamps DateKilled/TimeKilled on the TEMPLATE at every kill. It
  // re-enables the per-slot drop roll for a population-limited template and (re)starts the
  // unique respawn cooldown, which is why the stamp is a wall-clock MINUTE and not a tick.
  world.markTemplateKilled(template.id, killMinute);
  world.removeMonster(monster.instanceId);

  const msg = template.deathMsg > 0 ? gameData.messages.get(template.deathMsg) : undefined;
  return {
    ...(spellOutcome ? { spellOutcome } : {}),
    deathText: msg?.line3 ? formatMonsterDeath(msg, template.gender) : null,
    droppedCurrency: dropped,
  };
}

/**
 * Reap monsters that died with no killer — the `monster[0xc] < 0` test at the top of
 * `_MEDIUM_UPDATE_MONSTER`, which is why this runs on the MEDIUM (3s) tier alongside wander
 * and not on the SLOW tick that usually does the damage.
 *
 * **Strictly `< 0`, deliberately.** `_CHECK_KILL_MONSTER` itself refuses while HP `> 0`, so
 * it would happily kill at exactly 0 — but the medium-tier caller only hands it monsters
 * already *below* zero. A monster left at exactly 0 HP outside combat therefore lingers in
 * vanilla too, and reproducing that is the point. (no-finding: this is vanilla's behaviour,
 * not a gap — the boundary is `< 0` in the DLL and is deliberately mirrored.)
 */
export function reapDeadMonsters(
  world: WorldState,
  gameData: GameData,
  killMinute: number,
  announce: (monster: MonsterInstance, deathText: string) => void,
  rng?: Rng,
  dropPrf: () => void = () => {},
  /** `_DISTRIBUTE_EXPERIENCE(-1, exp, -1,...)` + `_KILL_AUTOCOMBAT_AGAINST_MONSTER`, after the kill (SYS-melee-combat/shield-kill-monster-live). */
  afterKill: (monster: MonsterInstance, template: MonsterTemplate) => void = () => {},
): number {
  let reaped = 0;
  for (const monster of world.monstersInCacheOrder()) { // the medium pass's slot walk
    if (monster.hp >= 0) continue;
    const template = gameData.monsters.get(monster.templateId);
    if (!template) continue;
    dropPrf(); // no killer: the coin lines and anything already in the PRF buffer are CLRPRF'd (F-312 G-2)
    const { deathText } = killMonster(world, monster, template, gameData, killMinute, { rng });
    if (deathText) announce(monster, deathText);
    afterKill(monster, template);
    reaped++;
  }
  return reaped;
}
