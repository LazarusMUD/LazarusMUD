/** The no-target cast's shared pieces: the host, the run and effects-loop state, the colours, the ability id tables and the small helpers every family uses. Moved whole from commands/castNoTarget.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { GameData, SpellTemplate } from "../../types/templates.js";
import type { MonsterInstance } from "../../types/world.js";
import type { Rng } from "../../util/rng.js";
import { EvilTimers } from "../../combat/evilTimers.js";
import { paletteColour, Slot, slotMark } from "../../player/palette.js";
import { dll, dllLine } from "../../originals/text.js";
export interface CastHost {
  player: Player;
  gameData: GameData;
  rng: Rng;
  /** One line to the caster (`_TELL_USER`; the DLL's `\r` excluded). */
  send(text: string): void;
  /** One line to everyone else in the room (`_TELL_ROOM`); `level` = its SET MESSAGES level (player/prefs.ts `hearsRoomLine`, default 0). */
  sendToRoom(text: string, level?: number): void;
  /** `_PRF_PROMPT(usrnum)` at this point of the output. */
  prompt(): void;
  /** A colour the DLL sends with no text after it (invisible; the live host drops it, the driven diff keeps it). */
  bareColour?(sgr: string, to?: Player): void;
  /** `player+0x1e`. */
  playerName(): string;
  /** `_USER_HAS_ABILITY(id, -1, player)` / `_GET_USER_ABILITY_VALUE` over every source. */
  hasAbility(id: number): boolean;
  abilityValue(id: number): number;
  /** Teleport tail: `(usrnum, room, map, 0)`, a silent relocation of the caster. */
  teleport(room: number, map: number): boolean;
  /** `_STOP_FOLLOWING(usrnum, -1)` before a teleport of any target type but 13: the caster's followers drop off. */
  stopFollowing?(): void;
  /**
   * Target type 13: every in-game player in usrnum order, the caster included. The engine passes
   * world order, not channel order (as combat/monsterHitSpell.ts `occupants`; SYS-melee-combat/usrnum-order).
   * Absent = the caster alone.
   */
  players?(): Player[];
  /** Another player by id (the group slots, +0x69f), undefined when not in game. */
  playerById?(id: number): Player | undefined;
  /** A line to another player (`_TELL_USER(target)`), and `_PRF_PROMPT(target)`. */
  /** `attack`: an attack spell's first line to its target (SYS-platform-beta/v15-attack-cue; a frame tag, same text). */
  sendTo?(p: Player, text: string, attack?: boolean): void;
  promptTo?(p: Player): void;
  /** `_TELL_ROOM` excluding the caster and `also` (the display's target). */
  sendToRoomExcept?(text: string, also: Player): void;
  /**
   * Target type 12: the caster's room's monsters in room-slot order (`room+0x400`, 15 slots). Absent = none.
   */
  roomMonsters?(): MonsterInstance[];
  /** `(usrnum, room, map, 0)` on a group member (type 13's teleport). */
  teleportPlayer?(p: Player, room: number, map: number): boolean;
  /**  on the caster's room: remove item `id` (0 = every item). */
  clearRoomItem(id: number): boolean;
  /**
   * Ability 161 (Open Door, `bash_room_exits`): the caster's room's exits (direction order; `destination` is the room number, 0 = none
   * `type` the DLL's exit type; `para2` the exit's second parameter) and `open_door_by_force(room, dir, usrnum)` (both sides open, the relock
   * queued, the far room told). Absent = the room has no exits to bash.
   */
  roomExits?(): { direction: number; destination: number; type: number; para2: number }[];
  openByForce?(direction: number): void;
  /**
   * Ability 12 on oneself, instant: `generate_monster(room, map, -1, id, 0, ANYGENIDX, -1, 0, 1)` (a forced spawn), then the new monster
   * follows the caster by name, friendly, flagged charmed (ABL_SUMMON). Absent = nothing appears.
   */
  summonFollower?(monsterId: number): void;
  /**
   * `use_spell_component(plr, usrnum, spell, itemnum)`: the first carried copy of `itemId` with uses left loses one use
   * (a -1 count is unlimited; a slot whose item record is gone empties). False = none, and the caller charges the energy and mana. Absent = none.
   */
  consumeComponent?(itemId: number): boolean;
  /** `_PERFORM_TEXT_BLOCK_AS_SPECIAL_COMMAND(usrnum, block)`. */
  runTextBlock(block: number): void;
  /** Template ids worn in the 20 slots at `player+0x61f` (0 = empty), in slot order. */
  wornItemIds(): number[];
  /** `_REMOVE_ARMOUR(usrnum, item name, 1)`: the forced removal (a curse does not hold it). */
  removeArmour(templateId: number): void;
  /** `_CALCULATE_SECONDARY_STATS(usrnum, 2)`. */
  recalc(): void;
  /**
   * `_CHECK_KILL_USER(player, usrnum)` after spell damage: true = the player died (HP < 1 and at or below the death
   * threshold; the death pipeline ran). The cast goes on after it (`_DISTRIBUTE_EXPERIENCE` with 0 exp is a no-op).
   */
  checkKillUser(): boolean;
  /** `(-1, player)`: the knock-down (to the whole room, the caster too). */
  dropsToGround(): void;
  /**
   * Target type 12 (`SYS-spells/area-attack-instant`), the damage of ability 17 on OTHER players and on the room's monsters:
   * `_CHECK_KILL_USER(t, usrnum)` / `(-1, t)` for a player other than the caster (absent = no kill, no knock-down line)
   * `_GET_USER_ABILITY_VALUE(id, -1, t)` (absent = its live abilities), and the monster's `_CHECK_KILL_MONSTER(inst, usrnum)` (true =
   * the death pipeline ran), `_DISTRIBUTE_EXPERIENCE(usrnum, xp, -1, monster, ...)` and `_KILL_AUTOCOMBAT_AGAINST_MONSTER(id)` (absent = nothing).
   */
  checkKillUserOf?(t: Player): boolean;
  dropsToGroundOf?(t: Player): void;
  targetAbilityValue?(t: Player, id: number): number;
  checkKillMonster?(m: MonsterInstance): boolean;
  distributeExperience?(m: MonsterInstance, xp: number): void;
  killAutocombatAgainstMonster?(m: MonsterInstance): void;
  /** The evil-timer list (world-wide). Absent = an empty list for this cast. */
  evilTimers?: EvilTimers;
  /** The caster's room type (`room+0x43c`): 5 = the arena, where the evil gate is off while is set. */
  roomType?(): number;
  /** The live `arenasafe` (hangup.ts arenaSafeIn); the boot value when absent (the driver rigs). */
  arenaSafe?(): boolean;
  /** `_COUNT_VALID_TARGETS`' mark on the caster (+0x7ae & 0x10): set for a valid, un-resisted target, cleared for an invalid one. Absent = not tracked. */
  markCounted?(p: Player, counted: boolean): void;
  /** `_USER_HAS_ABILITY(id, target)` for another player (the type-1 resist's 51). Absent = its live abilities. */
  targetHasAbility?(t: Player, id: number): boolean;
  /** (target, spell) for another player: a worn item's Negate word names the spell. Absent = its equipment (the caster: `wornItemIds`). */
  itemImmune?(t: Player, spellId: number): boolean;
  /** (caster, target): the PvP gate, true = allowed. Absent = `pvpGateAllows` over LVLDIFF and the evil timers. */
  pvpAllows?(t: Player): boolean;
  /** `_CALCULATE_SECONDARY_STATS(usrnum, 2)` on another player (the group pre-pass). Absent = timedEffects `recalc`. */
  recalcPlayer?(t: Player): void;
  /** The caster's room is Protected (`room+0x55b & 1`, world/roomAttributes.ts `isProtectedRoom`). Absent = no. */
  protectedRoom?(): boolean;
  /** `_CHECK_CONFUSION(usrnum, player)` (mode 0 only): true = confused, its own lines already sent. Absent = never. */
  checkConfusion?(): boolean;
  /** the autocombat tick runs this cast (`_DO_AUTOCOMBAT_FOR_USER`). Absent = the CAST command or a script. */
  autocombat?: boolean;
  /**
   * A termination's 151 recast on ANOTHER player (`perform_spell_termination_player(t, ..., chain 1)` -> `cast_no_target(spell, t, MODE_CHAIN)`: the spell is cast AS that
   * player, with that player's own state and output). Absent = the recast is not cast (SYS-spells/area-instant-cure-poison-recast).
   */
  recastAs?(t: Player, spellId: number): void;
  /** `_ENGAGE_AUTOCOMBAT(usrnum, -1, -1, 1, spell)`: the no-target spell record, and the caster to the back of the ring. */
  engageAutocombat?(spellId: number): void;
  /** `_DISPLAY_AUTOCOMBAT_BROKEN(usrnum, 0)`: *Combat Off* and the prompt. */
  displayAutocombatBroken?(): void;
}

