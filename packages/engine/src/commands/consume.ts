import type { CommandHandler, CommandContext } from "./dispatch.js";
import type { Player, ItemInstance } from "../types/player.js";
import type { GameData, ItemTemplate } from "../types/templates.js";
import { ambiguityLines, dllInventoryRefs, findItemInInventory, FIND_ANY, FIND_DRINK, FIND_FOOD, unequipItemAbilities } from "./items.js";
import { dropResidue, C, LINE_CLEAR } from "./colors.js";
import { checkUseRestrictions, itemHasAbility, getAbilityValue } from "./equip.js";
import { lightCommand } from "./light.js";
import { lookCommand } from "./look.js";
import { givenName } from "../player/names.js";
import { destroyedItemLines } from "./itemCharge.js";
import { KEY_ITEM_TYPE, useKeyOnExit } from "./keyUnlock.js";
import { itemCastNoTarget, runRoomSpecialCommand } from "../quests/host.js";
import { commandCastItemTarget, commandCastItemTargetPorted, commandCastMonsterTarget, commandCastMonsterTargetPorted, commandCastUserTarget, commandCastUserTargetPorted } from "../quests/castEntry.js";
import { userCanUseSpell } from "../quests/script.js";
import { findSpellInSpellbook } from "./spellMath.js";
import { findActionTarget } from "./actionTarget.js";
import { releaseItem } from "../world/itemLimits.js";
import { genrnd, type Rng } from "../combat/resolve.js";
import { defaultRng } from "../util/rng.js";
import { dll, dllLine } from "../originals/text.js";
import { ABL_AUTOUSE, ABL_ONETIMECAST } from "@lazarus/game-model";
import { s16 } from "../util/int16.js";

/** The command index `_USE_NO_TARGET` receives (param 3): the verb's `_HANDLE_COMMANDS` code. */
export const USE_CMD = 0x16;
export const READ_CMD = 0x6e;
export const EAT_CMD = 0x18;
export const DRINK_CMD = 0x19;

const dontKnow = (): string => dllLine("1178:57");
/** PRF, the scroll handler's first output: the in-place spinner run, no text. */
const LEARN_SPINNER = LINE_CLEAR;

/**
 * `_USE_NO_TARGET(item, usr, cmd)` for an item that is not a key: the ability dispatch over the item's 20 slots
 * in slot order. Ghidra lost the jump table (ids, handlers); the handlers below are read from the disassembly
 * (2026-10-21, slice-b-ship.md "_USE_NO_TARGET"). Each handler falls back into the slot loop except 43, which returns the cast's AL.
 * Returns 1 when any handler succeeded: the caller (`_CMD_USE` / `_CMD_EAT` / `_CMD_DRINK`) then `_DEDUCT_ITEM_CHARGE`s the item.
 * Driven: consumeUse.drivenTrace.test.ts (SYS-spells/spellbook-producers, SYS-item-activation/cast-spell-items).
 */
