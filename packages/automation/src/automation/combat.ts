import { TypedLines } from "./typedLines.js";
import { RefusedHeals } from "./refusedHeals.js";
import type { DueReason } from "./reasons.js";
import type { BuffKeeper, BuffSettings } from "./buffs.js";
import { attackSpellsInUse, DEFAULT_PROFILE, healKeepMana, type CombatProfile } from "./profile.js";
import { isFightLine } from "./fear.js";
import { HEAVY_LEAVE } from "../nav/heavyRound.js";
import type { KnownSpell } from "../model/stream/game-state.js";
import { handKey, NoEffectMemory } from "./noEffect.js";
import { cureKindsOf, ItemUser, type CureKind, type ItemUseView } from "./itemUse.js";
import { healListSet, listEntries } from "./healList.js";
import { readWound } from "./readPack.js";

/**
 * The combat layer (`SYS-platform-beta/client-combat-profile`, design `mmud/docs/ideas/client-combat-profile.md` §1, §3): what
 * to do about fighting and recovering, with no knowledge of routes. Both runners (`runner.ts`, `nav/travel.ts`) ask it,
 * then do the movement themselves. It decides; the runner sends, keeps its own notes and waits for the answer. Plain
 * TypeScript with no browser or React use, so the same decisions can run anywhere.
 */

/** The game state the combat layer reads. */
export interface CombatView extends ItemUseView {
  hp: number;
  maxHp: number;
  /** Mana, or null when the character has none. */
  ma: number | null;
  inCombat: boolean;
  resting: boolean;
  spells: readonly KnownSpell[];
  /** The most mana (for the reserve); null or absent = unknown, nothing kept back. */
  maxMa?: number | null;
  /** "(Meditating)" on the prompt. */
  meditating?: boolean;
  /** The character has MEDITATE (capability `meditate`, ability 187); absent = unknown: try it, fall back to rest if silent. */
  canMeditate?: boolean;
  /** The pool is kai: powers are invoked (`invo`), and CAST refuses a kai class (`commands/cast.ts`). */
  kai?: boolean;
  /** No cast sent this round (`CastRound.ready`); absent = ready. */
  castReady?: boolean;
  /** lines seen, with or without the too-powerful lead (`GameState.castRefused`). */
  castRefused?: number;
  /** The character's level: a changed one forgets the refused heals (`RefusedHeals`); absent = unknown. */
  level?: number;
  /** lines seen (`GameState.tooSick`): REST refused while poisoned. */
  tooSick?: number;
  /** lines seen (`GameState.illLines`): the slow tick's poison damage (automation-self-cure-poison). */
  ill?: number;
  /**
   * automation-cures-beyond-poison-review (b): lines (`GameState.heldMoves`) and a hold's
   * wear-off lines (`freedLines`); blind (`GameState.blind`) and looks (`blindLooks`). Read with `cureHeldBlind`.
   */
  heldMoves?: number;
  freedLines?: number;
  blind?: boolean;
  blindLooks?: number;
  /** The class fights with martial arts (`isMartialClass`, the `martial` capability): the profile's `martial` verb is used; absent or false = always `a`. */
  martialClass?: boolean;
  /** Landed attack-spell casts seen, by lower-cased short name (`GameState.castLands`, automation-caster-attack-ladder). */
  castLands?: Readonly<Record<string, number>>;
  /** The fizzle lines seen, by lower-cased spell name (`GameState.castFails`). */
  castFails?: Readonly<Record<string, number>>;
  /** lines seen (`GameState.roomNoEffect`, automation-room-spell-ladder). */
  noEffect?: number;
  /** automation-no-effect-handling: weapon / spell lines that say the attack can't work on that monster (`GameState`). */
  weaponNoEffect?: number;
  spellNoEffect?: number;
  /** The weapon in hand (`GameState.weapon`): what a weapon no-effect line is remembered against. */
  weapon?: string | null;
  /** The last wound tier `look` showed (`GameState.enemyCondition`, shown in notes), its rank (`enemyTier`), and how many such lines so far. */
  foeCondition?: string | null;
  foeTier?: number | null;
  /** Who `foeCondition` is about (`GameState.enemyConditionOf`); null/absent = not known, taken as the foe's. */
  foeConditionOf?: string | null;
  conditionLines?: number;
  /** The biggest blow any hostile monster here has landed this session (`GameState.hardestHits`); absent = none seen. */
  hardestHit?: number;
  /** Bots: the heavy rounds of every hostile monster here, added (`nav/heavyRound.ts`); absent = not read. */
  heavyRound?: number;
}

/** What a fight's opener reads, besides the character: who's here. */
export interface FightView extends CombatView {
  /** The monsters here the runner would fight (none it avoids or ignores). */
  foes: readonly string[];
  /** Every monster here. */
  monsters: readonly string[];
  /** Players here outside the party (`party.ts` `strangers`): the room spell waits while one is here (owner 2026-11-09). */
  strangers: readonly string[];
}

/** The fields of the profile a runner has (the paths runner has no spells or backstab yet). */
export type CombatSettings = Pick<CombatProfile, "restBelow" | "restUntil" | "runBelow"> & Partial<CombatProfile> & {
  /**
   * Bots only (engine BOT_RUN_SETTINGS, owner s510): also run when HP is at or under the hardest blow a hostile monster here
   * has landed, so one more such blow can't put the bot down (SYS-platform-beta/bots-l2-cave-bear-deaths).
   */
  runBeforeHardestHit?: boolean;
  /**
   * Bots only: start a fight only over so many heavy rounds of the room and leave it at `HEAVY_LEAVE`
   * (`nav/heavyRound.ts`, SYS-platform-beta/bots-monster-round-damage-bound). 0 or absent = off.
   */
  heavyStart?: number;
};

/**
 * `leave` (automation-no-effect-handling): nothing the profile fights with can hurt `foe` (the game said so), so no fight is
 * opened with it; the runner moves on as for a monster it doesn't fight (the escape is a move, F-021).
 */
export type AttackStep =
  | { kind: "send"; command: string }
  | { kind: "stop"; why: string }
  | { kind: "leave"; why: string }
  /** SYS-platform-beta/autocombat-repeat-refused-attack: the same line was answered with no fight this round; it goes again next round. */
  | { kind: "again" };

/**
 * One recovery step. `heal`: cast `spell` (`cure`: a self-cure of poison, automation-self-cure-poison); `wait`: cast it next round (a cast went this round). `rest`: send rest (`why`: meditate didn't take, said once). `meditate`: send
 * meditate. `resting`: already resting or meditating, send nothing. `sick`: the game refused the rest because the character
 * is poisoned, send nothing and try again later. `stop`: rest didn't take.
 */
export type RecoverStep =
  | { kind: "heal"; spell: KnownSpell; command: string; cure?: true; cureOf?: "held" | "blind" }
  | { kind: "wait"; spell: KnownSpell; cure?: true; cureOf?: "held" | "blind" }
  | { kind: "rest"; why?: string }
  | { kind: "meditate" }
  | { kind: "resting" }
  | { kind: "sick" }
  | { kind: "stop"; why: string };

/** Attacks sent without combat starting, and rests that didn't take, before giving up. */
// cap: safety retry count (3 attacks or rests) before the run gives up
const MAX_TRIES = 3;
/** A poison prints its line each 30 s slow tick (engine `world/playerTicks.ts`); this long after the last one it is taken as over. */
// cap: derived the 30 s slow tick plus one round
const POISON_SIGN_MS = 35_000;
/** Casts of a healing spell in one recovery (heals can miss, and each is one try). */
const MAX_CASTS = MAX_TRIES * 4;
/**
 * After (REST refused while poisoned, engine `commands/rest.ts`), how long before trying REST
 * again. Poison lasts until its spell ends or a cure, so the refusal is not a rest that didn't take
 * (SYS-platform-beta/load-planner-rest-didnt-take).
 */
// cap: safety wait before retrying while sick
export const SICK_RETRY_MS = 30_000;

/**
 * The verb for a spell: `c`, or `invo` for kai (`inv` alone is ambiguous: INVENTORY's least is INVE, INVOKE's INVO; the engine's
 * command table, `commands/command-table.ts`).
 */
export function castVerb(v: Pick<CombatView, "kai">): string {
  return v.kai ? "invo" : "c";
}

/**
 * The combat round (`_BACKGROUND_ENERGY`, the 5 s energy tick, `harness/genrndTrace.ts` energyTick). A cast takes the round's
 * cast: until the next energy tick another prints the already-cast line (with the cast-a-spell word) (`commands/cast.ts`, the lock
 * player+0x6ed&4 granted each tick, `world/playerTicks.ts` createEnergyRegenSubsystem). The tick isn't on the wire, so a
 * whole round from the last cast is the earliest the client knows the next one will take (client-heal-selection-live).
 */
// cap: internal the engine's 5 s background energy tick (DLL _BACKGROUND_ENERGY)
export const CAST_ROUND_MS = 5_000;
/**
 * automation-room-spell-ladder: out of combat with a room spell in play, how long the fight is held for a sign of the game's
 * next recast (a landed line or a fizzle). A kill may print while the cast re-queues (design "Room spells
 * sourced" 1, Likely); a recast comes once a round, so a round and a half with none means the game stopped it.
 */
export const ROOM_HOLD_MS = (CAST_ROUND_MS * 3) / 2;

const isCast = (line: string): boolean => /^(?:c|cast|invo|invoke) /i.test(line);

/**
 * The casts a runner sends (`c`, `invo`): one per round. An attack spell is not one of them (automation-opener-waits-after-any-cast):
 * typed, it only starts the fight, before the round's cast is looked at (engine `castMonsterTarget.ts` `engage`, `castNoTarget.ts` `castOpen`).
 */