export const enum CastMode {
  Command = 0,
  Script = 1,
  Recast = 2,
}

/**
 * The spell-type-3 colour (`_DISPLAY_SPELL_SUCCESS` : palette slot 6 when the spell's +0xc1 is 3, else
 * slot 7 = `1;31` under every palette). It is the RECEIVING player's palette: the caster's for the caster block, the
 * target's for the target block. `1;34` under palettes 0 and 1, `1;36` under 2 and 3.
 */
export const blue = (viewer: Player): string => paletteColour(viewer, Slot.SpellType3);
/** The caster / target block's colour for a spell of any type: slot 6 for type 3, slot 7 (`1;31` everywhere) for 0-2 and the rest. */
export const spellColour = (spell: SpellTemplate, viewer: Player): string =>
  paletteColour(viewer, spell.spellType === 3 ? Slot.SpellType3 : Slot.SpellOther);

/**
 * The room leg's colour (`_DISPLAY_SPELL_SUCCESS` ends in `_TELL_ROOM(..., prompt 1, slot 6 or 7)`)
 * slot 6 when the spell's +0xc1 is 3, else 7, each LISTENER's own palette (a mark, resolved on delivery), sent once
 * before the room's lines.
 */
export const roomColour = (spell: SpellTemplate): string => slotMark(spell.spellType === 3 ? Slot.SpellType3 : Slot.SpellOther);
export const CYAN = "\x1b[1;36m"; // DS:0x1cd, the resist line
export const RED = "\x1b[1;31;40m"; // DS:0x62a, the resource refusals
export const DARK_CYAN = "\x1b[0;36m"; // DS:0x180
export const YELLOW = "\x1b[0;33m"; // DS:0x492, the wear-off colour

