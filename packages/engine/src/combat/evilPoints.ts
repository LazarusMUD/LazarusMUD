/**
 * F-100 — evil-points producer (single-player path).
 *
 * `player.evilPoints` (DLL `player+0x53c`) is READ by the alignment item-gate
 * (`commands/equip.ts` `getLegalLevel` → `checkUseRestrictions`) but was never
 * WRITTEN, so every player sat at legal level 0 forever and good/evil/neutral
 * gear restrictions could never fire. This wires the single-player-reachable
 * PRODUCER: `_ATTACK_USER_MONSTER` → `_ADD_EVIL_POINTS` Branch A.
 *
 * SCOPE: Branch A only (victim sentinel 0xffff — attacking a good/neutral
 * monster awards +10). The PvP/rob paths (Branch B: multiplier, `_SHOULD_GIVE_EVIL`
 * self-defense timers) are OUT OF SCOPE — tracked as F-118 (needs the 2-session
 * rig). Evil points are MONOTONIC on this path: there is NO per-tick decay (the
 * SLOW-tier `_DECREMENT_EVIL_TIMERS` only expires PvP pairwise-memory nodes,
 * never field_53c). Do NOT add a decay subsystem here. The one non-monotonic
 * writer (an evil-point forgiveness/carryover path) is tracked as F-119.
 *
 * DLL citation
 *   `_ADD_EVIL_POINTS` 1080 (lines 49696–49739, accrual 49713–49719, worn recheck 49807–49811)
 *   `_UPDATE_ALLOWED_WORN_ITEMS` 1008 (lines 4–77)
 * Tier: RELAXED / deterministic → Behavior-Verified (no RNG).
 */
import type { Player } from "../types/player.js";
import type { GameData, ItemTemplate } from "../types/templates.js";
import { getLegalLevel, checkUseRestrictions, recalcStats } from "../commands/equip.js";
import { returnFromEquip, unequipItemAbilities } from "../commands/items.js";
import { isLawful } from "../player/lawful.js";
import type { EvilTimers } from "./evilTimers.js";
import { tournamentOn } from "../data/sysopOptions.js";
import { dllLine } from "../originals/text.js";
import { s16 } from "../util/int16.js";

// DLL clamp ceiling (`field_53c < 30000` gates the commit).
export const EVIL_MAX = 30000;

// Player-facing strings — sourced from dll-strings.json (seg:offset in comments).
// Refusals (`_ADD_EVIL_POINTS` Branch A, PRF 0x1290,<sel>,0x1198):
// every refusal is PRF + its text (driven: script cast display-623-warnings). is
// ANSI_CLRLINE ANSI_YELLOW (-395): the rob-user key's raw bytes carry the `ESC[79D ESC[K` the cast
// rigs strip (SYS-evil-points/refusal-line-clear).
const REFUSAL_PREFIX = "\x1b[79D\x1b[K\x1b[1;33m";
const REFUSAL_WARNINGS = (): string => REFUSAL_PREFIX + dllLine("11a0:130");
const REFUSAL_TOO_EVIL = (): string => REFUSAL_PREFIX + dllLine("11a0:16a");
const REFUSAL_LAWFUL = (): string => REFUSAL_PREFIX + dllLine("11a0:1ab");
// PRF (bold black, `ESC[1;30m`) then; driven: script cast trap-623 (a type 0-2 self cast)
const SUCCESS_DARK_CLOUD = (): string => "\x1b[1;30m" + dllLine("11a0:201");

export interface EvilPointsDeps {
  gameData: GameData;
  send: (text: string) => void;
}

/**
 * `_ADD_EVIL_POINTS` Branch A (victim = 0xffff, points = 10, DLL lines 49706–49812).
 * Returns `null` on success (points accrued, worn items re-checked) or a REFUSAL
 * STRING (the caller must ABORT the attack — no combat engaged, no aggro set).
 *
 * DLL return convention: refusal → 1 (`return 1`), success → 0 (`return 0`).
 */
