import type { ItemTemplate } from "../types/templates.js";
import type { GameData } from "../types/templates.js";
import type { ItemInstance, Player } from "../types/player.js";
import { C, LINE_CLEAR } from "./colors.js";
import { KEY_RING_SLOTS } from "../types/common.js";
import { dll, dllLine } from "../originals/text.js";
import { ABL_GANGDEED, ABL_GENLIGHT } from "@lazarus/game-model";
import { s16Biased, u16 } from "../util/int16.js";

/** An item record's type for a light source (ITEM_LIGHT). */
const ITEM_LIGHT = 6;

/**
 * DLL `_LJNSAME`: true when `typed` is a
 * case-insensitive prefix (MBBS `SAMETO`) of the name starting at ANY word — the name
 * is walked with SKPWRD/SKPWHT. So "ring" and "mal" both match item 437, and
 * matches. Live-confirmed 2026-10-02
 * (fixtures/invrefuse-*.json: `drop ring`, `get co`, `drop 1 line `).
 */
export function ljnsame(typed: string, name: string): boolean {
  const t = typed.toLowerCase();
  const n = name.toLowerCase();
  if (t.length === 0 || n.length === 0) return false;
  let i = 0;
  for (;;) {
    if (n.startsWith(t, i)) return true;
    while (i < n.length && n[i] !== " ") i++; // SKPWRD
    while (i < n.length && n[i] === " ") i++; // SKPWHT
    if (i >= n.length) return false;
  }
}

/**
 * `_FIND_ITEM_IN_INVENTORY` per-verb flag (arg 8 — read from the
 * disassembly; the decompile drops args 5-8). A slot the flag filters out is skipped silently.
 */
export const FIND_ANY = 0x4;
/** wear / wield: only items whose id is not worn, wielded, or the lit light. */
export const FIND_UNWORN = 0x8;
/** remove: only worn / wielded / lit items. */
export const FIND_WORN = 0x40;
/** eat: item type 4. */
export const FIND_FOOD = 0x104;
/** drink: item type 5. */
export const FIND_DRINK = 0x204;
/** light: item type 6. */
export const FIND_LIGHT = 0x404;

export interface InventoryMatch {
  /** DLL carry slot (equipped items keep theirs: ItemInstance.slot); RING_HIT (0xff) for a key-ring hit. */
  index: number;
  /** The key-ring slot of a ring hit (`_FIND_ITEM_IN_INVENTORY`'s second scan). */
  ring?: number;
  item: ItemInstance;
  template: ItemTemplate;
}

export interface FindResult {
  match: InventoryMatch | null;
  /** `_ADD_MULTIPLE_OPTION` names in scan order — the "-- %s" lines of the ambiguity list. */
  options: string[];
  /** Several distinct candidates and no exact name: the any-item verbs print the list instead. */
  ambiguous: boolean;
  /** The candidates counted (the match count `_FIND_ITEM_IN_INVENTORY` adds to its caller's shared counter) and whether an exact name ended the scan. */
  count: number;
  exact: boolean;
  /** The typed words after the matched prefix (the words PARSIN leaves for `_CMD_USE`'s direction); "" if none. */
  rest: string;
}

/** Equipped items whose id the DLL treats as worn: the equip slots name an id, so every copy is "worn". */
export function isWornId(player: Player, templateId: number): boolean {
  if (player.weapon?.templateId === templateId) return true;
  return player.equipment.some((e) => e?.templateId === templateId);
}

/** DLL `user_is_wearing`: the 20 worn slots only, NOT the readied weapon (driven: strings/equip-curse.json, a wielded soulsword drops / hides / sells / gives). */
export function isInWornSlots(player: Player, templateId: number): boolean {
  return player.equipment.some((e) => e?.templateId === templateId);
}

/**
 * The carry slots as the DLL holds them: `inventory[]` plus each equipped item back in its own
 * slot (an equipped item with no recorded slot — pre-2026-10-02 saves — goes to the first gap).
 */
export function dllInventorySlots(player: Player): (ItemInstance | null)[] {
  return dllInventoryRefs(player).map((r) => r?.item ?? null);
}

