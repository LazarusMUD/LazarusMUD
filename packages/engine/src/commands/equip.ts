import type { ItemInstance, Player } from "../types/player.js";
import type { GameData, ItemTemplate } from "../types/templates.js";
import { calculateSecondaryStats } from "../player/stats.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import { equipItemAbilities, findItemInInventory, FIND_UNWORN, FIND_WORN, RING_HIT, returnFromEquip, takeForEquip, unequipItemAbilities } from "./items.js";
import { dropResidue, C } from "./colors.js";
import { givenName } from "../player/names.js";
import { inventoryCommand } from "./inventory.js";
import { liveUserAbilities } from "../player/stats.js";
import { userCanUseSpell } from "../quests/script.js";
import { insideAutocombat, killAutocombat } from "../player/autocombat.js";
import { buildPlayerFighter } from "../combat/fighter.js";
import { heldDynamicMap, userAbilityMap } from "../player/stats.js";
import { AttackType } from "../types/common.js";
import { dllLine, type DllId } from "../originals/text.js";

/** Ability 51 (0x33, AntiMagic — the Witchunter class grant) and 28 (0x1c, the "magical" item/monster flag). */
export const ANTIMAGIC_ABILITY = 0x33;
export const MAGICAL_ABILITY = 0x1c;

export function recalcStats(player: Player, gameData: GameData): void {
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  if (race && cls) calculateSecondaryStats(player, race, cls, gameData);
}

/**
 * `_IS_INSIDE_AUTOCOMBAT` -> `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 1)` -> `_KILL_AUTOCOMBAT(usr, 1)` as the equip verbs run it (`_WEAR_ARMOUR`
 * `_READY_WEAPON` 72078 / 72129, `_REMOVE_ARMOUR` 6152): *Combat Off*, the prompt, then the room's
 * (mode 1). `lead` is the caller's unflushed PRF text, which the display's `_TELL_USER` sends ahead of *Combat Off*. Returns
 * whether it displayed (driven: remove-cmd.json M-ac-*, F-216).
 */
function breakAutocombatShown(ctx: CommandContext, lead = ""): boolean {
  const p = ctx.player;
  const inside = insideAutocombat(p);
  if (inside) {
    ctx.send(`${lead}${ROOM_YELLOW}${dllLine("1188:484")}`);
    ctx.sendPrompt?.();
    ctx.sendToRoom(`${ROOM_YELLOW}${dllLine("1188:492", givenName(p))}`, true);
  }
  killAutocombat(p);
  return inside;
}

// DLL _GET_LEGAL_LEVEL: maps evilPoints to alignment tier (0-7)
export function getLegalLevel(evilPoints: number): number {
  if (evilPoints < -200) return 7;
  if (evilPoints < -50) return 6;
  if (evilPoints < 30) return 0;
  if (evilPoints < 40) return 1;
  if (evilPoints < 80) return 2;
  if (evilPoints < 120) return 3;
  if (evilPoints < 210) return 4;
  return 5;
}

export function itemHasAbility(item: ItemTemplate, abilityId: number): boolean {
  return item.abilities.some((a) => a.id === abilityId);
}

export function getAbilityValue(item: ItemTemplate, abilityId: number): number {
  const a = item.abilities.find((ab) => ab.id === abilityId);
  return a ? a.value : 0;
}

/** `_USER_CAN_USE`'s class weapon-type table: item weaponType 0..3 -> the class weaponTypes (+0x44) that may use it. */
const WEAPON_CLASS_TYPES: readonly (readonly number[])[] = [[0, 4, 7, 8], [1, 5, 7, 8], [2, 4, 6, 8], [3, 5, 6, 8]];
/**
 * Class weaponType 9 (mage / mystic) uses only these items: / 006e / 0072, set to 100, 0x44 and 0 at init.
 * An item's `type9Usable` flag (items.json) overrides the id list (SYS-platform-beta/editor-world-anchors-build); absent = vanilla's.
 */
