/**
 * GIVE (0x20), `_CMD_GIVE` (coin tail 68330-68370; re-analyst
 * 2026-10-12). Coin lines and the Syntax refusal are live (multisession/social.json, 2026-10-12); the item refusals
 * (no-drop, ambiguity, an over-weight or full receiver, the lit light) are live (givedrag.json, 2026-10-17); the cursed
 * worn item and the game-limit refusal are desk-sourced (SYS-give-drag/give-item-refusals).
 *
 * Fewer than four words returns 0: speech. `ATOL(margv[1])` is used as a signed 16-bit int, so a
 * coin give needs 1..32767 (low 16 bits); anything else, `give 99999 platinum x` included (99999 ->
 * 0x869f < 0), is read as an item name, and a missed item lookup is speech too (live).
 */
import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import type { Player } from "../types/player.js";
import { givenName } from "../player/names.js";
import { ljnsame, findItemInInventory, FIND_ANY, ambiguityLines, removeItemById, dllInventorySlots, isInWornSlots, freeInventorySlot, hasSlotFor, placeItem } from "./items.js";
import { atol } from "./get.js";
import { runicName } from "./currency.js";
import { COIN_KEYS, matchCoinWord } from "../world/coins.js";
import { carriedItemWeight, coinWeight } from "../player/encumbrance.js";
import { readiedLightOff } from "./drop.js";
import { holdDynamicSources, refreshMaxWeight } from "../player/stats.js";
import { roomKey } from "../types/templates.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import { dropResidue } from "./colors.js";
import { findActionTarget, type ActionTargetResult } from "./actionTarget.js";
import { dllLine } from "../originals/text.js";
import { s16, u16 } from "../util/int16.js";


const RED = "\x1b[1;31;40m";
const syntaxLine = (): string => `${RED}${dllLine("11e8:21ff")}`;
const notThatLine = (): string => `${RED}${dllLine("11e8:200e")}`;

/** `SAMETO(word, "to")`: the word is a prefix of "to" (an empty word too: a stale `margv` slot past the line's end). */
const isTo = (w: string | null) => w !== null && "to".startsWith(w.toLowerCase());

/**
 * GIVE's target: `_FIND_ACTION_TARGET(margv[k], mask 0x83)` over the giver's room, read from the shared INPUT after `RSTRIN`
 * (world/margv.ts). Monsters by the whole text, players by its first word, self skipped. A never-set slot (NULL) matches nothing
 * (`_LJNSAME`'s pointer test); a stale empty slot matches everyone. Live session 55 (SYS-quests/give-stale-margv).
 */
function findRecipient(ctx: CommandContext, k: number): ActionTargetResult {
  ctx.world.margv.rstrin();
  const text = ctx.world.margv.arg(k);
  return text === null ? { code: 0, options: [] } : findActionTarget(ctx, text, 0x83, undefined, true);
}

/** Code 1 | 0x20: `_TERMINATE_MULTIPLE_MATCHES(0)` prints the ambiguity list and GIVE returns 1 (live session 55). */
function ambiguousTarget(ctx: CommandContext, hit: ActionTargetResult): boolean {
  if (!(hit.code & 0x20)) return false;
  ctx.send(ambiguityLines(hit.options).join("\n"));
  return true;
}

/** Per coin (copper, silver, gold, platinum): the DLL's own string for each; runic takes currnames[CUR_RUNIC] (21e0/21ba/21cd). */
const NOT_ENOUGH_IDS = ["11e8:20a4", "11e8:20f5", "11e8:2142", "11e8:2195"] as const;
const GAVE_IDS = ["11e8:2059", "11e8:20c7", "11e8:2118", "11e8:2163"] as const;
const GAVE_YOU_IDS = ["11e8:2070", "11e8:20de", "11e8:212d", "11e8:217c"] as const;

export const giveCommand: CommandHandler = {
  name: "give",
  priority: 50,
  execute(ctx): void | CommandOutcome {
    const argv = ctx.args.trim().split(/\s+/).filter(Boolean);
    if (argv.length < 3) return { fallthrough: true };
    const me = ctx.player;
    me.sneaking = false;
    me.hidden = false;
    const raw = u16(atol(argv[0]));
    const amount = s16(raw);
    return amount >= 1 ? giveCoins(ctx, amount, argv) : giveItem(ctx, argv);
  },
};