/** Where a carry slot's item lives in the engine: `inventory[index]`, `equipment[index]` or the wielded weapon. */
export interface CarryRef {
  item: ItemInstance;
  kind: "inventory" | "equipment" | "weapon";
  index: number;
}

/** `dllInventorySlots` with each item's engine location, for loops that must walk the DLL's slot order and change the item. */
export function dllInventoryRefs(player: Player): (CarryRef | null)[] {
  const slots: (CarryRef | null)[] = player.inventory.map((item, index) => (item ? { item, kind: "inventory", index } : null));
  const equipped: CarryRef[] = [];
  if (player.weapon) equipped.push({ item: player.weapon, kind: "weapon", index: 0 });
  // a worn key-ring item holds no carry slot (wearArmour, fixtures/key-ring-wear.json)
  player.equipment.forEach((item, index) => void (item && item.slot !== RING_HIT && equipped.push({ item, kind: "equipment", index })));
  const unplaced: CarryRef[] = [];
  for (const e of equipped) {
    if (e.item.slot !== undefined && e.item.slot < slots.length && slots[e.item.slot] === null) slots[e.item.slot] = e;
    else unplaced.push(e);
  }
  for (const e of unplaced) {
    const i = slots.indexOf(null);
    if (i === -1) slots.push(e);
    else slots[i] = e;
  }
  return slots;
}

/**
 * DLL `_FIND_ITEM_IN_INVENTORY`; vanilla has no ordinals (SYS-inventory/ordinal-match). Scans the 100 carry
 * slots: a slot is a candidate when `_LJNSAME(typed, name)` holds and the flag admits it. The
 * first candidate is selected; a later copy of the SELECTED id is skipped, any other candidate
 * counts and joins the option list; a candidate whose full name `SAMEAS` the typed text is
 * selected outright and ends the scan (exact wins, clears the ambiguity). With no candidate
 * at all, the last word is dropped (`LASTWD`) and the scan repeats, at most 50 passes.
 * Without an exact carry match the key ring is scanned second: the typed text whole again, the
 * same matching and `LASTWD` cut, but none of the flag filters, down to the depth the carry scan matched at (or gave up
 * at). A ring hit at a SHALLOWER depth (more words) than the carry match replaces it and restarts the option list
 * (`_TERMINATE_MULTIPLE_MATCHES(1)`); a ring hit's slot byte is 0xff (RING_HIT). SYS-inventory/key-ring.
 */
export function findItemInInventory(player: Player, typed: string, flags: number, gameData: GameData): FindResult {
  const slots = dllInventorySlots(player);
  let text = typed;
  let match: InventoryMatch | null = null;
  let exact = false;
  let count = 0;
  const options: string[] = [];
  let matchText = "";
  let stripped = 0;
  for (let pass = 1; pass <= 50; pass++) {
    let found = false;
    for (let i = 0; i < slots.length && i < 100 && !exact; i++) {
      const item = slots[i];
      if (!item) continue;
      const template = gameData.items.get(item.templateId);
      if (!template || !ljnsame(text, template.name)) continue;
      if (!admits(player, i, template, flags)) continue;
      if (match && match.template.id === template.id) continue;
      found = true;
      count++;
      if (count === 1) [match, matchText] = [{ index: i, item, template }, text];
      options.push(template.name);
      if (text.toLowerCase() === template.name.toLowerCase()) {
        [match, matchText] = [{ index: i, item, template }, text];
        exact = true;
      }
    }
    if (found) break;
    const cut = text.lastIndexOf(" ");
    if (cut <= 0) break;
    text = text.slice(0, cut);
    stripped++;
  }
  if (!exact && player.keyRing) {
    const ring = player.keyRing;
    let floor = stripped;
    let rText = typed;
    let rStripped = 0;
    for (let pass = 1; pass <= 50; pass++) {
      let found = false;
      for (let k = 0; k < ring.length && !exact; k++) {
        const item = ring[k];
        if (!item) continue;
        const template = gameData.items.get(item.templateId);
        if (!template) {
          ring[k] = null; // an unknown id is cleared silently
          continue;
        }
        if (!ljnsame(rText, template.name)) continue;
        if (match && match.template.id === template.id) continue;
        found = true;
        count++;
        const hit = { index: RING_HIT, ring: k, item, template };
        if (count === 1) [match, matchText] = [hit, rText];
        if (rStripped < floor) {
          floor = 0;
          count = 1;
          options.length = 0;
          [match, matchText] = [hit, rText];
        }
        options.push(template.name);
        if (rText.toLowerCase() === template.name.toLowerCase()) {
          [match, matchText] = [hit, rText];
          exact = true;
        }
      }
      if (found || rStripped === floor) break;
      const cut = rText.lastIndexOf(" ");
      if (cut <= 0) break;
      rText = rText.slice(0, cut);
      rStripped++;
    }
  }
  return { match, options, ambiguous: !exact && count > 1, count, exact, rest: match ? typed.slice(matchText.length).trim() : "" };
}