export function useNoTarget(ctx: CommandContext, item: ItemTemplate, cmd: number): boolean {
  const p = ctx.player;
  let ret = false;
  // The PRF buffer: nothing reaches the player until the `_TELL_USER` after the loop, and the scroll handler's
  // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs it, so a book of several spells shows only what its last learnable slot printed.
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) ctx.send(buf.join("\n"));
    buf = [];
  };
  for (const ab of item.abilities.slice(0, 20)) {
    switch (ab.id) {
      case 114: // any verb but 0xb stops the loop after this slot (the key-and-door flag)
        if (cmd !== 0x0b) {
          flush();
          return ret;
        }
        break;
      case 42: { // learn the spell from a scroll
        const spell = ctx.gameData.spells.get(ab.value);
        if (!spell) break; // `_GET_SPELL_DATA` NULL: silent
        const can = userCanUseSpell(ctx.gameData, p, spell);
        if (can !== true) {
          // PRF (the spinner run) first; `_USER_CAN_USE_SPELL`'s level refusal prints its prefix
          buf.push(`${LEARN_SPINNER}${can === "too-powerful" ? dll("1118:23c6") : ""}${dontKnow()}`);
          break;
        }
        buf = []; // `_FIND_SPELL_IN_SPELLBOOK` then `_TERMINATE_MULTIPLE_MATCHES(1)`: CLRPRF, the spinner included
        // already known: found by the spell's NAME (the CAST matcher), then the id compared
        if (findSpellInSpellbook(ctx, spell.name).spell?.id === spell.id) {
          buf.push(dllLine("1178:7d"));
          break;
        }
        // `_ADD_SPELL_TO_SPELLBOOK`: refuses an id already in the book, else the first empty slot; a full book refuses
        const book = p.spellbook;
        const slot = book.findIndex((id) => !id);
        if (book.includes(spell.id) || slot < 0) {
          buf.push(dontKnow());
          break;
        }
        book[slot] = spell.id;
        p.dirty = true;
        buf.push(dllLine("1178:ad", item.name, spell.name));
        ret = true;
        break;
      }
      case 43: { // cast the spell, mode 1; a class-restricted spell (mageryA) the user may not cast returns 0 with no line
        const spell = ctx.gameData.spells.get(ab.value);
        if (!spell) break;
        if (spell.mageryA !== 0 && userCanUseSpell(ctx.gameData, p, spell) !== true) return false; // CLRPRF: the prefix is dropped
        flush(); // no-finding: a 42 slot ahead of a 43 slot is on no shipped item; its text would ride the cast's first flush
        return itemCastNoTarget(ctx, spell.id);
      }
      case 18: // HP up to max; the line shows the item's value, not the amount healed
        p.hp = Math.min(p.hp + ab.value, p.maxHp);
        buf.push(dllLine("1178:d2", ab.value));
        ret = true;
        break;
      case 150: // mana, clamped to 0..max
        p.sp = Math.min(Math.max(p.sp + ab.value, 0), p.maxSp);
        buf.push(dllLine("1178:ee", ab.value));
        ret = true;
        break;
      case 54: // +0xcc (the lit light's value) += value, silent: `_CMD_LIGHT` is the caller (USE / READ send a light there)
        p.equippedLightValue += ab.value;
        ret = true;
        break;
      case 55: // +0x6a9 += value, silent. no-finding: no shipped item carries 55
        ret = true;
        break;
    }
  }
  flush();
  return ret;
}

/** `init_new_player`'s food and drink level ("1000 = full"): the start value of an unset counter. */
export const HUNGER_FULL = 1000;

/** `cmd_use`'s `status &= ~ST_RESTING; status2 &= ~ST2_MEDITATING`. SYS-item-activation/use-clears-rest. */
function endRestAndMeditation(p: Player): void {
  p.resting = false;
  p.meditating = false;
}

/** `find_action_target`'s flag word SRCH_ANYTHING: monsters, users, inventory, floor and spells, plus the untested 0xF000 bits. */
const SRCH_ANYTHING = 0xf037;
/** `find_action_target`'s `*type` result (`findActionTarget`'s `code`). */
const FTT_USER = 0x01;
const FTT_MONSTER = 0x02;
const FTT_FLOOR = 0x04;
const FTT_INVENTORY = 0x08;
const FTT_SPELL = 0x10;
const FTT_MULTIPLE = 0x20;

/** `use_*_target`'s Auto Use roll: `abilvals == 0 || genrdn(0,100) < abilvals`. The roll is drawn only for a nonzero value. */
function autoUseRoll(ctx: CommandContext, value: number): boolean {
  return value === 0 || genrnd(ctx.rng ?? defaultRng, 0, 100) < value;
}

/** What a target arm hands `cmd_use`: `used` (the DLL's char), or `fallback` = the arm's cast has an ability the live host leaves out. */
type TargetUse = boolean | "fallback";

