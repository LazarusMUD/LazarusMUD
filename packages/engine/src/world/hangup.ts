/**
 * Lost connection during play: DLL `_LJNGAME_HUPROU`.
 * Manifest: SYS-quit-reroll-disconnect/hangup. It never runs `_COMMIT_SUICIDE` (that is `suicide`
 * only); its death check is `_CHECK_KILL_USER`.
 *
 * In-game order: pick the branch, relocate to the room's ExitRoom (+0x567, both
 * branches), set the hung-up flag player+0x6e2 |= 0x20 (punishable branch only), broadcast
 * game-wide, `_CHECK_KILL_USER`, then `_CLEANUP_WHEN_USER_LEAVES` + save.
 *
 * Oracle 2026-10-10 (`_hangup.probe.ts`, PUNHUP NONE read via control port): the broadcast reaches a
 * player in another room, is sent from safe and arena rooms too, and replaces the quit line
 * (no left-the-Realm line); room 163 Pledging Room comes back at room 69
 * (its ExitRoom); Earthen Tomb (attr 1) and Arena Practice Room (type 5) leave no flag.
 */
import type { Player } from "../types/player.js";
import type { Room } from "../types/world.js";
import type { GameData } from "../types/templates.js";
import type { Rng } from "../util/rng.js";
import type { SysopOptions } from "../data/sysopOptions.js";
import { dllInventorySlots, removeItemById } from "../commands/items.js";
import { hasVisibleSlot } from "./groundSlots.js";
import { addFloorItem } from "./roomContents.js";
import { admitItem, releaseItem } from "./itemLimits.js";
import type { WorldState } from "./state.js";
import { insideAutocombat } from "../player/autocombat.js";
import { dllLine } from "../originals/text.js";
import { s16, u16 } from "../util/int16.js";

/**
 * PUNHUP (: 1 HIGH, 2 MEDIUM, 3 LOW, 4 NONE). The shipped default and the oracle's
 * value are NONE: no HP loss, no item drops, no RNG draw. The punishing modes (an admin-console option,
 * data/sysopOptions.ts) are `punishHangup` below (SYS-quit-reroll-disconnect/punhup-penalty).
 */
export const PUNHUP_NONE = 4;
const PUN_HIGH = 1;
const PUN_MEDIUM = 2;
const PUN_LOW = 3;

/**
 * The three fight tests `ljngame_huprou` makes of the leaver, over the players in the game
 * `is_inside_autocombat` (a ring slot: the engine's live target record), `is_being_attacked` (: someone in the game whose
 * record names him AND who holds a slot) and PUNHUP LOW's `is_in_pvp_combat` (: either direction, the other side in the game).
 * A record with no ring slot fights nobody: the engine clears the record where the DLL frees the slot (`kill_autocombat`).
 * Driven: hangup/pvp.json (SYS-quit-reroll-disconnect/punhup-low-pvp, world/hangupPvp.drivenTrace.test.ts).
 */
export function hangupCombatState(p: Player, inGame: readonly Player[]): { inAutocombat: boolean; beingAttacked: boolean; inPvp: boolean } {
  const inAutocombat = insideAutocombat(p);
  const beingAttacked = inGame.some((o) => o.id !== p.id && o.autocombatPlayer === p.id && insideAutocombat(o));
  const attacking = inAutocombat && p.autocombatPlayer != null && inGame.some((o) => o.id === p.autocombatPlayer && o.id !== p.id);
  return { inAutocombat, beingAttacked, inPvp: attacking || beingAttacked };
}

/** What `punishHangup` reads: the options in force, the RNG, the world's item counts and the game data. */
export interface HangupPunishDeps {
  options: Pick<SysopOptions, "PUNHUP" | "MINHUPHP" | "MAXHUPHP" | "MAXHUPIT" | "DEATHHP">;
  rng: Rng;
  world: Pick<WorldState, "itemCounts">;
  gameData: GameData;
  /** `_IS_IN_PVP_COMBAT`: fighting another player in either direction. */
  inPvp: boolean;
}


/**
 * The punished branch of `ljngame_huprou` (driven 2026-10-30 as the real `_LJNGAME_HUPROU`: scripts/dll-driver/configs/hangup_punish.json
 * world/hangup.drivenTrace.test.ts): PUNHUP picks whether this hang-up is punished (1 always; 2 only in autocombat or under attack; 3 only in PvP combat).
 * HP above 0 loses MINHUPHP..MAXHUPHP percent of the maximum (the 16-bit products `maxhp * pct`, the smaller bound wins when the options are the wrong way
 * round, one `genrdn(0, hi - lo + 1)` draw); HP at 0 or below gets DEATHHP added instead (no draw). Then up to MAXHUPIT items drop into the room the player
 * stood in, from every SECOND carry slot (i += 2: the DLL's walk) and then every second key slot: a Loyal Item (ability 100, or, the DLL's read one word past
 * the 20 ability slots, an item whose `uses` is 100) stays; the removal takes the LOWEST carry slot holding the id (`remove_item_from_inventory`), and an item
 * the floor cannot take is gone (removed, no slot); a destroy-on-death item is removed and counts without landing. A key counts toward the maximum even when Loyal.
 * Runs BEFORE the relocation to the hang-up room. Returns whether the hang-up was punished.
 */