export class CastRound {
  private at: number | null = null;
  private before: number | null = null;

  /** Notes a line the runner sends; a cast starts the wait, unless it is an `attack` spell (`CombatLayer.castsAttack`). */
  sent(line: string, now: number, attack = false): void {
    if (attack) return;
    if (!isCast(line)) return;
    this.before = this.at;
    this.at = now;
  }

  /** The game refused `line` before it was read (`CannotActWatch`): the round's cast is still there. */
  eaten(line: string, attack = false): void {
    if (!attack && isCast(line)) this.at = this.before;
  }

  /** A round has passed since the last cast (or none was sent). */
  ready(now: number): boolean {
    return this.at === null || now - this.at >= CAST_ROUND_MS;
  }
}


/** An engaged fight's spell step (`spellStep`): what to send and what the runner shows. */
export interface SpellStep {
  command: string;
  note: string;
}

/**
 * automation-caster-attack-ladder: the attack spells used on one monster. `landed`: landed casts by short name (a spell with no
 * landed line counts each time it is typed); `playing`: the spell in play and its `castLands` count when it went in; `done`:
 * the wound stop fired, the weapon finishes it; `lookAt`/`lookMark`: the last look and the wound-line count before it.
 */
interface SpellFight {
  foe: string;
  landed: Record<string, number>;
  /** `at`: when it was typed (-Infinity: not told). */
  playing: { short: string; mark: number; at: number } | null;
  done: boolean;
  lookAt: number | null;
  lookMark: number;
}

/**
 * automation-room-spell-ladder: the room spell in this fight (until `calm`). `landed`: landed casts so far (marks: `castLands`
 * when last read); `ended`: the client ended it (cap, keep, mana) or the game said "no effect", so it isn't typed again this
 * fight; `broken`: a cast of ours (heal, buff, light) broke autocombat, so the next attack types it again; `off`: when the hold
 * out of combat started, the last sign of a recast and the sign marks then.
 */
interface RoomFight {
  short: string;
  name: string;
  counted: boolean;
  landed: number;
  mark: number;
  noEffectMark: number;
  ended: boolean;
  /** Why the client ended it (the runner's note). */
  endWhy: string;
  broken: boolean;
  /** Seen in combat since it was typed: only a cast that took is held (a refused one is attacked again, as before). */
  took: boolean;
  off: { signAt: number; lands: number; fails: number } | null;
}

export class CombatLayer {
  private resting = false;
  /** `restNow`: rest to the until mark even when HP resting is off; cleared once recovery is done. */
  private restForced = false;
  /** `restOver`: the HP this rest goes on to, past the until mark if need be. */
  private restTo = 0;
  /** A rest started under the mana run mark: it goes on to Recover Until even with Recover Below off (automation-run-low-mana). */
  private manaRunRest = false;
  private tries = { attack: 0, rest: 0, cast: 0, idle: 0 };
  /** lines seen (`CombatView.tooSick`; -1 = not read yet) and when the last one was first seen. */
  private sick: { seen: number; at: number | null } = { seen: -1, at: null };
  /** Meditate was sent and not yet seen to take; `false` after it didn't (rest from then on, for this layer's life). */
  private meditate: "untried" | "sent" | "works" | "silent" = "untried";
  /** The attack spell this fight was opened with, and at whom: the engine recasts it every round until the mana runs short. */
  private casting: { spell: KnownSpell; foe: string } | null = null;
  /** automation-item-use: the heal and cure items this run uses, and what the game said of them. */
  readonly items = new ItemUser();
  /** The last spell opener sent, and the refusal count before it: a refusal after it puts the spell in `refused`. */
  private opener: { short: string; refusedBefore: number } | null = null;
  /** automation-caster-attack-ladder: the monster the attack spells are counted against (null between fights). */
  private fight: SpellFight | null = null;
  /** automation-room-spell-ladder: the room spell this fight, and whether `watchRoom` holds the fight out of combat. */
  private room: RoomFight | null = null;
  private roomHolding = false;
  /** An in-fight heal was cast and the fight isn't over: the player is out of combat until the attack is sent again. */
  private fightHealed = false;
  /** The last attack spell line typed (`castsAttack`). */
  private lastCast: string | null = null;
  /** The fight as last read, and when: what `takeFollow` picks the attack spell from. */
  private seen: { v: FightView; now: number } | null = null;
  /** The weapon fight this layer opened: the monster and the verb it swings with (a spell fight has none). */
  private swing: { foe: string; verb: string } | null = null;
  /** A cast of ours is breaking that fight: the attack goes right behind it (`takeFollow`). */
  private followDue = false;
  /** A line of ours broke the fight and it has not been seen engaged since (`owed`). */
  private broke = false;
  /** Attacks `owed` has sent since the fight was last engaged. */
  private owedTries = 0;
  /**
   * automation-self-cure-poison: the poison signs (`CombatView.ill`, `tooSick`) seen when the last self-cure went (-1 = not
   * read yet: signs from before this layer are history). A sign past these is a poison not yet cured.
   */
  private cureMark = { ill: -1, sick: -1 };
  /**
   * Cure Held and Blind: the `heldMoves` count when the last hold ended (a wear-off line) or when the layer first read it
   * (lines before are history), the `freedLines` seen, and the counts at the last held / blind cure (one cure per sign).
   */
  private heldEnd = -1;
  private freedSeen = -1;
  private heldCured: { moves: number; fails: number } | null = null;
  private blindCured: { looks: number; fails: number } | null = null;
  /**
   * automation-no-effect-handling: the last attack sent (a swing with the hand key in use, or a spell's cast) at `foe`, and the
   * no-effect count before it: a line past that count is that attack's answer (`learn`).
   */
  /**
   * SYS-platform-beta/autocombat-repeat-refused-attack: the last attack typed that has started no fight yet (the line, the
   * hand it was swung with ("" for a spell), when). The game answered it with no fight (a refusal such as the evil-warnings one, a miss of the
   * name): the same line with the same hand waits a round before it goes again, as a player reading the answer would.
   */
  private lastSwing: { command: string; hand: string; at: number } | null = null;
  private tried: { foe: string; hand: string | null; spell: string | null; weaponMark: number; spellMark: number } | null = null;

  /**
   * @param refused spells the game refused as too powerful (client-refused-spell-opener): skipped as openers from then on. Auto-combat
   *   shares one set across its rooms; it starts over when auto-combat is turned on again (a level gained may allow the spell).
   */
  constructor(
    private settings: CombatSettings,
    private readonly refused: Set<string> = new Set(),
    /** What failed on which monster (automation-no-effect-handling); shared like `refused`. */
    readonly memory: NoEffectMemory = new NoEffectMemory(),
    /** Heals and cures the game refused; shared with the runner's `PartySupport`. */
    private readonly heals: RefusedHeals = new RefusedHeals(),
    /** What each typed line marked; shared with the runner's other layers. */
    private readonly typed: TypedLines = new TypedLines(),
  ) {}

  /** Reads the game's answer to the last attack sent: a no-effect line puts that weapon (or spell) on the monster's list. */
  private learn(v: CombatView): boolean {
    const t = this.tried;
    if (!t) return false;
    let learnt = false;
    if (t.hand !== null && (v.weaponNoEffect ?? 0) > t.weaponMark) {
      this.memory.addHand(t.foe, t.hand);
      learnt = true;
    }
    if (t.spell !== null && (v.spellNoEffect ?? 0) > t.spellMark) {
      this.memory.addSpell(t.foe, t.spell);
      learnt = true;
    }
    if (learnt) {
      this.tried = null;
      // A no-effect line is an answer, not a failed attack: it doesn't count toward MAX_TRIES.
      this.tries.attack = Math.max(0, this.tries.attack - 1);
    }
    return learnt;
  }

  private sentAt(foe: string, v: CombatView, hand: string | null, spell: string | null): void {
    this.tried = { foe, hand, spell, weaponMark: v.weaponNoEffect ?? 0, spellMark: v.spellNoEffect ?? 0 };
  }

  /** The hand key of a swing now: the weapon held, or "" for bare hands and a Mystic's martial verb. */
  private hand(v: CombatView): string {
    return handKey(v.weapon, this.meleeVerb(v) !== "a");
  }

  /**
   * The weapon to have in hand for `foe` (as typed to WIELD; "" = leave the hand alone), or null when none the profile names
   * can hurt it (the game said so): the fight weapon, else `altWeapon`. A known-bad weapon in hand with no other named: null.
   */
  weaponFor(foe: string, v: CombatView): string | null {
    this.learn(v);
    const s = this.settings;
    const fight = (s.fightWeapon ?? "").trim();
    const alt = (s.altWeapon ?? "").trim();
    const held = this.hand(v);
    const fails = (w: string) => (w ? this.memory.typedFails(foe, w) : this.memory.handFails(foe, held));
    if (!fails(fight)) return fight;
    if (alt && !this.memory.typedFails(foe, alt) && this.meleeVerb(v) === "a") return alt;
    return null;
  }

  /** Nothing the profile fights with can hurt `foe`, and no attack spell it would cast is left for it: leave it be. */
  hopeless(foe: string, v: CombatView): boolean {
    return this.weaponFor(foe, v) === null && !this.ladderSpell(v, foe);
  }

  /**
   * A settings edit while a run goes on (SYS-platform-beta/run-settings-live, owner s478: a buff added mid-run never cast
   * until the loop restarted): the new marks and spells apply from the next decision; a rest under way, a fight's opener and
   * the spells the game refused are kept.
   */
  retune(settings: CombatSettings): void {
    this.settings = settings;
  }

