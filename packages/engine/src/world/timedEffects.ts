/**
 * Timed-effect subsystem + producer (P5.3) — the platform primitive that makes
 * `activeSpells` a real, first-class buff container instead of a write-dead slot
 * array. It has two halves:
 *
 *   - PRODUCER `applyTimedSpell` — writes a fixed-duration deterministic buff into
 *     a free `activeSpells` slot and recomputes secondary stats so the magnitude
 *     takes effect immediately (the existing `gatherAbilitySources` consumer sums
 *     an active spell's abilities into the player's stats). It refuses any spell
 *     carrying a combat/strict ability id — those resolve byte-exact through the
 *     combat path, not here (see effectDispatch.ts).
 *   - EXPIRY `createTimedEffectSubsystem` — each MEDIUM tick decrements every
 *     active spell's `duration`; a slot that reaches zero is cleared and
 *     terminated (`terminatePlayerSpell`: wear-off line, the 19/44-49/88/160
 *     reversals, the 151 recast draw, stats recomputed).
 *
 * F-097 (caster milestone, adopted 2026-09-17): the cast path (`commands/cast.ts`)
 * now feeds this subsystem, so it IS registered in the production loop. Two facts
 * pinned from the DLL (`_MEDIUM_UPDATE_CHARACTER` :20520, re-analyst 2026-09-17):
 *   - Vanilla decrements buff durations on the **MEDIUM ~3s tick**, one per tick,
 *     so the stored/scaled duration is counted in MEDIUM ticks, NOT seconds —
 *     hence `cadence: 3` (was 1; the old value expired buffs ~3x too fast). A
 *     magic-armour (id 52) cast by a L10 mage scales to 90 ticks ≈ 270s, which
 *     matched the live capture (no wear-off within a 141s single-cast window).
 *   - Expiry is NOT silent: `_PERFORM_SPELL_TERMINATION_PLAYER` (:46304) prints
 *     the spell's ability-115 message (line1). For magic armour that is message
 *     8533 line1 line 1 (data-sourced, F-097).
 *
 * The apply/expire round-trip is proven by `timedEffects.test.ts` (apply → stat
 * delta → expire → revert) and the cast round-trip by `caster.oracle.test.ts`.
 * Deterministic (no RNG). Relaxed tier → Behavior-Verified.
 */
