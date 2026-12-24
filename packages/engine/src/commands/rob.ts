/**
 * ROB (`_CMD_ROB`, cmd_rob) and its player branch `_ROB_USER` (rob_user, DLL
 * v2.c ~8890-9240). Desk-sourced from the recovered source and the decompile: mmud/docs/systems/rob.md.
 * SYS-rob-stash/rob-roll (strict: the genrnd draw order) and SYS-rob-stash/pvp-rob (the victim's side).
 *
 * The command always passes `what = NULL`, so the named-currency and named-item branches of `rob_user` are unreachable
 * and are not built. `rob_monster` only speaks when something was named, so ROB on a monster prints
 * nothing at all (it costs the round and clears sneak/hide).
 */
import { effectiveLvlDiff, tournamentOn } from "../data/sysopOptions.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import type { Player } from "../types/player.js";
import type { GameData, ItemTemplate } from "../types/templates.js";
import type { Currency } from "../types/world.js";
import type { Rng } from "../util/rng.js";
import { defaultRng } from "../util/rng.js";
import { C, LINE_CLEAR, dropResidue } from "./colors.js";
import { givenName } from "../player/names.js";
import { isLawful } from "../player/lawful.js";
import { ambiguityLines, dllInventorySlots, hasSlotFor, isWornId, placeItem, removeItemById } from "./items.js";
import { findTarget, MASK_FOLLOW } from "./party.js";
import { properCurrencyName } from "./get.js";
import { carriedItemWeight, coinWeight } from "../player/encumbrance.js";
import { getAbilityValue } from "./equip.js";
import { holdDynamicSources, refreshMaxWeight } from "../player/stats.js";
import { pvpGateAllows } from "./castUserTargetHooks.js";
import { addEvilPointsToPlayer } from "../combat/evilPoints.js";
import { genrnd } from "../combat/resolve.js";
import type { EvilTimers } from "../combat/evilTimers.js";
import { isProtectedRoom } from "../world/roomAttributes.js";
import { arenaSafeIn } from "../world/hangup.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import { dllLine } from "../originals/text.js";
import { ABL_GENLIGHT, ABL_LOYAL } from "@lazarus/game-model";
import { s16Biased, u16 } from "../util/int16.js";

/** `add_evil_points` kinds. */
const KIND_ROBBERY = 1;
const KIND_NOSTAR = 2;
const COIN_KEYS: (keyof Currency)[] = ["copper", "silver", "gold", "platinum", "runic"];
/** Room type 5, the Colliseum (`ROOM_COLLISEUM`). */
const COLLISEUM = 5;

const RED = `${LINE_CLEAR}${C.bRedNb}`; // ANSI_CLRLINE ANSI_LTRED
const objectPronoun = (p: Player): string => (p.gender === 1 ? "her" : "him"); // get_object_pronoun
const subjectPronoun = (p: Player): string => (p.gender === 1 ? "she" : "he"); // get_subject_pronoun

/** What `_ROB_USER` reaches outside the two player records; the command and the driven diff each supply one. */
export interface RobIo {
  gameData: GameData;
  rng: Rng;
  timers: EvilTimers;
  /** The robber's room: `rm->flags & RF_PROTECTED` and `rm->type`. Null = `get_room_data` failed (a silent return). */
  room: { protected: boolean; type: number } | null;
  /** DS:, the PvP level range (LVLDIFF). */
  lvldiff: number;
  /** (`arenasafe`). */
  arenaSafe: boolean;
  /** `tournament == TOURN_ON` (== 2): `add_evil_points` returns 0 at once. */
  tournament: boolean;
  /** `uflags[usrnum].debug`: a debugging sysop skips the level range. */
  debug: boolean;
  /** One `tell_user(usrnum)`: the robber's PRF buffer so far, flushed. */
  toRobber: (text: string) => void;
  /** `prf_prompt(target); tell_user(target)`: a line to the victim with the prompt after it. */
  toVictim: (text: string) => void;
  /** `add_logical_to_user` / `remove_logical_from_user` (WCCITOWN game limits). */
  admit: (itemId: number) => boolean;
  release: (itemId: number) => void;
  /** `plr->wgt`, the stored carried weight; the engine's is the carried items' sum (`carriedItemWeight`), the default. */
  carried?: (p: Player) => number;
}

/**
 * `_ADD_ITEM_TO_INVENTORY(unum, 0, charges, itm)`: the game limit, then the weight (the item + what is
 * carried + the coins against the maximum), then a free slot (keys on the ring). A refusal's line goes into the PRF buffer
 * (`prf`), not out: the caller's next `tell_user` carries it.
 */