/**
 * `use_player_target(item, usrnum, target, cmd)` (called from `cmd_use`): USE <item> <player>. The 20 ability slots
 * in order; by hand (cmd is not DIR_AUTOUSE) the Auto Use slot stops the list after its roll. Heal / Heal Mana / light go to the target; One
 * Time Cast is `cast_user_target(spl, usrnum, target, 1, 1)` (manual 1, flag 1) when the spell has no magery or the user may cast it, else
 * CLRPRF. The result of the last cast (or 1 for an applied effect) is `used`. Strings: / (the target's own lines).
 * SYS-item-activation/use-target-spell.
 */
function usePlayerTarget(ctx: CommandContext, item: ItemTemplate, target: Player): TargetUse {
  const slots = item.abilities.slice(0, 20);
  // a cast the live host leaves out is refused before any slot runs, so a half-applied item never reaches the player
  for (const ab of slots) {
    if (ab.id === ABL_ONETIMECAST && !commandCastUserTargetPortedFor(ctx, ab.value, target)) return "fallback";
  }
  return playerTargetSlots(targetSlotsIo(ctx, target, false), item, target, false) !== 0;
}

/**
 * `use_player_target(weapon, usrnum, target, DIR_AUTOUSE)` from `attack_user_user`'s weapon branch: the same slot
 * walk, but the Auto Use slot does not stop the list and every effect after it needs one Auto Use roll to have come up (`trig`). The cast
 * runs with the autocombat flag set (the round is an autocombat round). Returns the DLL's char: 0, 1 (an effect), or the last cast's result
 * (2 = it killed: the round stops). no-finding: every shipped One Time Cast spell is admitted by `commandCastUserTargetPorted` (no shipped
 * spell carries the left-out ability 143, quests/host.ts). SYS-pvp/knockout-weapon-hooks.
 */
export function autoUsePlayerTarget(ctx: CommandContext, item: ItemTemplate, target: Player): number {
  return playerTargetSlots(targetSlotsIo(ctx, target, true), item, target, true);
}

/** What the slot walk needs from its caller: the user, the dice, the line own line (with his prompt). */
export interface TargetSlotsIo {
  gd: GameData;
  rng: Rng;
  user: Player;
  /** `cast_user_target(spl, unum, target, 1, 1)`: its char (0 failed, 1 cast, 2 killed). */
  cast(spellId: number): number;
  /** `prf` of the line, then `prf_prompt(target)` + `tell_user(target)`. */
  tellTarget(text: string): void;
}

function targetSlotsIo(ctx: CommandContext, target: Player, autocombat: boolean): TargetSlotsIo {
  return {
    gd: ctx.gameData,
    rng: ctx.rng ?? defaultRng,
    user: ctx.player,
    cast: (spellId) => commandCastUserTarget(ctx, spellId, target, autocombat, true).ret,
    tellTarget: (text) => {
      if (target === ctx.player) {
        ctx.send(text);
        ctx.sendPrompt?.();
      } else ctx.sendToPlayer(target.id, text);
      target.dirty = true;
    },
  };
}