/** `_FIND_ITEM_IN_INVENTORY`'s slot byte for a key-ring hit. */
export const RING_HIT = 0xff;

function admits(player: Player, slot: number, template: ItemTemplate, flags: number): boolean {
  if (flags & 0x100 && template.type !== 4) return false;
  if (flags & 0x200 && template.type !== 5) return false;
  if (flags & 0x400 && template.type !== 6) return false;
  // Worn = the id is in an equip slot or wielded (any copy), or THIS slot is the lit light (player+0x6ab).
  const worn = isWornId(player, template.id) || player.activeLightSlot === slot;
  if (flags & FIND_UNWORN) return !worn;
  if (flags & FIND_WORN) return worn;
  return true;
}

/**
 * `_TERMINATE_MULTIPLE_MATCHES(0)` output: + one "-- %s" per option. The wire bytes (live givedrag.json, driven
 * use-cmd.json L-slot1 / cast-cmd.json): the line clear and `1;31m` before the header, one `0;37m` before the first option, none after.
 */
export function ambiguityLines(options: string[]): string[] {
  return [`${LINE_CLEAR}${C.bRedNb}${dllLine("11f0:2c")}`, ...options.map((n, k) => `${k ? "" : "\x1b[0;37m"}-- ${n}`)];
}

/**
 * First carry slot the DLL would fill: empty AND not held by an equipped item (an equipped
 * item keeps its slot, ItemInstance.slot).
 */
/** The key ring (player+0x32f), created empty on first use (pre-ring saves and test doubles carry none). */
export function keyRing(player: Player): (ItemInstance | null)[] {
  return (player.keyRing ??= new Array(KEY_RING_SLOTS).fill(null));
}

/** Item type 7 (`item+0x2f4`): `_ADD_ITEM_TO_INVENTORY` files it on the key ring, never in a carry slot. */
export const isKey = (template: Pick<ItemTemplate, "type">): boolean => template.type === 7;

/**
 * `_ADD_ITEM_TO_INVENTORY`'s slot test: a key needs an empty ring slot, anything else a free carry slot.
 * A miss is the weight refusal (F-182). The game-limit and weight gates are the caller's.
 */
export function hasSlotFor(player: Player, template: Pick<ItemTemplate, "type">): boolean {
  return isKey(template) ? keyRing(player).includes(null) : freeInventorySlot(player) !== -1;
}

/** Place `item` where `_ADD_ITEM_TO_INVENTORY` would: the first empty ring slot for a key, else the first free carry slot. */
export function placeItem(player: Player, item: ItemInstance, template: Pick<ItemTemplate, "type">): boolean {
  if (isKey(template)) {
    const ring = keyRing(player);
    const k = ring.indexOf(null);
    if (k === -1) return false;
    ring[k] = item;
    return true;
  }
  const i = freeInventorySlot(player);
  if (i === -1) return false;
  player.inventory[i] = item;
  return true;
}

/**
 * `_DISPLAY_USERS_KEYS`: all 50 ring slots, each new id PREPENDED to the list (so the
 * last first-seen id leads), a repeat counted: line (the per-key count), or line (live 2026-10-17, aplus7-keyring).
 */