export function addEvilPoints(
  player: Player,
  points: number,
  deps: EvilPointsDeps,
): string | null {
  // Tournament play: nothing is checked or charged.
  if (tournamentOn()) return null;
  // 1. Snapshot the alignment tier BEFORE accrual (DLL 49705).
  const before = getLegalLevel(player.evilPoints);

  // 2. Refusals, in DLL order (each aborts the action).
  //    (field_0x6ed & 0x10) SET → warnings ON → refuse (DLL 49707/49733).
  if (player.evilWarnings) return REFUSAL_WARNINGS();
  //    evilPoints > 300 (>= 0x12d) → refuse (DLL 49708/49728).
  if (player.evilPoints > 300) return REFUSAL_TOO_EVIL();
  //    Lawful (field_53e == 0xf6 && ENABLAWF, DLL 49709) → refuse. Live 2026-10-04
  //    (fixtures/lawful/lawful-flag.json): warnings ON still wins (first).
  if (isLawful(player)) return REFUSAL_LAWFUL();

  // 3. Success side-effect: the dark-cloud notice (DLL 49711 PRF 0x1290,0x201).
  deps.send(SUCCESS_DARK_CLOUD());

  // 4. Accrual — floor then clamp, byte-transcribed from DLL 49713–49719.
  let pts = points;
  if (player.evilPoints < 0 && player.evilPoints + pts < 10) {
    pts = 10 - player.evilPoints; // floor: never leave a formerly-good char below 10
  }
  if (player.evilPoints < EVIL_MAX && player.evilPoints < player.evilPoints + pts) {
    player.evilPoints += pts; // commit iff genuine increase AND pre-value < 30000
  }
  // DLL 49720: `field_0x6ed |= 0x40` on every success, even when the clamp above skipped the commit.
  // Read and cleared by the nightly cleanup's forgiveness (world/nightlyCleanup.ts).
  player.evilGained = true;

  // 5. Re-check worn items if the alignment tier changed (DLL 49808–49811).
  const after = getLegalLevel(player.evilPoints);
  if (after !== before) recheckWornItems(player, deps);

  return null; // success
}


/** `_ADD_EVIL_POINTS` Branch B's victim multiplier: a product past +-32000 becomes 32000 * points (16-bit). */
function multiply(points: number, k: number): number {
  const p = s16(points * k);
  return 32000 < p || p < -32000 ? s16(32000 * points) : p;
}

/**
 * `_ADD_EVIL_POINTS(actor, victim, points, ticks, mode)` Branch B, a player victim (DLL).
 * SYS-evil-points/pvp-branch-b (F-118). Returns `null` (go on) or the refusal string (the caller aborts).
 *
 * Mode 0 asks `_SHOULD_GIVE_EVIL` first: 0 (self-defence, or already given) = nothing at all. A victim under 30
 * evil runs Branch A's refusals and the dark cloud, then scales the points (a lawful victim x3, or 10 for a 0-point
 * call; under -200 evil x3; -200..-51 x2) before the floor/clamp; a victim at 30 or more takes 0 points silently.
 * Either way the pair's timer is (re)set.
 */
/**
 * The refusal half of `addEvilPointsToPlayer` with no side effects: what Branch B would refuse with, or null when it would go on.
 * Mode 0 with `_SHOULD_GIVE_EVIL` 0 refuses nothing; a victim at 30 evil or more refuses nothing.
 */
export function evilRefusalForPlayer(actor: Player, victim: Player, mode: number, timers: EvilTimers): string | null {
  if (tournamentOn()) return null;
  if (mode === 0 && timers.shouldGive(actor.id, victim.id) === 0) return null;
  if (victim.evilPoints >= 30) return null;
  if (actor.evilWarnings) return REFUSAL_WARNINGS();
  if (actor.evilPoints > 300) return REFUSAL_TOO_EVIL();
  if (isLawful(actor)) return REFUSAL_LAWFUL();
  return null;
}