const TYPE9_ITEMS: readonly number[] = [100, 0x44];
export const type9Usable = (item: ItemTemplate): boolean => item.type9Usable ?? TYPE9_ITEMS.includes(item.id);

/**
 * `_USER_CAN_USE`'s class step (F-201): armour (type 0) up to the class's armourType (+0x46), no shield (wornOn 12) for
 * a class of weaponType 0 / 2 / 4; a weapon (type 1) by the table above; any other type passes. Failing it, an ability-59 slot naming
 * the class lets the item through (59 never refuses on its own).
 */
function classTypeAllows(player: Player, item: ItemTemplate, gameData: GameData): boolean {
  const cls = gameData.classes.get(player.classId);
  if (!cls) return false;
  let ok = true;
  if (item.type === 0) {
    ok = item.armourType <= cls.armourType && !([0, 2, 4].includes(cls.weaponType) && item.wornOn === 12);
  } else if (item.type === 1) {
    const allowed = WEAPON_CLASS_TYPES[item.weaponType];
    ok = !!allowed && (cls.weaponType === 9 ? type9Usable(item) : allowed.includes(cls.weaponType));
  }
  return ok || item.abilities.slice(0, 20).some((a) => a.id === 59 && a.value === player.classId);
}

/** What `_USER_CAN_USE` answers: `ok` is its return value; `tooPowerful` is, which `_USER_CAN_USE_SPELL` sets (the spell's level is above the user's)
 *  during the scroll tail and `_USER_CAN_USE` zeroes on entry: `_DISPLAY_SHOP_ITEMS` reads it to pick over. */
export interface UserCanUse {
  ok: boolean;
  tooPowerful: boolean;
}

// DLL _USER_CAN_USE: returns null if the player can use the item, or an error message string if not. Callers
// print their own refusal (wear/wield/use/light) or fall to speech (eat/drink); only the boolean is vanilla. Its first step, a type-11
// item's static class list, has no-finding: no shipped item is type 11.
export function checkUseRestrictions(player: Player, item: ItemTemplate, gameData: GameData): string | null {
  return userCanUse(player, item, gameData).ok ? null : "You can't use that.";
}

/** `_USER_CAN_USE` with its side channel; the caller that prints it is the shop list. */
export function userCanUse(player: Player, item: ItemTemplate, gameData: GameData): UserCanUse {
  const refuse: UserCanUse = { ok: false, tooPowerful: false };
  // Class list (+0x324, 10 words) and race list (+0x344, 10 dwords): a non-empty list must name the player's; a match (`bVar3`)
  // accepts the item once the alignment / ability-28 / level steps pass, skipping the class type step and the scroll tail.
  const classes = item.classRestrictions.filter((c) => c !== 0);
  const races = item.raceRestrictions.filter((r) => r !== 0);
  if (classes.length && !classes.includes(player.classId)) return refuse;
  if (races.length && !races.includes(player.raceId)) return refuse;
  const listed = classes.length > 0 || races.length > 0;

  // F-160 / `_USER_CAN_USE` : a user who HAS ability 51 (presence across the live
  // sources — Witchunter's value is 0) may not use any item carrying ability 28, whatever its value
  // (the scroll of magic missile's 28=0 blocks too). Live 2026-10-11 (fixtures/f160/witch-p1.json):
  // wear / wield / use / read / light refuse, eat / drink fall to speech, list tags.
  if (itemHasAbility(item, MAGICAL_ABILITY) && liveUserAbilities(player, gameData).has(ANTIMAGIC_ABILITY)) return refuse;

  // Ability 135 (min level) / 136 (max level), every slot.
  for (const a of item.abilities.slice(0, 20)) {
    if (a.id === 135 && player.level < a.value) return refuse;
    if (a.id === 136 && player.level > a.value) return refuse;
  }

  // `_USER_CAN_USE` alignment switch (v2.c ~9440-9475, the same table as `_USER_CAN_USE_SPELL`'s): legal 0-1 (neutral) refuses 98 and
  // 97, 2-5 (evil) 97 / 111 / 112, 6-7 (good, negative evil points) 98 / 110 / 112. Driven: consumeUse.drivenTrace.test.ts C-mace-*.
  const ll = getLegalLevel(player.evilPoints);
  const refused = ll <= 1 ? [0x62, 0x61] : ll <= 5 ? [0x61, 0x6f, 0x70] : [0x62, 0x6e, 0x70];
  if (refused.some((id) => itemHasAbility(item, id))) return refuse;

  if (listed) return { ok: true, tooPowerful: false };
  if (!classTypeAllows(player, item, gameData)) return refuse;

  // `_USER_CAN_USE` tail: a scroll (type 9) is usable only if `_USER_CAN_USE_SPELL` passes for its ability-42 spell
  // (each 42 slot in turn, the last decides; CLRPRF drops the level prefix). Driven: consumeUse.drivenTrace.test.ts (L-* refusals).
  if (item.type === 9) {
    let ok = true;
    let tooPowerful = false;
    for (const ab of item.abilities.slice(0, 20)) {
      if (ab.id !== 42) continue;
      const spell = gameData.spells.get(ab.value);
      const can = spell ? userCanUseSpell(gameData, player, spell) : "no";
      ok = can === true;
      if (can === "too-powerful") tooPowerful = true; // stays set across the later slots
    }
    if (!ok) return { ok: false, tooPowerful };
  }

  return { ok: true, tooPowerful: false };
}

