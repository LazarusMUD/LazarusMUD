import { runRoomSpecialCommand } from "../quests/host.js";
import { currencyPluralName, currencySingularName, matchCurrencyName, properCurrencyName } from "./currency.js";
import { WORNLOC_IDS, wornSlotWord } from "./inventory.js";
import { coinParts } from "../world/coins.js";
import { hairAndEyesPhrase } from "../player/appearance.js";
import { ARENA_ROOM_TYPE, DIRECTION_NAMES, oppositeDirection } from "../types/common.js";
import type { Direction, RoomCoords } from "../types/common.js";
import { ExitType, roomKey, type RoomExit } from "../types/templates.js";
import type { GameData, MonsterTemplate, SpellTemplate } from "../types/templates.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import type { Currency, DoorState, MonsterInstance, Room } from "../types/world.js";
import { hiddenWord, toggleWord } from "../world/exitRelock.js";
import type { ItemInstance, Player } from "../types/player.js";
import type { WorldState } from "../world/state.js";
import { doorLabel, doorWord, parseDirection } from "./doors.js";
import { getLightLevel, getLightLabel, canSee, blindLine } from "./light.js";
import { dropResidue, C, LINE_CLEAR } from "./colors.js";
import { paletteColour, Slot } from "../player/palette.js";
import { substituteMessage } from "../data/messages.js";
import { givenName } from "../player/names.js";
import { monsterHasAbility } from "../combat/fighter.js";
import { liveUserAbilities } from "../player/stats.js";
import { LONG_TEXT_COLOR, blockParts } from "../quests/script.js";
import { ambiguityLines, dllInventorySlots, ljnsame } from "./items.js";
import { findActionTarget, type ActionTargetResult } from "./actionTarget.js";
import { findSpellInSpellbook } from "./spellMath.js";
import { getShop, shopItemFromName } from "./shop.js";
import { insideAutocombat, matchCombatTarget } from "../player/autocombat.js";
import { seesHidden } from "../player/seeHidden.js";
import { defaultRng } from "../util/rng.js";
import { dll, dllLine, dllf, type DllId } from "../originals/text.js";
import { s16 } from "../util/int16.js";

function sanitizeGameText(text: string): string {
  const nullIdx = text.indexOf("\0");
  const clean = nullIdx >= 0 ? text.slice(0, nullIdx) : text;
  return clean
    .split("\n")
    .filter((line) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(line))
    .join("\n")
    .trim();
}


/**
 * `_DISPLAY_CONVERSION_RATES`: `ESC[0;36m`, the blank line and header, then
 * four times, highest coin first (rates..4c, 100/100/10/10). The room display (a bank) and `help conversion`
 * (help_text) share it; the DLL's line clear before the colour is host-side bytes the engine does not send.
 */
export function conversionRatesBlock(): string[] {
  const lines = ["\x1b[0;36m", dllLine("1160:1449").slice(1)];
  for (const [rate, from, to] of [[100, 3, 4], [100, 2, 3], [10, 1, 2], [10, 0, 1]] as const) {
    lines.push(dllLine("1160:146e", rate, currencyPluralName(from), currencySingularName(to)));
  }
  return lines;
}

// DLL _DISPLAY_ITEMS_IN_ROOM: currency + items on one
// comma-separated line, highest denomination first, items deduplicated.

export function formatGroundLine(
  gc: Currency,
  groundItems: ItemInstance[],
  gameData: GameData,
): string | null {
  const parts = coinParts(gc);

  // DLL _DISPLAY_ITEMS_IN_ROOM (lines 36382-36476): builds a dedup
  // table keyed by item template — duplicates increment a count instead of adding
  // a row (F-002). It fills the table from the *highest* empty slot and renders
  // low→high, so distinct items appear in REVERSE of their first-occurrence
  // (room-slot) order, with each consolidated at its first occurrence (F-001).
  // Count > 1 renders as "N name" (count + space + singular name, NOT pluralised)
  // — oracle-confirmed: the ground line counts a stack (3 of item 119).
  const order: number[] = [];
  const counts = new Map<number, number>();
  const names = new Map<number, string>();
  for (const gi of groundItems) {
    const template = gameData.items.get(gi.templateId);
    if (!template) continue;
    if (counts.has(gi.templateId)) {
      counts.set(gi.templateId, counts.get(gi.templateId)! + 1);
    } else {
      counts.set(gi.templateId, 1);
      names.set(gi.templateId, template.name);
      order.push(gi.templateId);
    }
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const count = counts.get(id)!;
    parts.push(count > 1 ? `${dllf("1160:11e5", count)}${names.get(id)!}` : names.get(id)!); // "%d "
  }

  return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * DLL `_SECRET_VISIBLE_EXIT` — the OVERRIDE that puts a normally-concealed
 * exit back on the list. `isExitVisible` consulted only the default-hidden type list and
 * never this, which is why 275 exits vanilla displays were invisible in the engine (F-093).
 *
 * Three independent clauses, one per concealed type, each reading a different `para`:
 *
 *   type 6  (Hidden)       visible once para1 has bit 2 (4) or bit 3 (8)
 *   type 9  (Trap)         visible unless para2 == 2
 *   type 16 (MessageGuard) visible while para3 == 0
 *
 * The scale is lopsided and worth knowing: of 273 Trap exits in the shipped data 271 have
 * `para2 == 0`, and both MessageGuard exits have `para3 == 0` — so nearly every one of
 * them is listed in vanilla, while the engine hid the lot. Hidden exits go the other way:
 * none ship pre-revealed, 180 are searchable, 1,203 are neither.
 *
 * Each clause reads the LIVE room record, as the DLL's single record is (`ds`, the exit's runtime state): SEARCH writes
 * para1 = 4 and a remote action 8 (`hiddenBits`), the relock kick flips a 0x10 exit's para3 (`toggleWord`) and the
 * trap verbs move para2 (`trapState`). SYS-doors/hidden-rehide.
 */
function isSecretExitVisible(exit: RoomExit, ds: DoorState | undefined): boolean {
  switch (exit.type) {
    case ExitType.Hidden:
      return (hiddenWord(exit, ds) & 0x0c) !== 0;
    case ExitType.Trap:
      return (ds?.trapState ?? exit.para2) !== 2;
    case ExitType.MessageGuard:
      return toggleWord(exit, ds) === 0;
    default:
      return false;
  }
}

/**
 * DLL `_VISIBLE_EXIT`: the secret override first, then the default-hidden
 * type list. The DLL also rejects an exit whose destination is zero unless the secret override
 * lists it: `template.exits` carries only exits with a destination, and the destination-0 slots the
 * override can list come in as `template.deadExits`, which `obviousExitsLine` checks with the
 * override alone.
 */
export function isExitVisible(exit: RoomExit, ds?: DoorState): boolean {
  if (isSecretExitVisible(exit, ds)) return true;

  switch (exit.type) {
    case ExitType.Hidden:
    case ExitType.Trap:
    case ExitType.CompanionPortal:
    case ExitType.Blocked:
    case ExitType.MessageGuard:
      return false;
    default:
      return true;
  }
}


// F-040: monster inspect health line uses the monster's GENDER PRONOUN, not a
// hardcoded "It". The monster gender encoding (DAT) differs from the player one:
// 0 = neuter ("It"), 1 = male ("He"), 2 = female ("She"). Oracle-confirmed:
// filthbug/giant rat (0) -> "It", Corwyn (1) -> line
// female healer (2) -> "She". (The old "regardless of gender" note was from a
// genderless mob — capture-23 — and wrong for gendered NPCs.)
const MONSTER_SUBJECT_PRONOUN: Record<number, string> = { 0: "It", 1: "He", 2: "She" };

// The player pronoun routines / b42c / b484 / b3d4 test the gender BYTE (+0x7b9): 'F' (0x46) she / her / her / she, 'M'
// (0x4d) he / him / his / he, any other byte it / it / its / it. The engine stores 0 = 'M', 1 = 'F' (the other bytes are unreachable).
const PRONOUNS_SUBJECT: Record<number, string> = { 0: "He", 1: "She" };
const PRONOUNS_OBJECT: Record<number, string> = { 0: "him", 1: "her" };
const PRONOUNS_POSSESSIVE: Record<number, string> = { 0: "his", 1: "her" };

// DLL _DISPLAY_USER_DESC stat descriptor tables — strings extracted from WCCMMUD.DLL binary,
// thresholds from Ghidra decompilation of _DISPLAY_USER_DESC.
// The six stats are the CURRENT words (+0xa2..+0xac: INT WIL STR HEA AGI CHR), compared unsigned; the NATURAL words (+0x96..) are never
// read (driven 2026-10-22, display-user-desc: cur-* vs nat-* sweeps with a decoy in the other slot), so a buffed stat shows.

