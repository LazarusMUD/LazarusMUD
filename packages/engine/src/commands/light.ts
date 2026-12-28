import { checkUseRestrictions } from "./equip.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import type { Player } from "../types/player.js";
import type { ClassTemplate, GameData, RaceTemplate, RoomTemplate } from "../types/templates.js";
import type { RoomCoords } from "../types/common.js";
import type { WorldState } from "../world/state.js";
import { findItemInInventory, FIND_LIGHT } from "./items.js";
import { dropResidue } from "./colors.js";
import { givenName } from "../player/names.js";
import { getAbility, type AccumulatedAbilities } from "../player/abilities.js";
import { dynamicAbilityMap, userAbilityMap } from "../player/stats.js";
import { useNoTarget } from "./consume.js";
import { dll, dllLine, type DllId } from "../originals/text.js";
import { s16 } from "../util/int16.js";

const ABILITY_ILLU = 13;
const ABILITY_LIGHT = 14;
const ABILITY_BLINDING_LIGHT = 53;
/** `_CMD_LIGHT`'s command index (command table 0x15): the verb `_USE_NO_TARGET` receives. */
const LIGHT_CMD = 0x15;

/** `_GET_LIGHT_LEVEL` clamps the summed light to this before the ability-53 add. */
export const LIGHT_CAP = 900;

const EMPTY_RACE = { abilities: [] } as unknown as RaceTemplate;
const EMPTY_CLASS = { abilities: [] } as unknown as ClassTemplate;

/** The DLL's light arithmetic is all 16-bit `int`: every sum wraps. */

/**
 * DLL `_GET_LIGHT_LEVEL` label selection — the out-param is one of SEVEN far
 * pointers in the table at (strings), picked by signed
 * compares on the final level (`< -200`, `< -150`, `< -100`, `< 0`, `< 200`, `< 900`,
 * else). The seventh (level >= 900 — reached by any room at the 900 clamp) is
 * the string `_CAN_SEE` prints bare for its too-bright band. Driver
 * truth tables: `light-level-*.csv` (commands/light.truthTable.test.ts).
 */
const LIGHT_LABELS: [number, DllId][] = [
  [-200, "1118:21d6"],
  [-150, "1118:21e2"],
  [-100, "1118:21ec"],
  [0, "1118:21fb"],
  [200, "1118:2205"],
  [LIGHT_CAP, "1118:2213"],
];
const LIGHT_LABEL_BLIND: DllId = "1118:221c";
/** `can_see`'s ST_BLIND line: sent before the light level is read; the too-bright band prints `LIGHT_LABEL_BLIND` instead. */
export const blindLine = (): string => dllLine("1210:16e");

export function getLightLabel(level: number): string {
  for (const [threshold, label] of LIGHT_LABELS) {
    if (level < threshold) return dll(label);
  }
  return dll(LIGHT_LABEL_BLIND);
}

/**
 * `_GET_USER_ABILITY_VALUE` post-processing of its int16 sum: the value
 * -32000 is the "no value" sentinel and reads back as 0 (both the return and the out-param).
 */
function userAbilityValue(ab: AccumulatedAbilities, id: number): number {
  const v = s16(getAbility(ab, id));
  return v === -32000 ? 0 : v;
}

/** The player's ability table over every source the DLL walks (grant/spells/race/class/gear). */
export function playerLightAbilities(player: Player, gameData: GameData): AccumulatedAbilities {
  const race = gameData.races.get(player.raceId) ?? EMPTY_RACE;
  const cls = gameData.classes.get(player.classId) ?? EMPTY_CLASS;
  return userAbilityMap(player, race, cls, gameData);
}

/**
 * One in-room player's contribution to everyone's light: player+0xcc (the lit source's
 * ability 54, written by `_CMD_LIGHT`) + player+0x6ad (the dynamic-stats slot of ability
 * 14 "Light" — sunsword, starlight, …; id→offset execution-confirmed by effect_apply_family).
 */