function addItem(io: RobIo, p: Player, templateId: number, charges: number, t: ItemTemplate, prf: string[]): boolean {
  const carried = io.carried?.(p) ?? carriedItemWeight(p, io.gameData);
  if (!io.admit(templateId)) {
    prf.push(dllLine("1118:12d1"));
    return false;
  }
  if (t.weight + carried + coinWeight(p) > p.maxEncumbrance || !hasSlotFor(p, t)) {
    io.release(templateId);
    prf.push(dllLine("1118:1304"));
    return false;
  }
  placeItem(p, { templateId, charges: charges === -2 ? t.uses : charges }, t); // -2: a new copy, the record's uses
  return true;
}

/**
 * `_REMOVE_ITEM_FROM_INVENTORY(target, itm->number, &charges, NULL)`: the lowest carry slot first (a readied
 * light there goes out, silently), else the key ring; the copy stops counting against its game limit.
 */
function removeItem(io: RobIo, p: Player, t: ItemTemplate): number {
  const lowest = dllInventorySlots(p).findIndex((it) => it?.templateId === t.id);
  if (lowest !== -1 && p.activeLightSlot === lowest) {
    p.activeLightSlot = null;
    p.equippedLightValue -= getAbilityValue(t, ABL_GENLIGHT);
  }
  holdDynamicSources(p); // rob_user never recalcs the victim (SYS-rest-meditate/secondary-recalc-give-sell-rob)
  const removed = removeItemById(p, t.id, io.gameData);
  if (removed) {
    io.release(t.id);
    refreshMaxWeight(p, io.gameData);
  }
  return s16Biased(removed?.charges ?? 0); // the uses word is a signed int
}

/** `_ROB_USER(target, NULL)` with `robber` = `_USRNUM`. */
export function robUser(io: RobIo, robber: Player, victim: Player): void {
  const first = givenName(victim);
  const fail = `${RED}${dllLine("1118:2360", first)}`;
  // Refusals, no draw. No class gate: any class may try.
  if (isLawful(robber) || robber.evilWarnings) return io.toRobber(dllLine("1118:222b"));
  if (robber.id === victim.id) return io.toRobber(dllLine("1118:2266")); // unreachable from ROB (mask 0x80)
  if (!io.room) return;
  const inRange = pvpGateAllows({
    range: io.lvldiff,
    casterLevel: robber.level,
    targetLevel: victim.level,
    targetEvil: victim.evilPoints,
    alreadyEvil: io.timers.already(victim.id, robber.id) !== 0, // pvp_level_range_ok: already_evil(victim, attacker)
  });
  if (!inRange && !io.debug) return io.toRobber(dllLine("1118:228b"));
  if (io.room.protected || (io.room.type === COLLISEUM && io.arenaSafe)) {
    return io.toRobber(`${RED}${dllLine("1118:22c3")}`);
  }

  // `add_evil_points(usrnum, target, 1, 11, kind)`: true = refused (its own line was the only output).
  const evil = (kind: number): boolean => {
    if (io.tournament) return false;
    const refusal = addEvilPointsToPlayer(robber, victim, 1, 11, kind, { gameData: io.gameData, send: io.toRobber, timers: io.timers });
    if (refusal) io.toRobber(refusal);
    if (!refusal) robber.dirty = true;
    return refusal !== null;
  };

  // Draw 1: the skill roll against thievery. genrnd's top is exclusive (resolve.ts), so it is 1..99; the sums are 16-bit.
  const i = genrnd(io.rng, 1, 100);
  const thievery = s16Biased(robber.thievery);
  if (s16Biased(thievery + 10) < i) {
    if (evil(KIND_ROBBERY)) return;
    io.toRobber(`${RED}${dllLine("1118:2317", first, objectPronoun(victim))}`);
    io.toVictim(`${RED}${dllLine("1118:233a", givenName(robber), subjectPronoun(robber))}`);
    return;
  }
  if (thievery < i) {
    if (evil(KIND_NOSTAR)) return;
    return io.toRobber(fail);
  }
  if (evil(KIND_NOSTAR)) return;

  // Draw 2: coins or an item.
  if (genrnd(io.rng, 1, 100) < 50) {
    const cur = genrnd(io.rng, 0, 4); // 0..3: runic is never picked on the oracle's genrnd (rob.md)
    const key = COIN_KEYS[cur]!;
    // genrdn takes ints: the purse's low word, a negative one read as 0.
    const purse = s16Biased(u16(victim[key]));
    const amount = genrnd(io.rng, 0, purse < 0 ? 0 : purse);
    if (amount === 0) return io.toRobber(fail);
    victim[key] -= amount;
    robber[key] = (robber[key] + amount) >>> 0; // the purses are 32-bit words
    markDirty(robber, victim);
    return io.toRobber(`${RED}You stole ${amount} ${properCurrencyName(amount, cur)} from ${first}.`);
  }

  // The pack walk: one d100 per filled slot, a draw under 50 picks it, the last pick stands. (sic) The pick only stands when
  // the item HAS Loyal Item (ability 100): vanilla, reproduced (rob.md).
  let found = false;
  let itm: ItemTemplate | undefined;
  for (const it of dllInventorySlots(victim)) {
    if (!it || genrnd(io.rng, 1, 100) >= 50) continue;
    itm = io.gameData.items.get(it.templateId);
    found = itm?.abilities.some((a) => a.id === ABL_LOYAL) ?? false;
  }
  if (!found) {
    for (const k of victim.keyRing ?? []) {
      if (!k || genrnd(io.rng, 1, 100) >= 50) continue;
      itm = io.gameData.items.get(k.templateId);
      found = itm !== undefined;
    }
  }
  const prf: string[] = [];
  if (found && itm && itm.robable) {
    const t = itm;
    const copies =
      dllInventorySlots(victim).filter((it) => it?.templateId === t.id).length +
      (victim.keyRing ?? []).filter((k) => k?.templateId === t.id).length;
    // The only copy may not go while it is worn or wielded.
    if (copies !== 1 || !isWornId(victim, t.id)) {
      const charges = removeItem(io, victim, t);
      if (addItem(io, robber, t.id, charges, t, prf)) {
        markDirty(robber, victim);
        return io.toRobber(`${LINE_CLEAR}${dllLine("1118:23a2", t.name, first)}`);
      }
      // Too heavy for the robber: back to the victim (its own refusal, if any, joins the robber's buffer).
      addItem(io, victim, t.id, charges, t, prf);
      markDirty(robber, victim);
    }
  }
  io.toRobber([...prf, fail].join("\n"));
}