const STR_DESCRIPTORS: [number, () => string][] = [
  [110, () => dll("1160:1691")],
  [100, () => dll("1160:1687")],
  [90, () => dll("1160:166f")],
  [80, () => dll("1160:165e")],
  [70, () => dll("1160:1655")],
  [60, () => dll("1160:164a")],
  [50, () => dll("1160:1639")],
  [40, () => dll("1160:162a")],
  [30, () => dll("1160:1625")],
  [0, () => dll("1160:1620")],
];

const AGI_DESCRIPTORS: [number, () => string][] = [
  [100, () => dll("1160:1709")],
  [90, () => dll("1160:16f4")],
  [80, () => dll("1160:16e1")],
  [70, () => dll("1160:16d4")],
  [60, () => dll("1160:16c9")],
  [50, () => dll("1160:16be")],
  [40, () => dll("1160:16b4")],
  [30, () => dll("1160:16ab")],
  [0, () => dll("1160:16a4")],
];

const HEA_DESCRIPTORS: [number, () => string][] = [
  [100, () => dll("1160:1750")],
  [90, () => dll("1160:1747")],
  [80, () => dll("1160:173f")],
  [70, () => dll("1160:1739")],
  [60, () => dll("1160:1733")],
  [50, () => dll("1160:172b")],
  [40, () => dll("1160:1726")],
  [30, () => dll("1160:1720")],
  [0, () => dll("1160:1719")],
];

const CHR_DESCRIPTORS: [number, (gender: number) => string][] = [
  [100, (g) => dllf("1160:18ba", PRONOUNS_OBJECT[g] ?? "it")],
  [90, (g) => dllf("1160:186d", PRONOUNS_POSSESSIVE[g] ?? "its")],
  [80, () => dll("1160:183c")],
  [70, (g) => dllf("1160:1806", PRONOUNS_OBJECT[g] ?? "it")],
  [60, () => dll("1160:17db")],
  [50, () => dll("1160:17b6")],
  [40, () => dll("1160:179b")],
  [30, () => dll("1160:177c")],
  [0, () => dll("1160:1759")],
];

const INT_DESCRIPTORS: [number, () => string][] = [
  [100, () => dll("1160:1975")],
  [90, () => dll("1160:196c")],
  [80, () => dll("1160:1962")],
  [70, () => dll("1160:1951")],
  [60, () => dll("1160:194a")],
  [50, () => dll("1160:193e")],
  [40, () => dll("1160:1930")],
  [30, () => dll("1160:1923")],
  [0, () => dll("1160:1913")],
];

const WIL_DESCRIPTORS: [number, (gender: number) => string][] = [
  [100, (g) => dllf("1160:1a7d", PRONOUNS_SUBJECT[g]?.toLowerCase() ?? "it")],
  [90, () => dll("1160:1a51")],
  [80, (g) => dllf("1160:1a27", PRONOUNS_POSSESSIVE[g] ?? "its")],
  [70, (g) => dllf("1160:1a0c", PRONOUNS_OBJECT[g] ?? "it")],
  [60, () => dll("1160:19eb")],
  [50, () => dll("1160:19d0")],
  [40, () => dll("1160:19bb")],
  [30, () => dll("1160:19a0")],
  [0, () => dll("1160:1981")],
];

function getStatDescriptor(value: number, table: [number, () => string][]): string {
  for (const [threshold, desc] of table) {
    if (value >= threshold) return desc();
  }
  return table[table.length - 1][1]();
}

function getGenderedStatDescriptor(value: number, table: [number, (gender: number) => string][], gender: number): string {
  for (const [threshold, fn] of table) {
    if (value >= threshold) return fn(gender);
  }
  return table[table.length - 1][1](gender);
}

/**
 * `_DISPLAY_MONSTER_DESC`'s health line: pct = hp * 100 / the TEMPLATE's max HP (+0x73 read as a SIGNED
 * int, long multiply and divide, truncating), then the tiers by the cut points 20 / 30 / 50 / 70 / 85 / 100. Driven 2026-10-22
 * (display-monster-desc: every percent 0..101 at max HP 100, plus max HP 7 / 300 / -1 (a stored 65535)). The old 1.0 / 0.6 / 0.3 ratio
 * cuts and four tiers were an inference.
 *
 * A zero max HP: `_LDIV@` is a host routine (MBBSEmu Majorbbs.f_ldiv -> Math.DivRem), and a divide by zero there is an unhandled .NET
 * exception, which MBBSEmu reports as a MODULE CRASH (the emulator's own divide-by-zero crash report, not a game line, the module is disabled, the PRF the call
 * built is never sent). A DOS host's divide would fault as well (unverified: this project has no DOS host to run). So vanilla has NO
 * defined output for it that the oracle can show: no shipped template has
 * +0x73 = 0 (1100 of 1100 are 1..32000), and the engine's pct 0 for it is a guard, not a reproduction.
 * Driven 2026-10-22 (display-monster-desc.json hp-m0-*: return 1 / halt, the PRF stops after the description prose);
 * SYS-room-display/look-monster-hp0 is closed as an undefined-behaviour record, not a mechanic (no-finding: vanilla crashes).
 */
export function getMonsterHealthText(hp: number, maxHp: number, gender: number): string {
  const pronoun = MONSTER_SUBJECT_PRONOUN[gender] ?? "It";
  const mh = s16(maxHp);
  const pct = mh !== 0 ? Math.trunc(Math.imul(hp, 100) / mh) : 0;
  const tier = pct >= 100 ? dll("1160:15eb") : pct >= 85 ? dll("1160:15da") : pct >= 70 ? dll("1160:15c7") : pct >= 50 ? dll("1160:15b7")
    : pct >= 30 ? dll("1160:15a6") : pct >= 20 ? dll("1160:1593") : dll("1160:1cde");
  return dllLine("1160:1cf6", pronoun, tier);
}

/**
 * `_DISPLAY_USER_DESC`'s health line, driven 2026-10-22 (display-user-desc: every percent 0..101 at max HP 100
 * max HP 3 / 7 / 300 / 999 / 20000 / 32767 / -1, hp -32768..32767). pct = hp * 100 / max HP (+0xae, a SIGNED int, truncating), the word by
 * at the cut points 20 / 40 / 60 / 80 / 100: not the monster line's seven tiers. Then, whatever the percent, an HP below 1 (`(int)player+0xb0 < 1`) replaces the word
 * with and, unless the aid flag (+0x69b, `Player.aided`) is set, appends -- the line ends "...heavily!." (the sentence's own period follows). The DLL still runs the LDIV first, so a zero max HP
 * crashes the module here as on the monster line (see getMonsterHealthText; the engine's pct 0 is a guard).
 * The old "He is dead." early return and the 4-tier ratio table (F-041, INFERRED from the monster table) were not the DLL.
 */
export function getPlayerHealthText(hp: number, maxHp: number, aided: boolean): string {
  if (hp < 1) return `${dll("1160:15f5")}${aided ? "" : dll("1160:1606")}`;
  const mh = s16(maxHp);
  const pct = mh !== 0 ? Math.trunc(Math.imul(hp, 100) / mh) : 0;
  return pct < 20 ? dll("1160:1593") : pct < 40 ? dll("1160:15a6") : pct < 60 ? dll("1160:15b7") : pct < 80 ? dll("1160:15c7")
    : pct < 100 ? dll("1160:15da") : dll("1160:15eb");
}

// DLL _CMD_EQUIP slot labels — shared with equipped.ts
// F-023 (oracle hwaraudit, `look <self>`): the look-at-player equipment labels
// are the inventory labels (F-016) wrapped in parens — CONFIRMED for Head/Torso/
// Hands/Feet/Legs (+ the weapon's). The other slots are inferred
// as "(" + inventory label + ")" (not separately captured — the worn armbands/
// belt were in a broken DB-injected state during the audit, so arms/waist etc.
// couldn't be confirmed). Previously these were lowercase ("(head)"/"(body)"/
// "(face)"/"(ear)") which diverged in both case and wording.
// SYS-platform-beta/world-worn-slot-names: the word in parentheses is the world's wornlocs[] line (inventory.ts wornSlotWord).
const slotTag = (slot: number): string => { const w = wornSlotWord(slot); return `(${w || dll(WORNLOC_IDS[0])})`; };

/**
 * Runs `fn` with the player standing in `at`, and puts them back whatever happens, in their old place among the room's occupants.
 * Not `enterRoom`: nobody arrived or left, so the panels' notes of unheard arrivals and departures must stay as they were.
 */