  /** HP as a percent (100 before the first prompt). */
  hpPct(v: CombatView): number {
    return v.maxHp > 0 ? (v.hp * 100) / v.maxHp : 100;
  }

  /**
   * HP below the run mark, or (bots) at or under the hardest blow a hostile monster here has landed, or mana below the mana
   * run mark (`automation-run-low-mana`; never without a mana pool).
   */
  mustRun(v: CombatView): boolean {
    return this.nextRoundKills(v) || (this.settings.runBelow > 0 && this.hpPct(v) < this.settings.runBelow) || this.manaRunDue(v);
  }

  /** Bots: at or under the hardest blow landed here, or one heavy round of the monsters here. */
  private nextRoundKills(v: CombatView): boolean {
    if (this.settings.runBeforeHardestHit && v.maxHp > 0 && (v.hardestHit ?? 0) > 0 && v.hp <= v.hardestHit!) return true;
    // At full HP a run gains nothing (there is no rest to take): the start rule walks on instead.
    return (this.settings.heavyStart ?? 0) > 0 && (v.heavyRound ?? 0) > 0 && v.hp < v.maxHp && v.hp <= HEAVY_LEAVE * v.heavyRound!;
  }

  /** Mana below the mana run mark (`automation-run-low-mana`). */
  private manaRunDue(v: CombatView): boolean {
    const ma = this.maPct(v);
    return (this.settings.runManaBelow ?? 0) > 0 && ma !== null && ma < this.settings.runManaBelow!;
  }

  /** Why a run leaves, for its notes and stop lines: the pool that ran low (HP first when both did), or a bot's early run. */
  runWhy(v: CombatView): string {
    const low = this.settings.runBelow > 0 && this.hpPct(v) < this.settings.runBelow;
    if (!low && this.nextRoundKills(v)) return "one more round like this could kill it";
    return this.manaRunDue(v) && !low
      ? `${v.kai ? "kai" : "mana"} below ${this.settings.runManaBelow}%`
      : `HP below ${this.settings.runBelow}%`;
  }

  /**
   * In a fight: nothing to send, and the attack and rest counts start over. A fight that breaks a rest is not a rest that
   * didn't take (SYS-platform-beta/bots-rest-didnt-take, live s509: arena monsters spawned into each rest, and the third
   * rest after a kill stopped the run).
   */
  engaged(v: CombatView): boolean {
    if (!v.inCombat && !this.roomHolding) return false;
    this.tries.attack = 0;
    this.tries.rest = 0;
    if (v.inCombat) {
      this.owedTries = 0;
      this.broke = false;
      this.lastSwing = null;
    }
    return true;
  }

  /** The last attack was refused before it was read (can't act, afraid): it isn't counted as one that failed. */
  attackEaten(): void {
    this.lastSwing = null;
    this.tries.attack = Math.max(0, this.tries.attack - 1);
  }

  /**
   * A can't-act refusal ate `line` (`CannotActWatch`): whatever it was, it is no try that failed, and what typing it marked (`typing`:
   * a sign answered, an item used, a heal counted) is taken back, so the same need asks again (SYS-platform-beta/refused-cure-item-not-retried).
   * `back`: the watch's undo, never looked up here: a layer with a `TypedLines` of its own would hide that its runner's is another.
   */
  lineEaten(line: string, back: (() => void) | undefined): void {
    const less = (n: number) => Math.max(0, n - 1);
    if (back) return back();
    if (line === "rest") {
      this.tries.rest = less(this.tries.rest);
      this.tries.idle = less(this.tries.idle);
    } else if (isFightLine(line) && (!isCast(line) || this.castsAttack(line))) {
      this.attackEaten();
      this.owedTries = less(this.owedTries);
    }
  }

  /**
   * Open a fight with `foe`; stops after a few that start no fight. `bs` (the backstab opener) is sent as it is. Otherwise, given
   * `v`, the profile's spells come first: the room spell when enough monsters are here, all of them ones to fight, and no player
   * is; else the first attack spell the mana covers; else `a`. Cast at a monster or at the room, an instant attack spell starts
   * the fight on it and the engine recasts it every round (T2): it is sent once. For a Mystic the weapon's `a` is the profile's
   * martial verb (`meleeVerb`). An attack spell never waits for the round's cast: a heal or buff just cast doesn't
   * keep the game from starting the fight (automation-opener-waits-after-any-cast).
   * With `now` (Auto-Combat, Travel and saved paths all pass it), a line the game answered with no fight is not typed again in the
   * same round (`again`, SYS-platform-beta/autocombat-repeat-refused-attack); it still counts toward the stop only when typed.
   */
  attack(foe: string, verb: "a" | "bs" = "a", v?: FightView, now?: number): AttackStep {
    const opener = this.opener;
    const wasRefused = opener !== null && (v?.castRefused ?? 0) > opener.refusedBefore;
    if (wasRefused) {
      // Refused, not a failed attack: the next spell (or the weapon) goes instead.
      this.refused.add(opener.short.toLowerCase());
      this.tries.attack = Math.max(0, this.tries.attack - 1);
    }
    this.opener = null;
    this.swing = null;
    if (v && this.hopeless(foe, v)) return { kind: "leave", why: `${foe}: nothing you fight with hurts it` };
    if (this.tries.attack >= MAX_TRIES) return { kind: "stop", why: `Stopped: attacking ${foe} didn't start a fight.` };
    if (v) this.settle(v);
    const spell = verb === "a" && v ? this.attackSpell(v, foe) : undefined;
    const line = spell && v ? this.castLine(spell, foe, v) : `${verb === "a" ? this.meleeVerb(v) : verb} ${foe}`;
    const hand = v && !spell ? this.hand(v) : "";
    if (now !== undefined) {
      const last = this.lastSwing;
      if (last && last.command === line && last.hand === hand && now - last.at < CAST_ROUND_MS) {
        // A spell's refusal may still be on its way.
        if (!wasRefused) this.opener = opener;
        return { kind: "again" };
      }
    }
    this.tries.attack++;
    if (spell && v) {
      this.opener = { short: spell.short, refusedBefore: v.castRefused ?? 0 };
      return { kind: "send", command: this.openWith(spell, foe, v, now) };
    }
    if (now !== undefined) this.lastSwing = { command: line, hand, at: now };
    this.casting = null;
    if (verb === "a" && v) this.foeFight(foe).playing = null;
    if (v) this.sentAt(foe, v, this.hand(v), null);
    // A backstab is spent on its first swing: the fight goes on with the plain verb.
    this.swing = { foe, verb: this.meleeVerb(v) };
    return { kind: "send", command: line };
  }

  /** The spell a fight with `foe` is opened (or taken up again) with: the room spell, else the ladder's; none = the weapon. */
  private attackSpell(v: FightView, foe: string): KnownSpell | undefined {
    return this.roomSpell(v) ?? this.ladderSpell(v, foe);
  }

  private castLine(spell: KnownSpell, foe: string, v: CombatView): string {
    return `${castVerb(v)} ${spell.short}${spell.attack === "room" ? "" : ` ${foe}`}`;
  }

  /** Puts an attack spell (`attackSpell`) in play and returns the line to type. */
  private openWith(spell: KnownSpell, foe: string, v: CombatView, now?: number): string {
    if (spell.attack !== "room") return this.play(spell, foe, v, now);
    this.foeFight(foe).playing = null;
    this.casting = { spell, foe };
    this.playRoom(spell, v);
    return this.castGoes(this.castLine(spell, foe, v), now);
  }

  /** Notes an attack spell's line as typed: no fight seen after it, `attack` holds the same line back for a round. */
  private castGoes(line: string, now?: number): string {
    this.lastCast = line;
    this.lastSwing = now === undefined ? null : { command: line, hand: "", at: now };
    return line;
  }

  /** `line` is an attack spell this layer just typed: it does not take the round's cast (`CastRound.sent`). */
  castsAttack(line: string): boolean {
    return line === this.lastCast;
  }

  /**
   * The verb for a melee swing: a Mystic's chosen martial verb (`punch`, `kick`, `jumpkick`), else `a`
   * (`SYS-platform-beta/automation-martial-attack-choice`). Only the class gates it: a Mystic has all three at every level.
   */
  meleeVerb(v?: CombatView): string {
    const m = this.settings.martial;
    return v?.martialClass && m ? m : "a";
  }

  /**
   * After a backstab's round: the engine fights on with a plain attack (the backstab type is spent on the first swing,
   * `_CLEAR_BACKSTAB_ATTACK_TYPE`), so a Mystic with a martial verb sends it once to switch; null = carry on.
   */
  followBackstab(foe: string | undefined, v: CombatView): AttackStep | null {
    const verb = this.meleeVerb(v);
    return verb !== "a" && foe ? { kind: "send", command: `${verb} ${foe}` } : null;
  }

  /** Whether `attack(foe, "a", v)` would open with the weapon (no room or attack spell the mana covers). */
  opensWithWeapon(v: FightView, foe = v.foes[0] ?? ""): boolean {
    return !this.attackSpell(v, foe);
  }

  /** The fight was opened with a spell the engine is still recasting (`manaOut` hasn't switched to the weapon). */
  onSpell(): boolean {
    return this.casting !== null;
  }