import type { Subsystem } from "../loop.js";
import type { Player, ActiveSpell, SpellGift } from "../types/player.js";
import type { PrimaryStats } from "../types/common.js";
import type { GameData, SpellTemplate } from "../types/templates.js";
import type { Rng } from "../util/rng.js";
import { defaultRng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import type { Session } from "../net/session.js";
import type { WorldState } from "./state.js";
import { calculateSecondaryStats } from "../player/stats.js";
import { isStatEffect } from "../combat/effectDispatch.js";
import { slotGifts, writtenSlot } from "./spellGave.js";
import { performRoutineSpellPlayer, type RoutineSpellHost } from "./playerRoutineSpell.js";
import { s16Biased } from "../util/int16.js";

/** Recompute a player's secondary stats from race/class/gear/active-spell sources. */
export function recalc(gameData: GameData, player: Player): void {
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  if (!race || !cls) return;
  calculateSecondaryStats(player, race, cls, gameData);
  // Ability 96 (weakness/frail/song of force...) moves the live `_GET_MAX_WEIGHT` capacity, but the stored percent (+0x6f5)
  // waits for the next `get_encumbrance_percent` caller (move, attack, get/drop, inventory: SYS-currency-encumbrance-floor/
  // encumpct-cached-readers); `calculate_secondary_stats` never writes it.
}

/**
 * PRODUCER: apply a fixed-duration deterministic buff to a player. Returns false
 * (and writes nothing) when the spell is unknown, carries a combat/strict ability
 * (which must resolve byte-exact through the combat path, not as a stat buff), or
 * there is no free `activeSpells` slot. Re-applying an active spell refreshes its slot
 * (F-133). On success the buff is active immediately.
 */
export function applyTimedSpell(gameData: GameData, player: Player, spell: ActiveSpell): boolean {
  const template = gameData.spells.get(spell.spellId);
  if (!template) return false;
  // Only deterministic stat buffs go through this path.
  if (!template.abilities.every((a) => isStatEffect(a.id))) return false;
  // Dormant (F-133): `_ADD_CAST_SPELL_TO_USER` itself stores ANY duration (its callers only
  // gate the raw spell row's duration != 0); a final duration <= 0 needs ability 166 <= -100
  // or a negative row, and neither exists in the data. The engine keeps refusing it.
  if (spell.duration <= 0) return false;

  // Slot choice (`_ADD_CAST_SPELL_TO_USER`, F-133 driver table): the SAME
  // spell already active is REFRESHED in place — value + duration overwritten, even with a
  // shorter duration (both callers pass refresh=1; the match scan runs before the free-slot
  // scan) — else the first empty slot; all 10 taken = refused.
  const same = player.activeSpells.findIndex((s) => s != null && s.spellId === spell.spellId);
  const slot = same !== -1 ? same : player.activeSpells.findIndex((s) => s == null);
  if (slot === -1) return false;

  // Abilities 44-49 are direct writes, not ability-table terms: the `_CAST_NO_TARGET` handlers (
  // the five after it, dispatch table) add the power to the live stat once the ADD succeeds, and the
  // termination subtracts it once. The desk reading has a refresh adding AGAIN (unbounded stat growth by
  // recasting); until a driven diff of the player cast path confirms that, a refresh swaps the old slot's
  // contribution for the new one so the live stats always equal natural + one application
  // (SYS-spells/selfbuff-consumers).
  const prev = player.activeSpells[slot];
  if (prev) addGiftStats(player, slotGifts(prev, template), -1);
  player.activeSpells[slot] = writtenSlot(null, template, spell);
  addGiftStats(player, slotGifts(spell, template), 1);
  recalc(gameData, player); // buff magnitude takes effect now
  return true;
}

/**
 * Abilities 44-49 write the live stats player+0xa2..+0xac (INT, WIL, STR, HEA, AGI, CHR) directly: the cast
 * handlers add `power`, `_PERFORM_SPELL_TERMINATION_PLAYER` subtracts it. `power` is the ability's own value,
 * or the slot's stored magnitude when that is 0.
 */
export const STAT_BY_ABILITY: ReadonlyMap<number, keyof PrimaryStats> = new Map([
  [44, "int"], [45, "wil"], [46, "str"], [47, "hea"], [48, "agi"], [49, "chr"],
]);

/** One 44-49 write: the live stat += delta (a s16 word, as in the DLL). No-op for any other id. */
export function addStatAbility(player: Pick<Player, "stats">, abilityId: number, delta: number): void {
  const stat = STAT_BY_ABILITY.get(abilityId);
  if (stat) player.stats[stat] = s16Biased(player.stats[stat] + delta);
}

/** Add (`sign` 1) or remove (`sign` -1) every 44-49 write among a slot's resolved gifts (`slotGifts`). */
export function addGiftStats(player: Pick<Player, "stats">, gifts: readonly SpellGift[], sign: 1 | -1): void {
  for (const [id, value] of gifts) addStatAbility(player, id, sign * value);
}


/**
 * PRODUCER, monster origin: `_MONSTER_ADD_CAST_SPELL_TO_USER` (refresh = 1) — F-156.
 * A separate path from `applyTimedSpell` on purpose: that one refuses strict (combat-RNG) ability ids such
 * as 71 because the PLAYER cast path owns them, while a monster's on-hit spell (carrion crawler's 327
 * paralysis = ability 71) lands here with the DLL's own slot rules:
 *   - the SAME spell id already active: with `extend` (the caller's renew flag), refreshed only when its stored power is
 *     LOWER than the new one (power and duration overwritten); otherwise, or without `extend`, nothing changes ("active", the
 *     caller prints nothing). `monster_cast`'s stat handlers 44-49 and 88 pass 0, every other caller 1
 *   - else the LAST empty slot (the scan keeps going after the first free one — unlike the player cast's
 *     first-free rule); none free = "full".
 * Duration counts MEDIUM ticks, expired by `createTimedEffectSubsystem` below. Stats are recomputed
 * (`_CALCULATE_SECONDARY_STATS`) on "applied".
 */
export function applyMonsterCastSpell(
  gameData: GameData,
  player: Player,
  spell: ActiveSpell,
  extend = true,
): "applied" | "active" | "full" {
  const template = gameData.spells.get(spell.spellId) ?? { abilities: [] };
  let lastFree = -1;
  for (let i = 0; i < player.activeSpells.length; i++) {
    const slot = player.activeSpells[i];
    if (slot != null && slot.spellId === spell.spellId) {
      if (!extend || slot.power >= spell.power) return "active";
      player.activeSpells[i] = writtenSlot(slot, template, spell);
      recalc(gameData, player);
      player.dirty = true;
      return "applied";
    }
    if (slot == null) lastFree = i;
  }
  if (lastFree === -1) return "full";
  player.activeSpells[lastFree] = writtenSlot(null, template, spell);
  recalc(gameData, player);
  player.dirty = true;
  return "applied";
}

const YELLOW = "\x1b[0;33m"; // DS:0x492 — the wear-off colour (live: f097-list-and-expiry.json)
const RESET = "\x1b[0m";

export interface SpellTermination {
  /** The ability-115 message's line1 with the spell name, in the wear-off colour; absent = silent. */
  wearOff?: string;
  /**
   * A 151 recast that passed its GENRDN(0,100) < chance (164) roll: the DLL then runs
   * `_CAST_NO_TARGET(spell, usrnum, 2)` on the player; the caller casts it (`recastOnPlayer`, castNoTarget.ts).
   */
  recastSpellId?: number;
}

/**
 * `_PERFORM_SPELL_TERMINATION_PLAYER` — a spell leaves one of the player's slots (the caller has
 * already cleared it). Sourced from the capstone disassembly (Ghidra cannot recover its jump table) and
 * DIFFED against the driven table `scripts/dll-driver/configs/spell_termination.json` over every spell
 * (spellTermination.truthTable.test.ts):
 *   1. wear-off text: ability 0x73's message line1, `%s` = the spell name, behind DS:0x492 (yellow), then the
 *      prompt — only when that message exists and its line1 is not empty;
 *   2. the 42-entry dispatch table over the 10 ability ids, si = the ability value or, when it is 0
 *      the stored power: 19 poison -= si (floored at 0); 44-49 stat -= si; 88 maxHp and HP -= si;
 *      151 recast id = si; 164 recast chance = si (default 100); 160 `_PURGE_SPELL_FROM_SPELLBOOK(si)`;
 *      every other id (and every id outside the table) does nothing;
 *      The values of 19, 44-49, 88 and 160 are the ones the slot was written with (`slot.gave`, world/spellGave.ts), which
 *      differ from the record's only when a publish edited the spell meanwhile; 151/164 are read from the record;
 *   3. `recast` (the caller's flag) and a recast id: GENRDN(0,100) @, recast when < chance
 *   4. `_CALCULATE_SECONDARY_STATS`.
 * Callers: the MEDIUM-tick expiry (flag 1), the monster dispel handler 73 (flag 1).
 */
export function terminatePlayerSpell(
  gameData: GameData,
  player: Player,
  slot: Pick<ActiveSpell, "spellId" | "power" | "gave">,
  opts: { recast: boolean; rng?: Rng },
): SpellTermination {
  const { spellId, power } = slot;
  const spell = gameData.spells.get(spellId);
  if (!spell) {
    // No record (a re-import removed it, no replacement named): no text and no recast, but what the slot gave still comes off.
    if (slot.gave) takeOffGifts(gameData, player, slotGifts(slot, undefined));
    return {};
  }
  const out: SpellTermination = {};
  const line = wearOffText(gameData, spellId);
  if (line) out.wearOff = `${YELLOW}${line}${RESET}`;

  let recastId = 0;
  let chance = 100;
  for (const a of spell.abilities) {
    const si = a.value !== 0 ? a.value : power;
    if (a.id === 151) recastId = si;
    else if (a.id === 164) chance = si;
  }
  if (opts.recast && recastId !== 0) {
    const roll = genrnd(opts.rng ?? defaultRng, 0, 100);
    if (roll < chance && gameData.spells.has(recastId)) out.recastSpellId = recastId;
  }
  takeOffGifts(gameData, player, slotGifts(slot, spell));
  return out;
}

/** The end's writes: every resolved gift comes off, then `_CALCULATE_SECONDARY_STATS`. */
function takeOffGifts(gameData: GameData, player: Player, gifts: readonly SpellGift[]): void {
  for (const [id, si] of gifts) {
    switch (id) {
      case 19:
        player.poison = Math.max(0, s16Biased((player.poison ?? 0) - si));
        break;
      case 88:
        player.maxHp = s16Biased(player.maxHp - si);
        player.hp = s16Biased(player.hp - si);
        break;
      case 160:
        for (let k = 0; k < player.spellbook.length; k++) if (player.spellbook[k] === si) player.spellbook[k] = null;
        break;
    }
  }
  addGiftStats(player, gifts, -1);
  recalc(gameData, player);
  player.dirty = true;
}

export interface TimedEffectDeps {
  world: WorldState;
  gameData: GameData;
  /** Optional: prompt a session when one of its buffs expires. */
  getSession?: (playerId: number) => Session | undefined;
  /** The termination's recast draw (GENRDN(0,100) @); default `defaultRng`. */
  rng?: Rng;
  /** A passed 151 recast: `_CAST_NO_TARGET(spell, usrnum, 2)` on the player (the server's `recastOnPlayer`). */
  recast?: (player: Player, spellId: number) => void;
  /**
   * The player's half of `perform_routine_spell_player_upk` (SYS-spells/player-routine-spell-effects): the host that carries its prompt,
   * knock-out line, random-exit pick and move, and `checkKillUser` (the DLL's `check_kill_user` after every occupied slot). Absent, or a
   * player it returns nothing for (no session), = no routine effect (the durations still count down).
   */
  routineHost?: (player: Player) => (RoutineSpellHost & { checkKillUser(): boolean }) | undefined;
}

/** Ability 115 (0x73) carries a spell's message-table id; its line1 is the
 * wear-off text printed on expiry (`_PERFORM_SPELL_TERMINATION_PLAYER` :46304).
 * Returns the wear-off line, or undefined for spells with no ability-115 row or
 * an empty message (silent expiry — the DLL only prints when line1 is non-empty). */
const WEAR_OFF_ABILITY = 115;
function wearOffLine(gameData: Pick<GameData, "spells" | "messages">, spellId: number): string | undefined {
  const template = gameData.spells.get(spellId);
  if (!template) return undefined;
  const ab = template.abilities.find((a) => a.id === WEAR_OFF_ABILITY);
  if (!ab || ab.value <= 0) return undefined;
  const msg = gameData.messages.get(ab.value);
  const line = msg?.line1;
  return line && line.length > 0 ? line : undefined;
}

/**
 * The wear-off line as the player reads it, the spell name in place of `%s` (no colour); undefined = it wears off silently.
 * The `self` push carries it per spell (SYS-platform-beta/client-buffs).
 */
export function wearOffText(gameData: Pick<GameData, "spells" | "messages">, spellId: number): string | undefined {
  const spell = gameData.spells.get(spellId);
  const line = spell ? wearOffLine(gameData, spellId) : undefined;
  return line && spell ? line.replace(/%s/, spell.name) : undefined;
}

/**
 * EXPIRY subsystem: each MEDIUM tick (cadence 3, matching the DLL's
 * `_MEDIUM_UPDATE_CHARACTER` buff-decrement clock — F-097), decrement every
 * active spell's `duration`; a slot that reaches zero is cleared and then
 * terminated (`terminatePlayerSpell`, flag 1: wear-off line + prompt, the
 * reversals, stats recomputed), slot by slot as the DLL does.
 * A no-op while `activeSpells` holds only nulls.
 */
export function createTimedEffectSubsystem(deps: TimedEffectDeps): Subsystem {
  return {
    name: "timedEffects",
    cadence: 3,
    update: () => {
      for (const player of deps.world.playersInChannelOrder()) runPlayerSpellRounds(deps, player);
    },
  };
}

/**
 * One player's spell rounds, the tail of `medium_update_character`. The live loop runs it inside that
 * player's medium pass (`createMediumTickSubsystem`'s `spellRounds`), so each player's whole pass ends before the next
 * player's begins (SYS-spells/medium-pass-player-interleave); `createTimedEffectSubsystem` runs it alone for the tests.
 */
export function runPlayerSpellRounds(deps: TimedEffectDeps, player: Player): void {
  const host = deps.routineHost?.(player);
  for (let i = 0; i < player.activeSpells.length; i++) {
    const spell = player.activeSpells[i];
    if (spell == null) continue;
    spell.duration -= 1;
    // `_MEDIUM_UPDATE_CHARACTER`: the round's effect runs after the countdown and before the termination test
    const template = deps.gameData.spells.get(spell.spellId);
    if (host && template) performRoutineSpellPlayer(host, player, template.abilities, spell.power);
    if (spell.duration <= 0) {
      player.activeSpells[i] = null;
      player.dirty = true;
      const t = terminatePlayerSpell(deps.gameData, player, spell, { recast: true, rng: deps.rng });
      if (t.wearOff) {
        const session = deps.getSession?.(player.id);
        session?.sendText(t.wearOff);
        session?.sendPrompt();
      }
      // the wear-off line, then the recast (`_CAST_NO_TARGET(spell, usrnum, 2)`), inside the termination
      if (t.recastSpellId) deps.recast?.(player, t.recastSpellId);
    }
    // "the spell killed the player: stop here": `check_kill_user` after every occupied slot
    if (host?.checkKillUser()) break;
  }
}
