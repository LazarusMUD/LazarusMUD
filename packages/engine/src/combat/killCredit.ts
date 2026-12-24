import type { RoomCoords } from "../types/common.js";
import { playCounts } from "../platform/playCounts.js";
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { roomKey } from "../types/templates.js";
import { NO_TARGET_RECORD, insideAutocombat, killAutocombat } from "../player/autocombat.js";
import type { WorldState } from "../world/state.js";
import { experienceAwardRefused } from "../player/leveling.js";
import { scaleExp } from "../world/operatorOptions.js";
import { addXpPair, xpPair } from "../player/xpPair.js";
import { accrueGangExperience } from "../world/gangs.js";

import { instanceKillExp, killExp, reapExp, type KillExpCopies } from "./killExp.js";
export { instanceKillExp, killExp };

/**
 * `kill_autocombat(usr, TRUE)`: every ring slot the player holds is freed, the targets cleared, and a carried pool above
 * maxenergy capped to it. Driven: ring-pve2.json *-kill-carry (the killer and the sharer both capped), SYS-melee-combat/ring-pve-two-players.
 */
export function endAutocombat(world: Pick<WorldState, "autocombatRing">, q: Player): void {
  killAutocombat(q); // the targets cleared, the pool capped (player/autocombat.ts)
  world.autocombatRing?.kill(q.id);
}

/**
 * `cleanup_when_user_leaves`'s autocombat half (death 4360, suicide, quit, hang-up
 * ): `kill_autocombat_against(p)` (: every player whose record names p and who still holds a slot has
 * `kill_autocombat(i, TRUE)`, silently: no *Combat Off*), then p's own `kill_autocombat(p, 1)`. Driven on a PvP kill: ring.json kill-*
 * (the killer's and the victim's pools capped, every slot freed), SYS-pvp/kill-aftermath.
 */
export function cleanupAutocombatWhenUserLeaves(world: Pick<WorldState, "autocombatRing" | "allPlayers">, p: Player): void {
  for (const o of world.allPlayers()) if (o !== p && o.autocombatPlayer === p.id && insideAutocombat(o)) endAutocombat(world, o);
  endAutocombat(world, p);
}

/** `kill_autocombat_against_monster`: whoever is still in autocombat on the monster has `kill_autocombat(i, TRUE)`; silent. */
export function killAutocombatAgainstMonster(world: Pick<WorldState, "autocombatRing" | "allPlayers">, monsterInstanceId: number): void {
  for (const q of world.allPlayers()) if (q.combatTarget === monsterInstanceId) endAutocombat(world, q);
}

export interface KillShare {
  player: Player;
  share: number;
  /** `_ADD_EXPERIENCE` refused the gain. */
  refused: boolean;
}

/**
 * `_DISTRIBUTE_EXPERIENCE(killer, exp, -1, monster,...)` (SYS-party/xp-split): the exp is split evenly (unsigned
 * divide, at least 1) between the killer and every player in autocombat on the same monster; each gets `_ADD_EXPERIENCE(usr,
 * share, 1)` and the others' combat ends (`_KILL_AUTOCOMBAT(usr, 1)`, which the caller announces). Not a party rule: a stranger
 * on the same target shares too. The third set (-1018): a player in autocombat with the no-target spell
 * record (`_CAST_NO_TARGET`'s engage: no monster, no user) who stands in the kill's room counts in the divisor and is paid,
 * but keeps fighting (`casters`: no *Combat Off*). Shared by the melee kill (combat/autocombat.ts) and the spell
 * kill (`_CAST_MONSTER_TARGET`, quests/host.ts). The killer's and the sharers' `_KILL_AUTOCOMBAT(usr, 1)` is done here (`endAutocombat`:
 * slots freed, carried pool capped); the *Combat Off* lines are the caller's. A monster's kill
 * (`_ATTACK_MONSTER_MONSTER`, killer -1) still counts the killer's share in the divisor and pays it to nobody.
 * The operator's exp multiplier (ADR-0014, D-010) scales the whole award before the split; 1 = vanilla.
 */
