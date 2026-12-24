import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import type { Currency } from "../types/world.js";
import { attackingOrAttacked } from "../combat/beingAttacked.js";
import { computeStealthChance, rollStealth } from "./stealth.js";
import { ambiguityLines, findItemInInventory, FIND_ANY, isInWornSlots, removeItemById, dllInventorySlots, placeItem } from "./items.js";
import { recalcStats } from "./equip.js";
import { readiedLightOff } from "./drop.js";
import { hasHiddenSlot } from "../world/groundSlots.js";
import { atol, matchCurrency, properCurrencyName, splitAmount } from "./get.js";
import { cannotSeeLine } from "./look.js";
import { C, dropResidue } from "./colors.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import { addHiddenItem } from "../world/roomContents.js";
import { dll, dllLine } from "../originals/text.js";

const DENOM_KEYS: (keyof Currency)[] = ["copper", "silver", "gold", "platinum", "runic"];

/**
 * HIDE, whole: `cmd_hide` (= `_CMD_HIDE`). Driven as real DLL bytes by
 * scripts/dll-driver/configs/hide_cmd.json (commands/hide.drivenTrace.test.ts, SYS-spells/blind-user-hide-item).
 *
 * Entry: the player stops resting and meditating. Then by MARGC:
 *  - bare HIDE (MARGC 1): hidden cleared first; then, in this order, the fight refusal (own autocombat, another user's, +0x6de, a monster
 *    that could attack: both lines and ONE delay), held (no delay), knocked down (no delay), `_DELAY_DONE` false (no
 *    delay), else CLRLINE, +1 delay, the roll F-112 (`GENRDN(0,100) < chance`, else a second roll
 *    against the 0x5ed perception word). Returns 2.
 *  - HIDE {item}: the inventory match (ambiguity list returns 1 with no recalc), the nodrop refusal, the cursed-worn single-copy refusal,
 *    `can_see` (blind / dark / too bright, its own line), a readied light comes off (`remove_armour`), then into the room's 15 hidden slots.
 *  - line : an unmatched item with MARGC >= 3 and a positive amount; the purse into the room's hidden coins. No `can_see`.
 *    Any other miss returns 0 (the line falls through to speech).
 * Every path that does not return early ends in `calculate_secondary_stats(usrnum, 2)`.
 */
export const hideCommand: CommandHandler = {
  name: "hide",
  priority: 10,
  execute(ctx: CommandContext): void | CommandOutcome {
    const p = ctx.player;
    // doing anything ends resting and meditating
    p.resting = false;
    p.meditating = false;

    const tail = ctx.args.trim();
    if (tail.length === 0) {
      hideSelf(ctx);
      recalcStats(p, ctx.gameData); // calculate_secondary_stats(usrnum, 2)
      // bare HIDE sets rc=2 (RC_NOPROMPT) on entry: an attempt's prompt is the delay-end one (
      // live rob-live-branches.json), and the held / stunned / must-wait lines, which add no delay, get none
      return { noPrompt: true };
    }
    const outcome = hideThing(ctx, tail);
    if (outcome !== "recalc") return outcome === "fallthrough" ? { fallthrough: true } : undefined;
    recalcStats(p, ctx.gameData); // calculate_secondary_stats(usrnum, 2)
  },
};

/** HIDE on its own. */
function hideSelf(ctx: CommandContext): void {
  const p = ctx.player;
  p.hidden = false;
  if (attackingOrAttacked(p, ctx.world, ctx.gameData)) {
    // two tells, one delay: the second has no line end of its own before the first (driven: ring-*, bare-attackers, bare-hostile)
    ctx.send(`${dll("11e8:1d5a")}${dllLine("11e8:1d70")}`);
    p.actionDelay += 1;
    return;
  }
  if (p.held) {
    ctx.send(dllLine("11e8:1d92")); // ST2_HELD, no delay
    return;
  }
  if (p.stunned) {
    ctx.send(dllLine("11e8:1dbc")); // ST2_KNOCKEDDOWN, no delay
    return;
  }
  if (p.actionDelay !== 0) {
    ctx.send(dllLine("11e8:1deb")); // `_DELAY_DONE` false: no delay, no roll
    return;
  }
  p.actionDelay += 1;
  const { success, nearMiss } = rollStealth(ctx, computeStealthChance(ctx));
  if (success) {
    p.hidden = true;
    ctx.send(dll("11e8:1d5a"));
  } else if (nearMiss) {
    ctx.send(`${dll("11e8:1d5a")}${dllLine("11e8:1d70")}`);
  } else {
    ctx.send(dll("11e8:1d5a"));
  }
}

