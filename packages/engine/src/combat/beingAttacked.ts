import { dllInventorySlots } from "../commands/items.js";
import { insideAutocombat, killAutocombat, matchCombatTarget } from "../player/autocombat.js";
import { AttackType, KEY_RING_SLOTS, MAX_INVENTORY_SLOTS, MAX_SPELLBOOK_SLOTS } from "../types/common.js";
import type { Player } from "../types/player.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import { roomKey } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import { getMonsterAbilityValue, monsterHasAbility } from "./fighter.js";
import { xpPair } from "../player/xpPair.js";
import { s16, u16 } from "../util/int16.js";

/**
 * SYS-monster-ai/being-attacked-gates: the in-combat refusal gates of CLOSE, LOCK, HIDE and SNEAK. None
 * of them reads a monster's lock (+0x1a). `_CMD_CLOSE`, `_CMD_LOCK` (56001) and `_CMD_HIDE` (67328) refuse
 * on the same four legs, in this order: the player's own autocombat, another user's autocombat on the player, the
 * counter +0x6de above 0, then `_MONSTER_COULD_ATTACK`. `_CAN_SNEAK` (70343) drops the own-autocombat leg and narrows
 * the user leg (`canSneak`). Each verb prints one refusal for every leg.
 */

/** NoAttackIfItemNum (0xb9): the monster attacks nobody who carries or wears this item. */
const ABILITY_NO_ATTACK_IF_ITEM = 185;

/**
 * `_IS_COMBATTING_USER` over the online users in user-number order: users whose autocombat entry targets
 * `player` (entry +0 = the target user, 0xffff for a monster; `_ENGAGE_AUTOCOMBAT` 48459).
 */
function attackersOf(player: Player, world: WorldState): Player[] {
  const out: { ch: number; p: Player }[] = [];
  for (const p of world.allPlayers()) {
    const ch = world.channelOf(p.id);
    if (ch === undefined || p.autocombatPlayer !== player.id || !insideAutocombat(p)) continue;
    out.push({ ch, p });
  }
  return out.sort((a, b) => a.ch - b.ch).map((e) => e.p);
}

/** `_IS_BEING_ATTACKED`: another online user's autocombat targets this player. */
export function isBeingAttacked(player: Player, world: WorldState): boolean {
  return attackersOf(player, world).length > 0;
}

/** The counter +0x6de/0x6e0 as a signed long above 0: a monster attack was chosen against the player this MEDIUM period. */
export function attackedThisPeriod(player: Player): boolean {
  return (player.idleAggroCount ?? 0) > 0;
}

/**
 * `_MONSTER_COULD_ATTACK`. False for a player who is sneaking (+0x6e2&4) and has moved since the
 * last character tick (+0x6e2&0x40). Otherwise it walks the room's 15 monster slots in order and returns true for the
 * first monster with +0x114 == 0 that lacks ability 185. A monster with 185 returns true when its item is the player's
 * tracked item (+0x7c6, decrementing +0x7ca), and otherwise ENDS the walk with false: the item scan reuses the slot
 * index, so it leaves the loop at 100 whether or not the player carries the item (the intent is
 * unclear, so vanilla is reproduced). The companion leg: a monster with +0x120 bit 0 (Enslave, `flags120`) whose lock
 * (+0x1a) is this player is skipped (the `SAMEAS` against the player's name); an enslaved monster locked on
 * somebody else still counts.
 */
export function monsterCouldAttack(player: Player, world: WorldState, gameData: GameData): boolean {
  if (player.sneaking && player.movedSinceTick) return false;
  const room = world.getRoom(player.room);
  if (!room) return false;
  const data = { items: gameData.items, spells: gameData.spells };
  for (const id of room.monsters) {
    if (id === null) continue;
    const m = world.getMonster(id);
    // The hp test is the engine's (no-finding: the DLL empties the slot at the kill; the engine's instance lingers
    // until its death step).
    if (!m || m.hp <= 0 || roomKey(m.room) !== roomKey(player.room)) continue;
    const template = gameData.monsters.get(m.templateId);
    if (!template || (m.lostTargetCounter ?? 0) !== 0) continue;
    if (((m.flags120 ?? 0) & 1) !== 0 && m.aggroTarget === player.id) continue; // the owner's companion
    if (!monsterHasAbility(ABILITY_NO_ATTACK_IF_ITEM, m, template, data)) return true;
    const item = getMonsterAbilityValue(ABILITY_NO_ATTACK_IF_ITEM, m, template, data);
    if ((player.noAttackItem ?? 0) === item) {
      player.noAttackItemCount = u16((player.noAttackItemCount ?? 0) - 1);
      return true;
    }
    return false;
  }
  return false;
}

/**
 * The 100 longs `_ATTACK_MONSTER_USER`'s item scan reads as `keys[i]` (player +0x32f): the 50-slot ring, then 50 more past
 * its end ("(sic)"). Those are the record bytes +0x3f7..+0x4be: the ring's uses (+0x3f7, 50 words), the
 * text-block flags 33..64 (+0x45b, never set: the script `flag` op is a no-op, quests/script.ts) and the word after it,
 * the HP / mana bonus words (+0x463/+0x467, never written, F-103), experience billions and remainder (+0x46b/+0x46f),
 * the spellbook slot count byte (+0x473, always 100) and spellbook words 0..37 (+0x474).
 */
