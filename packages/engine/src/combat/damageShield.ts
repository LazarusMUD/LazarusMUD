import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import type { MonsterInstance } from "../types/world.js";
import { genrnd, type Rng } from "./resolve.js";
import { prf, ptr, int } from "../commands/castNoTarget.js";
import { dllLine } from "../originals/text.js";

const SHIELD_ABILITY = 72; // 0x48
const SHIELD_MESSAGE_ABILITY = 137; // 0x89

/** One shield source's hit on the swinger: the damage and its message record (0 = none: the line). */
export interface ShieldHit {
  damage: number;
  message: number;
}

/**
 * The monster's damage shield (`_ATTACK_USER_MONSTER`), run on every swing of 1+ damage before the kill
 * test: each of the 10 carried-item slots (+0xb4, `carriedDrops`), then each of the 5 active-spell slots (+0x13c), whose
 * ability 72 is v (an item's or spell's FIRST matching slot; a spell's 0 with the ability present reads the slot's power
 * +0x146) costs the swinger `GENRDN(1, max(1, v + 1))` HP. v = 0 draws nothing. The weapon and armour (+0xb0 / +0xac) are
 * not walked. Returns the hits in draw order; the caller applies them (the round ends once HP is below 0).
 * Driven: attack_user_monster.json shd-* (combat/enslaveDraws.drivenTrace.test.ts).
 */
export function damageShield(monster: MonsterInstance, gd: GameData, rng: Rng): ShieldHit[] {
  const hits: ShieldHit[] = [];
  const hit = (v: number, message: number): void => {
    if (v === 0) return;
    hits.push({ damage: genrnd(rng, 1, Math.max(1, v + 1)), message });
  };
  for (const drop of monster.carriedDrops ?? []) {
    const item = gd.items.get(drop.templateId);
    if (!item) continue;
    const first = (id: number) => item.abilities.find((a) => a.id === id)?.value ?? 0;
    hit(first(SHIELD_ABILITY), first(SHIELD_MESSAGE_ABILITY));
  }
  for (const slot of monster.activeSpells ?? []) {
    if (!slot || slot.spellId === 0) continue;
    const spell = gd.spells.get(slot.spellId);
    if (!spell) continue;
    const entry = spell.abilities.find((a) => a.id === SHIELD_ABILITY);
    const first = spell.abilities.find((a) => a.id === SHIELD_MESSAGE_ABILITY)?.value ?? 0;
    hit(entry ? (entry.value !== 0 ? entry.value : slot.power) : 0, first);
  }
  return hits;
}

/**
 * A shield hit's text: to the swinger the message's line 2 with the damage, else; to the
 * room the message's line 3 with (name, damage) and no room line for the fallback. Each is followed by (the line end).
 * A line 3 whose second conversion is `%s` (messages 1446 / 1145, the damage line 3) reads a far pointer whose offset is the
 * damage word: the driven DLL prints "" there ("Tester is shocked for  damage!"), which the room line reproduces; that a live
 * session's segment word also lands on a NUL is SYS-melee-combat/damage-shield-room-garbage.
 */
export function shieldText(gd: GameData, hit: ShieldHit, swinger: string): { user: string; room: string | null } {
  const m = hit.message ? gd.messages.get(hit.message) : undefined;
  if (!m) return { user: dllLine("1148:e94", hit.damage), room: null };
  const dmg = int(hit.damage)[0];
  return {
    user: prf(m.line2, int(hit.damage)) ?? "",
    room: prf(m.line3, [...ptr(0x1e, swinger), { w: dmg.w, s: "" }, { w: 0 }]),
  };
}

/**
 * The swung-at player's damage shields (`attack_monster_user`): on every monster swing of 1+ damage
 * after the HP comes off and before the hit line, each worn item (20 slots) and then each active spell (10 slots) whose
 * ability 72 is v (a spell's 0 with the ability present reads the slot's power) costs the monster `GENRDN(1, max(1, v + 1))`
 * HP, kept within its maximum and never a kill here. The message is ability 137 of the WORN ITEM in the same slot index, for
 * the spell loop too (vanilla's slip: a spell's own 137 is never read). Returns the hits in draw order.
 */
export function playerDamageShield(player: Player, gd: GameData, rng: Rng): ShieldHit[] {
  const hits: ShieldHit[] = [];
  const itemAbility = (slot: number, id: number): number => {
    const e = player.equipment[slot];
    const item = e ? gd.items.get(e.templateId) : undefined;
    return item?.abilities.find((a) => a.id === id)?.value ?? 0;
  };
  const hit = (v: number, slot: number): void => {
    if (v === 0) return;
    hits.push({ damage: genrnd(rng, 1, Math.max(1, v + 1)), message: itemAbility(slot, SHIELD_MESSAGE_ABILITY) });
  };
  for (let i = 0; i < player.equipment.length; i++) hit(itemAbility(i, SHIELD_ABILITY), i);
  for (let i = 0; i < player.activeSpells.length; i++) {
    const slot = player.activeSpells[i];
    if (!slot || slot.spellId === 0) continue;
    const entry = gd.spells.get(slot.spellId)?.abilities.find((a) => a.id === SHIELD_ABILITY);
    hit(entry ? (entry.value !== 0 ? entry.value : slot.power) : 0, i);
  }
  return hits;
}

/** A player shield hit's text: line 1 to the player and line 3 to the room, each with (monster name, damage); no message, no text. */
export function playerShieldText(gd: GameData, hit: ShieldHit, monsterName: string): { user: string; room: string } | null {
  const m = hit.message ? gd.messages.get(hit.message) : undefined;
  if (!m) return null;
  const args = [...ptr(0x8e, monsterName), ...int(hit.damage)];
  return { user: prf(m.line1, args) ?? "", room: prf(m.line3, args) ?? "" };
}