/** HIDE {item} / line. "recalc" = the path ends in `calculate_secondary_stats`. */
function hideThing(ctx: CommandContext, tail: string): "recalc" | "done" | "fallthrough" {
  const p = ctx.player;
  const found = findItemInInventory(p, tail, FIND_ANY, ctx.gameData);
  if (found.ambiguous) {
    ctx.send(ambiguityLines(found.options).join("\n")); // terminate_multiple_matches(0), return 1
    return "done";
  }
  dropResidue(ctx); // terminate_multiple_matches(1)
  const match = found.match;
  if (match) {
    const t = match.template;
    if (t.notDroppable) {
      ctx.send(`${C.bRed}${dllLine("11e8:1e12")}`);
      return "done";
    }
    // a cursed item the player wears goes only with a second copy carried (abilities 82 / 83)
    const copies = dllInventorySlots(p).filter((it) => it?.templateId === t.id).length;
    if (t.abilities.some((a) => a.id === 82 || a.id === 83) && isInWornSlots(p, t.id) && copies < 2) {
      ctx.send(`${C.bRed}${dllLine("11e8:1e12")}`);
      return "done";
    }
    // hiding something needs light to see by: can_see's own line, rc 1, no recalc
    const dark = cannotSeeLine(ctx);
    if (dark !== null) {
      ctx.send(dark);
      return "done";
    }
    // the readied light goes out first (`remove_armour`; a cursed one is refused and hidden anyway: drop.ts readiedLightOff)
    if (p.activeLightSlot === match.index) readiedLightOff(ctx, t);
    const room = ctx.world.getRoom(p.room);
    if (!room) return "recalc";
    // remove_item_from_inventory, then add_item_to_room(hidden): the game-limit gate, then a free hidden slot. Both refusals print the same line;
    // a limit refusal loses the copy (add_item_to_inventory's gate reads the same count, drop.ts), a full list gives it back untouched.
    // the copy remove_item_from_inventory will take: the first carry slot, else the key ring (driven: item-key-ring*)
    const carried = (dllInventorySlots(p).find((it) => it?.templateId === t.id) ?? (p.keyRing ?? []).find((it) => it?.templateId === t.id))!;
    releaseItem(ctx.world, ctx.gameData, t.id); // remove_logical_from_user
    if (!admitItem(ctx.world, ctx.gameData, t.id)) {
      removeItemById(p, t.id, ctx.gameData);
      p.dirty = true;
      ctx.send(dllLine("1118:12d1")); // add_item_to_inventory's own refusal (driven: item-limited-over)
      ctx.send(`${C.bRed}${dllLine("11e8:1e3c", t.name)}`);
      return "recalc";
    }
    if (!hasHiddenSlot(room, carried)) {
      releaseItem(ctx.world, ctx.gameData, t.id); // remove_logical_from_room, then add_logical_to_user for the copy that goes back
      admitItem(ctx.world, ctx.gameData, t.id);
      // remove_item_from_inventory ran first, so add_item_to_inventory files the copy afresh: the first free carry slot, or the first empty
      // ring slot for a key, uses kept (cmd_hide; driven: item-slots-full-gap, item-slots-full-key-ring)
      const back = removeItemById(p, t.id, ctx.gameData)!;
      placeItem(p, back, t);
      p.dirty = true;
      ctx.send(`${C.bRed}${dllLine("11e8:1e3c", t.name)}`);
      return "recalc";
    }
    const removed = removeItemById(p, t.id, ctx.gameData)!;
    addHiddenItem(room, removed); // hasHiddenSlot above: there is a slot
    p.dirty = true;
    ctx.send(dllLine("11e8:1e2f", t.name));
    return "recalc";
  }

  // no such item: perhaps line (MARGC >= 3)
  const split = splitAmount(tail);
  if (!split) return "fallthrough"; // "HIDE {word}" that is no item: rc 0
  const amount = atol(split.amount);
  if (amount <= 0) return "fallthrough"; // not an amount: rc 0
  const d = matchCurrency(split.rest);
  if (d < 0) {
    ctx.send(`${C.bRed}${dllLine("11e8:1e9c", amount)}`);
    return "recalc";
  }
  const key = DENOM_KEYS[d];
  const room = ctx.world.getRoom(p.room);
  if (p[key] >= amount && room) {
    p[key] -= amount;
    const hidden = (room.hiddenCurrency ??= { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 });
    hidden[key] = (hidden[key] + amount) % 0x1_0000_0000;
    p.dirty = true;
    ctx.send(`${C.white}${dllLine("11e8:1e6d", amount, properCurrencyName(amount, d))}`);
  } else {
    ctx.send(`${C.bRed}${dllLine("11e8:1e7d", amount, properCurrencyName(amount, d))}`);
  }
  return "recalc";
}
