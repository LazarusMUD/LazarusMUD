/** The shapes a monster's spell cast takes and gives back: its options, its outcome, the area result, the caster and the slot terms. Moved whole from combat/monsterHitSpell.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { MonsterInstance } from "../../types/world.js";

export type MonsterHitSpellKind =
  /** At least one success display ran (damage, drain, or a stored/refreshed spell). */
  | "applied"
  /** Immune / resisted: the cyan "resisted" text prints, nothing changes. */
  | "resisted"
  /** No display: nothing to add, the same spell already active at power not lower, or no free slot. */
  | "silent"
  /** Slot casts only: the cast-chance roll failed (single target: the cyan "attempted ... but failed" text). */
  | "missed"
  /** Slot casts only: the monster's energy is below the slot's cost; nothing happens (the DLL returns 1). */
  | "noenergy";

export interface MonsterHitSpellOutcome {
  spellId: number;
  kind: MonsterHitSpellKind;
  /** The `power` of each `_MONSTER_DISPLAY_SPELL_SUCCESS` call, in order (one text block each). */
  displays: number[];
  /** HP removed from the victim (the caller applies it with the round's damage). */
  damage: number;
  /** `_CHECK_KILL_USER` fired inside the cast (the DLL returns 2 there). */
  killed: boolean;
  /** A damage handler (1, 8, 17, 95) reached `check_kill_user`, whatever the damage, 0 included. */
  checkedKill?: boolean;
  /** A damage handler's `check_kill_user` ran with the victim at HP <= 0 (a text block's own knock-down earlier in the cast does not count). */
  checkedKillDown?: boolean;
  /** Ability 73's dispel: one `_PERFORM_SPELL_TERMINATION_PLAYER` per occupied slot, in slot order. */
  terminations?: MonsterHitSpellTermination[];
  /** `_MONSTER_CAST_AREA` only (then `displays` stays empty): who was hit and what each one was shown. */
  area?: MonsterHitSpellArea;
  /** The damage tail's : this cast took the victim from above 0 to 0 or below without a kill. */
  knockedDown?: boolean;
  /**
   * Ability 148's text-block runs, printed at `at` (the number of `displays` before it): the script's own
   * lines to the victim and the room. A run that knocked the victim down already carries the knock-down line.
   */
  scripts?: { at: number; toUser: string[]; toRoom: string[]; knockedDown?: boolean; killed?: boolean }[];
  /**
   * `monster_display_spell_success(-1, ...)` calls of a single-target cast (Summon Creature: target "everyone"): printed at
   * `at` (the number of `displays` before it), to the whole room, the victim included, then `tail`.
   */
  roomDisplays?: { at: number; power: number; name: string; tail: string[]; silent?: boolean }[];
  /**
   * The monster's own cast (`monster_cast_self_spell`): the rolled value and the monster ids its Summon
   * abilities asked `generate_monster` for, in order. The display is the room's alone (`displays` stays empty).
   */
  self?: { value: number; summons: number[]; after: string[] };
  /**
   * `_MONSTER_CAST`'s return: 0 = no cast (no spell record, no area target, or the ADD failed: a slot cast's
   * caller then swings slot 0), 1 = cast (landed, resisted, missed or short of energy), 2 = the victim died.
   */
  result: 0 | 1 | 2;
}

export interface MonsterHitSpellArea {
  /** `_MONSTER_COUNT_VALID_TARGETS`' targets, in occupant order. */
  targets: Player[];
  /**
   * One success display per landed ADD or damage hit, in occupant order: its recipient and power. An entry with
   * `wearOff` is instead a dispelled spell's wear-off line (the pre-pass), to its recipient only.
   */
  displays: {
    /** No display line, only `tail`: a summon after a handler already showed (`done`). */
    silent?: boolean;
    /** The target; absent for a display with no player (`monster_display_spell_success(-1, ...)`: the whole room reads it). */
    player?: Player;
    power: number;
    wearOff?: string;
    knockDown?: boolean;
    /** A no-player display: the target name the room line carries ("everyone", the monster's own name). */
    roomName?: string;
    /** What a Summon Creature ability made, told after its display (arrival lines, creation casts), print order. */
    tail?: string[];
  }[];
  /**
   * `_CHECK_KILL_USER` found these targets dead (HP below 1 and at or below the death threshold) right after the display that preceded
   * it (`afterDisplays` displays printed): the death pipeline runs there in the DLL, the engine's delivery calls it in that place.
   */
  deaths?: { player: Player; afterDisplays: number }[];
  /** Damage handlers (1, 8, 17): HP each target lost, in order. The victim's is also `damage`; the caller
   * applies the others' (and runs their incapacitation / death). */
  hurt: { player: Player; damage: number }[];
  /** The DLL's return: 0 = no target, or the first ADD failed before any success; else 1. */
  result: 0 | 1;
}

export interface MonsterHitSpellTermination {
  spellId: number;
  /** How many `displays` were printed before it (the text interleaves in that order). */
  afterDisplays: number;
  /** The yellow wear-off line, when the spell has one. */
  wearOff?: string;
  /** A passed 151 recast: the id `opts.recast` cast (`_CAST_NO_TARGET(spell, usrnum, 2)`). */
  recastSpellId?: number;
}