function giveCoins(ctx: CommandContext, requested: number, argv: string[]): void {
  const me = ctx.player;
  const coin = matchCoinWord(argv[1]);
  if (coin < 0 || !isTo(argv[2])) return void ctx.send(syntaxLine());
  // margv[4]: past MARGC on `give 1 copper to` (stale, live session 55).
  const hit = findRecipient(ctx, 4);
  if (ambiguousTarget(ctx, hit)) return;
  dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
  const target = hit.code === 1 ? hit.player! : null;
  if (!target) return void ctx.send(notThatLine()); // a monster, nothing, or a hidden player the giver can't see
  // SET RECEIVE OFF (the receiver's 6ed&8, `_CMD_GIVE`): after the target is a visible player and before
  // the weight clamp. The giver sees red +; no coin moves and the
  // receiver is told nothing. (SYS-preferences/toggles; live capture still owed.)
  if (target.refuseGifts) return void ctx.send(`${RED}${dllLine("11e8:2033", givenName(target))}`);
  // Silent clamp to what the receiver can carry (16-bit signed arithmetic).
  let cap = (target.maxEncumbrance - (coinWeight(target) + carriedItemWeight(target, ctx.gameData))) * 3;
  cap = s16(cap);
  const amount = cap < 0 ? 0 : Math.min(requested, cap);
  const key = COIN_KEYS[coin];
  if (amount > me[key]) return void ctx.send(coin === 4 ? dllLine("11e8:21e0", runicName()) : dllLine(NOT_ENOUGH_IDS[coin]!)); // 21e0 currnames[CUR_RUNIC] (live)
  me[key] -= amount;
  target[key] += amount;
  // no plural form; runic is the only coin that takes the name as %s
  if (coin === 4) {
    ctx.send(dllLine("11e8:21ba", givenName(target), amount, runicName()));
    ctx.sendToPlayer(target.id, dllLine("11e8:21cd", givenName(me), amount, runicName()));
  } else {
    ctx.send(dllLine(GAVE_IDS[coin]!, givenName(target), amount));
    ctx.sendToPlayer(target.id, dllLine(GAVE_YOU_IDS[coin]!, givenName(me), amount));
  }
  tellRoomExcept(ctx, target, dllLine("11e8:2087", givenName(me), givenName(target)));
  saveBoth(ctx, me, target);
}