/** The colour `_WEAR_ARMOUR` / `_READY_WEAPON` PRF before a room line ("%s wears / wields / removes %s"): /, `ESC[0;33m` (driven: equip-gate.json). */
const ROOM_YELLOW = "\x1b[0;33m";
const isCursed = (t: ItemTemplate): boolean => itemHasAbility(t, 82) || itemHasAbility(t, 83);
/** `_WEAR_ARMOUR` paired wornOn classes: two may be worn at once. */
const RING_PAIR = new Set([4, 13]);
const WRIST_PAIR = new Set([14, 17]);

/** `_WEAR_ARMOUR`'s conflict removal: `_UNEQUIP_APPLY_ITEM_ABILITIES`, the slot cleared, the item back in its own carry slot. */
function unequipArmour(ctx: CommandContext, eqIndex: number, t: ItemTemplate): void {
  const item = ctx.player.equipment[eqIndex]!;
  unequipItemAbilities(ctx.player, t);
  ctx.player.equipment[eqIndex] = null;
  returnFromEquip(ctx.player, item);
  ctx.sendToRoom(`${ROOM_YELLOW}${givenName(ctx.player)} removes ${t.name}!`, true);
  ctx.send(dllLine("1118:18a3", t.name));
}

/**
 * DLL `_CMD_EQUIP` — WEAR/WEA, WIELD/WIE, ARM/AR, READY/REA and EQUIP all dispatch
 * here. `_FIND_ITEM_IN_INVENTORY` with the unworn-only flag (8): a miss is line
 *  (the whole typed text); a weapon (type 1) goes to
 * `_READY_WEAPON`, anything else to `_WEAR_ARMOUR` — so `wear club` wields and `wield ring`
 * wears. No ambiguity list (`_TERMINATE_MULTIPLE_MATCHES(1)`): the first candidate is used.
 */
function equipExecute(ctx: CommandContext): void {
  const name = ctx.args.trim();
  const { match } = findItemInInventory(ctx.player, name, FIND_UNWORN, ctx.gameData);
  dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
  if (!match) {
    ctx.send(dllLine("11e8:22b9", name));
    return;
  }
  // `_CMD_EQUIP` on a found item: sneak (+0x6e2 &= ~4) and hide (+0x5ec) end, whatever WEAR / WIELD decides (driven: remove-cmd.json M-flags-*)
  ctx.player.sneaking = false;
  ctx.player.hidden = false;
  if (match.template.type === 1) readyWeapon(ctx, match.index, match.template);
  else wearArmour(ctx, match.index, match.template, match.item);
}