  /**
   * In a fight opened with a spell (automation-caster-attack-ladder, design `mmud/docs/ideas/caster-attack-controls.md` P18):
   * one step a decision, in this order. The mana won't cover another cast (heal keep and floor kept): the next listed
   * spell the mana covers (automation-mana-short-cheaper-spell), back up once the mana allows; else the weapon (a mana-short spell round prints nothing and leaves the player engaged doing
   * nothing, `castMonsterTarget.ts` b18c, T2). The last look shows the foe at or past `spellStopTier`: the weapon finishes it.
   * The spell's landed casts reached its cap: the next stage (opener, main spell, weapon). With `spellStopTier` set and no
   * look this round: how hurt the foe is, read silently (`readWound`; it leaves autocombat alone, as `look.ts` does). A switch to another spell
   * goes at once: the game casts it at the round the old one would have had (rig, s880i). Null = carry on.
   */
  spellStep(v: FightView, now = 0): SpellStep | null {
    const c = this.casting;
    if (!c) return null;
    this.seen = { v, now };
    this.settle(v);
    const foe = v.foes.includes(c.foe) ? c.foe : v.foes[0];
    if (!foe) return null;
    const f = this.foeFight(foe);
    const stop = this.settings.spellStopTier ?? 0;
    // A condition read about another monster (a look at it mid-fight) is not this foe's (client-enemy-condition-look-attribution).
    const about = !v.foeConditionOf || v.foeConditionOf.toLowerCase() === foe.toLowerCase();
    const fresh = f.lookAt !== null && (v.conditionLines ?? 0) > f.lookMark && about;
    if (stop && fresh && !f.done && (v.foeTier ?? -1) >= stop) f.done = true;
    const room = c.spell.attack === "room";
    if (room) {
      const end = this.roomEnd(v, c.spell, f);
      if (!end) return this.lookStep(v, foe, f, now);
      this.room!.ended = true;
      this.roomHolding = false;
      // The next step breaks the game's area record (a targeted cast or `a`, engine cast.ts / attack.ts breakAutocombat).
      const next = end === "mana short" || f.done ? undefined : this.ladderSpell(v, foe);
      if (next) {
        return { command: this.play(next, foe, v, now), note: `casting ${next.short} at ${foe} (${end})` };
      }
      return { command: this.toWeapon(foe, v), note: `fighting (weapon: ${f.done ? `${foe} looks ${v.foeCondition}` : end})` };
    }
    const short = !this.affords(v, c.spell);
    const next = this.ladderSpell(v, foe);
    if (!short && next?.short === c.spell.short) return this.lookStep(v, foe, f, now);
    // With no landed line the cap counts the cast as it is typed: it gets its round before the next stage takes over.
    if (!short && !f.done && !c.spell.castLine && f.playing && now - f.playing.at < CAST_ROUND_MS && !this.memory.spellFails(foe, c.spell.short)) return null;
    if (next) {
      const why = short ? "mana short" : this.isOpener(c.spell, foe) || this.memory.spellFails(foe, c.spell.short) ? "cast limit" : "mana back";
      return { command: this.play(next, foe, v, now), note: `casting ${next.short} at ${foe} (${why})` };
    }
    const why = f.done ? `${foe} looks ${v.foeCondition}` : short ? "mana short" : "cast limit";
    return { command: this.toWeapon(foe, v), note: `fighting (weapon: ${why})` };
  }

  /** The weapon takes a spell's fight over: the line to type. */
  private toWeapon(foe: string, v: CombatView): string {
    this.casting = null;
    this.foeFight(foe).playing = null;
    this.swing = { foe, verb: this.meleeVerb(v) };
    return `${this.swing.verb} ${foe}`;
  }

  /** The mana-short switch alone (callers before automation-caster-attack-ladder); null = carry on. */
  manaOut(v: FightView): AttackStep | null {
    const step = this.spellStep(v);
    return step ? { kind: "send", command: step.command } : null;
  }

  /**
   * automation-room-spell-ladder: why the client ends the room spell in play now, or null to keep it (the game never ends it
   * while a valid target is left, and retries a mana-short round silently). The wound stop, then the mana (heal keep and
   * floor), then the landed-cast cap (not for a spell that prints nothing when it lands), then the keep count.
   */
  private roomEnd(v: FightView, spell: KnownSpell, f: SpellFight): string | null {
    const r = this.room;
    if (!r) return null;
    this.settleRoom(v);
    if (r.ended) return r.endWhy;
    const cap = this.settings.roomCasts ?? 0;
    const keep = this.settings.roomKeep ?? 0;
    const why = f.done ? "wound stop"
      : !this.affords(v, spell) ? "mana short"
      : cap > 0 && r.counted && r.landed >= cap ? "room cast limit"
      : keep > 0 && v.foes.length < keep ? `fewer than ${keep} here`
      : null;
    if (why) r.endWhy = why;
    return why;
  }

  /** The room spell is typed: this fight's record (a retype in the same fight keeps its count). */
  private playRoom(spell: KnownSpell, v: CombatView): void {
    const short = spell.short.toLowerCase();
    if (this.room?.short !== short) {
      this.room = { short, name: spell.name.toLowerCase(), counted: !!spell.castLine, landed: 0, mark: v.castLands?.[short] ?? 0, noEffectMark: 0, ended: false, endWhy: "", broken: false, took: false, off: null };
    }
    const r = this.room;
    this.settleRoom(v);
    r.noEffectMark = v.noEffect ?? 0;
    r.broken = false;
    r.took = false;
    r.off = null;
    this.roomHolding = false;
  }

  /** Adds the room spell's landed casts since the last read. */
  private settleRoom(v: CombatView): void {
    const r = this.room;
    if (!r) return;
    const now = v.castLands?.[r.short] ?? 0;
    if (now > r.mark) r.landed += now - r.mark;
    r.mark = now;
  }

  /**
   * automation-room-spell-ladder: read once a decision, before the fight checks. A room spell in play is not over when
   * shows: each kill may print it while the game re-queues the cast (design "Room spells sourced" 1). Out of
   * combat with monsters to fight here, once the cast took (seen in combat), the fight is held (`engaged`, `inFight`) while a recast shows (a landed line or a
   * fizzle) within `ROOM_HOLD_MS`; past that, the game stopped it and the next attack types it again. the no-effect-in-this-room line ends it for this fight (no valid target here: the ladder goes on, the room spell isn't retyped).
   */
  watchRoom(v: FightView, now: number): void {
    this.roomHolding = false;
    this.seen = { v, now };
    const r = this.room;
    if (!r || this.casting?.spell.attack !== "room") return;
    if ((v.noEffect ?? 0) > r.noEffectMark) {
      r.ended = true;
      r.endWhy = "no effect";
      this.casting = null;
      r.off = null;
      return;
    }
    if (v.inCombat) r.took = true;
    if (r.ended || r.broken || !r.took || v.inCombat || v.foes.length === 0) {
      r.off = null;
      return;
    }
    const lands = v.castLands?.[r.short] ?? 0;
    const fails = v.castFails?.[r.name] ?? 0;
    this.settleRoom(v);
    if (!r.off) r.off = { signAt: now, lands, fails };
    else if (lands > r.off.lands || fails > r.off.fails) r.off = { signAt: now, lands, fails };
    this.roomHolding = now - r.off.signAt < ROOM_HOLD_MS;
  }

  /** `spell` is the opener for `foe` (the monster's own, else the profile's). */
  private isOpener(spell: KnownSpell, foe: string): boolean {
    const own = this.settings.monsterSpells?.[foe.toLowerCase()];
    return (own?.opener ?? this.settings.openerSpell ?? "").trim().toLowerCase() === spell.short.toLowerCase();
  }

  /** `readWound(foe)` once a cast round while a spell is in play and the wound stop is set; else null. */
  private lookStep(v: FightView, foe: string, f: SpellFight, now: number): SpellStep | null {
    if (!this.settings.spellStopTier || f.done) return null;
    if (f.lookAt !== null && now - f.lookAt < CAST_ROUND_MS) return null;
    f.lookAt = now;
    f.lookMark = v.conditionLines ?? 0;
    return { command: readWound(foe), note: `casting at ${foe}` };
  }

  /** The fight's record for `foe`: a new one when the fight turns to another monster. */
  private foeFight(foe: string): SpellFight {
    if (this.fight?.foe !== foe) this.fight = { foe, landed: {}, playing: null, done: false, lookAt: null, lookMark: 0 };
    return this.fight;
  }

  /** Adds the landed casts of the spell in play since it went in (`castLands`) to its count. */
  private settle(v: CombatView): void {
    const p = this.fight?.playing;
    if (!p) return;
    const now = v.castLands?.[p.short] ?? 0;
    if (now > p.mark) this.fight!.landed[p.short] = (this.fight!.landed[p.short] ?? 0) + now - p.mark;
    p.mark = now;
  }

  /**
   * Puts `spell` in play at `foe` and returns the cast to type. A spell with no landed line counts each cast typed, but not the
   * same one typed again before its round came (behind a heal).
   */
  private play(spell: KnownSpell, foe: string, v: CombatView, now?: number): string {
    const f = this.foeFight(foe);
    const short = spell.short.toLowerCase();
    this.casting = { spell, foe };
    const last = f.playing;
    const again = last?.short === short && now !== undefined && now - last.at < CAST_ROUND_MS;
    f.playing = { short, mark: v.castLands?.[short] ?? 0, at: again ? last.at : (now ?? Number.NEGATIVE_INFINITY) };
    if (!spell.castLine && !again) f.landed[short] = (f.landed[short] ?? 0) + 1;
    this.sentAt(foe, v, null, spell.short);
    return this.castGoes(this.castLine(spell, foe, v), now);
  }

  /** Landed casts at this fight's monster of the named spells. */
  private landedOf(foe: string, names: readonly string[]): number {
    const f = this.foeFight(foe);
    return names.reduce((n, name) => n + (f.landed[name.trim().toLowerCase()] ?? 0), 0);
  }