function giveItem(ctx: CommandContext, argv: string[]): void | CommandOutcome {
  const me = ctx.player;
  // The item is the whole rest of the line (`RSTRIN`), cut by `_FIND_ITEM_IN_INVENTORY`'s LASTWD passes; the word
  // after the matched phrase must be a prefix of "to" (`SAMETO`, so `t` serves) and the target is the words after it. Live
  // 2026-10-22 (session 54, SYS-quests/give-no-to-item-phrase): `line line 1 to hbard xx` and `give apple t hbardtmp` give
  // `give mulled wine xx` / `give apple xx yy` are speech.
  // `RSTRIN` first: a replayed (queued) line carries the bytes the last typed line left behind its NUL (world/margv.ts; live
  // session 55: a queued `give` of item 2044 took "to hbardtmp" from them).
  const input = ctx.world.margv;
  input.rstrin();
  const phrase = input.arg(1) ?? "";
  const found = findItemInInventory(me, phrase, FIND_ANY, ctx.gameData);
  if (found.ambiguous) return void ctx.send(ambiguityLines(found.options).join("\n"));
  dropResidue(ctx); // after the ambiguity list (printed with the residue): `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs (prf-residue census)
  if (!found.match) return { fallthrough: true };
  // The no-drop byte (+0x420) and the worn cursed test (abilities 0x52 / 0x53, fewer than 2 copies) refuse BEFORE the "to"
  // and target tests. Live 2026-10-22 (trigger-routing residuals): a no-drop apple pie answers
  // `give pie xx yy`, `give pie to zzz` and `give pie to <player>` alike with 222e; a droppable item without "to" or
  // without a target is speech.
  const t = found.match.template;
  const copies = dllInventorySlots(me).filter((it) => it?.templateId === t.id).length;
  const cursed = t.abilities.some((a) => a.id === 82 || a.id === 83);
  if (t.notDroppable || (cursed && isInWornSlots(me, t.id) && copies < 2)) {
    return void ctx.send(`${RED}${dllLine("11e8:222e")}`);
  }
  // `PARSIN`, then margv[k] (the word after the phrase) must SAMETO "to" and margv[k+1] is the target. Neither is checked
  // against MARGC: a phrase that ends the line reads stale slots (world/margv.ts; live sessions 54 and 55, which retired BF-007).
  const words = (t: string) => t.split(" ").filter(Boolean).length;
  const k = 1 + words(phrase) - words(found.rest);
  input.parsin();
  if (!isTo(input.arg(k))) return { fallthrough: true };
  const hit = findRecipient(ctx, k + 1);
  if (ambiguousTarget(ctx, hit)) return;
  if (hit.code !== 1) return { fallthrough: true };
  const target = hit.player!;
  if (me.activeLightSlot === found.match.index) {
    // the readied light (player+0x6ab) comes off first through `_REMOVE_ARMOUR`, as DROP's (live givedrag.json: the
    // giver's line, then the room's yellow line, before the gift's own lines). A cursed light is refused by it and given anyway (the same
    // remove_armour(usrnum, margv[1], 0) as DROP / HIDE, driven there s225; GIVE's own drive: SYS-inventory/give-cursed-readied-light)
    readiedLightOff(ctx, t);
  }
  // SET RECEIVE OFF: tested after the cursed/no-drop checks, the lit-light `_REMOVE_ARMOUR` (which has
  // already run, as in the DLL) and the target lookup. The giver sees (no colour
  // prefix: the DLL's PRF 0x130 prefix, like the line lines); the item stays; the receiver sees nothing.
  // Distinct from a full receiver's below. (SYS-preferences/toggles)
  if (target.refuseGifts) return void ctx.send(dllLine("11e8:2033", givenName(target)));
  holdDynamicSources(me); // cmd_give never recalcs the giver: SYS-rest-meditate/secondary-recalc-give-sell-rob
  const item = removeItemById(me, t.id, ctx.gameData)!;
  releaseItem(ctx.world, ctx.gameData, t.id); // `_REMOVE_ITEM_FROM_INVENTORY`: the giver's copy stops counting
  // `_ADD_ITEM_TO_INVENTORY(target)`: the item's game limit first (the receiver is told
  // SYS-inventory/limited-items), then the slot and weight gates; on refusal the target hears why and the item goes back
  // to the giver through the same gated add.
  const fits = hasSlotFor(target, t); // a key goes on the receiver's key ring (SYS-inventory/key-ring)
  const load = carriedItemWeight(target, ctx.gameData) + coinWeight(target);
  const limited = !admitItem(ctx.world, ctx.gameData, t.id);
  if (limited || !fits || t.weight + load > target.maxEncumbrance) {
    // Live givestale (2026-10-18, club armed GameLimit 1 with a stored count of 3): the receiver reads 12d1 with no
    // prompt; the giver reads 229b, then its own re-add's 12d1, and the copy is gone from both (and from the count).
    const strangeForce = dllLine("1118:12d1");
    if (limited) (ctx.sendToPlayerNoPrompt ?? ctx.sendToPlayer)(target.id, strangeForce);
    else {
      releaseItem(ctx.world, ctx.gameData, t.id); // the add's own rollback
      ctx.sendToPlayer(target.id, dllLine("1118:1304")); // weight or a full pack (F-182)
    }
    ctx.send(dllLine("11e8:229b", givenName(target)));
    if (!admitItem(ctx.world, ctx.gameData, t.id)) return void ctx.send(strangeForce);
    if (hasSlotFor(me, t)) placeItem(me, item, t);
    else releaseItem(ctx.world, ctx.gameData, t.id); // no-finding: the giver held this copy a moment ago, so its slot is free
    return;
  }
  placeItem(target, item, t);
  refreshMaxWeight(me, ctx.gameData);
  ctx.send(dllLine("11e8:2250", t.name, givenName(target)));
  ctx.sendToPlayer(target.id, dllLine("11e8:2269", givenName(me), t.name));
  tellRoomExcept(ctx, target, dllLine("11e8:227f", givenName(me), givenName(target)));
  saveBoth(ctx, me, target);
}

function tellRoomExcept(ctx: CommandContext, target: Player, text: string): void {
  const here = roomKey(ctx.player.room);
  for (const o of ctx.world.allPlayers()) {
    if (o.id !== ctx.player.id && o.id !== target.id && roomKey(o.room) === here) ctx.sendToPlayer(o.id, text);
  }
}

function saveBoth(ctx: CommandContext, a: Player, b: Player): void {
  a.dirty = true;
  b.dirty = true;
  ctx.saveNow?.(b);
  ctx.saveNow?.(a, true); // both rows in one batch, on disk before the give returns (save-writer-background)
}