function standingIn(ctx: CommandContext, at: RoomCoords, fn: () => void): void {
  const { player, world } = ctx;
  const home = player.room;
  const homePlayers = world.getRoom(home)?.players;
  const order = [...(homePlayers ?? [])];
  const farPlayers = world.getRoom(at)?.players;
  homePlayers?.delete(player.id);
  farPlayers?.add(player.id);
  player.room = { ...at };
  try {
    fn();
  } finally {
    player.room = home;
    farPlayers?.delete(player.id);
    homePlayers?.clear();
    for (const id of order) homePlayers?.add(id);
  }
}

/**
 * DLL `_CMD_LOOK` direction path (`_PARSE_COMMAND` index <= 9). An empty exit slot — or
 * an exit that is not visible from here (blocked, companion-portal, unrevealed hidden, tripped trap:
 * the DLL's case 6/9/10/0xc arms, mirrored by `isExitVisible`) — prints bright red (up)
 * (down) or with the direction name (the other eight). Otherwise the player is
 * moved into the neighbouring room for one `_DISPLAY_ROOM_DESC` and back, so the view is the full
 * room display. Live (n4a-look-targets): that room name is `1;36` with NO `;40`, unlike a plain look.
 * The closed-door / spell-cast-message exit arms stay unported
 * SYS-detailed-look/other-targets.
 */
function lookAtDirection(ctx: CommandContext, dir: Direction): void {
  const room = ctx.world.getRoom(ctx.player.room);
  if (!room) return;

  const exit = room.template.exits.find((e) => e.direction === dir);
  const noExit = (): void => {
    const msg =
      dir === 8 ? dllLine("11b8:43e")
      : dir === 9 ? dllLine("11b8:45b")
      : dllLine("11b8:47a", DIRECTION_NAMES[dir]);
    ctx.send(`${C.bRed}${msg}`); // live n4a-look-targets: 1;31;40
  };
  // cmd_look, `switch (rm->exittypes[dir])` (driven: strings_look.json, SYS-detailed-look/other-targets). It is NOT the room list's
  // `_VISIBLE_EXIT`: a shut KEY (2) or DOOR (7) exit answers (state word != LOCK_OPEN), a HIDDEN (6) exit
  // is looked through only with EXF_VISBLOCKED (par1 bit 8), TEXT (10) and REMOTE (12) exits are "no exit", a TRAP (9) with par2 == 2 is "no exit",
  // a CAST (22) exit with a message (par4) prints that message INSTEAD of the room, and every other type (incl. 11 gate, 16 timed) is looked through.
  if (!exit) {
    noExit();
    return;
  }
  const ds = room.doorStates.get(dir);
  switch (exit.type) {
    case ExitType.Locked:
    case ExitType.WoodBolted:
      if (doorWord(room, exit) !== 0) {
        ctx.send(dllLine("11b8:417")); // (no colour of its own: the command residue's)
        return;
      }
      break;
    case ExitType.Hidden:
      if ((hiddenWord(exit, ds) & 0x08) === 0) {
        noExit();
        return;
      }
      break;
    case ExitType.CompanionPortal:
    case ExitType.Blocked:
      noExit();
      return;
    case ExitType.Trap:
      if ((ds?.trapState ?? exit.para2) === 2) {
        noExit();
        return;
      }
      break;
    case ExitType.SpellCast:
      if (exit.para4 !== 0) {
        const m = ctx.gameData.messages.get(exit.para4);
        if (m) ctx.send(m.line1); // `get_message_data(exitpar4s)`, msgs[0], `tell_user`; a missing message prints nothing
        return;
      }
      break;
    default:
      break;
  }

  // `_CMD_LOOK` direction branch: only past the no-exit refusals, and only when not
  // hidden, YOUR room hears (up, down) and the
  // room looked into hears (509 above, 522 below), magenta. Live
  // 2026-10-11 (multisession/peek.json): the side named is the arrival side (north -> "from the
  // south", southeast -> "from the northwest"); no line for a refused direction.
  const name = givenName(ctx.player);
  const blind = cannotSeeLine(ctx) !== null;
  if (!ctx.player.hidden && !blind) {
    ctx.sendToRoom(
      dir === 8 ? dllLine("11b8:49d", name) : dir === 9 ? dllLine("11b8:4b0", name) : dllLine("11b8:4c5", name, DIRECTION_NAMES[dir]),
      true,
      0,
      false, undefined, undefined, [ctx.player.id], // party-sneak-member-seen-acting
    );
  }
  // `_CMD_LOOK` moves the looker in (set_user_location), runs `_USER_ALLOWED_IN_ROOM(..., 1)` and draws
  // the room, then moves him back: the permNpc respawns, but the looker now stands in the room, so a lair never fills (F-168).
  // Standing there, the looker hears the arrival line and not the line its own room gets (live s190
  // SYS-spawn/permnpc-entry-live), and the room is lit by the lights in it (SYS-light/look-dir-far-room-light).
  const lookedInto = ctx.world.getRoom(exit.destination);
  // `user_allowed_in_room`'s first check runs in look-only mode too: an arena (type 2) past its maximum level
  // prints its line and returns before the permNpc / lair work; LOOK ignores the answer and shows the room (live s214, 2146 down).
  const tooFar = lookedInto?.template.roomType === 2 && ctx.player.level > lookedInto.template.maxIndex;
  if (tooFar) ctx.send(dllLine("1118:87c"));
  const ownRoom = roomKey(exit.destination) === roomKey(ctx.player.room);
  standingIn(ctx, exit.destination, () => {
    if (lookedInto && ctx.world.generator && !tooFar) {
      ctx.world.generator.onUserAllowedInRoom(lookedInto, ctx.rng ?? defaultRng, { lookerPresent: true });
    }
    // `roomViewed` is the client's view of the player's own room, which this is not
    displayRoom(ownRoom ? ctx : { ...ctx, roomViewed: undefined }, exit.destination, C.bCyanNb);
  });
  if (!ctx.player.hidden && !blind) {
    // up/down: no-finding: the shipped Newhaven capture rooms have no vertical exit; the arrival side of an
    // upward look is "below" by the same table the lateral case confirmed live.
    const side = dir === 8 ? "below" : dir === 9 ? "above" : `the ${DIRECTION_NAMES[oppositeDirection(dir)]}`;
    ctx.sendToRoomAt?.(exit.destination, `\x1b[0;35m${name} peeks in from ${side}!`);
  }
}

/** `find_action_target`'s flag word SRCH_ANYTHING: monsters, users, inventory, floor, spells, 0xF000. */
const SRCH_ANYTHING = 0xf037;
/** `find_action_target`'s `*type` (`findActionTarget`'s code). */
const FTT_USER = 0x01;
const FTT_MONSTER = 0x02;
const FTT_FLOOR = 0x04;
const FTT_INVENTORY = 0x08;
const FTT_SPELL = 0x10;
const FTT_MULTIPLE = 0x20;

/** `match_combat_target` (player/autocombat.ts) as a look target. */
function lookCombatTarget(ctx: CommandContext, typed: string): ActionTargetResult | null {
  const hit = matchCombatTarget(ctx.player, typed, ctx.world);
  if (!hit) return null;
  return "player" in hit ? { code: FTT_USER, player: hit.player, options: [] } : { code: FTT_MONSTER, monster: hit.monster, options: [] };
}

/**
 * The finder half of `_CMD_LOOK`'s name branch: `find_action_target` with SRCH_ANYTHING, then the FTT_MULTIPLE test.
 * `{ list }` = the "which one did you mean?" options (the command prints them and ends); `{ target }` = what was found (code 0 = nothing).
 * Exported for the driven diff (look.drivenTrace.test.ts), which compares the choice against the DLL's display calls.
 */
export function resolveLookTarget(ctx: CommandContext, typed: string): { list: string[] } | { target: ActionTargetResult } {
  const t = findActionTarget(ctx, typed, SRCH_ANYTHING, (text) => findSpellInSpellbook(ctx, text));
  if (!(t.code & FTT_MULTIPLE)) return { target: t };
  const picked = insideAutocombat(ctx.player) ? lookCombatTarget(ctx, typed) : null;
  return picked ? { target: picked } : { list: t.options };
}

/**
 * LOOK {name}: `find_action_target` over the whole rest of the line with SRCH_ANYTHING (monsters, players
 * carried items, room items, the spell book; actionTarget.ts), so the match rules, the channel order of the player scan and the
 * shared ambiguity count are the finder's. Several matches end the look with the line list, unless the
 * player is in autocombat and the name answers its target (`match_combat_target`). Live 2026-10-27
 * (s121-live/group1.json, harness/playerOrder.oracle.test.ts): `look hwar` with Hwargob (channel 2) and Hwarelf (channel 3) lists both,
 * in channel order.
 */