  /**
   * The attack spell for `foe` now (automation-caster-attack-ladder): none once the wound stop fired; the opener (the
   * monster's own, else the profile's) while its landed casts are under its cap; else the first main spell (the monster's
   * own, else `attackSpellsInUse` in order) the mana covers, while their landed casts are under `attackCasts` (0 = no cap).
   */
  private ladderSpell(v: CombatView, foe: string): KnownSpell | undefined {
    if (this.fight?.foe === foe && this.fight.done) return undefined;
    const own = this.settings.monsterSpells?.[foe.toLowerCase()];
    const opener = (own?.opener ?? this.settings.openerSpell ?? "").trim();
    const openerCap = own?.openerCasts ?? this.settings.openerCasts ?? 1;
    if (opener && openerCap > 0 && this.landedOf(foe, [opener]) < openerCap) {
      const s = this.castable(v, opener, "monster");
      if (s && !this.memory.spellFails(foe, s.short)) return s;
    }
    const main = own?.attack !== undefined ? (own.attack ? [own.attack] : []) : attackSpellsInUse(this.settings, v.spells);
    const cap = own?.attackCasts ?? this.settings.attackCasts ?? 0;
    if (cap > 0 && this.landedOf(foe, main) >= cap) return undefined;
    for (const name of main) {
      const s = this.castable(v, name, "monster");
      if (s && !this.memory.spellFails(foe, s.short)) return s;
    }
    return undefined;
  }

  /** Nothing to attack: the attack count starts over. */
  calm(): void {
    this.tries.attack = 0;
    this.lastSwing = null;
    this.casting = null;
    this.fight = null;
    this.room = null;
    this.roomHolding = false;
    this.fightHealed = false;
    this.swing = null;
    this.lastCast = null;
    this.seen = null;
    this.followDue = false;
    this.broke = false;
  }

  /**
   * A heal for the fight (automation-healing-redesign, owner s619): with a `healList`, its first `inCombat` entry the HP % is
   * under (client-heal-in-combat; the list is the one limit, automation-heal-list-one-limit, owner s735); automatic (no
   * list), due once HP is under `fightHealBelow` (0 = never): the
   * cheapest heal that lifts HP over the fight line on average, else the biggest the mana pays for. The heal keep is not
   * held back here: it is kept for this. Only while engaged, or after one of these casts (it breaks autocombat, so the
   * player isn't engaged until the attack is sent again). `hold`: one is due but this round's cast is gone, so the fight
   * goes on and the run mark waits for the next round. Null: none due or affordable, so nothing changes (the run mark
   * applies). The runner sends a step's command, calls `fightHealSent`, and attacks again next.
   * `opens` (automation-own-heal-before-opener): the fight about to be opened, or null. Before a spell opener the heal goes
   * first (`castDue`), but under the run mark the run still does: nothing holds the player here yet.
   */
  fightHeal(v: CombatView, opens: FightView | null = null): { spell: KnownSpell; command: string } | "hold" | null {
    this.heals.settle(v);
    if (!this.settings.healSpells || v.ma === null) return null;
    if (!this.ownCastDue(v, opens)) return null;
    // automation-heal-list-one-limit (owner s735): a list is the one limit; Heal in a Fight Below is read only without one
    // (before the carry-over, U47 healing layout A). In a fight, the rows ticked In Fights.
    if (healListSet(this.settings)) {
      const spell = this.listHeal(v, listEntries(this.settings, true), v.ma);
      if (!spell) return null;
      return v.castReady === false ? "hold" : { spell, command: `${castVerb(v)} ${spell.short}` };
    }
    const line = this.settings.fightHealBelow ?? 0;
    if (!(line > 0) || this.hpPct(v) >= line) return null;
    const spell = this.autoFightHeal(v, line);
    if (!spell) return null;
    return v.castReady === false ? "hold" : { spell, command: `${castVerb(v)} ${spell.short}` };
  }

  /**
   * automation-self-cure-poison (owner s646/s647): poisoned and holding a cure, cure yourself. The client knows of poison
   * only by what the game prints: each slow tick (engine `world/playerTicks.ts`) or.
   * A sign since the last self-cure means not cured yet (a cure takes off its value and can leave some: `castUserTarget.ts`
   * case 20), so one cure per sign. The cheapest instant cure that `c <spell>` alone aims at the caster; the heal keep is
   * not held back (as for a member's cure). With `healSpells`; in a fight, or before a spell opens one (`ownCastDue`), also `fightCure`, and only after a due fight
   * heal (the caller asks only when `fightHeal` gave null). `hold`: due, but this round's cast is gone.
   */
  selfCure(v: CombatView, fight: boolean): { spell: KnownSpell; command: string; what: string } | "hold" | null {
    if (fight && !(this.settings.fightCure ?? DEFAULT_PROFILE.fightCure)) return null;
    const due = this.cureDueOf(v);
    if (!due) return null;
    if (v.castReady === false) return "hold";
    const command = this.typed.typing(`${castVerb(v)} ${due.spell.short}`, this.cured(due.kind, v));
    this.heals.goes(due.spell, v);
    return { spell: due.spell, command, what: CURE_WORDS[due.kind] };
  }

  /** A sign since the last self-cure and a spell to cast for it (with `healSpells`): that spell, else undefined. */
  cureDue(v: CombatView): KnownSpell | undefined {
    return this.cureDueOf(v)?.spell;
  }

  /**
   * The first condition with a sign and a spell the heal settings would cast: held (it keeps you from leaving a fight), then
   * poison, then blind (automation-cures-beyond-poison-review b, owner s686; held and blind only with `cureHeldBlind`).
   */
  private cureDueOf(v: CombatView): { kind: CureKind; spell: KnownSpell } | undefined {
    // The signs are read first, so a layer with heal spells off still takes the lines before it as history.
    const signs = this.signs(v);
    if (!this.settings.healSpells || v.ma === null) return undefined;
    for (const kind of signs) {
      const spell = this.cureSpell(v, kind);
      if (spell) return { kind, spell };
    }
    return undefined;
  }

  /** The conditions with a sign since their last self-cure, in cure order (held, poison, blind). */
  private signs(v: CombatView): CureKind[] {
    const out: CureKind[] = [];
    const poison = this.poisonSign(v);
    if (this.settings.cureHeldBlind && this.heldSign(v)) out.push("held");
    if (poison) out.push("poison");
    if (this.settings.cureHeldBlind && this.blindSign(v)) out.push("blind");
    return out;
  }

  /** A poison sign since the last self-cure (spell or item). */
  private poisonSign(v: CombatView): boolean {
    const ill = v.ill ?? 0;
    const sick = v.tooSick ?? 0;
    if (this.cureMark.ill < 0) this.cureMark = { ill, sick };
    return ill > this.cureMark.ill || sick > this.cureMark.sick;
  }

  /**
   * Held: a since the last hold's wear-off line, and since the last held cure either a new
   * such line (the next move tried) or a fizzle (`castFails` grew): one cure per sign, as for poison.
   */
  private heldSign(v: CombatView): boolean {
    const moves = v.heldMoves ?? 0;
    const freed = v.freedLines ?? 0;
    if (this.freedSeen < 0 || freed > this.freedSeen) {
      this.heldEnd = moves;
      this.freedSeen = freed;
      this.heldCured = null;
    }
    if (moves <= this.heldEnd) return false;
    const c = this.heldCured;
    return c === null || moves > c.moves || fizzles(v) > c.fails;
  }

  /** Blind now, and since the last blind cure a look that still said or a fizzle; a new blindness starts over. */
  private blindSign(v: CombatView): boolean {
    if (!v.blind) {
      this.blindCured = null;
      return false;
    }
    const c = this.blindCured;
    return c === null || (v.blindLooks ?? 0) > c.looks || fizzles(v) > c.fails;
  }

  /** A cure of `kind` is typed (spell or item): its sign is answered. Returns what takes that back. */
  private cured(kind: CureKind, v: CombatView): () => void {
    const { heldCured, blindCured, cureMark, sick: wait } = this;
    if (kind === "held") this.heldCured = { moves: v.heldMoves ?? 0, fails: fizzles(v) };
    else if (kind === "blind") this.blindCured = { looks: v.blindLooks ?? 0, fails: fizzles(v) };
    else {
      const sick = v.tooSick ?? 0;
      this.cureMark = { ill: v.ill ?? 0, sick };
      // The refusal that showed the poison is answered by this cure, not by the too-sick wait: rest goes again at once.
      this.sick = { seen: sick, at: null };
    }
    return () => Object.assign(this, kind === "held" ? { heldCured } : kind === "blind" ? { blindCured } : { cureMark, sick: wait });
  }

  /**
   * automation-item-use: a heal item for the fight. In a fight, HP under `healItemBelow` and not under the run mark (a run
   * goes first there, owner question 2a), and the caller found no heal spell due (`fightHeal` null): `use <item>`, the first
   * of `healItems` that can be tried, one a round. The use leaves autocombat alone, so no attack has to go again after it.
   */
  healItem(v: CombatView, now: number): { item: string; command: string } | null {
    const list = this.settings.healItems ?? [];
    if (list.length === 0 || !this.inFight(v)) return null;
    const line = this.settings.healItemBelow ?? 0;
    if (!(line > 0) || this.hpPct(v) >= line || this.mustRun(v)) return null;
    this.items.learn(v);
    if (!this.items.ready(now)) return null;
    const item = this.items.pick(list, v);
    if (!item) return null;
    const use = this.items.sent(item, v, now);
    return { item, command: this.typed.typing(use.command, use.back) };
  }