/** The slot walk of `use_player_target`; `autoUse` = DIR_AUTOUSE. */
export function playerTargetSlots(io: TargetSlotsIo, item: ItemTemplate, target: Player, autoUse: boolean): number {
  const gd = io.gd;
  const slots = item.abilities.slice(0, 20);
  let rc = 0;
  let trig = false;
  const tellTarget = io.tellTarget;
  for (const ab of slots) {
    // in combat an effect applies only after an Auto Use roll came up (`dir == DIR_AUTOUSE && !trig`)
    if (autoUse && !trig && ab.id !== ABL_AUTOUSE) continue;
    switch (ab.id) {
      case ABL_AUTOUSE: // the roll, then `dir != DIR_AUTOUSE` stops the list
        if (ab.value === 0 || genrnd(io.rng, 0, 100) < ab.value) trig = true; // `autoUseRoll`'s test
        if (!autoUse) return rc;
        break;
      case 54: // ABL_GENLIGHT: the target's light (`useNoTarget`'s +0xcc)
        target.equippedLightValue += ab.value;
        rc = 1;
        break;
      case 55: // ABL_GENLIGHTTIME. no-finding: the engine has no light-duration word (+0x6a9) and no shipped item carries 55
        rc = 1;
        break;
      case ABL_ONETIMECAST: {
        const spell = gd.spells.get(ab.value);
        if (!spell) break; // `alloc_get_spell_data` NULL
        // no magery: anyone; else `user_can_use_spell` (a refusal CLRPRFs, so its line prefix is dropped)
        if (spell.mageryA === 0 || userCanUseSpell(gd, io.user, spell) === true) {
          rc = io.cast(spell.id); // `cast_user_target(spl, unum, target, 1, 1)`
        }
        break;
      }
      case 18: // ABL_HEAL: the target's HP up to its maximum; the line shows the item's value
        target.hp = Math.min(target.hp + ab.value, target.maxHp);
        tellTarget(dllLine("1178:d2", ab.value));
        rc = 1;
        break;
      case 150: // ABL_HEALMANA: the target's mana within 0..max
        target.sp = Math.min(Math.max(target.sp + ab.value, 0), target.maxSp);
        tellTarget(dllLine("1178:ee", ab.value));
        rc = 1;
        break;
    }
  }
  return rc;
}

/** `commandCastUserTargetPorted` for a slot's spell id (a missing spell is not a cast: the slot is skipped). */
function commandCastUserTargetPortedFor(ctx: CommandContext, spellId: number, target: Player): boolean {
  const spell = ctx.gameData.spells.get(spellId);
  if (!spell) return true;
  if (spell.mageryA !== 0 && userCanUseSpell(ctx.gameData, ctx.player, spell) !== true) return true; // not cast: CLRPRF
  return commandCastUserTargetPorted(ctx, spell.id, target, undefined, true);
}

/**
 * `use_monster_target(item, usrnum, monster, cmd)` (called from `cmd_use`): USE <item> <monster>. Only One Time Cast
 * does anything: `cast_monster_target(spl, usrnum, monster, 1)` (manual 1) when `user_can_use_spell` allows it; every other ability only
 * prints sysop debug lines (no-finding: the engine has no sysop debug flag). The Auto Use slot stops the list after its roll.
 * Result = the last cast's. A spell with a magery is refused inside `cast_monster_target` itself (silently, result 0).
 * SYS-item-activation/use-target-spell.
 */
function useMonsterTarget(ctx: CommandContext, item: ItemTemplate, monsterId: number): TargetUse {
  const gd = ctx.gameData;
  const slots = item.abilities.slice(0, 20);
  for (const ab of slots) {
    if (ab.id !== ABL_ONETIMECAST) continue;
    const spell = gd.spells.get(ab.value);
    if (spell && userCanUseSpell(gd, ctx.player, spell) === true && !commandCastMonsterTargetPorted(ctx, spell.id)) return "fallback";
  }
  let rc = false;
  for (const ab of slots) {
    if (ab.id === 0) continue;
    if (ab.id === ABL_AUTOUSE) {
      autoUseRoll(ctx, ab.value);
      return rc;
    }
    if (ab.id !== ABL_ONETIMECAST) continue; // any other ability does nothing to a monster
    const spell = gd.spells.get(ab.value);
    // `spl->number != 0` (the DLL reads spl without a NULL check, a missing record is data-unreachable)
    if (!spell) continue;
    const can = userCanUseSpell(gd, ctx.player, spell);
    if (can === true) {
      rc = commandCastMonsterTarget(ctx, spell.id, monsterId, false, true).ret !== 0; // `cast_monster_target(spl, unum, target, 1)`
    } else if (can === "too-powerful" && ctx.prfCarry) {
      // `user_can_use_spell` PRFs and this arm never CLRPRFs (sysop debug lines
      // only): the prefix stays in the global buffer and the next send of the session carries it (colors.ts `PrfCarry`)
      ctx.prfCarry.text += dll("1118:23c6");
    }
  }
  return rc;
}