/** The key ring as `_DISPLAY_USERS_KEYS` lists it: each kind once, in the DLL's order, with its count (keysLine prints it). */
export function keyEntries(player: Player, gameData: GameData): { name: string; count: number }[] {
  const order: number[] = [];
  const counts = new Map<number, number>();
  for (const it of player.keyRing ?? []) {
    if (!it || !gameData.items.has(it.templateId)) continue;
    if (!counts.has(it.templateId)) order.unshift(it.templateId);
    counts.set(it.templateId, (counts.get(it.templateId) ?? 0) + 1);
  }
  return order.map((id) => ({ name: gameData.items.get(id)!.name, count: counts.get(id)! }));
}

export function keysLine(player: Player, gameData: GameData): string {
  const keys = keyEntries(player, gameData);
  if (keys.length === 0) return `${dll("1160:228e")}.`; // then the "."
  const names = keys.map(({ name, count }) => (count > 1 ? `${count} ${name}s` : name));
  return `${dll("1160:2266")} ${names.join(", ")}.`; // each name is printed with a leading blank
}

export function freeInventorySlot(player: Player): number {
  const reserved = new Set([player.weapon, ...player.equipment].map((e) => e?.slot).filter((n): n is number => n !== undefined));
  for (let i = 0; i < player.inventory.length; i++) {
    if (player.inventory[i] === null && !reserved.has(i)) return i;
  }
  return -1;
}


/**
 * `_EQUIP_APPLY_ITEM_ABILITIES(usr, player, item)`, run by `wear_armour` and `ready_weapon` once the item is in place: only
 * ability 88 (max HP and HP each gain the value, 16-bit) and 160 (`add_spell_to_spellbook`: an id already in the book is not added again,
 * else the first empty slot takes it, a full book refuses). The rest of a worn item's effect is computed from the worn slots. max HP is
 * recomputed by the caller's `calculate_secondary_stats`, so HP is the lasting effect. Driven: remove-cmd.json H-*.
 */
export function equipItemAbilities(player: Player, template: Pick<ItemTemplate, "abilities">): void {
  for (const a of template.abilities) {
    if (a.id === 88) {
      player.maxHp = s16Biased(player.maxHp + a.value);
      player.hp = s16Biased(player.hp + a.value);
    } else if (a.id === 160) {
      const id = u16(a.value);
      const free = player.spellbook.indexOf(null);
      if (!player.spellbook.includes(id) && free !== -1) player.spellbook[free] = id;
    }
  }
}

/**
 * `_UNEQUIP_APPLY_ITEM_ABILITIES(usr, player, item)`: undoes only ability 88 (max HP and HP each lose the value
 * 16-bit) and 160 (the spell leaves the spellbook, every copy); the rest of a worn item's effect is recomputed from the slots.
 * Driven: cast-area.json align-* (SYS-quests/termination-recalc-inputs), remove-cmd.json H-*.
 */
export function unequipItemAbilities(player: Player, template: Pick<ItemTemplate, "abilities">): void {
  for (const a of template.abilities) {
    if (a.id === 88) {
      player.maxHp = s16Biased(player.maxHp - a.value);
      player.hp = s16Biased(player.hp - a.value);
    } else if (a.id === 160) {
      for (let k = 0; k < player.spellbook.length; k++) if (player.spellbook[k] === u16(a.value)) player.spellbook[k] = null;
    }
  }
}

/** Take an item out of its carry slot to equip it; the slot stays reserved for it. */
export function takeForEquip(player: Player, index: number): ItemInstance {
  const item = player.inventory[index]!;
  player.inventory[index] = null;
  item.slot = index;
  return item;
}

/** Put an unequipped item back in its own slot (or the first free one). False when the pack is full. */
export function returnFromEquip(player: Player, item: ItemInstance): boolean {
  const own = item.slot;
  delete item.slot;
  if (own === RING_HIT) return true; // a worn key-ring item: its ring copy never left (fixtures/key-ring-wear.json)
  if (own !== undefined && own < player.inventory.length && player.inventory[own] === null) {
    player.inventory[own] = item;
    return true;
  }
  const i = freeInventorySlot(player);
  if (i === -1) return false;
  player.inventory[i] = item;
  return true;
}