  /**
   * automation-item-use: a cure item. A sign since the last self-cure and no cure spell the heal settings would cast for it
   * (heal spells off, none known, or the mana short): `use <item>`, the first of `cureItems` that cures it (owner pick 4a,
   * s686: routed by the item's own spell, `itemCures`; an unknown item is a poison cure). In a fight only with `fightCure`.
   * One per sign, like the spell.
   */
  cureItem(v: CombatView, fight: boolean, now: number): { item: string; command: string; what: string } | null {
    const due = this.cureItemDue(v, fight);
    if (!due) return null;
    if (!this.items.ready(now)) return null;
    const use = this.items.sent(due.item, v, now);
    return { item: due.item, command: this.typed.typing(use.command, use.back, this.cured(due.kind, v)), what: CURE_WORDS[due.kind] };
  }

  /**
   * A Cure Item is due for a hold or blindness (automation-cures-beyond-poison-review (b)): Travel uses it where it stands, like
   * a cure spell, since a held player can't walk a back-off and a blind one holds in place (owner s648).
   */
  standingCureDue(v: CombatView): boolean {
    const kind = this.cureItemDue(v, false)?.kind;
    return kind === "held" || kind === "blind";
  }

  private cureItemDue(v: CombatView, fight: boolean): { kind: CureKind; item: string } | null {
    const list = this.settings.cureItems ?? [];
    if (list.length === 0) return null;
    this.items.learn(v);
    if (fight && !(this.settings.fightCure ?? DEFAULT_PROFILE.fightCure)) return null;
    const spells = this.settings.healSpells && v.ma !== null;
    for (const kind of this.signs(v)) {
      if (spells && this.cureSpell(v, kind)) return null;
      const item = this.items.pick(list.filter((n) => cureKindsOf(v.itemCures, n).includes(kind)), v);
      if (item) return { kind, item };
    }
    return null;
  }

  /** The cheapest instant spell `c <spell>` alone aims at the caster that cures `kind` and the mana pays for (owner pick 6a). */
  private cureSpell(v: CombatView, kind: CureKind): KnownSpell | undefined {
    const ma = v.ma ?? 0;
    const ends = kind === "held" ? (k: KnownSpell) => k.frees === true : kind === "blind" ? (k: KnownSpell) => k.clearsSight === true : (k: KnownSpell) => k.cures === true;
    return v.spells.filter((k) => ends(k) && this.heals.allowed(k) && k.selfCast && !k.lasting && k.mana <= ma).sort((a, b) => a.mana - b.mana)[0];
  }

  /** This room's fight has an attack of ours to go on with (`takeFollow`). */
  opened(): boolean {
    return this.swing !== null || this.casting !== null;
  }

  /**
   * The opener `old` just typed is this room's: the game lists a new room's monsters before it names the room, so the attack can
   * go out while the old room's name still stands (failed-room-heal-no-attack-behind). A cast in the fight goes on with it.
   */
  carryOpener(old: CombatLayer, v: Pick<FightView, "monsters">): void {
    const here = (at: { foe: string } | null) => at !== null && v.monsters.includes(at.foe);
    if (here(old.swing)) this.swing = old.swing;
    else if (here(old.casting)) this.casting = old.casting;
  }

  /** In a fight: engaged, or a fight cast broke autocombat and the attack hasn't gone again yet. */
  inFight(v: CombatView): boolean {
    return v.inCombat === true || this.fightHealed || this.roomHolding;
  }

  /**
   * Your heal, or a member's heal or cure, is asked for: in a fight, or when a spell would open one (both want the round's one cast, and the
   * heal comes first). A weapon opener leaves the cast free, so the heal follows it as before.
   */
  castDue(v: FightView): boolean {
    return this.inFight(v) || (v.foes.length > 0 && !this.opensWithWeapon(v));
  }

  /**
   * Your own heal or cure for the fight is asked for: in one, or before the spell that would open one (`opens`; automation-own-heal-before-opener,
   * automation-own-cure-before-opener). Under the run mark only in a fight: before one, nothing holds the player here and the run goes first.
   */
  ownCastDue(v: CombatView, opens: FightView | null): boolean {
    return this.inFight(v) || (opens !== null && this.castDue(opens) && !this.mustRun(v));
  }

  /** Automatic fight heal: the cheapest that lifts HP over `line` on average, else the biggest the mana pays for. */
  private autoFightHeal(v: CombatView, line: number): KnownSpell | undefined {
    const ma = v.ma ?? 0;
    const ok = v.spells.filter((s) => instantHeal(s) && this.heals.allowed(s) && s.mana <= ma);
    const sized = ok.filter((s): s is KnownSpell & { heal: { min: number; max: number } } => s.heal !== null);
    if (sized.length === 0) return ok[0];
    const avg = (s: (typeof sized)[number]) => (s.heal.min + s.heal.max) / 2;
    const gap = (v.maxHp * line) / 100 - v.hp;
    const lifts = sized.filter((s) => avg(s) > gap).sort((a, b) => a.mana - b.mana || avg(b) - avg(a));
    return lifts[0] ?? [...sized].sort((a, b) => avg(b) - avg(a) || a.mana - b.mana)[0];
  }

  /**
   * A buff for the fight (`SYS-platform-beta/client-heal-buffs-in-combat`): when no in-combat heal is due (`heal` is what `fightHeal`
   * returned: a heal, even held, always wins), the first buff of the list that is down and paid for (`BuffKeeper.next`, the same
   * rules as between fights). One cast a round like a heal: it breaks autocombat, so the caller sends `fightHealSent()` and
   * attacks again. `hold`: one is due but this round's cast is gone; the fight goes on and it is tried next round.
   */
  fightBuff(
    keeper: BuffKeeper, s: BuffSettings, v: CombatView, now: number, heal: ReturnType<CombatLayer["fightHeal"]>,
  ): { command: string; note: string } | "hold" | null {
    if (heal !== null || !this.inFight(v)) return null;
    const b = keeper.next(s, v, now, true);
    if (!b) return null;
    return b.command ? { command: b.command, note: b.note } : "hold";
  }

  /**
   * autocombat-delay-after-heal (owner s861): the attack to type right behind the cast that breaks a fight, once. The
   * game swings only for a player engaged when its round comes (a full pool at the ENERGY pass
   * attack_user_monster), so an attack that waits for the cast's answer loses the round whenever the round comes first.
   * Every runner's send funnel asks this for each line it types. A spell's fight too: an attack spell needs no free cast
   * (automation-opener-waits-after-any-cast). Null: no cast went.
   */
  takeFollow(): string | null {
    if (!this.followDue) return null;
    this.followDue = false;
    return this.swing ? `${this.swing.verb} ${this.swing.foe}` : this.castAgain();
  }

  /**
   * The attack spell for the fight a cast of ours broke, by the same choice as `attack` (landed casts, mana, who is here), or
   * the weapon when that has none left. Null when its monster is gone: the runner picks the next one.
   */
  private castAgain(): string | null {
    if (!this.casting || !this.seen) return null;
    const { v, now } = this.seen;
    const foe = v.inCombat || v.foes.includes(this.casting.foe) ? this.casting.foe : this.casting.spell.attack === "room" ? v.foes[0] : undefined;
    if (!foe) return null;
    this.settle(v);
    const spell = this.attackSpell(v, foe);
    return spell ? this.openWith(spell, foe, v, now) : this.toWeapon(foe, v);
  }

  /**
   * autocombat-delay-after-heal: a line of ours broke the fight and its monster still stands here with the fight not
   * back on: the attack is owed, whatever came between (the follow refused, the run mark, a Leave on Sight monster, blindness:
   * those keep a new fight from starting, and this one is not new). Asked before those checks. Null once it is engaged, the
   * monster is gone, nothing we fight with hurts it, or a few of these started no fight (the opener's own count then stops it).
   */
  owed(v: FightView): string | null {
    const at = this.swing ?? this.casting;
    if (!this.broke || v.inCombat || !at) return null;
    const foe = at.foe.toLowerCase();
    if (!v.monsters.some((m) => m.toLowerCase() === foe) || this.hopeless(at.foe, v)) return null;
    if (this.owedTries >= MAX_TRIES) return null;
    this.owedTries++;
    return this.swing ? `${this.swing.verb} ${this.swing.foe}` : this.castAgain();
  }

  /** The heal and cure spells refused so far, by name. */
  get refusedHeals(): string[] {
    return this.heals.names;
  }

  /** When the last poison sign came (`waits`). */
  private poisonSeen = { ill: 0, sick: 0, at: -Infinity };