/**
 * `use_item_target(item, usrnum, target, cmd)` (called from `cmd_use` for a carried or room item): USE <item> <item>. Only One
 * Time Cast does anything: `cast_item_target(spl, usrnum, target, 1)` (manual 1) when `user_can_use_spell` allows it, else CLRPRF (the line
 *  prefix is dropped). No Auto Use handling. Result = the last cast's. A spell whose target is not an item is refused inside
 * `cast_item_target` (result 0). SYS-item-activation/use-item-target.
 */
function useItemTarget(ctx: CommandContext, item: ItemTemplate, targetTemplateId: number): TargetUse {
  const gd = ctx.gameData;
  const slots = item.abilities.slice(0, 20);
  for (const ab of slots) {
    if (ab.id !== ABL_ONETIMECAST) continue;
    const spell = gd.spells.get(ab.value);
    if (spell && userCanUseSpell(gd, ctx.player, spell) === true && !commandCastItemTargetPorted(ctx, spell.id)) return "fallback";
  }
  let rc = false;
  for (const ab of slots) {
    if (ab.id !== ABL_ONETIMECAST) continue;
    const spell = gd.spells.get(ab.value);
    if (!spell) continue; // `alloc_get_spell_data` NULL
    if (userCanUseSpell(gd, ctx.player, spell) === true) rc = commandCastItemTarget(ctx, spell.id, targetTemplateId, 1) !== 0;
  }
  return rc;
}

// DLL _DEDUCT_ITEM_CHARGE: decrement the uses, destroy the item when they reach EXACTLY 0 and it is not
// retainAfterUses. Uses 0 becomes -1, kept, and -1 is never deducted: driven (door-key-exit.json `ticket-uses0`).
export function deductCharge(
  player: Player,
  slotType: "inventory" | "weapon",
  slotIndex: number,
  item: ItemInstance,
  template: ItemTemplate,
  gameData: GameData,
  out: Pick<CommandContext, "send" | "sendToRoom" | "world">,
): void {
  if (item.charges === -1) return; // v2.c `*param_3 != 0xffff`: uses -1 is unlimited, nothing is deducted
  item.charges -= 1;
  if (item.charges === 0 && !template.retainAfterUses) {
    // deduct_item_charge: a used-up READIED light leaves nothing readied and its line (54)
    // comes off the player's light, silently (SYS-item-activation/charges, s213).
    if (player.activeLightSlot !== null && dllInventoryRefs(player)[player.activeLightSlot]?.item === item) {
      player.activeLightSlot = null;
      player.equippedLightValue -= getAbilityValue(template, 54);
    }
    const ring = player.keyRing?.indexOf(item) ?? -1;
    if (ring !== -1) {
      player.keyRing![ring] = null; // a key's last use (SYS-inventory/key-ring)
    } else if (slotType === "inventory" && player.inventory[slotIndex] === item) {
      player.inventory[slotIndex] = null;
    } else if (player.weapon === item) {
      unequipItemAbilities(player, template); // deduct_item_charge
      player.weapon = null;
    } else {
      const eq = player.equipment.indexOf(item);
      if (eq !== -1) {
        unequipItemAbilities(player, template); // (driven: remove-cmd.json H-use-*)
        player.equipment[eq] = null;
      }
    }
    releaseItem(out.world, gameData, template.id); // `_DEDUCT_ITEM_CHARGE`'s `_REMOVE_LOGICAL_FROM_USER` (SYS-inventory/limited-items)
    for (const line of destroyedItemLines(player, template, gameData)) {
      if (line.toRoom) out.sendToRoom(line.text, true);
      else out.send(line.text);
    }
  }
  player.dirty = true;
}