/**
 * What `_READY_WEAPON` will do with an item, decided before anything moves: the refusal line in gate order, or the arm
 * (with the current weapon's template when one is put down). Pure: the command and the Pack's numbers share it.
 */
export type WieldPlan = { refused: string } | { refused: null; current: ItemTemplate | undefined };

export function wieldPlan(p: Player, t: ItemTemplate, gameData: GameData): WieldPlan {
  const current = p.weapon ? gameData.items.get(p.weapon.templateId) : undefined;
  if (current && isCursed(current)) return { refused: dllLine("1118:1992", current.name) };
  if (checkUseRestrictions(p, t, gameData)) {
    return { refused: `${C.bRedNb}${dllLine("1210:474")}` }; // PRF'd after, the bold red: driven, class-gate/equip-gate.json)
  }
  if (t.weaponType === 1 || t.weaponType === 3) {
    for (const e of p.equipment) {
      const et = e ? gameData.items.get(e.templateId) : undefined;
      if (et && et.wornOn === 12) {
        return { refused: `${C.bRedNb}${dllLine("1210:492", et.name)}` }; // live: 1;31
      }
    }
  }
  return { refused: null, current };
}

/** DLL `_READY_WEAPON` with an item: the arm path. */
function readyWeapon(ctx: CommandContext, index: number, t: ItemTemplate): void {
  const p = ctx.player;
  const plan = wieldPlan(p, t, ctx.gameData);
  if (plan.refused !== null) {
    ctx.send(plan.refused);
    return;
  }
  const current = plan.current;
  breakAutocombatShown(ctx);
  if (p.weapon && current) {
    // The old weapon is put down silently for the wielder; the room hears it.
    ctx.sendToRoom(`${ROOM_YELLOW}${givenName(p)} removes ${current.name}.`, true);
    unequipItemAbilities(p, current); // ready_weapon
    returnFromEquip(p, p.weapon);
    p.weapon = null;
  }
  p.weapon = takeForEquip(p, index);
  equipItemAbilities(p, t); // ready_weapon, after the lines (it moves nothing they read)
  p.dirty = true;
  recalcStats(p, ctx.gameData);
  ctx.sendToRoom(`${ROOM_YELLOW}${givenName(p)} wields ${t.name}!`, true);
  // + when current STR is below the weapon's requirement (item+0x39f).
  ctx.send(dllLine("1210:4d9", t.name));
  // Its own line (live 2026-10-11, fixtures/f160/ctl-p1.json).
  if (p.stats.str < t.reqStr) ctx.send(dllLine("1210:4f2"));
  // a normal-attack fighter build whose quick-and-deadly arm fires (
  // ready_weapon, is_weapon_too_fast_for_user), and only when strong enough.
  if (isWeaponTooFastForUser(p, ctx.gameData) && p.stats.str >= t.reqStr) {
    ctx.send(dllLine("1210:51a"));
  }
}

/**
 * DLL `_IS_WEAPON_TOO_FAST_FOR_USER`: a throwaway normal-attack fighter for the wielded weapon; true
 * when its pre-clamp energy is under 200 at <= 66% encumbrance and not under-strength (FighterStruct.fastWeapon).
 */
export function isWeaponTooFastForUser(p: Player, gameData: GameData): boolean {
  const cls = gameData.classes.get(p.classId);
  const race = gameData.races.get(p.raceId);
  if (!cls) return false;
  const weapon = p.weapon ? (gameData.items.get(p.weapon.templateId) ?? null) : null;
  const abilities = race ? userAbilityMap(p, race, cls, gameData, true) : undefined;
  return buildPlayerFighter(p, weapon, cls.combatMultiplier, cls, abilities, {
    slotValues: heldDynamicMap(p, gameData),
    attackType: AttackType.Normal,
    items: gameData.items,
  }).fastWeapon === true;
}

/**
 * What `_WEAR_ARMOUR` will do with an item, decided before anything moves: the worn items that come off (equip-slot order
 * each with its own lines), then a refusal (`null` = the silent stop of a cursed paired item), or the wear into the first free slot.
 * Each removal touches only its own slot, so every later test reads what it read when the loop ran inline. Pure: the command and
 * the Pack's numbers share it.
 */