  /**
   * automation-silent-feature-sweep (b): why your own heal, cure or rest that is due isn't done, for the run line (`careReasons`).
   * Read only. `walksAway`: struck on a trip that doesn't fight; `afraid`: no cast goes at all.
   */
  waits(v: CombatView, now: number, o: { afraid?: boolean; walksAway?: boolean } = {}): DueReason[] {
    const out: DueReason[] = [];
    const s = this.settings;
    const pct = this.hpPct(v);
    const pool = v.kai ? "kai" : "mana";
    const line = s.fightHealBelow ?? 0;
    const heal = (ma: number, fight: boolean) => !s.healSpells || v.ma === null ? undefined
      : healListSet(s) ? this.listHeal(v, listEntries(s, fight), ma)
        : fight ? (line > 0 && pct < line ? this.autoFightHeal({ ...v, ma }, line) : undefined)
          : pct < (s.restHealBelow ?? s.restUntil) ? v.spells.find((k) => instantHeal(k) && this.heals.allowed(k) && k.mana <= ma) : undefined;
    const items = s.healItems ?? [];
    const itemDue = items.length > 0 && pct < (s.healItemBelow ?? 0) && !this.mustRun(v);
    if (o.walksAway) {
      if (heal(v.ma ?? 0, true) || itemDue) out.push({ text: "walking away: no heals" });
    } else if (this.inFight(v)) {
      const can = heal(v.ma ?? 0, true);
      if (heal(Infinity, true)) {
        if (o.afraid) out.push({ text: "afraid: can't cast" });
        else if (!can) out.push({ text: `no ${pool} to heal` });
      }
      if (itemDue && (!can || o.afraid) && v.inventory && (v.inventorySeen ?? 0) > 0) {
        const held = new Set(v.inventory.map((c) => c.name.toLowerCase()));
        if (!items.some((n) => held.has(n.trim().toLowerCase()))) out.push({ text: `out of ${items[0]!.trim()}` });
      }
    } else if (this.resting && this.hpShort(v) && this.tries.cast < MAX_CASTS && !heal((v.ma ?? 0) - this.reserve(v), false) && heal(v.ma ?? 0, false)) {
      out.push({ text: `${pool} kept for fights` });
    }
    const ill = v.ill ?? 0, sick = v.tooSick ?? 0;
    if (ill !== this.poisonSeen.ill || sick !== this.poisonSeen.sick) this.poisonSeen = { ill, sick, at: now };
    // Nothing says a poison is over, so the reason goes when its next sign is overdue.
    const poisoned = this.poisonSign(v) && now - this.poisonSeen.at < POISON_SIGN_MS;
    const cures = s.healSpells || (s.cureItems ?? []).length > 0;
    if (poisoned && cures && !o.afraid && !o.walksAway && !(this.inFight(v) && !(s.fightCure ?? DEFAULT_PROFILE.fightCure))
      && !(s.healSpells && v.ma !== null && this.cureSpell(v, "poison")) && this.cureItemDue(v, this.inFight(v))?.kind !== "poison") {
      out.push({ text: s.healSpells && v.ma !== null && this.cureSpell({ ...v, ma: Infinity }, "poison") ? `poisoned: no ${pool} to cure` : "poisoned: no cure" });
    }
    if (this.tries.idle > MAX_TRIES && !v.resting && !v.meditating) out.push({ text: "can't rest here" });
    return out;
  }

  /** Under Rest Below, read only (`recovery` starts a rest). */
  restDue(v: CombatView): boolean {
    return this.settings.restBelow > 0 && this.hpPct(v) < this.settings.restBelow;
  }

  /** The runner sent a `fightHeal` cast (`heal`) or another fight cast: until the fight ends, the next step is to attack again. */
  fightHealSent(heal?: { spell: KnownSpell; v: CombatView }): void {
    if (heal) this.heals.goes(heal.spell, heal.v);
    // A spell's fight is on, or its first line is typed and not yet answered; a cast before the opener follows no old fight.
    const casting = this.casting !== null && this.seen !== null && (this.inFight(this.seen.v) || this.lastSwing !== null);
    this.fightHealed = true;
    this.followDue = this.swing !== null || casting;
    this.broke = this.broke || this.followDue;
    if (this.casting) this.lastSwing = null;
    // The cast broke the game's area record: the next attack types the room spell again (not a hold).
    if (this.room) this.room.broken = true;
    this.roomHolding = false;
  }

  /** The mana to keep back for the next fight's heals (`healKeepMana`, automation-healing-redesign). */
  private reserve(v: CombatView): number {
    return healKeepMana(this.settings, v);
  }

  /** A known spell the engine marks with `kind`, by short name, that the mana covers with the heal keep kept. */
  private castable(v: CombatView, short: string, kind: "monster" | "room"): KnownSpell | undefined {
    if (v.ma === null) return undefined;
    const want = short.trim().toLowerCase();
    if (this.refused.has(want)) return undefined;
    const s = v.spells.find((k) => k.short.toLowerCase() === want && k.attack === kind);
    return s && this.affords(v, s) ? s : undefined;
  }

  /** The mana covers one more cast of `s` with the heal keep kept and, with `attackManaFloor`, that % of the most left. */
  private affords(v: CombatView, s: KnownSpell): boolean {
    if (v.ma === null) return false;
    const left = v.ma - s.mana;
    if (left < this.reserve(v)) return false;
    const floor = this.settings.attackManaFloor ?? 0;
    return !(floor > 0 && v.maxMa) || (left * 100) / v.maxMa >= floor;
  }

  private roomSpell(v: FightView): KnownSpell | undefined {
    const name = this.settings.roomSpell;
    if (!name || v.strangers.length > 0) return undefined;
    // Ended this fight (cap, keep, mana, "no effect"): not typed again until a new fight.
    if (this.room?.ended && this.room.short === name.trim().toLowerCase()) return undefined;
    const least = Math.max(1, this.settings.roomMin ?? 0, this.settings.roomKeep ?? 0);
    if (v.foes.length < least || v.foes.length < v.monsters.length) return undefined;
    return this.castable(v, name, "room");
  }

  /** Mana as a percent; null when the character has none or the most isn't known. */
  maPct(v: CombatView): number | null {
    return v.ma !== null && v.maxMa ? (v.ma * 100) / v.maxMa : null;
  }

  /** HP short of the rest-until mark (when HP rests at all). */
  private hpShort(v: CombatView): boolean {
    return ((this.settings.restBelow > 0 || this.restForced) && this.hpPct(v) < this.settings.restUntil) || v.hp < Math.min(this.restTo, v.maxHp);
  }

  /** Mana short of its until mark (when mana recovers at all). */
  private manaShort(v: CombatView): boolean {
    const pct = this.maPct(v);
    const on = (this.settings.manaBelow ?? 0) > 0 || this.manaRunRest;
    return on && pct !== null && pct < (this.settings.manaUntil ?? 0);
  }

  /**
   * Whether HP or mana calls for recovery: either below its mark starts it, and it goes on until both are at their until
   * marks. `done`: it was recovering and has got there (the runner may re-plan). `needed`: below a mark, or still short.
   * `no`: carry on (the rest count starts over).
   */
  recovery(v: CombatView): "no" | "done" | "needed" {
    this.heals.settle(v);
    const pct = this.hpPct(v);
    const ma = this.maPct(v);
    const hpLow = this.settings.restBelow > 0 && pct < this.settings.restBelow;
    const maLow = (this.settings.manaBelow ?? 0) > 0 && ma !== null && ma < (this.settings.manaBelow ?? 0);
    // Under the mana run mark (automation-run-low-mana) the rest goes on to Recover Until, even with Recover Below off;
    // with it off, only a mana run tops mana up (an HP rest doesn't).
    if (this.manaRunDue(v)) this.manaRunRest = true;
    // A poison to cure calls for recovery whatever HP is at (automation-self-cure-poison): `recover` casts the cure first.
    if (this.cureDue(v) || this.cureItemDue(v, false)) return "needed";
    if (this.resting || hpLow || maLow || this.manaRunRest) {
      if (this.hpShort(v) || this.manaShort(v)) return "needed";
      this.resting = false;
      this.manaRunRest = false;
      this.restForced = false;
      this.restTo = 0;
      this.tries.rest = 0;
      this.tries.cast = 0;
      if (this.meditate === "sent") this.meditate = "untried";
      return "done";
    }
    this.tries.rest = 0;
    return "no";
  }

  /** What a runner shows for a recovery step ("healing (minh)", "meditating: mana 40%", "resting 64%, mana 40%"). */
  noteFor(r: RecoverStep, v: CombatView): string {
    const what = (r.kind === "heal" || r.kind === "wait") && r.cure ? CURE_WORDS[r.cureOf ?? "poison"] : "healing";
    if (r.kind === "heal") return `${what} (${r.spell.short})`;
    if (r.kind === "wait") return `${what} (${r.spell.short}) next round`;
    if (r.kind === "stop") return r.why;
    if (r.kind === "sick") return `too sick to rest: waiting, HP ${Math.floor(this.hpPct(v))}%`;
    const ma = this.maPct(v);
    const mana = ma !== null && this.manaShort(v) ? `mana ${Math.floor(ma)}%` : null;
    if (r.kind === "meditate" || (r.kind === "resting" && v.meditating)) return `meditating${mana ? `: ${mana}` : ""}`;
    const rest = `resting ${Math.floor(this.hpPct(v))}%${mana ? `, ${mana}` : ""}`;
    return r.kind === "rest" && r.why ? `${rest} (${r.why})` : rest;
  }

  /** The line a send step types: `rest` or `meditate` (MEDITATE's least is MED; the full word is sent). Null = nothing. */
  static lineFor(r: RecoverStep): string | null {
    return r.kind === "heal" ? r.command : r.kind === "rest" ? "rest" : r.kind === "meditate" ? "meditate" : null;
  }

  /**
   * A rest refused as too sick (poisoned) is not one that didn't take: the runner waits SICK_RETRY_MS, then rests again.
   * `fresh`: a refusal since the last call (the caller's rest count starts over); `waiting`: inside the wait; null: rest now.
   * A rest that took ends the wait.
   */
  sickWait(v: Pick<CombatView, "resting" | "tooSick">, now: number): "fresh" | "waiting" | null {
    const seen = v.tooSick ?? 0;
    if (v.resting) this.sick.at = null;
    if (this.sick.seen < 0) this.sick.seen = seen;
    else if (seen > this.sick.seen) {
      this.sick = { seen, at: now };
      return "fresh";
    }
    return this.sick.at !== null && now - this.sick.at < SICK_RETRY_MS ? "waiting" : null;
  }

  /** The game refused a rest as too sick (`sickWait`) and no rest has taken since: the poison is still on. */
  tooSick(): boolean {
    return this.sick.at !== null;
  }

  /**
   * Rest to the rest-until mark now, whatever HP is at, even with HP resting off (a door back-off rests before it goes
   * back: `SYS-platform-beta/travel-door-backoff-pingpong`). Ends when `recovery` reports `done`.
   */
  restNow(): void {
    this.resting = true;
    this.restForced = true;
  }