function keyScanLongs(player: Player): number[] {
  const ring = player.keyRing ?? [];
  const out: number[] = [];
  for (let i = 0; i < KEY_RING_SLOTS; i++) out.push(ring[i]?.templateId ?? 0);
  const tail = Buffer.alloc(200 + 4);
  for (let i = 0; i < KEY_RING_SLOTS; i++) tail.writeInt16LE(s16(ring[i]?.charges ?? 0), i * 2);
  // +0x45b..+0x46a: four zero longs
  const exp = xpPair(player);
  tail.writeUInt32LE(exp.billions >>> 0, 0x46b - 0x3f7);
  tail.writeUInt32LE(exp.remainder >>> 0, 0x46f - 0x3f7);
  tail.writeUInt8(MAX_SPELLBOOK_SLOTS, 0x473 - 0x3f7);
  for (let i = 0; 0x474 + i * 2 < 0x3f7 + 200; i++) tail.writeInt16LE(s16(player.spellbook[i] ?? 0), 0x474 - 0x3f7 + i * 2);
  for (let i = 0; i < KEY_RING_SLOTS; i++) out.push(tail.readInt32LE(i * 4));
  return out;
}

/**
 * `_ATTACK_MONSTER_USER`'s ABL_NOATTACKITEM block, after the protected-room and
 * known-monster gates and before the downed one. True = the monster holds back (the caller returns 0, no draw).
 *
 * A monster with ability 185 leaves alone a player who carries its item (any of the 100 carry slots, or `keys[0..99]`,
 * which runs 50 longs past the ring: `keyScanLongs`); the player's autocombat stops, and so does everyone's aimed at
 * that monster, silently (`kill_autocombat(usr, 1)` + `kill_autocombat_against_monster`). A player whose autocombat target
 * answers to the monster's template name (`match_combat_target`) suspends the truce: +0x7c6 takes the item and +0x7ca
 * counts 100 calls down (once in that leg and once more below while it holds), after which it lapses. The count is
 * unsigned (`lastmoncnt`, +0x7ca), so the lapse test `<= 0` is `== 0`: driven, a count of -3 runs on to -4 (attack-truce.json).
 */
export function noAttackItemHolds(
  player: Player,
  monster: MonsterInstance,
  template: MonsterTemplate,
  world: WorldState,
  gameData: GameData,
): boolean {
  const data = { items: gameData.items, spells: gameData.spells };
  if (!monsterHasAbility(ABILITY_NO_ATTACK_IF_ITEM, monster, template, data)) return false;
  const item = getMonsterAbilityValue(ABILITY_NO_ATTACK_IF_ITEM, monster, template, data);
  const countDown = () => void (player.noAttackItemCount = u16((player.noAttackItemCount ?? 0) - 1));
  // `match_combat_target(...) != 0`: a player target on channel 0 returns 0, i.e. no match
  const hit = insideAutocombat(player) ? matchCombatTarget(player, template.name, world) : null;
  if (hit && !("player" in hit && world.channelOf(hit.player.id) === 0)) {
    if (item !== (player.noAttackItem ?? 0)) {
      player.noAttackItemCount = 100;
      player.noAttackItem = item;
    } else countDown();
  }
  if (item !== (player.noAttackItem ?? 0)) {
    const slots = dllInventorySlots(player);
    let carried = keyScanLongs(player).includes(item);
    for (let i = 0; i < MAX_INVENTORY_SLOTS; i++) if ((slots[i]?.templateId ?? 0) === item) carried = true; // an empty slot reads 0
    if (!carried) return false;
    killAutocombat(player);
    for (const q of world.allPlayers()) if (q.combatTarget === monster.instanceId && insideAutocombat(q)) killAutocombat(q);
    return true;
  }
  if ((player.noAttackItemCount ?? 0) === 0) { // `<= 0` on an unsigned count
    player.noAttackItem = 0;
    player.noAttackItemCount = 0;
  } else countDown();
  return false;
}

/** CLOSE / LOCK / HIDE: refuse with the in-combat line (the four legs above). */
export function attackingOrAttacked(player: Player, world: WorldState, gameData: GameData): boolean {
  return (
    insideAutocombat(player) ||
    isBeingAttacked(player, world) ||
    attackedThisPeriod(player) ||
    monsterCouldAttack(player, world, gameData)
  );
}

/**
 * `_CAN_SNEAK`: no own-autocombat leg; a user attacking the player blocks only when the first
 * one (`_ATTACKER_TYPE`) is not backstabbing (mode 4) and one of them (`_ATTACKER_IS_IN_SAME_ROOM`) shares the room.
 */
export function canSneak(player: Player, world: WorldState, gameData: GameData): boolean {
  const attackers = attackersOf(player, world);
  if (
    attackers.length > 0 &&
    attackers[0].attackType !== AttackType.Backstab &&
    attackers.some((a) => roomKey(a.room) === roomKey(player.room))
  ) {
    return false;
  }
  if (attackedThisPeriod(player)) return false;
  return !monsterCouldAttack(player, world, gameData);
}