export const eatCommand: CommandHandler = {
  name: "eat",
  priority: 10,
  execute(ctx) {
    // F-019 (oracle hverbone): `eat` with no arg, or naming an item not in
    // inventory, falls to speech (`eat`→`You say "eat"`, `eat zzz`→`You say
    // "eat zzz"`). With a real food present it succeeds.
    endRestAndMeditation(ctx.player); // cmd_eat: first act, before the margc test (driven use_sat_eat.json s-bare-rest)
    const name = ctx.args.trim();
    if (name.length === 0) return { fallthrough: true } as const;

    // Food-only lookup (flag 0x104): a non-food name match is skipped, so `eat club` is speech.
    const found = findItemInInventory(ctx.player, name, FIND_FOOD, ctx.gameData);
    // Two or more matching items print the ambiguity list and end the verb (live 2026-10-22: `eat app` over an apple pie, a
    // bruised apple and an apple lists all three, eats nothing, no speech), as GIVE's does
    if (found.ambiguous) return void ctx.send(ambiguityLines(found.options).join("\n"));
    const { match } = found;
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    // a key-ring hit skips the flag filter (SYS-inventory/key-ring); a non-food is speech (live `eat ruby`, aplus7)
    if (!match || match.template.type !== 4) return { fallthrough: true } as const;

    // `_CMD_EAT` / `_CMD_DRINK` : a `_USER_CAN_USE` refusal just returns 0, so the
    // input falls to speech (live 2026-10-11, Witchunter + ability-28 food/potion: fixtures/f160/witch-p1.json).
    if (checkUseRestrictions(ctx.player, match.template, ctx.gameData)) return { fallthrough: true } as const;

    // `_CMD_EAT` : uses 0 (not -1, which is unlimited) returns 0 like a refusal, so the line is speech
    if (match.item.charges === 0) return { fallthrough: true } as const;

    ctx.send(dllLine("11e8:1f9f", match.template.name));
    if (!ctx.player.hidden) {
      ctx.sendToRoom(`${givenName(ctx.player)} eats ${match.template.name}.`, true);
    }

    if (useNoTarget(ctx, match.template, EAT_CMD)) {
      deductCharge(ctx.player, "inventory", match.index, match.item, match.template, ctx.gameData, ctx);
    } else {
      // nothing happened: `plr->hunger++` (+0xce) and the item keeps its use. No 1.11p code reads the counter (SYS-item-activation/satiation-counters)
      ctx.player.hunger = s16((ctx.player.hunger ?? HUNGER_FULL) + 1);
    }
  },
};

export const drinkCommand: CommandHandler = {
  name: "drink",
  priority: 10,
  execute(ctx) {
    // F-019: same speech fallback as eat — no arg or no such drink in inventory.
    endRestAndMeditation(ctx.player); // cmd_drink: first act, as EAT's
    const name = ctx.args.trim();
    if (name.length === 0) return { fallthrough: true } as const;

    // Drink-only lookup (flag 0x204): `drink apple` is speech.
    const found = findItemInInventory(ctx.player, name, FIND_DRINK, ctx.gameData);
    // The ambiguity list ends the verb, as EAT's (`_CMD_DRINK` 67794 has EAT's shape; live for EAT only: SYS-inventory/drink-ambiguity-live)
    if (found.ambiguous) return void ctx.send(ambiguityLines(found.options).join("\n"));
    const { match } = found;
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    // a key-ring hit skips the flag filter (SYS-inventory/key-ring); a non-drink is speech (live `drink bone`, aplus7)
    if (!match || match.template.type !== 5) return { fallthrough: true } as const;

    // `_CMD_EAT` / `_CMD_DRINK` : a `_USER_CAN_USE` refusal just returns 0, so the
    // input falls to speech (live 2026-10-11, Witchunter + ability-28 food/potion: fixtures/f160/witch-p1.json).
    if (checkUseRestrictions(ctx.player, match.template, ctx.gameData)) return { fallthrough: true } as const;

    if (match.item.charges === 0) { // `_CMD_DRINK` : uses -1 is unlimited
      ctx.send(dllLine("11e8:1fdf", match.template.name));
      return;
    }

    ctx.send(dllLine("11e8:1fbd", match.template.name));
    if (!ctx.player.hidden) {
      ctx.sendToRoom(dllLine("11e8:1fd0", givenName(ctx.player), match.template.name), true);
    }

    if (useNoTarget(ctx, match.template, DRINK_CMD)) {
      deductCharge(ctx.player, "inventory", match.index, match.item, match.template, ctx.gameData, ctx);
    } else {
      ctx.player.thirst = s16((ctx.player.thirst ?? HUNGER_FULL) + 1); // `plr->thirst++` (+0xd0), as EAT's hunger
    }
  },
};