  /** A fight passed over for HP (`heavyStart`): rest until HP is over `mark`. No rest when full HP is not over it either. */
  restOver(v: CombatView, mark: number): void {
    if (v.hp > mark || v.maxHp <= mark) return;
    this.restNow();
    this.restTo = Math.max(this.restTo, mark + 1);
  }

  /**
   * Recover up to the player's own Rest Until and Recover Until marks before a key fight, even from above Rest Below
   * (`SYS-platform-beta/travel-key-fight-rest-to-until`, owner s653). Each pool only when its own setting is on: HP when
   * Rest Below > 0, mana when Recover Below > 0; nothing is forced, so with both off `recovery` reports `done` at once.
   */
  recoverBeforeFight(): void {
    this.resting = true;
  }

  /** Recovery was needed but the runner is moving on instead (it couldn't back off): the rest count starts over. */
  notNow(): void {
    this.tries.rest = 0;
  }

  /**
   * The next recovery step once `recovery` says `needed` and the runner is where it wants to recover. HP short: a healing
   * spell while the mana lasts. Mana short, HP not, the character can meditate and the profile does: meditate (it restores mana
   * only, T4). Else rest: it restores both and costs nothing (owner s526, SYS-platform-beta/party-wait-rests).
   */
  recover(v: CombatView, now = 0): RecoverStep {
    // A poison is cured before anything else (automation-self-cure-poison): it stops rest and drains HP each slow tick.
    const due = this.cureDueOf(v);
    const cure = this.selfCure(v, false);
    const of = (kind: CureKind | undefined) => (kind === "held" || kind === "blind" ? { cureOf: kind } : {});
    if (cure === "hold") return { kind: "wait", spell: due!.spell, cure: true, ...of(due?.kind) };
    if (cure) return { kind: "heal", spell: cure.spell, command: cure.command, cure: true, ...of(due?.kind) };
    const itemDue = this.cureItemDue(v, false);
    const item = this.cureItem(v, false, now);
    if (item) return { kind: "heal", spell: itemSpell(item.item), command: item.command, cure: true, ...of(itemDue?.kind) };
    this.resting = true;
    // A rest that took starts the count over: only rests that never take stop the run (a heal cast breaks each rest).
    if (v.resting) this.tries.rest = 0;
    if (this.sickWait(v, now) === "fresh") this.tries.rest = 0;
    const heal = this.restHeal(v);
    if (heal) return this.castHeal(heal, v);
    let why: string | undefined;
    if (this.manaShort(v) && !this.hpShort(v) && v.canMeditate !== false && this.settings.recoverWith !== "rest" && this.meditate !== "silent") {
      if (v.meditating) {
        this.meditate = "works";
        return { kind: "resting" };
      }
      // Sent, finished, and no "(Meditating)": without ability 187 MEDITATE prints nothing (T4).
      if (this.meditate !== "sent") {
        this.meditate = "sent";
        return { kind: "meditate" };
      }
      this.meditate = "silent";
      why = "meditate didn't take: resting instead";
    }
    if (v.resting) return { kind: "resting" };
    if (this.sickWait(v, now)) return { kind: "sick" };
    if (++this.tries.rest > MAX_TRIES) return { kind: "stop", why: "Stopped: rest didn't take." };
    return why ? { kind: "rest", why } : { kind: "rest" };
  }

  /** The heal spell a recovery casts now, a few in a row at most. */
  private restHeal(v: CombatView): KnownSpell | undefined {
    // Between fights a spell-heal only under the player's spell-heal mark (automation-rest-heal-mana-control, owner s679);
    // absent = Rest Until (today). Over it the rest goes on to Rest Until and the mana comes back for the next fight.
    // automation-heal-list-one-limit (owner s735): with a heal list the list's own marks decide (`healSpell`), not the mark.
    const healBelow = healListSet(this.settings) ? 100 : this.settings.restHealBelow ?? this.settings.restUntil;
    return this.tries.cast < MAX_CASTS && this.hpShort(v) && this.hpPct(v) < healBelow ? this.healSpell(v) : undefined;
  }

  private castHeal(heal: KnownSpell, v: CombatView): RecoverStep {
    if (v.castReady === false) return { kind: "wait", spell: heal };
    this.tries.cast++;
    this.heals.goes(heal, v);
    const command = this.typed.typing(`${castVerb(v)} ${heal.short}`, () => { this.tries.cast = Math.max(0, this.tries.cast - 1); });
    return { kind: "heal", spell: heal, command };
  }

  /** Under Rest Below with a heal spell to cast where no rest takes (beside a monster that follows). */
  standingHealDue(v: CombatView): boolean {
    if (this.restDue(v)) return this.restHeal(v) !== undefined;
    this.tries.cast = 0; // the heals took: no recovery runs beside it to start the count over
    return false;
  }

  /** That heal, or null. */
  standingHeal(v: CombatView): RecoverStep | null {
    const heal = this.restDue(v) ? this.restHeal(v) : undefined;
    return heal ? this.castHeal(heal, v) : null;
  }

  /**
   * A top-up while the party is held (SYS-platform-beta/party-wait-rests): rest, or meditate for mana when HP is full and the
   * profile meditates. No heal spells (resting is free). Null = nothing to do: HP and mana full, or a rest that never takes
   * (the game refuses it), so the hold just goes on. `resting` = already at it.
   */
  idleRest(v: CombatView): RecoverStep | null {
    const ma = this.maPct(v);
    const hpFull = this.hpPct(v) >= 100;
    const maFull = ma === null || ma >= 100;
    if (hpFull && maFull) {
      this.idleDone();
      return null;
    }
    if (hpFull && v.canMeditate !== false && this.settings.recoverWith !== "rest" && this.meditate !== "silent") {
      if (v.meditating) {
        this.meditate = "works";
        this.tries.idle = 0;
        return { kind: "resting" };
      }
      if (this.meditate !== "sent") {
        this.meditate = "sent";
        return { kind: "meditate" };
      }
      this.meditate = "silent";
    }
    if (v.resting || v.meditating) {
      this.tries.idle = 0;
      return { kind: "resting" };
    }
    if (++this.tries.idle > MAX_TRIES) return null;
    return { kind: "rest" };
  }

  /** The hold ended (or there is nothing left to top up): the idle rest count and a meditate attempt start over. */
  idleDone(): void {
    this.tries.idle = 0;
    if (this.meditate === "sent") this.meditate = "untried";
  }

  /** The first of `list` the HP % is under, whose spell is a known heal that `ma` (the mana it may spend) pays for. */
  private listHeal(v: CombatView, list: readonly { spell: string; below: number }[], ma: number): KnownSpell | undefined {
    const ok = v.spells.filter((s) => instantHeal(s) && this.heals.allowed(s) && s.mana <= ma);
    const pct = this.hpPct(v);
    for (const e of list) {
      if (pct >= e.below) continue;
      const s = ok.find((k) => k.short.toLowerCase() === e.spell.trim().toLowerCase());
      if (s) return s;
    }
    return undefined;
  }

  /**
   * The heal to cast between fights, when the profile heals with spells: only with the mana over the heal keep
   * (automation-healing-redesign), so the next fight can heal. The player's list by HP band (client-heal-selection), or
   * automatically the most useful HP per mana: a heal's average, capped at the gap to `restUntil`, over its cost (ties: the
   * bigger, then the cheaper). With no amounts (an older engine) the first one the mana covers, as before.
   */
  private healSpell(v: CombatView): KnownSpell | undefined {
    if (!this.settings.healSpells || v.ma === null) return undefined;
    const ma = v.ma - this.reserve(v);
    const ok = v.spells.filter((s) => instantHeal(s) && this.heals.allowed(s) && s.mana <= ma);
    // Between fights, the rows ticked Resting (U47 healing layout A).
    if (healListSet(this.settings)) return this.listHeal(v, listEntries(this.settings, false), ma);
    const sized = ok.filter((s): s is KnownSpell & { heal: { min: number; max: number } } => s.heal !== null);
    if (sized.length === 0) return ok[0];
    const avg = (s: (typeof sized)[number]) => (s.heal.min + s.heal.max) / 2;
    const gap = Math.max(0, (v.maxHp * this.settings.restUntil) / 100 - v.hp);
    const worth = (s: (typeof sized)[number]) => Math.min(avg(s), gap) / Math.max(1, s.mana);
    return [...sized].sort((a, b) => worth(b) - worth(a) || avg(b) - avg(a) || a.mana - b.mana)[0];
  }
}

/**
 * automation-item-use: a recovery step's stand-in spell for a cure item (`RecoverStep` heal with `cure`), so the runners'
 * recovery handling and notes ("curing poison (jade amulet)") need nothing new. No mana, never a cast.
 */
/** The runs' words for a self-cure (plain words, client-style-guide): "self-freeing (free)", "curing blindness (site)". */
export const CURE_WORDS: Readonly<Record<CureKind, string>> = { poison: "curing poison", held: "freeing yourself", blind: "curing blindness" };

/** Every fizzle line seen (`castFails`): a cure that fizzled asks again. */
function fizzles(v: CombatView): number {
  return Object.values(v.castFails ?? {}).reduce((n, c) => n + c, 0);
}

function itemSpell(name: string): KnownSpell {
  return { short: name, name, mana: 0, heals: false, attack: null, heal: null, cures: true };
}

/**
 * SYS-platform-beta/automation-heal-spell-skip-lasting: a heal cast for its HP now. A lasting heal (regeneration: ability 18 with a
 * duration, `lasting`) gives its amount a little at a time, so it is never picked as a heal here; it is the buffs row's, as in
 * partySupport.ts.
 */
export const instantHeal = (k: Pick<KnownSpell, "heals" | "lasting">): boolean => k.heals && !k.lasting;