export interface WearPlan {
  remove: { eqIndex: number; template: ItemTemplate }[];
  end: { refused: string | null } | { wearAt: number };
}

export function wearPlan(p: Player, t: ItemTemplate, gameData: GameData): WearPlan {
  const remove: WearPlan["remove"] = [];
  const refuse = (line: string | null): WearPlan => ({ remove, end: { refused: line } });
  const free = p.equipment.indexOf(null);
  if (free === -1) return refuse(dllLine("1118:1822"));
  if (t.wornOn === 0) return refuse(`${C.bRed}${dllLine("1118:1964", t.name)}`); // live: 1;31;40
  if (checkUseRestrictions(p, t, gameData)) {
    return refuse(`${C.bRedNb}${dllLine("1118:184c")}`); // PRF'd after, the bold red: driven, class-gate/equip-gate.json)
  }
  // Conflicting worn items, in equip-slot order: same wornOn, a wornOn-1 item, or the same
  // paired class. Unpaired: cursed refuses, else it comes off. Paired: a cursed one ends the
  // command silently; the second of a full pair (or a copy of the new item) comes off.
  let rings = 0;
  let wrists = 0;
  for (let i = 0; i < p.equipment.length; i++) {
    const e = p.equipment[i];
    const et = e ? gameData.items.get(e.templateId) : undefined;
    if (!e || !et) continue;
    const conflicts = et.wornOn === t.wornOn || et.wornOn === 1 ||
      (RING_PAIR.has(t.wornOn) && RING_PAIR.has(et.wornOn)) || (WRIST_PAIR.has(t.wornOn) && WRIST_PAIR.has(et.wornOn));
    if (!conflicts) continue;
    if (!RING_PAIR.has(et.wornOn) && !WRIST_PAIR.has(et.wornOn)) {
      if (isCursed(et)) return refuse(dllLine("1118:18b9", et.name));
      remove.push({ eqIndex: i, template: et });
      continue;
    }
    rings++;
    wrists++;
    if (isCursed(et)) return refuse(null);
    const pairFull = (rings >= 2 && RING_PAIR.has(et.wornOn)) || (wrists >= 2 && WRIST_PAIR.has(et.wornOn));
    if (!pairFull && e.templateId !== t.id) continue;
    remove.push({ eqIndex: i, template: et });
    if (pairFull) rings--;
  }
  if (t.wornOn === 12 && p.weapon) {
    const wt = gameData.items.get(p.weapon.templateId);
    if (wt && (wt.weaponType === 1 || wt.weaponType === 3)) {
      return refuse(`${C.bRedNb}${dllLine("1118:18f0")}`); // live: 1;31
    }
  }
  return { remove, end: { wearAt: free } };
}

/** DLL `_WEAR_ARMOUR` with an item: the plan's removals (lines and all), then its refusal or the wear. */
function wearArmour(ctx: CommandContext, index: number, t: ItemTemplate, item: ItemInstance): void {
  const p = ctx.player;
  const plan = wearPlan(p, t, ctx.gameData);
  for (const r of plan.remove) unequipArmour(ctx, r.eqIndex, r.template);
  if ("refused" in plan.end) {
    if (plan.end.refused !== null) ctx.send(plan.end.refused);
    return;
  }
  const free = plan.end.wearAt;
  breakAutocombatShown(ctx);
  // `wear_armour` stores only the item number (wear_armour), so a wearable key stays on the ring and is worn as well: it
  // takes no carry slot and no weight, and coming off clears the worn slot only (live: fixtures/key-ring-wear.json).
  p.equipment[free] = index === RING_HIT ? { ...item, slot: RING_HIT } : takeForEquip(p, index);
  equipItemAbilities(p, t); // wear_armour
  p.dirty = true;
  recalcStats(p, ctx.gameData);
  ctx.sendToRoom(`${ROOM_YELLOW}${givenName(p)} wears ${t.name}!`, true);
  ctx.send(dllLine("1118:194b", t.name));
}