function lookAtTarget(ctx: CommandContext): void {
  const typed = ctx.args.trim();
  const found = resolveLookTarget(ctx, typed);
  if ("list" in found) {
    // `terminate_multiple_matches(0)`: the heading is `add_multiple_option`'s, so a count with no option behind it (hidden floor fits
    // that were not taken) shows nothing at all
    if (found.list.length) ctx.send(ambiguityLines(found.list).join("\n"));
    return;
  }
  const t = found.target;
  dropResidue(ctx); // `terminate_multiple_matches(1)` CLRPRFs after the target lookup (prf-residue census: look <target> C)

  if (t.code === FTT_MONSTER && t.monster) {
    displayMonsterDesc(ctx, t.monster, ctx.gameData.monsters.get(t.monster.templateId));
    return;
  }
  if (t.code === FTT_USER && t.player) {
    // the finder already passed a hidden player only to itself or a see-hidden looker (`_CMD_LOOK`'s own test)
    const p = t.player;
    displayPlayerDesc(ctx, p);
    ctx.lookedAt?.(p);
    // `_CMD_LOOK` player branch: the target hears (cyan, live
    // 2026-10-11 multisession/peek.json) unless the looker is hidden; the rest of the room (neither
    // party) (cyan 0;36). Live 2026-10-12 lookplayer.json (three
    // sessions): both lines, `l` and a name prefix too; a self-look sends no line and the
    // others see line. Uncaptured (both hide attempts failed): the hidden-looker and
    // hidden-target gates, desk-read from the decompile (SYS-room-announcements/look-player-hidden).
    if (!ctx.player.hidden) {
      if (p.id !== ctx.player.id) ctx.sendToPlayer(p.id, `\x1b[0;36m${dllLine("11b8:5c7", givenName(ctx.player))}`);
      if (!p.hidden) {
        for (const o of ctx.world.allPlayers()) {
          if (o.id === p.id || o.id === ctx.player.id || roomKey(o.room) !== roomKey(ctx.player.room)) continue;
          ctx.sendToPlayer(o.id, `\x1b[0;36m${dllLine("11b8:583", givenName(ctx.player), givenName(p))}`);
        }
      }
    }
    return;
  }
  if ((t.code === FTT_INVENTORY || t.code === FTT_FLOOR) && t.itemTemplateId !== undefined) {
    const template = ctx.gameData.items.get(t.itemTemplateId);
    if (template) {
      displayItemDesc(ctx, template);
      return;
    }
  }
  if (t.code === FTT_SPELL) {
    const spell = t.spell as SpellTemplate | undefined;
    if (spell) {
      displaySpellDesc(ctx, spell);
      return;
    }
  }

  // FTT_NONE: an item the shop sells, then a kind of coin, each ending the look when it answers.
  if (displayItemInShop(ctx, typed) || displayCoinDescription(ctx, typed)) return;
  // `_CMD_LOOK`: after the shop item and coin descriptions, the room's special command
  // (patterns like `look grave`); a consumed line ends the look with its own prompt and returns 1, so the input loop
  // prompts again — the `_CMD_USE` shape (63772-63777), whose two prompts are live (consumers.json 2026-10-14);
  // LOOK's are desk-read from the same code (SYS-quests/script-consumers-residuals).
  if (ctx.rawInput && runRoomSpecialCommand(ctx, ctx.rawInput)) {
    ctx.sendPrompt?.();
    return;
  }

  // `h_ljnsame(margv[1], firstname)`: the looker's own first name
  if (ljnsame(typed, givenName(ctx.player))) {
    displayPlayerDesc(ctx, ctx.player);
    return;
  }

  ctx.send(`${C.bRed}${dllLine("11b8:555", ctx.args)}`); // live 2026-10-02 (match-drop `read zzz`): 1;31;40
}

/**
 * `display_item_in_shop`: in a shop room (type 1), the BUY lookup over the shop's goods (`get_shop_item_from_name`)
 * one item that `item_is_in_stock` (any slot of that number with a quantity) is described like a carried one. Several
 * matches print the line list and end the look; no match or sold out falls through.
 */
function displayItemInShop(ctx: CommandContext, typed: string): boolean {
  const shop = getShop(ctx);
  if (!shop) return false;
  const lookup = shopItemFromName(ctx, shop, typed);
  if (!lookup.found) {
    if (!lookup.options.length) return false;
    ctx.send(ambiguityLines(lookup.options).join("\n"));
    return true;
  }
  const id = lookup.found.template.id;
  if (!shop.items.slice(0, 20).some((si) => si.itemId === id && si.quantity > 0)) return false;
  displayItemDesc(ctx, lookup.found.template);
  return true;
}