function findEquippedItem(
  player: Player,
  templateId: number,
  gameData: GameData,
): { slotType: "weapon" | "equipment"; index: number } | null {
  if (player.weapon && player.weapon.templateId === templateId) {
    return { slotType: "weapon", index: 0 };
  }
  for (let i = 0; i < player.equipment.length; i++) {
    const eq = player.equipment[i];
    if (eq && eq.templateId === templateId) {
      return { slotType: "equipment", index: i };
    }
  }
  return null;
}

export const useCommand: CommandHandler = {
  name: "use",
  priority: 10,
  execute: (ctx) => cmdUse(ctx, USE_CMD),
};

/** `_CMD_USE(player, cmd)`: USE (0x16) and READ (0x6e) share it; `cmd` reaches `_USE_NO_TARGET`. */
function cmdUse(ctx: CommandContext, cmd: number): void {
  const name = ctx.args.trim();
  if (name.length === 0) {
    // `_MARGC == 1`: (bold red) + the verb's syntax line
    ctx.send(dllLine(cmd === READ_CMD ? "11e8:0" : "11e8:31", C.bRed));
    return;
  }

  const found = findItemInInventory(ctx.player, name, FIND_ANY, ctx.gameData);
  if (found.ambiguous) {
    ctx.send(ambiguityLines(found.options).join("\n"));
    return;
  }
  dropResidue(ctx); // after the ambiguity list (printed with the residue): `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs (prf-residue census)
  const match = found.match;
  if (!match) {
    // READ (0x6e) with nothing carried by that name: `_CMD_LOOK(player, 0x6e)` over the line
    if (cmd === READ_CMD) {
      lookCommand.execute(ctx);
      return;
    }
    // `_CMD_USE` : nothing carried by that name -> the room's special command over the typed line
    // (`use chime`, room 1182, block 4087). A consumed line gets `_CMD_USE`'s own prompt and returns 1, so the input
    // loop prompts again: two prompts (live consumers.json 2026-10-14).
    if (ctx.rawInput && runRoomSpecialCommand(ctx, ctx.rawInput)) {
      ctx.sendPrompt?.();
      return;
    }
    ctx.send(`${C.bRed}${dllLine("11e8:107", name)}`);
    return;
  }

  // `_CMD_USE` : any `_USER_CAN_USE` refusal prints (READ shares the path). Live
  // 2026-10-11 (Witchunter vs ability-28 orb/ring/scrolls, fixtures/f160/witch-p1.json).
  if (checkUseRestrictions(ctx.player, match.template, ctx.gameData)) {
    ctx.send(dllLine("11e8:59"));
    return;
  }

  // DLL: items with wornOn > 0 (equippable) must be equipped to use
  if (match.template.wornOn > 0) {
    if (!findEquippedItem(ctx.player, match.template.id, ctx.gameData)) {
      ctx.send(dllLine("11e8:a1"));
      return;
    }
  }
  // `_CMD_USE` : an item of TYPE 1 (a weapon; weaponType 0 is a weapon class too) with
  // wornOn 0 must be the wielded one (+0x617/0x619), else PRF. Live 2026-10-17: a carried titanium
  // fork (weaponType 0) -> (remoteDeskLegs.oracle.test.ts).
  if (match.template.type === 1 && match.template.wornOn === 0) {
    if (!ctx.player.weapon || ctx.player.weapon.templateId !== match.template.id) {
      ctx.send(dllLine("11e8:75"));
      return;
    }
  }

  // `_CMD_USE` : an item found with 0 uses -> PRF (bold red) +. Uses -1 (an
  // item from a default-uses room slot, e.g. a monster drop) is never "used up" (`_DEDUCT_ITEM_CHARGE`).
  if (match.item.charges === 0) {
    ctx.send(`${C.bRed}${dllLine("11e8:e8", match.template.name)}`);
    return;
  }

  // F-164: a key takes a direction instead of a target (keyUnlock.ts).
  if (match.template.type === KEY_ITEM_TYPE) {
    if (found.rest.length > 0) ctx.player.resting = false; // `use_key`: resting only, before the direction is parsed
    if (useKeyOnExit(ctx, match.template, found.rest)) {
      endRestAndMeditation(ctx.player);
      deductCharge(ctx.player, "inventory", match.index, match.item, match.template, ctx.gameData, ctx);
    }
    return;
  }

  // `cmd_use` : nothing after the item's name -> a light source is lit (`cmd_light`), anything else `use_no_target`
  const rest = found.rest;
  let used: boolean;
  if (rest.length > 0) {
    // the rest of the line names the target, `find_action_target(room, map, rest, SRCH_ANYTHING)`; several matches list and end the verb (no charge)
    const t = findActionTarget(ctx, rest, SRCH_ANYTHING, (text) => findSpellInSpellbook(ctx, text));
    if (t.code & FTT_MULTIPLE) {
      ctx.send(ambiguityLines(t.options).join("\n"));
      return;
    }
    dropResidue(ctx); // `terminate_multiple_matches(1)`
    let arm: TargetUse | "none" = "none";
    switch (t.code) {
      case FTT_USER:
        arm = t.player ? usePlayerTarget(ctx, match.template, t.player) : "none";
        break;
      case FTT_MONSTER:
        arm = t.monster ? useMonsterTarget(ctx, match.template, t.monster.instanceId) : "none";
        break;
      case FTT_FLOOR:
      case FTT_INVENTORY:
        arm = t.itemTemplateId !== undefined ? useItemTarget(ctx, match.template, t.itemTemplateId) : "none";
        break;
      case FTT_SPELL: // `use_spell_target`: looks the spell up and always returns 0
        arm = false;
        break;
    }
    // nothing found (or an arm the live host leaves out): used as if no target had been named
    if (arm === "none" || arm === "fallback") {
      if (match.template.type === 6) {
        endRestAndMeditation(ctx.player);
        lightCommand.execute({ ...ctx, args: name }); // DLL _CMD_USE: type 6 redirects to _CMD_LIGHT
        return;
      }
      used = useNoTarget(ctx, match.template, cmd);
    } else used = arm;
  } else if (match.template.type === 6) {
    endRestAndMeditation(ctx.player); // a light used bare ends resting and meditating, then `cmd_light`
    lightCommand.execute({ ...ctx, args: name });
    return;
  } else {
    // `_USE_NO_TARGET(item, usr, cmd)`
    used = useNoTarget(ctx, match.template, cmd);
  }
  // `_DEDUCT_ITEM_CHARGE` when the use returned 1
  if (used) {
    endRestAndMeditation(ctx.player); // line
    deductCharge(ctx.player, "inventory", match.index, match.item, match.template, ctx.gameData, ctx);
  }
}

// DLL _PARSE_R_COMMAND: READ = code 0x6e (same as EXAMINE).
// DLL dispatch: 0x6e routes to _CMD_USE with param_2=0x6e.
// Behavior: try USE pipeline on inventory match; if no match, fall through to _CMD_LOOK.
export const readCommand: CommandHandler = {
  name: "read",
  priority: 10,
  execute: (ctx) => cmdUse(ctx, READ_CMD),
};