export function playerRoomLight(p: Player, gameData: GameData): number {
  return playerRoomLightFrom(p, { lightAbilities: (q) => playerLightAbilities(q, gameData) }, gameData);
}

/**
 * `playerRoomLight` with the player's full ability table supplied by the caller (a settle sweep memoizes it:
 * net/settleSweep.ts). `src` is asked only when no hold is in place.
 */
export function playerRoomLightFrom(p: Player, src: { lightAbilities(p: Player): AccumulatedAbilities }, gameData: GameData): number {
  // +0x6ad is a dynamic field: a held grant shows only after the next `update_dynamic_stats` (SYS-rest-meditate/derived-refresh-window).
  return s16(p.equippedLightValue + s16(getAbility(p.dynamicSources ? dynamicAbilityMap(p, gameData, false) : src.lightAbilities(p), ABILITY_LIGHT)));
}

function sameRoom(a: RoomCoords, b: RoomCoords): boolean {
  return a.map === b.map && a.x === b.x && a.y === b.y && a.z === b.z;
}

/**
 * The character's lasting sight, for the web client's route planner (SYS-platform-beta/nav-dark-search-race-sight, owner
 * s596: the engine sends it, the client never shows it): what `computeLightLevel` adds for the viewer alone, from the
 * sources that stay put (race, class, quest grants, worn and carried gear), i.e. ability 13 plus the viewer's own ability
 * 14. A lit light (player+0xcc) and active spells are left out: both run out, and the run's kit and Light rules cover them.
 * A room is too dark for this character when `room.lightLevel + lastingSight < -150` (`canSee`).
 */
export function lastingSight(player: Player, gameData: GameData): number {
  const ab = playerLightAbilities({ ...player, activeSpells: [] }, gameData);
  return s16(userAbilityValue(ab, ABILITY_ILLU) + s16(getAbility(ab, ABILITY_LIGHT)));
}

/** Every in-game player standing in `viewer`'s room — the viewer included — contributes. */
export function roomLightContributions(viewer: Player, world: WorldState, gameData: GameData): number[] {
  const out: number[] = [];
  for (const p of world.allPlayers()) {
    if (sameRoom(p.room, viewer.room)) out.push(playerRoomLight(p, gameData));
  }
  return out;
}

/**
 * DLL `_GET_LIGHT_LEVEL`, byte-for-byte
 *   level = room[0x468] + ability13(viewer)            // _GET_USER_ABILITY_VALUE(0xd, …, 0x35, &b53)
 *   for every in-game channel in the viewer's room: // + 4-word room compare
 *     level += player[0xcc] + player[0x6ad]
 *   if (level >= 900) level = 900
 *   level += ability53(viewer)                         // the out-param, added AFTER the clamp
 * All int16. Only the VIEWER's abilities 13/53 count; other players add only 0xcc + 0x6ad.
 */
export function computeLightLevel(
  roomBase: number,
  viewerAbilities: AccumulatedAbilities,
  roomLight: readonly number[],
): number {
  let level = s16(roomBase + userAbilityValue(viewerAbilities, ABILITY_ILLU));
  for (const c of roomLight) level = s16(level + c);
  if (level >= LIGHT_CAP) level = LIGHT_CAP;
  // Ability 53 (BlindingLight) is the only lift past the clamp into `_CAN_SEE`'s >= 901
  // band. No shipped content grants it (F-095, guarded by player/abilityReachability.test.ts),
  // so the term is inert in vanilla data — but it is the DLL formula, so it is applied.
  return s16(level + userAbilityValue(viewerAbilities, ABILITY_BLINDING_LIGHT));
}

export function getLightLevel(
  player: Player,
  room: RoomTemplate,
  world: WorldState,
  gameData: GameData,
): number {
  return computeLightLevel(
    room.lightLevel,
    playerLightAbilities(player, gameData),
    roomLightContributions(player, world, gameData),
  );
}