/** Table ids whose handler is `jmp 0x63f6`: the slot does nothing, not even the fall-through. */
export const NOOP_IDS = new Set([0, 23, 26, 52, 80, 86, 97, 98, 101, 108, 109, 110, 111, 112, 113, 114, 115, 120, 122, 144, 153]);
/** Table ids with a ported handler. */
export const HANDLED_IDS = new Set([1, 6, 8, 11, 12, 15, 16, 17, 18, 19, 20, 44, 45, 46, 47, 48, 49, 73, 81, 84, 88, 140, 161, 141, 143, 148, 150, 151, 164]);
/**
 * The handlers whose INSTANT arm on an area or a party kind is ported (SYS-quests/script-cast-area-instants): 1 / 17 the damage walks, 8 steal, 11 energy,
 * 18 / 150 heal and mana, 19 poison, 20 cure poison, 73 dispel (silly on an area), 6 / 12 / 81 / 84 / 88 silly, 15 / 16 nothing, 148 a block, 161 the doors,
 * 164 / 151 the chain. 140 / 141 (the teleport tail's stores) only on the party kinds (driven since type 13's heals).
 */
export const MULTI_INSTANT_IDS = new Set([1, 6, 8, 11, 12, 15, 16, 17, 18, 19, 20, 73, 81, 84, 88, 148, 150, 161, 164]);
export const TELEPORT_IDS = new Set([140, 141]);
/**
 * Type 12's ported abilities: damage 1 (a lasting spell = `_ADD_DURATION_SPELL_TO_ROOM`) and the
 * display-only 115/120. All three are outside or no-ops in the monster tick's tables (world/monsterSpells.ts).
 */
const AREA_IDS = new Set([1, 115, 120]);
/** Table ids whose AREA arm, with a duration, is the room add (`_ADD_DURATION_SPELL_TO_ROOM`) like the fall-through: Alter Energy, Hunger, Thirst, Heal, Heal Mana. */
const LASTING_ROOM_IDS = new Set([11, 15, 16, 18, 150]);
/** Table ids that are `silly_spell` on every area type (and, for 8, on oneself): Enslave, Steal HP, Summon, Freedom, Alter HP. */
const SILLY_IDS = new Set([6, 8, 12, 81, 88, 161]);
/** Every id in the dispatch table. An id outside it takes the fall-through. */
export const TABLE_IDS = new Set([
  0, 1, 6, 8, 11, 12, 15, 16, 17, 18, 19, 20, 23, 26, 44, 45, 46, 47, 48, 49, 52, 73, 80, 81, 84, 86, 88, 97, 98,
  101, 108, 109, 110, 111, 112, 113, 114, 115, 120, 122, 140, 141, 143, 144, 148, 150, 151, 153, 161, 164,
]);
/** The DLL's global told flags (`_CLEAR_SPELL_TOLD_FLAGS`, DS 1168): shared by nested casts. */
export const TOLD: Told = { caster: false, room: false };
/** Target types `_CAST_NO_TARGET` accepts (else). */
export const NO_TARGET_TYPES = new Set([1, 2, 3, 5, 6, 9, 10, 11, 12, 13]);
/**
 * The area kinds that count the room's players AND its monsters (`count_valid_targets`): TGT_DIVAREA 3, DIVAREAINCL 5, DIVATTACK 9
 * FULLAREA 11, FULLATTACK 12. The party kinds (DIVPARTY 10, FULLPARTY 13) count the caster's group only. Every handler of cast_no_target() treats the seven
 * as one "aimed at an area" arm; what differs is `is_valid_target` (below), the divided share (3, 5, 9, 10 split the roll) and which loops skip the caster.
 */