export function distributeKillExperience(
  world: WorldState,
  gameData: GameData,
  killer: Player,
  monsterInstanceId: number,
  exp: number,
  room?: RoomCoords,
): KillCredit & { killer: KillShare };
export function distributeKillExperience(
  world: WorldState,
  gameData: GameData,
  killer: Player | null,
  monsterInstanceId: number,
  exp: number,
  room: RoomCoords,
): KillCredit;
export function distributeKillExperience(
  world: WorldState,
  gameData: GameData,
  killer: Player | null,
  monsterInstanceId: number,
  vanillaExp: number,
  /** The `room`/`map` argument: the kill's room (the killer's, or the monster's when nobody made the kill). */
  room: RoomCoords | undefined = killer?.room,
): KillCredit {
  const exp = scaleExp(vanillaExp, world.effectiveOptions().expMultiplier);
  const players = world.playersInChannelOrder();
  const others = players.filter((q) => q !== killer && q.combatTarget === monsterInstanceId);
  const here = room ? roomKey(room) : null;
  const casterList = players.filter((q) => q !== killer && isNoTargetCaster(q) && roomKey(q.room) === here);
  const share = exp > 0 ? Math.max(1, Math.floor(exp / (others.length + casterList.length + 1))) : 0;
  const award = (q: Player): KillShare => {
    const cls = gameData.classes.get(q.classId);
    const race = gameData.races.get(q.raceId);
    const refused = share > 0 && cls !== undefined && race !== undefined &&
      experienceAwardRefused(xpPair(q), q.level, cls.expModifier + 100 + race.expModifier);
    if (!refused) {
      accrueGangExperience(world.gangs, q.gang ?? "", share); // the gang's share, ahead of the player's
      addXpPair(q, share); // add_experience's single carry normalises a split pair
    }
    q.dirty = true;
    return { player: q, share, refused };
  };
  const k = killer ? award(killer) : null;
  if (killer && share > 0) endAutocombat(world, killer); // `i == unum` has `_KILL_AUTOCOMBAT(unum, 1)` too
  const sharers = share > 0
    ? others.map((q) => {
        const s = award(q);
        endAutocombat(world, q); // _KILL_AUTOCOMBAT(usr, 1) + _DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)
        return s;
      })
    : [];
  const casters = share > 0 ? casterList.map(award) : [];
  // SYS-platform-beta/editor-telemetry-map (design §19.1): a monster's death, by room and record, when a person's character is
  // in on it (the killer, a fighter or a caster in the room).
  if (playCounts.enabled && room) {
    const person = (q: Player | null) => q !== null && !q.bot;
    const template = world.getMonster(monsterInstanceId)?.templateId;
    if (template !== undefined && (person(killer) || others.some(person) || casterList.some(person))) playCounts.kill(room, template);
  }
  return { killer: k, sharers, casters };
}

export interface KillCredit {
  killer: KillShare | null;
  /** The other fighters of the victim: paid, and their autocombat is over. */
  sharers: KillShare[];
  /** No-target casters in the kill's room: paid only. */
  casters: KillShare[];
}

/** In autocombat with the no-target spell record (`autocmbs[i].monster == NOMONSTER && .user == NOUSER`). */
function isNoTargetCaster(q: Player): boolean {
  return q.combatTarget === NO_TARGET_RECORD && q.combatRecord?.player == null;
}

/**
 * The reap's share (`medium_update_monster`): `distribute_experience(-1, exp, -1,...)` then
 * `kill_autocombat_against_monster`. The killer's half is paid to nobody; every player fighting the monster is
 * shared in and has the fight ended. Live: SYS-melee-combat/shield-kill-monster-live (22 exp, one fighter, 11).
 */
export function creditReapedMonster(
  world: WorldState,
  gameData: GameData,
  monster: { instanceId: number; room: RoomCoords } & KillExpCopies,
  template: { expMulti: number; experience: number },
): (KillShare & { keepsCombat?: boolean })[] {
  // the instance's exp alone, never x level (SYS-platform-beta/editor-live-melee-kill-exp-instance)
  const { sharers, casters } = distributeKillExperience(world, gameData, null, monster.instanceId, reapExp(monster, template), monster.room);
  for (const q of world.allPlayers()) {
    if (q.combatTarget === monster.instanceId) endAutocombat(world, q); // `kill_autocombat_against_monster`
    else if (q.autocombatMonster === monster.instanceId) {
      q.combatTarget = null;
      q.autocombatMonster = null;
    }
  }
  return [...sharers, ...casters.map((c) => ({ ...c, keepsCombat: true }))];
}

/**
 * The wander pass's reap hook: the reap shares the monster's experience with every player fighting it
 * (killer -1), then ends their fights. Shared by `index.ts` and the engine harness's live regime.
 */
export function reapShareHook(
  world: WorldState,
  gameData: GameData,
  emit: (event: { type: "xpShare"; playerId: number; xpAwarded: number; xpRefused: boolean; keepsCombat?: boolean }) => void,
): (monster: { instanceId: number; room: RoomCoords } & KillExpCopies, template: { expMulti: number; experience: number }) => void {
  return (monster, template) => {
    for (const q of creditReapedMonster(world, gameData, monster, template)) {
      emit({ type: "xpShare", playerId: q.player.id, xpAwarded: q.refused ? 0 : q.share, xpRefused: q.refused, keepsCombat: q.keepsCombat });
    }
  };
}