/**
 * The equip verb's own arm / wear path (after `_CMD_EQUIP`'s lookup) run on a throwaway copy of a player, every line discarded:
 * the Pack's numbers (player/packNumbers.ts). The copy must be the caller's own; nothing here reaches the world.
 */
export function equipQuietly(copy: Player, gameData: GameData, index: number, t: ItemTemplate, item: ItemInstance): void {
  const quiet = { player: copy, gameData, args: "", send() {}, sendToRoom() {}, sendToPlayer() {} } as unknown as CommandContext;
  if (t.type === 1) readyWeapon(quiet, index, t);
  else wearArmour(quiet, index, t, item);
}

/**
 * The per-verb no-arg prompts live in the command DISPATCHER (`_MAJORMUD_PARSE` cases 0x2d/0x2e/0x62/0x63:
 * `_MARGC == 1` → bright-red prompt), not in `_CMD_EQUIP` — the five verbs are distinct handlers
 * only so each can name itself. The EQUIP/EQ spelling (0x5b) has no such prompt: `_CMD_EQUIP`
 * with `_MARGC == 1` shows the inventory (`_DISPLAY_INVENTORY_ITEMS`).
 */
function equipVerb(name: string, promptId: DllId): CommandHandler {
  return {
    name,
    priority: 10,
    execute(ctx) {
      if (ctx.args.trim().length === 0) {
        ctx.send(`${C.bRed}${dllLine(promptId)}`);
        return;
      }
      equipExecute(ctx);
    },
  };
}

/** EQUIP/EQ (0x5b): no arg → `_DISPLAY_INVENTORY_ITEMS` (the inventory display); else the shared equip path. */
export const equipCommand: CommandHandler = {
  name: "equip",
  priority: 10,
  execute(ctx) {
    if (ctx.args.trim().length === 0) inventoryCommand.execute(ctx);
    else equipExecute(ctx);
  },
};

export const wieldCommand = equipVerb("wield", "1128:168");
export const armCommand = equipVerb("arm", "1128:14d");
export const wearCommand = equipVerb("wear", "1128:185");
export const readyCommand = equipVerb("ready", "1128:19f");

/**
 * DLL `_REMOVE_ARMOUR`: worn-only lookup (flag 0x40); a miss is the bright-red
 * (whole typed text). Cursed
 * the weapon goes through `_READY_WEAPON(0)`; armour comes off from every equip slot holding
 * that id. A light source (type 6) is extinguished instead — or, when the match
 * is not the lit slot,.
 */
export const removeCommand: CommandHandler = {
  name: "remove",
  priority: 10,
  execute(ctx) {
    const name = ctx.args.trim();
    if (name.length === 0) {
      ctx.send(`${C.bRed}${dllLine("1128:1bc")}`); // (dispatcher prompt, bright red)
      return;
    }
    // `_HANDLE_COMMANDS` case 0x45 before `_REMOVE_ARMOUR`, hit or miss: sneak and rest (+0x6e2 &= ~0x404) and hide (+0x5ec) end.
    // Its +0x7ae 0x100 clear has no engine field (no-finding: nothing in the engine reads or writes that bit, as for CAST).
    ctx.player.sneaking = false;
    ctx.player.resting = false;
    ctx.player.hidden = false;
    const { match } = findItemInInventory(ctx.player, name, FIND_WORN, ctx.gameData);
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    if (!match) {
      ctx.send(`${C.bRed}${dllLine("1118:19ec", name)}`);
      return;
    }
    if (isCursed(match.template)) {
      ctx.send(dllLine("1118:1992", match.template.name));
      return;
    }
    const p = ctx.player;
    if (match.template.type === 6) {
      if (p.activeLightSlot !== match.index) {
        ctx.send(`${C.bRed}${dllLine("1118:19d3", name)}`);
        return;
      }
      p.activeLightSlot = null;
      p.equippedLightValue -= getAbilityValue(match.template, 54);
      p.dirty = true;
      ctx.sendToRoom(`${ROOM_YELLOW}${givenName(p)} removes ${match.template.name}!`, true); // + 1893 (driven: remove-cmd.json M-light-lit-*)
      ctx.send(dllLine("1118:19a9", match.template.name));
      recalcStats(p, ctx.gameData);
      return;
    }
    if (p.weapon && p.weapon.templateId === match.template.id) {
      unreadyWeapon(ctx);
      return;
    }
    removeArmourLoop(ctx, match.template);
  },
};