// DLL _CAN_SEE (191 bytes): light < -150 = too dark, light >= 901 = too bright
// A blind player (ST_BLIND, ability 107) gets first (can_see): `blindLine`, tested by the callers
// (look.ts `cannotSeeLine`) BEFORE the light level is worked out. SYS-spells/blind-user-status
export function canSee(lightLevel: number): boolean {
  return lightLevel >= -150 && lightLevel < 901;
}

// DLL _CMD_LIGHT (712 bytes): "LIGHT" no-args displays level, "LIGHT <item>" activates light source
export const lightCommand: CommandHandler = {
  name: "light",
  priority: 10,
  execute(ctx: CommandContext) {
    const args = ctx.args.trim();

    // LIGHT (no args) — display line
    if (args.length === 0) {
      const room = ctx.world.getRoom(ctx.player.room);
      if (!room) return;
      const level = getLightLevel(ctx.player, room.template, ctx.world, ctx.gameData);
      const label = getLightLabel(level);
      // No colour of its own (cmd_light): the dispatcher's PRF residue opens the line (live s122 raws, 4/4).
      ctx.send(dllLine("11e8:1eb8", label));
      return;
    }

    // Light-only lookup (flag 0x404): a non-light name match is skipped, and a miss falls to
    // speech (live 2026-10-02: `light club`, `light zzz` → You say "...").
    const { match } = findItemInInventory(ctx.player, args, FIND_LIGHT, ctx.gameData);
    dropResidue(ctx); // `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs after the lookup (prf-residue census)
    if (!match) return { fallthrough: true } as const;

    // DLL: check charges remaining
    // `_CMD_LIGHT`: a key-ring hit skips the 0x404 filter (SYS-inventory/key-ring), so the type is
    // tested here: no uses and not a light (type 6) = speech; with uses, a non-light is refused by name (live `light
    // ruby`, aplus7: with the key's name)
    // the test is uses == 0 (`local_4 == 0`): unlimited uses (-1) light (live givedrag: a DB-armed torch
    // with ItemUses -1 lit)
    if (match.item.charges === 0) {
      if (match.template.type !== 6) return { fallthrough: true } as const;
      ctx.send(dllLine("11e8:1f68"));
      return;
    }

    // `_CMD_LIGHT` (after the find + recharge test, before the already-lit test)
    // `_USER_CAN_USE` refuses with. Live 2026-10-11 (Witchunter + ability-28 marsh light).
    if (checkUseRestrictions(ctx.player, match.template, ctx.gameData)) {
      ctx.send(dllLine("11e8:1eee"));
      return;
    }

    if (match.template.type !== 6) {
      // `cmd_light`: `line ` with ANSI_LTREDBLK; reached only through a key-ring hit (the 0x404 lookup
      // filter drops every other non-light, shimmering portal included). Driven: strings/light.json K-ruby, K-key (SYS-light/strings).
      ctx.send(dllLine("11e8:1f50", "\x1b[1;31;40m", match.template.name));
      return;
    }

    // — the DLL's LAST refusal, so a
    // miss with something lit is still speech.
    if (ctx.player.activeLightSlot !== null) {
      ctx.send(dllLine("11e8:1f0c"));
      return;
    }

    // `_CMD_LIGHT` : CLRPRF, then `_USE_NO_TARGET(item, usr, cmd)` runs the item's abilities (54 adds its light value to
    // player+0xcc, silently; 43 casts its spell, mode 1: the incense). A 0 return lights nothing and prints nothing; else
    // player+0x6ab = the carry slot. Driven: class-gate/light-gate.json (SYS-inventory/class-gate-consumers).
    if (!useNoTarget(ctx, match.template, LIGHT_CMD)) return;
    ctx.player.activeLightSlot = match.index;
    ctx.player.dirty = true;

    ctx.send(dllLine("11e8:1f2d", match.template.name));

    // name, his/her, item
    const pronoun = ctx.player.gender === 0 ? "his" : "her";
    ctx.sendToRoom(dllLine("11e8:1f3e", givenName(ctx.player), pronoun, match.template.name), true);
  },
};