export function addEvilPointsToPlayer(
  actor: Player,
  victim: Player,
  points: number,
  ticks: number,
  mode: number,
  deps: EvilPointsDeps & { timers: EvilTimers },
): string | null {
  if (tournamentOn()) return null; // tournament play: no timer, no points, no line
  const before = getLegalLevel(actor.evilPoints);
  let refresh = false;
  if (mode === 0) {
    const c = deps.timers.shouldGive(actor.id, victim.id);
    if (c === 0) return null;
    if (c === 1) refresh = true;
  } else {
    if (deps.timers.already(actor.id, victim.id) === 2) mode = 1;
    refresh = true;
  }
  let pts = points;
  if (victim.evilPoints < 30) {
    if (actor.evilWarnings) return REFUSAL_WARNINGS();
    if (actor.evilPoints > 300) return REFUSAL_TOO_EVIL();
    if (isLawful(actor)) return REFUSAL_LAWFUL();
    deps.send(SUCCESS_DARK_CLOUD());
    if (isLawful(victim)) pts = pts !== 0 ? multiply(pts, 3) : 10;
    else if (victim.evilPoints < -200) pts = multiply(pts, 3);
    else if (victim.evilPoints <= -51) pts = multiply(pts, 2);
    if (actor.evilPoints < 0 && s16(actor.evilPoints + pts) < 10) pts = s16(10 - actor.evilPoints);
    if (actor.evilPoints < EVIL_MAX && actor.evilPoints < s16(actor.evilPoints + pts)) actor.evilPoints = s16(actor.evilPoints + pts); // 16-bit (rob-user e-robber-evil=-32768)
    actor.evilGained = true;
  } else {
    pts = 0;
  }
  if (refresh) deps.timers.removeSingle(actor.id, victim.id);
  deps.timers.add(actor.id, victim.id, ticks, pts, mode);
  if (getLegalLevel(actor.evilPoints) !== before) recheckWornItems(actor, deps);
  return null;
}

/**
 * `_UPDATE_ALLOWED_WORN_ITEMS` (DLL 1008, lines 4–77). Re-validates every worn
 * slot and the wielded weapon against the player's (now changed) alignment tier
 * via the SAME `checkUseRestrictions` used by wield/wear. Any item that is no
 * longer legal is force-removed.
 *
 * The DLL unconditionally zeros the worn slot (`*(iVar4+0x621)=0`) — it does not
 * gate on inventory space. We mirror that: place the item in the first empty
 * inventory slot when one exists, otherwise still vacate the slot (the removal
 * always happens). recalcStats/encumbrance is re-run so the lost bonuses drop off.
 */
export function recheckWornItems(player: Player, deps: EvilPointsDeps): void {
  const check = (template: ItemTemplate | undefined): boolean => {
    if (!template) return false;
    return checkUseRestrictions(player, template, deps.gameData) !== null; // true → no longer legal
  };

  let removed = false;
  // Worn equipment slots: `_UNEQUIP_APPLY_ITEM_ABILITIES` first, then the line (update_allowed_worn_items).
  // A slot whose item no longer exists is emptied without a line.
  for (let i = 0; i < player.equipment.length; i++) {
    const eq = player.equipment[i];
    if (!eq) continue;
    const template = deps.gameData.items.get(eq.templateId);
    if (template && !check(template)) continue;
    player.equipment[i] = null;
    returnFromEquip(player, eq);
    removed = true;
    if (!template) continue;
    unequipItemAbilities(player, template);
    // — live-confirmed 2026-10-11 on the `_LOAD_PLAYER` path (fixtures/f160/witch-p2.json).
    deps.send(dllLine("1118:2b0", template.name));
  }

  // Wielded weapon: the line first, then the abilities (the reverse of the worn slots).
  if (player.weapon) {
    const template = deps.gameData.items.get(player.weapon.templateId);
    if (!template || check(template)) {
      returnFromEquip(player, player.weapon);
      player.weapon = null;
      removed = true;
      if (template) {
        // — live-confirmed 2026-10-11, after the worn slots (fixtures/f160/witch-p2.json).
        deps.send(dllLine("1118:2b0", template.name));
        unequipItemAbilities(player, template);
      }
    }
  }

  if (!removed) return; // the DLL only re-applies abilities on a removal (_UNEQUIP_APPLY_ITEM_ABILITIES)
  recalcStats(player, deps.gameData);
  player.dirty = true;
}