export interface MonsterHitSpellOptions {
  /** The casting instance: ability 8 heals it; a self-type area cast and a summon use the rest. */
  caster?: SpellCaster;
  /** The caster template's generation index (`kmon->genindex`): a single-target summon's index range. */
  genIndex?: number;
  /** The victim's HP at the cast (the round's earlier damage already taken); default `player.hp`. */
  hpBefore?: number;
  /** `_CHECK_KILL_USER` threshold (:004e); default the engine's. */
  deathThreshold?: number;
  /**
   * Area spells: the in-game players in the caster's room, in usrnum order (the victim included); default
   * `[player]`. The callers pass world order, not usrnum (channel, `world.channelOf`) order (SYS-melee-combat/usrnum-order).
   */
  occupants?: Player[];
  /**
   * The cast-level word `_MONSTER_CAST` hands `_MONSTER_CAST_AREA` (tmpl+0x13c+slot*2; at slot -1 that is
   * tmpl+0x13a, the template's minDamage[4]). The area min/max scaling reads it with no slot test; the
   * duration scaling only at slot >= 0. Default 0.
   */
  castLevelWord?: number;
  /** Called with a picked spell outside the modelled set (the cast is then skipped, no draws after the pick). */
  onUnmodelled?: (spellId: number) => void;
  /**
   * A dispelled slot's passed 151 recast (`_PERFORM_SPELL_TERMINATION_PLAYER` -> `_CAST_NO_TARGET(spell, usrnum, 2)`),
   * run inline so its draws fall where the DLL's do. Absent = not cast (the pure tests).
   */
  recast?: (player: Player, spellId: number) => void;
  /**
   * A Summon Creature ability (12) of a self cast or a single-target cast: `generate_monster(room, map, -1, monster, ...,
   * force 1)` in the caster's room, run inline so its draws fall where the DLL's do. `follow` is
   * the single-target form's player (the new monster follows his name, not as a friend). `genIndex` is the caster
   * template's generation index (the single-target form's index range, which matters only for monster 0). Absent = the
   * request is recorded on the outcome only.
   */
  summon?: (monsterId: number, how: { follow?: Player; genIndex: number }) => string[] | void;
  /**
   * A single-target cast's ability 148: `perform_text_block_as_special_co(unum, value)` over the VICTIM as the
   * script's player. The host runs the block against `player` (whose `hp` is the victim's current HP for the cast) and returns what it
   * told: the lines to the victim and to the rest of the room, in print order. Absent = such a spell is not cast (no-finding: only the
   * pure tests carry no host; the live server and the driven gate always wire one).
   */
  runTextBlock?: (player: Player, block: number) => MonsterTextBlockRun;
  /** Whether a text block can run whole in the host (every cast it makes is ported); a spell with a refused block is not cast (no-finding: the census pins every reachable block live). */
  textBlockLive?: (block: number) => boolean;
  /**
   * A text block's `check_kill_user` took the victim to the death threshold (F-290, SYS-monster-spellcasting/script-kill-continues).
   * The DLL's pipeline runs inline there and `monster_cast` never sees it: the cast goes on down the ability walk over the victim as
   * the pipeline left him. The caller gets the cast as it stands (displays, scripts, damage up to and including the kill) with the
   * victim's HP already net of everything so far, tells it, runs the death pipeline and returns the victim the cast continues over
   * (the same player after a respawn, a cleared stand-in after a deletion; nothing = the same object). Absent = the cast ends at the
   * kill with `killed` set and the pipeline is the caller's, after the round (no-finding: only the pure tests have no pipeline).
   */
  scriptKill?: (partial: MonsterHitSpellOutcome) => Player | void;
}

/** What one text-block run told, and what it did to the victim (the host's `_CHECK_KILL_USER` / knock-down hooks). */
export interface MonsterTextBlockRun {
  toUser: string[];
  toRoom: string[];
  /** `_CHECK_KILL_USER` fired inside the script (the victim's HP reached the death threshold). */
  killed?: boolean;
  /**  fired inside the script: its line is already among `toUser` / `toRoom`. */
  knockedDown?: boolean;
}

/** The caster a spell-by-number cast needs: the HP the steal-HP abilities heal, and the monster-side effect slots. */
export type SpellCaster = Pick<MonsterInstance, "hp" | "maxHp"> &
  Partial<Pick<MonsterInstance, "activeSpells" | "poisonDamage" | "dirty" | "name">>;

/**
 * A slot cast's own terms (`_MONSTER_CAST` slot >= 0): the template's type-2 slot shares the attack slot's
 * fields — spell id +0x123 (`accuracy`), cast chance +0x132 (`minDamage`), cast level +0x13c (`maxDamage`),
 * energy cost +0x182 (`energyCost`). The caster's energy (+0x16) is paid from `caster.energy` in place.
 */
export interface SlotTerms {
  roll: number;
  accuracy: number;
  cost: number;
  castLevel: number;
  caster: Pick<MonsterInstance, "energy">;
}