const ANSI = /\x1b\[[0-9;]*m/g;

/**
 * SYS-platform-beta/vellum-item-description-popover (owner s823): what `look <item>` prints for one item on a list the player has
 * open, as data, for a silent `query` (net/server/messages.ts handleQuery). The same gates and the same printer as the typed
 * command: `_CAN_SEE` first (blind or dark: its line, `refused`), then `display_item_desc` with its lines collected, not sent.
 * "pack": an item the player wears, wields or carries, a key on the ring, or a coin held, by the name `i` lists (the finder's
 *   FTT_INVENTORY arm describes the first two, `display_coin_description` the coin; key-coin-description-cards).
 * "shop": an item this room's shop has in stock, by the name `list` shows (the 29-column cell; `display_item_in_shop`).
 * Read only: no room line (an item look sends none), no RNG, nothing printed. `none` = no such item on that list now.
 */
export function itemDescOf(ctx: CommandContext, from: "pack" | "shop", name: string): { lines: string[] } | { refused: string } | { none: true } {
  const p = ctx.player;
  let template: import("../types/templates.js").ItemTemplate | undefined;
  let coin = -1;
  if (from === "pack") {
    for (const item of [...p.equipment, p.weapon, ...p.inventory, ...(p.keyRing ?? [])]) {
      const t = item ? ctx.gameData.items.get(item.templateId) : undefined;
      if (t && t.name === name) { template = t; break; }
    }
    if (!template) coin = [p.copper, p.silver, p.gold, p.platinum, p.runic].findIndex((n, cur) => n > 0 && properCurrencyName(n, cur) === name);
  } else {
    const shop = getShop(ctx);
    for (const si of shop?.items.slice(0, 20) ?? []) {
      const t = si.quantity > 0 ? ctx.gameData.items.get(si.itemId) : undefined;
      if (t && t.name.slice(0, 29).trimEnd() === name) { template = t; break; }
    }
  }
  if (!template && coin < 0) return { none: true };
  const strip = (l: string) => l.replace(ANSI, "").trim();
  const dark = cannotSeeLine(ctx);
  if (dark !== null) return { refused: strip(dark) };
  if (!template) return { lines: [strip(coinDesc(coin))] };
  const text: string[] = [];
  displayItemDesc({ ...ctx, send: (l: string) => { text.push(strip(l)); } }, template);
  return { lines: text.filter((l) => l !== "") };
}

/** `coindescs`, by currency; only the runic text formats in the currency name. */
function coinDesc(cur: number): string {
  return cur === 4 ? dllf("1138:c56", currencyPluralName(cur)) : dll(["1138:b9e", "1138:bda", "1138:bfe", "1138:c23"][cur] as DllId);
}

/** `display_coin_description`: `match_string(word, currnames, 0)`, the first currency the word abbreviates. */
function displayCoinDescription(ctx: CommandContext, typed: string): boolean {
  const cur = matchCurrencyName(typed);
  if (cur < 0) return false;
  ctx.send(coinDesc(cur));
  return true;
}

/** The `0;37` a monster LOOK prints after the name (live 2026-10-22, look-monster-live-surface). */
const NAME_TAIL = "\x1b[0;37m";

/**
 * `_DISPLAY_MONSTER_DESC` (driven by scripts/dll-driver/gen-display-monster-desc.py, lookMonster.drivenTrace.test.ts).
 * After the name: ability 9 (`_MONSTER_HAS_ABILITY`: active spell slots, template and carried items) prints and
 * ends; else the description prose, the health line, the poisoned line when the instance's +0x14 is above 0, then for each
 * of the five active spell slots (+0x13c) the spell's ability 115's message line2 (+0x56), when non-empty, with the pronoun for its `%s`.
 * The `_GET_MONSTER_ABILITY_VALUE(0xb2, -1, -1, ...)` text-block arm is dead in the DLL (the -1 pair makes it fetch no monster; driven
 * 2026-10-22: a 0xb2 on the template, a slot spell or a carried item never changes the output), so it is not ported. The sysop record dump
 * (the `:002e` byte) is not ported: no engine path sets that byte (SYS-room-display/sysop-monster-debug).
 */
function displayMonsterDesc(
  ctx: CommandContext,
  m: MonsterInstance,
  template?: MonsterTemplate,
): void {
  const { hp, maxHp, name } = m;
  if (template && monsterHasAbility(9, m, { ...template, abilities: template.abilities ?? [] }, { spells: ctx.gameData.spells, items: ctx.gameData.items })) {
    ctx.send(`${C.bCyanNb}${name}${NAME_TAIL}\n${dllLine("1160:1ae9").slice(1)}`);
    return;
  }

  // Colour, live 2026-10-22 (look-monster-live-surface: prisoner / old man / angry filthy beggar): the NAME is bright cyan,
  // no bg (`1;36`), followed by `0;37` before its line ends; the prose, the health line and the spell lines carry no colour
  // of their own. The name colour is UNIVERSAL across monsters: _DISPLAY_MONSTER_DESC passes a CONSTANT colour-string arg
  // (decompile: PRF fmt `%s%s`, colour offset 0xb72), not an alignment/hostility field. (The earlier `1;37` body was an
  // uncaptured assumption: look-at-corwyn kept no colours.)
  const lines: string[] = [];
  lines.push(`${C.bCyanNb}${name}${NAME_TAIL}`);
  const body: string[] = [];
  // The prose: each DAT line (up to 4, to the first empty one) PRF'd as "%s ", then the line end, so
  // the four lines are ONE logical line with a trailing blank, which the host wraps at column 80 (SYS-room-display/host-word-wrap;
  // live 2026-10-22: the old man's prose re-breaks after "faded grey robes", not at the DAT's line ends).
  if (template && template.description.length > 0) body.push(template.description.map((l) => `${l} `).join(""));
  const gender = template?.gender ?? 0;
  body.push(getMonsterHealthText(hp, template?.maxHp ?? maxHp, gender));
  if (m.poisonDamage > 0) body.push(dllLine("1160:1d0c", MONSTER_SUBJECT_PRONOUN[gender] ?? "It"));
  for (const active of (m.activeSpells ?? []).slice(0, 5)) {
    if (!active || active.spellId === 0) continue;
    const spell = ctx.gameData.spells.get(active.spellId);
    const msgId = spell?.abilities.find((a) => a.id === 0x73)?.value ?? 0;
    const line2 = msgId !== 0 ? ctx.gameData.messages.get(msgId)?.line2 : undefined;
    if (line2) body.push(substituteMessage(line2, [MONSTER_SUBJECT_PRONOUN[gender] ?? "It"]));
  }
  lines.push(body.join("\n"));
  ctx.send(lines.join("\n"));
}

/**
 * `_DISPLAY_USER_DESC(usrnum)`, driven 2026-10-22 as REAL DLL bytes by scripts/dll-driver/gen-display-user-desc.py
 * (commands/lookPlayer.drivenTrace.test.ts, SYS-room-display/look-player-health-tiers): header, then ability 9 (ends)
 * or ability 0xb2 (that text block, ends), else the four-sentence description, the active spells' message lines, the equipment list.
 *
 * What the pronoun-bearing pieces read is the TARGET's gender byte (`_GET_PLAYER(usrnum)`), the sysop byte the LOOKER's. The gang tag
 * " (name)" (+0x6b9, `Player.gang`, uncut) follows the header's `0;37` tail (driven name-gang-*, SYS-room-display/look-player-gang-tag,
 * 2026-11-04). Ported 2026-10-30
 * (SYS-room-display/look-player-tags, driven): the red (`Player.immortal`, +0x6ea) and the sysop "(uses)" equipment variant
 * (the looker's `Player.sysopDebug`). The extension-module hook (call_addon_desc_hooks) prints nothing
 * no-finding: no module registers a description hook in this install.
 */
function displayPlayerDesc(ctx: CommandContext, player: Player): void {
  const race = ctx.gameData.races.get(player.raceId);
  const cls = ctx.gameData.classes.get(player.classId);
  const raceName = race?.name ?? dll("1138:1028"); // `_GET_RACE_NAME` / `_GET_CLASS_NAME` on a missing row
  const className = cls?.name ?? dll("1138:1031");
  const pronoun = PRONOUNS_SUBJECT[player.gender] ?? "It";
  // Prose uses the GIVEN name only ("Hwaraudit is a..."); the header uses the
  // FULL name (given + family). player.name is "Given Family" (F-023 oracle).
  const givenName = player.name.split(/\s+/)[0];
  const lines: string[] = [];

  // Header "[ Given Family ]" (`[ %s %s ]`; with no family `[ Given ]`): full name, NO class title. Color (oracle
  // look-at-self / look-at-self-geared): bright cyan no-bg (`1;36`), the description prose that follows bright white no-bg (`1;37`).
  // The DLL resets to `0;37` right after the name (driven display-user-desc, live session 57), so the prose is plain white.
  // +0x6ea non-zero adds the red before the `0;37` tail (display_user_desc; driven name-imm*).
  lines.push(`${C.bCyanNb}[ ${player.name} ]${player.immortal ? `\x1b[31m${dll("1160:1ada")}` : ""}${NAME_TAIL}${player.gang ? ` (${player.gang})` : ""}`);

  // `_USER_HAS_ABILITY(9)` over every source (spells, race/class, worn items, weapon): the whole description is replaced.
  const abilities = liveUserAbilities(player, ctx.gameData);
  if (abilities.has(9)) {
    lines.push(dllLine("1160:1ae9").slice(1));
    ctx.send(lines.join("\n"));
    return;
  }
  // `_GET_USER_ABILITY_VALUE(0xb2)` != 0: that text block through `_DISPLAY_LONG_TEXT` (green, the text, a missing block prints the colour).
  const textBlock = abilities.get(0xb2) ?? 0;
  if (textBlock !== 0) {
    // The block verbatim, then the DLL's own CR (driven display-user-desc slot-s130: the block's "\n\n", then "\r").
    lines.push(LONG_TEXT_COLOR + blockParts(ctx.gameData.textBlocks.get(textBlock)).join(""));
    ctx.send(lines.join("\n"));
    return;
  }

  // Stat descriptors: the CURRENT stats (see the table comment).
  const ns = player.stats;
  const strDesc = getStatDescriptor(ns.str, STR_DESCRIPTORS);
  const agiDesc = getStatDescriptor(ns.agi, AGI_DESCRIPTORS);
  const heaDesc = getStatDescriptor(ns.hea, HEA_DESCRIPTORS);
  const chrDesc = getGenderedStatDescriptor(ns.chr, CHR_DESCRIPTORS, player.gender);
  const intDesc = getStatDescriptor(ns.int, INT_DESCRIPTORS);
  const wilDesc = getGenderedStatDescriptor(ns.wil, WIL_DESCRIPTORS, player.gender);

  // "[Name] is a [HEA], [STR] [Race] [Class] with [hair] hair and [eyes] eyes."
  // Capture-24 line 70: line
  // `line `: LENGTH then COLOUR (appearance-mapping, micro-oracle swept)
  // a zero/unknown length prints "no hair" with the colour dropped (player/appearance.ts).
  const hairAndEyes = hairAndEyesPhrase(player.hairLength, player.hairColor, player.eyeColor, ctx.gameData);
  // The four sentences are ONE PRF'd line, each joined by two spaces (live aplus4.json 2026-10-14: "...black eyes.  He
  // moves"); the column-80 breaks in a capture are the host's word wrap (Galacticomm `btutsw`), not the DLL's.
  lines.push(
    dllf("1160:1afc", givenName, heaDesc, strDesc).slice(1) + dllf("1160:1b0d", raceName, className) + hairAndEyes + "  " + // 's own tail
      dllf("1160:1b32", pronoun, agiDesc, chrDesc) + dllf("1160:1b4c", givenName, intDesc, wilDesc) +
      dllLine("1160:1b6a", pronoun, getPlayerHealthText(player.hp, player.maxHp, player.aided), ""),
  );

  // The ten active spell slots (+0x40): each spell's ability 0x73 message, line2 (+0x56) when non-empty, with `%s` = the TARGET's
  // OBJECTIVE pronoun (: him / her / it), a DLL quirk reproduced as driven: line line 2.
  const objective = PRONOUNS_OBJECT[player.gender] ?? "it";
  for (const active of (player.activeSpells ?? []).slice(0, 10)) {
    if (!active || active.spellId === 0) continue;
    const spell = ctx.gameData.spells.get(active.spellId);
    const msgId = spell?.abilities.find((a) => a.id === 0x73)?.value ?? 0;
    const line2 = msgId !== 0 ? ctx.gameData.messages.get(msgId)?.line2 : undefined;
    if (line2) lines.push(substituteMessage(line2, [objective]));
  }

  // The equipment list (driven equip-*). Format
  //   line (always shown)
  //   "<item name %-30.30s> <(Label)>"        one per worn item, walked by CARRY slot (outer) then worn slot (inner), a worn
  //                                           slot matching a carried item BY ID, once; a lit light (type 6, +0x6ab) first in
  //                                           its slot as "(Readied)"; a label-less wornOn (0) prints "(Nowhere)"
  //   line LAST, whenever the weapon id (+0x617) names an item (carried or not)
  //   "Nothing"                               when no line printed
  // Color (oracle look-at-self-geared): line is bright yellow no-bg (`1;33`); each equipped item NAME is bright
  // green no-bg (`1;32`) and its worn-slot LABEL is bright cyan no-bg (`1;36`); "Nothing" is `1;32`.
  // Bytes (driven display-user-desc + live session 57): `ESC[33m`, CR, the line, a blank line, `ESC[32m`, then each item as
  // `ESC[32m<name %-30.30s> ESC[36m<label>` (so the first carries the code twice) or a bare "Nothing", then a blank line.
  // Plain (not bold) yellow / green / cyan: the header's `0;37` cleared bold.
  lines.push("\x1b[33m", dllf("1160:1b77", pronoun).slice(1, -2), "");
  const eqLines: string[] = [];
  const itemLine = (name: string, label: string, uses?: number): string =>
    // the looker's sysop debug flag lists the carry slot's uses ("%s (%d) ", no padding) unless they are -1 (display_user_desc)
    ctx.player.sysopDebug && uses !== undefined && uses !== -1
      ? `\x1b[32m${name} (${uses}) \x1b[36m${label}`
      : `\x1b[32m${name.slice(0, 30).padEnd(30)} \x1b[36m${label}`;
  const printed = new Set<number>();
  const carried = dllInventorySlots(player);
  for (let a = 0; a < carried.length; a++) {
    const here = carried[a];
    if (!here) continue;
    if (player.activeLightSlot === a) {
      const lit = ctx.gameData.items.get(here.templateId);
      if (lit && lit.type === 6) eqLines.push(`\x1b[32m${dllLine("1160:1b8f", lit.name, "\x1b[36m")}`);
    }
    for (let c = 0; c < player.equipment.length; c++) {
      const worn = player.equipment[c];
      if (!worn || printed.has(c) || worn.templateId !== here.templateId) continue;
      const t = ctx.gameData.items.get(here.templateId);
      if (!t) continue; // `_INTERNAL_ERROR` line in the DLL: unreachable with a template-backed item
      printed.add(c);
      eqLines.push(itemLine(t.name, slotTag(t.wornOn), here.charges));
    }
  }
  if (player.weapon) {
    const wt = ctx.gameData.items.get(player.weapon.templateId);
    if (wt) eqLines.push(`\x1b[32m${dllLine("1160:1bec", wt.name, "\x1b[36m")}`);
  }
  lines.push(`\x1b[32m${eqLines.length > 0 ? eqLines.join("\n") : dllLine("1160:1c06")}`, "");

  // The host's column-80 word wrap (`btutsw`, MBBSEmu LineBreaker) is SYS-room-display/host-word-wrap.
  ctx.send(lines.join("\n"));
}

function displayItemDesc(
  ctx: CommandContext,
  template: { name: string; description: string[]; readTB?: number },
): void {
  // DLL `_DISPLAY_ITEM_DESC`. Description line 1 = (SAMEAS)
  // with a file name on line 2 hands off to `_DISPLAY_DESC_FROM_FILE`, whose `TFSOPN` miss is
  // `_INTERNAL_ERROR` → bright red (live: `look sign` on the Newhaven "large sign", file
  // NEWHAVEN.TXT, which this install does not serve). The TFS success path (file present) is
  // unbuilt: F-042.
  if (template.description[0]?.toUpperCase() === dll("1160:1307") && template.description.length > 1) {
    ctx.send(`${C.bRedNb}${dllLine("1120:71da")}`);
    return;
  }
  // Oracle (look-at-club, F-047): `look <item>` renders ONLY the description lines — NO item-name
  // header. Color: white, NO background (`37`, not `37;40`). An item with no description lines
  // prints just the colour + line end (the newbie manual); the old name fallback was invented.
  // Each description line is PRF'd as "%s " and the block ends "\r": ONE logical line the host
  // wraps (F-186; live `look ruby key`, aplus7-keyring), not the record's line breaks.
  ctx.send(`${C.whiteNb}${template.description.map((l) => `${l} `).join("")}`);
  // item ReadTB (+0x40c) != 0 → `_DISPLAY_LONG_TEXT`: the text-block chain, one `%s` per
  // part, green no-bg (live `look manual`), then a closing blank line unless the text ended in CR.
  // An id with no text-block rows (55 armour/weapon items carry 0x01000402) still runs display_long_text: the green code, then the closing CR
  // (driven: strings_look.json, SYS-detailed-look/other-targets). The closing CR is added only when the last part did not end with one
  // (`prfptr[-1] == '\r'`, display_long_text).
  if (template.readTB) {
    const block = ctx.gameData.textBlocks.get(template.readTB);
    if (block) {
      ctx.send(`${C.greenNb}${block.text}`); // send's own line end is the closing CR when the text lacks one (driven: item 1987 "...power." + one CR)
    } else {
      ctx.send(C.greenNb);
    }
  }
}

/**
 * DLL `_DISPLAY_SPELL_DESC` (display_spell_desc): the line clear, `name (short):` (`name:` without a short name), then each
 * of the record's two description fields on a line of its own when non-empty. No colour of its own; the caller (`_CMD_LOOK`) never calls
 * tell_user, so the text waits for the next flush. Driven: strings_look.json (SYS-detailed-look/other-targets).
 */
function displaySpellDesc(
  ctx: CommandContext,
  spell: { name: string; shortName: string; description: string; descLines?: [string, string] },
): void {
  const lines: string[] = [spell.shortName ? `${spell.name} (${spell.shortName}):` : `${spell.name}:`];
  for (const d of spell.descLines ?? [spell.description, ""]) if (d) lines.push(d);
  ctx.send(lines.join("\n"));
}

/**
 * The exits line (`display_visible_exits`, : the palette colour, its label, each
 * `visible_exit` row in direction order joined by ", ", `NONE!!!` when nothing printed). Shared by the room render and
 * the EXITS verb, which calls the same routine. Live: the empty-exits form, `NONE!!!` after the label (strings/look.json, remotetrap.json).
 */
// A found hidden exit with no message record names its direction in the DLL's own words, one string per direction
// north alone has the capital S, and east is "East".
const secretPassage = (dir: number): string =>
  dll(["1160:df9", "1160:e5b", "1160:eb9", "1160:f12", "1160:f70", "1160:fe7", "1160:105e", "1160:10d5", "1160:1148", "1160:118f"][dir] as DllId);
// The direction a hidden exit's message and a door's label carry: dirnames[] except up/down, which read "above"/"below".
const PASSAGE_DIRECTION = [...DIRECTION_NAMES.slice(0, 8), "above", "below"] as const;

// The label colour is palette slot 0 under the VIEWER's palette (`player+0x7b4`); pal 0 is `ESC[0;32m` (live palette.json).
export function obviousExitsLine(room: Room, color: string = paletteColour(0, Slot.ExitsLabel), messages?: GameData["messages"]): string {
  // The live room record (F-093). `.filter(isExitVisible)` would pass the array INDEX as the second argument, so the
  // room state has to be threaded explicitly.
  // A destination-0 slot counts only when secret_visible_exit lists it (visible_exit).
  const dead = (room.template.deadExits ?? []).filter((e) => isSecretExitVisible(e, room.doorStates.get(e.direction)));
  const shown = room.template.exits.filter((e) => isExitVisible(e, room.doorStates.get(e.direction)));
  const visibleExits = dead.length ? [...shown, ...dead].sort((a, b) => a.direction - b.direction) : shown;
  if (visibleExits.length === 0) return `${color}${dll("1160:de3")}${dllLine("1160:11d0")}\x1b[0m`;
  const exitNames = visibleExits.map((e) => {
    // Type 6: the para4 message's first text with %s = the direction whenever the record exists (message 1, the
    // commonest, is blank and prints nothing), else the secretPassage() string.
    if (e.type === ExitType.Hidden) {
      const named = e.para4 ? messages?.get(e.para4) : undefined;
      return named ? substituteMessage(named.line1, [PASSAGE_DIRECTION[e.direction]]) : secretPassage(e.direction);
    }
    const label = doorLabel(room, e);
    if (label) return `${label} ${PASSAGE_DIRECTION[e.direction]}`;
    return DIRECTION_NAMES[e.direction];
  });
  return `${color}${dll("1160:de3")}${exitNames.join(", ")}\x1b[0m`;
}

/** and, the constant colours `_DISPLAY_ROOM_DESC` gives a monster's name (DLL string bytes). */
const MONSTER_FRIENDLY = "\x1b[0;36m";
const MONSTER_NEUTRAL = "\x1b[0;37m";

/**
 * An enslaved monster (+0x120 bit 0) locked on the viewer carries " (Charmed)" after its name, before the reset.
 * Live 2026-10-22 (charm-tag capture, spell 49 cast on an old man): the owner's line reads `old man (Charmed)`, another player's
 * the bare name; the colour is the usual alignment pick.
 */
export function charmedTag(m: Pick<MonsterInstance, "flags120" | "aggroTarget">, viewerId: number): string {
  return ((m.flags120 ?? 0) & 1) !== 0 && m.aggroTarget === viewerId ? dll("1160:13e3") : "";
}

/**
 * A monster's name colour on the "Also here:" line, by its alignment (+0x106): 0 and 3 are the
 * constant; 4 is unless the viewer's evil points (+0x53c) are above 39, when it follows the
 * palette; 6 is the reverse; every other alignment follows the palette (slot 8). Live (this session's raw logs): a
 * type-3 NPC with alignment 3 (the ferryman) is `0;36`, alignment 4 (Nathaniel) `0;37`.
 */
export function monsterNameColour(viewer: Pick<Player, "palette" | "evilPoints">, alignment: number): string {
  const evil = viewer.evilPoints > 0x27;
  switch (alignment) {
    case 0:
    case 3:
      return MONSTER_FRIENDLY;
    case 4:
      return evil ? paletteColour(viewer, Slot.AlsoHereName) : MONSTER_NEUTRAL;
    case 6:
      return evil ? MONSTER_NEUTRAL : paletteColour(viewer, Slot.AlsoHereName);
    default:
      return paletteColour(viewer, Slot.AlsoHereName);
  }
}

/**
 * The evil star after a player's name on the "Also here:" line: a timer either way between the two, or the
 * other at EVIL_OUTLAW (40) or more, and `display_evil_star` agrees. Shared with the client's occupants message (`net/occupants.ts`).
 */
export function evilStar(world: WorldState, viewer: Player, other: Player): boolean {
  const t = world.evilTimers;
  const marked = t.already(viewer.id, other.id) !== 0 || t.already(other.id, viewer.id) !== 0 || other.evilPoints >= 40;
  return marked && t.showsStar(other.id, viewer.id);
}

/**
 * The entities on a viewer's "Also here:" line, in line order: other players who aren't hidden (all of them, hidden ones
 * marked, when the viewer holds the see-hidden flag: `_DISPLAY_ROOM_DESC` `5ec == 0 || 6e3 & 0x20`), then every
 * monster in the room's slots. Shared with the client `occupants` message (`net/occupants.ts`, client-ui-spec §6.4) so the
 * two never differ.
 */
export function roomOccupants(
  world: WorldState,
  viewerId: number,
  at: RoomCoords,
  viewerSeesHidden = false,
  // The room's players already in channel order (a settle sweep's index, net/settleSweep.ts); default: the whole world, filtered below.
  candidates: readonly Player[] = world.playersInChannelOrder(), // the `_NTERMS` loop walks usrnum order (SYS-room-display/player-order)
): { players: Player[]; monsters: MonsterInstance[] } {
  const players = candidates
    .filter(
      (p) =>
        p.id !== viewerId &&
        p.room.map === at.map &&
        p.room.x === at.x &&
        p.room.y === at.y &&
        p.room.z === at.z &&
        (!p.hidden || viewerSeesHidden),
    );
  return { players, monsters: world.monstersInRoom(at) };
}

/**
 * `_CAN_SEE` for the player's own room: null when they can see, else the line it prints
 * (too dark:; too bright: the bare label). `_CMD_LOOK` and `_CMD_SEARCH` return on it before
 * any room broadcast.
 */
export function cannotSeeLine(ctx: CommandContext): string | null {
  if (ctx.player.blind) return blindLine(); // ST_BLIND first, no light read
  const room = ctx.world.getRoom(ctx.player.room);
  if (!room) return null;
  const lightLevel = getLightLevel(ctx.player, room.template, ctx.world, ctx.gameData);
  if (canSee(lightLevel)) return null;
  const label = getLightLabel(lightLevel);
  return lightLevel < -150 ? dllLine("1210:17e", label) : label;
}

/**
 * `long` is `_DISPLAY_ROOM_DESC`'s long-description flag: `_MOVE_USER` passes the player's display mode
 * (player+0x5e7; QUIET/BRIEF clear it), `look` always 1.
 */
export function displayRoom(ctx: CommandContext, at: RoomCoords = ctx.player.room, nameColor: string = C.bCyan, long = true): void {
  const room = ctx.world.getRoom(at);
  if (!room) {
    ctx.send("You are nowhere.");
    return;
  }

  const lines: string[] = [];
  // Client-only (client-ui-spec §6.4); a look through an exit isn't a view of the player's room.
  if (roomKey(at) === roomKey(ctx.player.room)) ctx.roomViewed?.();

  // Room name = bright cyan on black; description = bright white on black; the
  // "You notice ... here." line = bright cyan; exits = slot 0 of the palette — all oracle
  // -verified (newhaven-entrance-look). Vanilla carries an explicit `;40` black
  // background on every gameplay color (see colors.ts).
  // F-197, DLL _DISPLAY_ROOM_DESC: `_CAN_SEE` returns before the room name (printed from 36971), so a dark
  // or blinding room shows only its line (live partyhangup.json: walking into 16/481 printed no room name for it).
  // (dll:0x0DF37E)
  if (ctx.player.blind) {
    ctx.send(blindLine()); // can_see's ST_BLIND line, before the room name
    return;
  }
  const lightLevel = getLightLevel(ctx.player, room.template, ctx.world, ctx.gameData);
  if (!canSee(lightLevel)) {
    const label = getLightLabel(lightLevel);
    // _CAN_SEE: too dark (< -150) prints with the label; too bright
    // (>= 901) prints = bare "%s" with the label, i.e..
    ctx.send(lightLevel < -150 ? dllLine("1210:17e", label) : label);
    return;
  }

  // `display_room_desc` / `display_long_room_desc`: a room whose first description line is
  // takes its name and its text from the file named on line 2 (`display_desc_from_file`). No install
  // ships those files, so each part is `internal_error`: the clear, light red, the header line, then
  // the detail with no line end, so the next part runs on after it (live 2026-10-23, 15:983 up into 15:855
  // line and "...HSEAlso here"; 1/347 northeast, RHUDAUR.ANS, in ninja-closegaps6.json).
  // SYS-data-extraction/file-description-rooms.
  const fileDesc = /^FILE DESCRIPTION[ \t]*\n([^\n]+)/i.exec(room.template.description)?.[1]?.trim();
  let runOn = "";
  // After the name, an arena (type 5) while the console's ARENASAFE is off: the line clear, light red, two lines, then light cyan
  // (live s197, hcritmys entering the Arena Practice Room after `sysop arena combat`).
  const arenaNote = !ctx.world.arenaSafe && room.template.roomType === ARENA_ROOM_TYPE
    ? `${LINE_CLEAR}${C.bRedNb}${dllLine("1160:1318")}\n${dllLine("1160:134f")}\x1b[1;36m`
    : null;
  if (fileDesc) {
    const missing = `${LINE_CLEAR}${C.bRedNb}${dllLine("1120:71da")}\n${dllf("1160:1d38", fileDesc)}`;
    runOn = long ? missing + missing : missing;
    if (arenaNote) lines.push(arenaNote);
  } else {
    lines.push(`${nameColor}${sanitizeGameText(room.template.name)}\x1b[0m`);
    if (arenaNote) lines.push(arenaNote);
    // Live wire (palette.json raw, 2026-10-18): the description is ESC[0;37;40m and the item line ESC[0;36m, not bold.
    // `display_long_room_desc`: one paragraph, a four-space indent, then each non-empty record line
    // depadded and followed by one space, then "\r"; the host (here the client) wraps it (SYS-room-display/host-word-wrap;
    // live s178, room 1/849's description; driven downedTable.json D-look).
    if (long) {
      const para = sanitizeGameText(room.template.description).split("\n").map((l) => l.trimEnd()).filter((l) => l !== "");
      lines.push(`\x1b[0;37;40m    ${para.map((l) => `${l} `).join("")}`);
    }
  }
  // `display_long_room_desc`: a shop room then adds its shop's three description lines (struct shop +0x2C
  // 53 bytes each) as their own paragraph, no indent, each non-empty line depadded + one space, then "\r", in the colour already
  // set (live s192, shop 3 armed on 1/849: "ALPHA first shop line. BRAVO second shop line. CHARLIE third shop line. ", LOOK and a
  // verbose arrival). Every stock shop's lines are empty (0/178), so this prints nothing on stock data. A shop line 1 of
  // reads a file instead: no-finding: no stock shop has any description, so no player can reach it.
  if (long && room.template.roomType === 1) {
    const shopDesc = (ctx.gameData.shops.get(room.template.shopNum)?.description ?? []).map((l) => l.trimEnd()).filter((l) => l !== "");
    if (shopDesc.length > 0) lines.push(shopDesc.map((l) => `${l} `).join(""));
  }
  // `_DISPLAY_LONG_ROOM_DESC`: in a shop room whose shop is type 7 (the four banks)
  // `_DISPLAY_CONVERSION_RATES` follows the description: (the DLL's line clear, which the engine does
  // not send) + `ESC[0;36m`, then "%d %s == 1 %s\r" four
  // times, highest coin first, rates..4c (100/100/10/10, fixed at). Long display only: LOOK and a
  // verbose arrival, not a brief one (live 2026-10-19, Bank of Godfrey; SYS-room-display/conversion-rates).
  if (long && room.template.roomType === 1 && ctx.gameData.shops.get(room.template.shopNum)?.shopType === 7) {
    lines.push(...conversionRatesBlock());
  }

  const groundLine = formatGroundLine(
    room.groundCurrency,
    room.groundItems,
    ctx.gameData,
  );
  if (groundLine) {
    // + the list +; no reset after it (live: 251 room views, none)
    lines.push(`\x1b[0;36m${dll("1160:11d9")}${groundLine}${dllLine("1160:11e9")}`);
  }

  // DLL _DISPLAY_ROOM_DESC: players + monsters share one "Also here:" line. Every colour is the
  // VIEWER's palette (`player+0x7b4`, player/palette.ts). The label, the separators between monsters and the closing
  // period are slot 1, a player's name slot 8 (set once, for the first player: the later ones follow with a bare
  // ", "), a monster's name its own colour (below) and `ESC[0m` after it. Live palette.json (pal 0:
  // `ESC[0;35mAlso here: ESC[1;35mHdisptwoESC[0;35m.`; pal 2, whose slot 8 is empty, has no code before the name).
  const viewer = ctx.player;
  const { players, monsters } = roomOccupants(ctx.world, ctx.player.id, at, seesHidden(viewer, ctx.gameData));
  const label = paletteColour(viewer, Slot.AlsoHereLabel);
  const nameColour = paletteColour(viewer, Slot.AlsoHereName);
  let also = "";
  let first = true;
  for (const p of players) {
    if (first) also += `${label}${dll("1160:1384")}${nameColour}`;
    // "%s%s%s%s" / ", %s%s%s%s": the name, the evil star, "", then "(Hidden)" for a hider only
    // a see-hidden viewer is shown (driven, see_hidden_look.json). The star: a timer either way between the
    // two, or the other at EVIL_OUTLAW (40) or more, and `display_evil_star` agrees (live 2026-10-25 rob capture: both sides).
    also += dllf(first ? "1160:1390" : "1160:13a2", givenName(p), evilStar(ctx.world, viewer, p) ? "*" : "", "", p.hidden ? dll("1160:1399") : "");
    first = false;
  }
  for (const m of monsters) {
    const template = ctx.gameData.monsters.get(m.templateId);
    // First entity of the line: the label; any later one: slot 8 and ", ".
    also += first ? `${label}${dll("1160:1384")}` : `${nameColour}${dll("1160:e52")}`;
    first = false;
    also += `${monsterNameColour(viewer, template?.alignment ?? 0)}${m.name}${charmedTag(m, viewer.id)}\x1b[0m`;
  }
  // The period is (".\r"), then ("ESC[0m") before `_TELL_USER`: the reset opens the next
  // line (live: `ESC[0;35m.\r\nESC[0mESC[0;line `, 251 room views, SYS-room-display/also-here-reset-placement).
  if (!first) lines.push(`${also}${label}.`);

  const exits = obviousExitsLine(room, paletteColour(ctx.player, Slot.ExitsLabel), ctx.gameData.messages);
  lines.push(first ? exits : `\x1b[0m${exits}`);
  // a dark room the viewer can still see: grey line after the exits, on the arrival and the skip-move paths
  // alike (display_room_desc; live cavelook.json line)
  if (lightLevel < 0) lines.push(`\x1b[0;37m${dllLine("1160:140f", getLightLabel(lightLevel))}`);

  if (runOn) lines[0] = runOn + lines[0];
  ctx.send(lines.join("\n"));
}

// DLL _CMD_LOOK: dispatches between room display, direction
// look, and target look based on args.
// - No args → _DISPLAY_ROOM_DESC
// - Direction keyword → show room name through exit
// - Other args → _FIND_ACTION_TARGET → display desc for matched entity
export const lookCommand: CommandHandler = {
  name: "look",
  priority: 10,
  execute(ctx) {
    // `_CMD_LOOK` tests `_CAN_SEE` first for every form: blind or dark, its line and return 1, before the
    // broadcast, the room render, the direction branch, any target scan or the room script (F-184; live 12/1120 `look`,
    // `look pouch`, `look n`: the line alone, aplus7-trigger)
    const dark = cannotSeeLine(ctx);
    if (dark !== null) {
      ctx.roomViewed?.(); // client-only (client-ui-spec §6.4): the panel empties as the room display's would
      ctx.send(dark);
      return;
    }
    if (!ctx.args) {
      // The actor's room display flushes first (raw census: 81/81 `look` carry the PRF residue, the "is looking" listeners none).
      displayRoom(ctx);
      if (!ctx.player.hidden) ctx.sendToRoom(dllLine("11b8:3f7", givenName(ctx.player)), true, 0, false, undefined, undefined, [ctx.player.id]);
      return;
    }

    // `_CMD_LOOK` (cmd_look): with margc >= 2 the FIRST word is run through `parse_command`; a direction code (0-9) takes the
    // direction branch whatever follows it (`look n zzz` is `look n`), so `look nort` / `look ea` are names, `look eas` / `look dow` directions.
    const dir = parseDirection(ctx.args);
    if (dir !== null) {
      lookAtDirection(ctx, dir);
      return;
    }

    lookAtTarget(ctx);
  },
};

// DLL `_HANDLE_COMMANDS` case 0x49: with exactly one word, `_CAN_SEE` (which prints
// its own too-dark / too-bright line) gates `_DISPLAY_VISIBLE_EXITS(_USRNUM,0,0,1)` — the same
// exits line the room render ends with. Any argument jumps to caseD_a (local_4 = 0): unparsed
// input, i.e. the speech fallback.
export const exitsCommand: CommandHandler = {
  name: "exits",
  priority: 10,
  execute(ctx) {
    if (ctx.args) return { fallthrough: true };
    const room = ctx.world.getRoom(ctx.player.room);
    if (!room) return;
    if (ctx.player.blind) {
      ctx.send(blindLine()); // can_see
      return;
    }
    const lightLevel = getLightLevel(ctx.player, room.template, ctx.world, ctx.gameData);
    if (!canSee(lightLevel)) {
      const label = getLightLabel(lightLevel);
      ctx.send(lightLevel < -150 ? dllLine("1210:17e", label) : label);
      return;
    }
    // The same routine the room render ends with (`_DISPLAY_VISIBLE_EXITS`): slot 0 of the viewer's palette. (The
    // goldens' 1;32;40 for this label inside a `look` unit is the colour channel's join artifact, not wire bytes: each
    // line is stored as its resettled state ("32"), and the unit re-normalise lets the bold/black of the lines above
    // carry into it; live raw is ESC[0;32m, palette.json.)
    ctx.send(obviousExitsLine(room, paletteColour(ctx.player, Slot.ExitsLabel), ctx.gameData.messages));
  },
};