function markDirty(a: Player, b: Player): void {
  a.dirty = true;
  b.dirty = true;
}

export const robCommand: CommandHandler = {
  name: "rob",
  priority: 10,
  execute(ctx) {
    const p = ctx.player;
    p.resting = false; // line
    p.meditating = false;
    const text = ctx.args.trim();
    if (text === "") return void ctx.send(`${C.bRed}${dllLine("11b8:646")}`); // _CMD_ROB MARGC == 1
    // `find_action_target(..., SRCH_MONSTERS|SRCH_USERS|SRCH_NOTSELF)`: a hidden player the robber can't see is not found, so
    // cmd_rob's own hidden test never fires (and sneak/hide stay as they were on the not-found path).
    const t = findTarget(ctx, text, MASK_FOLLOW);
    if (t.kind === "ambiguous") return void ctx.send(ambiguityLines(t.names).join("\n"));
    dropResidue(ctx); // `terminate_multiple_matches(1)`
    if (t.kind === "none") return void ctx.send(`${LINE_CLEAR}${C.bRed}${dllLine("11b8:691")}`);
    p.sneaking = false;
    p.hidden = false;
    p.actionDelay += 1; // `add_delay(usrnum,1)`
    if (t.kind === "monster") return; // rob_monster(target, NULL): nothing
    robUser(commandRobIo(ctx, t.p), p, t.p);
  },
};

function commandRobIo(ctx: CommandContext, victim: Player): RobIo {
  const room = ctx.world.getRoom(ctx.player.room);
  return {
    gameData: ctx.gameData,
    rng: ctx.rng ?? defaultRng,
    timers: ctx.world.evilTimers,
    room: room ? { protected: isProtectedRoom(room), type: room.template.roomType } : null,
    lvldiff: effectiveLvlDiff(),
    arenaSafe: arenaSafeIn(ctx.world),
    tournament: tournamentOn(), // SYS-death-respawn/tournament-mode
    debug: false, // no-finding: the engine has no sysop debug flag (SYS-sysop/surface-strings)
    toRobber: (line) => ctx.send(line),
    toVictim: (line) => ctx.sendToPlayer(victim.id, line),
    admit: (id) => admitItem(ctx.world, ctx.gameData, id),
    release: (id) => releaseItem(ctx.world, ctx.gameData, id),
  };
}