export function punishHangup(player: Player, room: Room | undefined, inAutocombat: boolean, beingAttacked: boolean, deps: HangupPunishDeps): boolean {
  const { PUNHUP, MINHUPHP, MAXHUPHP, MAXHUPIT, DEATHHP } = deps.options;
  const punished = PUNHUP === PUN_HIGH || (PUNHUP === PUN_MEDIUM && (inAutocombat || beingAttacked)) || (PUNHUP === PUN_LOW && deps.inPvp);
  if (!punished) return false;
  if (player.hp > 0) {
    let lo = Math.trunc(s16(u16(player.maxHp * MINHUPHP)) / 100);
    const hi = Math.trunc(s16(u16(player.maxHp * MAXHUPHP)) / 100);
    if (lo > hi) lo = hi;
    let dmg = deps.rng.roll(0, hi - lo) + lo; // genrdn(0, hi - lo + 1)
    if (dmg < 0) dmg = 0;
    player.hp = s16(player.hp - dmg);
  } else {
    player.hp = s16(player.hp + DEATHHP);
  }
  const loyal = (id: number): boolean | undefined => {
    const t = deps.gameData.items.get(id);
    if (!t) return undefined;
    return t.abilities.some((a) => a.id === 100) || t.uses === 100;
  };
  const drop = (id: number): boolean => {
    const t = deps.gameData.items.get(id)!;
    const removed = removeItemById(player, id, deps.gameData);
    const charges = removed?.charges ?? 0;
    releaseItem(deps.world as WorldState, deps.gameData, id);
    if (t.destroyOnDeath) return true;
    const item = { templateId: id, charges };
    if (room && hasVisibleSlot(room, item) && admitItem(deps.world as WorldState, deps.gameData, id)) {
      addFloorItem(room, item);
      return true;
    }
    return false;
  };
  let cnt = 0;
  for (let i = 0; cnt < MAXHUPIT && i < 100; i += 2) {
    const here = dllInventorySlots(player)[i];
    if (!here) continue;
    const l = loyal(here.templateId);
    if (l === undefined || l) continue;
    if (drop(here.templateId)) cnt++;
  }
  const ring = player.keyRing ?? [];
  for (let i = 0; cnt < MAXHUPIT && i < 50; i += 2) {
    const key = ring[i];
    if (!key) continue;
    const l = loyal(key.templateId);
    if (l === undefined) continue;
    if (!l) drop(key.templateId);
    cnt++;
  }
  return true;
}

/**
 * the arena-mode flag: with it set a type-5 room is a safe hangup (a death-free
 * zone). Boot value 1: initialised data `arenasafe=1`, and the oracle reads 1 (control port, 2026-10-10)
 * only SYSOP ARENA clears it. SYS-room-display/arena-flag-boot closed 2026-10-24.
 */
export const ARENA_FLAG = true;

/**
 * The live `arenasafe`: `world.arenaSafe` (the console option ARENASAFE), else the boot value. Every DLL
 * colliseum test reads the global at the time of the test (2593/4343/9134, 3862, 5529
 * 1717, 5328, 857...), so no engine path may read `ARENA_FLAG` directly.
 */
export function arenaSafeIn(world: { arenaSafe?: boolean } | undefined): boolean {
  return world?.arenaSafe ?? ARENA_FLAG;
}

export interface HangupResult {
  /** True when the punishable branch ran, i.e. the hung-up flag was set. */
  flagged: boolean;
  /** The ExitRoom the player was moved to, or null. */
  relocatedTo: number | null;
}

/**
 * Branch, relocation and flag of `_LJNGAME_HUPROU` for an in-game player. `inAutocombat` is
 * `_IS_INSIDE_AUTOCOMBAT` (the player's own autocombat entry); `beingAttacked` is
 * `_IS_BEING_ATTACKED` (another PLAYER in autocombat against them; monsters do not count).
 * Mutates `player.room` and `player.hungUp`. Under PUNHUP NONE nothing else changes.
 */
export function applyHangup(
  player: Player,
  room: Room | undefined,
  inAutocombat: boolean,
  beingAttacked: boolean,
  punish?: HangupPunishDeps,
  arenaSafe: boolean = ARENA_FLAG,
): HangupResult {
  // safe = (attr bit 1 and not fighting) or (type 5 and arena mode).
  const t = room?.template;
  const safe = !!t && (((t.attributes & 1) !== 0 && !inAutocombat && !beingAttacked) || (t.roomType === 5 && arenaSafe));
  // The punished branch (PUNHUP) runs in the room the player stood in, before the relocation.
  if (!safe && punish) punishHangup(player, room, inAutocombat, beingAttacked, punish);
  // -13591: the ExitRoom replaces the room number only (map unchanged).
  let relocatedTo: number | null = null;
  if (t && t.exitRoom !== 0) {
    player.room = { ...player.room, x: t.exitRoom };
    relocatedTo = t.exitRoom;
  }
  if (!safe) player.hungUp = true;
  return { flagged: !safe, relocatedTo };
}

/**
 * `_CHECK_KILL_USER`'s kill test as `ljngame_huprou` meets it after the broadcast: HP 0 or
 * below and at or below DEATHHP. Only a punished hang-up reaches it (DEATHHP added at HP <= 0, or the HP-percentage loss).
 * The colliseum leg (type 5 under arena mode) is not met at a hang-up: that room is safe, so HP stays above 0 there.
 * Driven: hangup_punish.json, where every case with HP <= DEATHHP after the call reads back one life fewer.
 */
export function hangupKills(player: Player, deathHp: number): boolean {
  return player.hp <= 0 && player.hp <= deathHp;
}

/** PRF (the broadcast, bright white like every `_TELL_GAME` line captured). */
export function hangupBroadcast(given: string): string {
  return dllLine("1120:6db3", given);
}