/**
 * `_REMOVE_ARMOUR`'s slot loop: every worn slot holding the id comes off. Each pass PRFs the room line and
 * `_TELL_ROOM`s it, then PRFs with no flush, so a second slot (two of the same ring) sends the first
 * pass's line to the ROOM ahead of its own room line, and the user is told once, at the end (driven: remove-cmd.json M-ring-twice-*).
 */
function removeArmourLoop(ctx: CommandContext, t: ItemTemplate): void {
  const p = ctx.player;
  let pending = "";
  for (let i = 0; i < p.equipment.length; i++) {
    const item = p.equipment[i];
    if (item?.templateId !== t.id) continue;
    unequipItemAbilities(p, t); // remove_armour, per slot
    p.equipment[i] = null;
    returnFromEquip(p, item);
    ctx.sendToRoom(`${pending}${ROOM_YELLOW}${givenName(p)} removes ${t.name}!`, true); // + 1893
    pending = `${dllLine("1118:18a3", t.name)}\r\n`;
    if (breakAutocombatShown(ctx, pending)) pending = ""; // the display flushes it ahead of *Combat Off*; a second slot is outside autocombat
  }
  if (pending) ctx.send(pending.slice(0, -2));
  p.dirty = true;
  recalcStats(p, ctx.gameData);
}

/**
 * `_REMOVE_ARMOUR(user, name, 1)` as Remove Curse calls it (`_CAST_NO_TARGET`): the forced form, a
 * curse does not hold the item (driven: cast.json remove-curse-*). Armour comes off every equip slot holding the id.
 */
export function forceRemoveArmour(ctx: CommandContext, templateId: number): void {
  const t = ctx.gameData.items.get(templateId);
  if (!t) return;
  removeArmourLoop(ctx, t);
}

/** DLL `_READY_WEAPON(user,0,0,0,0)`: put the weapon down. */
function unreadyWeapon(ctx: CommandContext): void {
  const p = ctx.player;
  if (!p.weapon) return;
  const wt = ctx.gameData.items.get(p.weapon.templateId);
  if (wt && isCursed(wt)) {
    ctx.send(dllLine("1118:1992", wt.name));
    return;
  }
  if (wt) unequipItemAbilities(p, wt); // ready_weapon
  returnFromEquip(p, p.weapon);
  p.weapon = null;
  p.dirty = true;
  recalcStats(p, ctx.gameData);
  ctx.send(`${C.yellowNb}${dllLine("1210:419")}`); // (oracle action-equip-verbs: 33)
  if (wt) ctx.sendToRoom(`${ROOM_YELLOW}${givenName(p)} removes ${wt.name}.`, true); // (driven: remove-cmd.json M-wpn-*)
  breakAutocombatShown(ctx); // after both lines
}

// DLL code 0x2f: weapon-only remove (UNREADY)
export const unreadyCommand: CommandHandler = {
  name: "unready",
  priority: 10,
  execute(ctx) {
    // `_HANDLE_COMMANDS` case 0x2f jumps straight to `_READY_WEAPON(user,0,0,0,0)` and never
    // reads the arguments. Oracle 2026-09-26 (F-134, _cmdsurface.probe.ts unready): `unready
    // xyzzy` / `unready sword` (wielding a club) still unready, and with no weapon readied
    // the answer is the bare prompt — no refusal line.
    // case CMD_UNREADY (DISARM falls through): sneak and hidden end first (driven V-047 / V-068).
    ctx.player.sneaking = false;
    ctx.player.hidden = false;
    unreadyWeapon(ctx);
  },
};