export const AREA_TARGETS = new Set([3, 5, 9, 11, 12]);
export const PARTY_TARGETS = new Set([10, 13]);


/**
 * `_SILLY_SPELL(usrnum, spell, 0)`: bright red (DS) and three lines (27e, 2c3) in one
 * `_TELL_USER`. Its goes to `_INTERNAL_ERROR` with usrnum -1, the audit log only
 * (no-finding: no player-visible text; driven: the display sweep's 924, 1115, 1360).
 */
export function sillySpell(h: CastHost): void {
  h.send(`\x1b[1;31m${dll("1170:24f")}${dll("1170:27e")}${dllLine("1170:2c3")}`);
}

/**
 * The spell damage after HP drops by `dmg` (handlers 1 and 17 on the caster): `_CHECK_KILL_USER`, else the
 * knock-down when this hit took HP from above 0 to 0 or below.
 */
export function afterDamage(h: CastHost, dmg: number): void {
  if (h.checkKillUser()) return;
  if (h.player.hp <= 0 && h.player.hp + dmg > 0) h.dropsToGround();
}

/** `_SPELL_HAS_ABILITY(id, 0, spell)`: one of the ten slots holds `id` (0 = an empty slot). */
export function spellHasAbility(spell: SpellTemplate, id: number): boolean {
  if (id === 0 && spell.abilities.length < 10) return true;
  return spell.abilities.some((a) => a.id === id);
}

export interface Told {
  caster: boolean;
  room: boolean;
}

export const NONE = -1;
export const lead = (p: Player): number => p.leaderId ?? NONE;

/** The monster-side use of a place `getMonsterAbilityValue` needs: the spell and item tables. */
export const abilityData = (h: CastHost) => ({ spells: h.gameData.spells, items: h.gameData.items });

/**
 * What the area loops of one cast share (cast_no_target locals): the players of the room in usrnum order, `evilspell`, `flags & CVTF_ONLYHIDDEN`
 * `nplayers` (the counted players) and whether the kind also walks the room's monsters (`AREA_TARGETS`; the party kinds never do).
 */
export interface AreaScope {
  everyone: Player[];
  evilSpell: boolean;
  onlyHidden: boolean;
  timers: EvilTimers;
  monsters: boolean;
  nplayers: number;
}

/**
 * The locals of `_CAST_NO_TARGET` that outlive its refusals (`castOpen`) and feed the resources, the magnitude, the effects
 * and the tail: the spell, the caster, the mode, the `_COUNT_VALID_TARGETS` result (valid, counted, the flags byte) and the two closures.
 */
export interface CastRun {
  h: CastHost;
  gd: GameData;
  spell: SpellTemplate;
  p: Player;
  command: boolean;
  ac: boolean;
  told: Told;
  name: string;
  kai: boolean;
  group: boolean;
  area: boolean;
  everyone: Player[];
  valid: Player[];
  counted: Player[];
  timers: EvilTimers;
  evilFlags: number;
  count: number;
  resistedSelf: boolean;
  evilSpell: boolean;
  reEngage: (zeroEnergy: boolean) => void;
  gate: () => boolean;
}

/**
 * Phase 3 state of `_CAST_NO_TARGET`: what the effects loop's handlers share (the DLL's stack locals) and the tail reads.
 */
export interface CastFx {
  /** The magnitude roll (`castSpend`). */
  readonly roll: number;
  /** An area or party kind. */
  readonly multi: boolean;
  /** The area loops' shared state: `flags & CVTF_ONLYHIDDEN`, `evilspell` (set in castOpen / castSpend), `nplayers`. */
  readonly scope: () => AreaScope;
  /** [bp-0x37] */
  doneDisplay: boolean;
  teleRoom: number;
  teleMap: number;
  /** [bp-0x50] */
  onEnding: number;
  /** [bp-0x52] */
  onEndingChance: number;
  lastLocal70: number;
  /**
   * The area damage's `dmg`, which the player branch never clears (ability 17): the previous target's final value feeds a target at mr 50.
   * The first such target reads an uninitialised stack word in the DLL; it starts at 0 here (BF-009, F-251, vanilla-bug-fixes.md).
   */
  staleDmg: number;
}

/** One ability slot's handler in the effects loop (the `switch (a.id)` of v2.c 44386ff); `return` = the case's `break`. */
export type AbilityFx = (c: CastRun, fx: CastFx, local70: number, iVar6: number, id: number) => void;