/**
 * DLL `_REMOVE_ITEM_FROM_INVENTORY` (v2.c): clears the LOWEST carry slot holding the id and
 * hands back that slot's uses; only when no copy of the id is left does the weapon / an equip
 * slot naming it get unequipped (silently — callers print their own line). In the engine an
 * equipped copy lives outside `inventory[]`, so when the lowest copy is the equipped one and an
 * unworn copy remains, the unworn copy leaves `inventory[]` and the equipped one takes its slot. An unequipped copy's ability 88 / 160
 * is undone (driven: remove-cmd.json H-drop-*).
 */
export function removeItemById(player: Player, templateId: number, gameData: Pick<GameData, "items">): ItemInstance | null {
  const slots = dllInventorySlots(player);
  const lowest = slots.findIndex((it) => it?.templateId === templateId);
  if (lowest === -1) {
    // the ring only on a carry miss
    const ring = player.keyRing ?? [];
    const k = ring.findIndex((it) => it?.templateId === templateId);
    if (k === -1) return null;
    const key = ring[k]!;
    ring[k] = null;
    return { templateId, charges: key.charges };
  }
  const taken = slots[lowest]!;
  const template = gameData.items.get(templateId);
  // The readied light goes out as its slot empties, silently (remove_item_from_inventory; SYS-light/removed-light-stays-lit).
  if (player.activeLightSlot === lowest && template?.type === ITEM_LIGHT) {
    player.activeLightSlot = null;
    player.equippedLightValue -= template.abilities.find((a) => a.id === ABL_GENLIGHT)?.value ?? 0;
  }
  const removed: ItemInstance = { templateId, charges: taken.charges };
  const equipped = taken === player.weapon || player.equipment.includes(taken);
  if (!equipped) {
    player.inventory[lowest] = null;
    return removed;
  }
  const spare = player.inventory.findIndex((it) => it?.templateId === templateId);
  if (spare !== -1) {
    taken.charges = player.inventory[spare]!.charges;
    taken.slot = spare;
    player.inventory[spare] = null;
    return removed;
  }
  // remove_item_from_inventory: `_UNEQUIP_APPLY_ITEM_ABILITIES` for the weapon and each worn slot naming the id
  if (player.weapon === taken) {
    if (template) unequipItemAbilities(player, template);
    player.weapon = null;
  }
  for (let i = 0; i < player.equipment.length; i++) {
    if (player.equipment[i] !== taken) continue;
    if (template) unequipItemAbilities(player, template);
    player.equipment[i] = null;
  }
  delete taken.slot;
  return removed;
}

/** @deprecated first-slot `_LJNSAME` scan without the DLL flag/exact/strip rules — use findItemInInventory. */
export function matchItemByName(
  name: string,
  items: (ItemInstance | null)[],
  gameData: GameData,
): { index: number; item: ItemInstance; template: ItemTemplate } | null {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    const template = gameData.items.get(item.templateId);
    if (!template) continue;
    if (ljnsame(name, template.name)) {
      return { index: i, item, template };
    }
  }
  return null;
}

export function matchGroundItemByName(
  name: string,
  groundItems: ItemInstance[],
  gameData: GameData,
): { index: number; item: ItemInstance; template: ItemTemplate } | null {
  // DLL `_REMOVE_ITEM_FROM_ROOM`: a slot matches only when
  // _LJNSAME holds AND the item's gettable byte (0x39d) is set — non-gettable room
  // items are never matched, so GET has no "can't pick that up" refusal at all.
  // A Gang House Deed (ability 181) matches whatever the name (the `&&`/`||` slip, driven v-deed-*)
  // so the first visible deed goes before any later named item.
  // The sysop-debug bypass is not modelled. no-finding: the engine has no sysop debug mode to gate on.
  for (let i = 0; i < groundItems.length; i++) {
    const item = groundItems[i];
    const template = gameData.items.get(item.templateId);
    if (!template) continue;
    if ((ljnsame(name, template.name) && template.gettable) || template.abilities.some((a) => a.id === ABL_GANGDEED)) {
      return { index: i, item, template };
    }
  }
  return null;
}

export function firstEmptySlot(arr: (unknown | null)[]): number {
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] === null) return i;
  }
  return -1;
}
