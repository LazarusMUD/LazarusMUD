import { TypedLines } from "./typedLines.js";
import { isSilentRead } from "./readPack.js";
import { WeaponSwap, type WeaponView } from "./weapons.js";

/**
 * Sneak and the backstab opener, shared by the travel runner and auto-combat (`SYS-platform-beta/autocombat-follower-stealth`:
 * a party follower on auto-combat never sneaked or backstabbed, as only the travel runner did). The engine keeps SNEAK across a
 * follow hop with the standard checks (`commands/move.ts` performMove, "Sneaking..."), so a follower that sneaks after each
 * arrival walks in sneaking, as one moving itself does.
 */

/** What the stealth side reads from the game state (`stream/game-state.ts`). */
export interface StealthView extends WeaponView {
  /** Sneak as the terminal shows it (`stream/matchers.ts` sneakLine); null before any sign. */
  sneaking: boolean | null;
  /**
   * The last sneak answer was, `_CAN_SNEAK`'s "not now" (attacked this period, or a monster here could attack
   * engine combat/beingAttacked.ts canSneak), never a room that forbids sneaking. A later sneak answer or a move clears it.
   */
  sneakBlocked: boolean;
  /** The character can sneak (the engine's `stealth` capability). */
  canSneak: boolean;
  /** lines seen so far. */
  backstabRefused: number;
  /** The player's own swing lines seen in combat (`GameState.ownSwings`): the backstab opener's round has resolved. */
  ownSwings: number;
  hostile: readonly string[];
}

/** The settings it follows: the travel settings' "Sneak" and the profile's backstab opener and its weapon. */
export interface StealthSettings {
  stealth: boolean;
  backstab: boolean;
  backstabWeapon: string;
}

/**
 * Failed sneaks in a row in one room before giving up there. A sneak that took (the terminal showed it on) starts the count
 * over, so a character kept in one room sneaks again after each fight (SYS-platform-beta/autocombat-sneak-retry-stall).
 */
// cap: safety retry count (3 failed sneaks in a row a room) before the run walks on
export const MAX_SNEAKS = 3;
/**
 * After a refusal, how long before the next sneak: past the fight's "attacked this period" mark (zeroed each medium
 * tick), as a player tries again a moment later. Each try still counts against MAX_SNEAKS
 * (SYS-platform-beta/autocombat-sneak-retry-stall).
 */
// cap: internal past the fight's 5 s attack mark
export const SNEAK_REFUSED_WAIT_MS = 5_000;
/** After `bs`, how long past a round the fight weapon still waits for the backstab's swing line. */
// cap: engineering slack on the hide timing
export const BS_SLACK_MS = 2_000;
/**
 * Commands that don't clear SNEAK in the engine. Every other one we send does, with no message (attack.ts, cast.ts, doors.ts,
 * search.ts, picklock.ts, textExits.ts; WIELD, WEAR and REMOVE in equip.ts): sneak again before the next move. Moves, rest, get,
 * `i` (inventory.ts), `l` (look.ts) and a bare Enter don't; a party line (`/name ...`, telepath) doesn't either.
 */
const KEEPS_SNEAK = /^(sneak|rest|get|g|i|l|)$/; // "": a bare Enter only redisplays the room (engine net/server.ts empty line)

export class Stealth {
  /** `typed`: shared with the runner's `CombatLayer`. */
  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  /** The weapon-refusal count when this started: a new refusal means attack with `a` from now on. */
  private refusedAt: number | null = null;
  /** A command of ours cleared SNEAK since the terminal last showed it on. */
  private void = false;
  private tries = 0;
  /** When this first saw the current refusal (`sneakBlocked`); null when none is showing. */
  private refusedSince: number | null = null;
  /** The `bs` sent, for the fight weapon to wait on its round. */
  private bs: { swings: number; at: number; foe: string } | null = null;

  /** Every decision: the first one takes the refusal count as seen. */
  see(v: Pick<StealthView, "backstabRefused">): void {
    this.refusedAt ??= v.backstabRefused;
  }

  /** Forget weapon refusals so far (a new backstab weapon may take): the next decision takes the count afresh. */
  rebase(): void {
    this.refusedAt = null;
  }

  /** A new room: its sneak tries start fresh. */
  arrived(): void {
    this.tries = 0;
    this.refusedSince = null;
  }

  /** Every line we type; `keeps` = one that keeps SNEAK whatever its verb (a move on the route). */
  sent(text: string, keeps = false): void {
    if (isSilentRead(text)) return;
    const verb = text.split(" ")[0];
    if (verb === "sneak") this.void = false;
    else if (!keeps && !text.startsWith("/") && !KEEPS_SNEAK.test(verb)) this.void = true;
  }

  /** Sneaking as the terminal shows it, and nothing of ours has cleared it since. */
  sneaking(v: Pick<StealthView, "sneaking">): boolean {
    return v.sneaking === true && !this.void;
  }

  /** Backstab is on, the character can sneak, and no weapon refusal since this started. */
  backstabWanted(s: StealthSettings, v: Pick<StealthView, "canSneak" | "backstabRefused">): boolean {
    return s.backstab && s.stealth && v.canSneak && v.backstabRefused === this.refusedAt;
  }

  /** `bs` rather than `a`: backstab wanted, sneaking, and the backstab weapon (if one is set) in hand. */
  backstabs(s: StealthSettings, v: StealthView): boolean {
    return this.backstabWanted(s, v) && this.sneaking(v) && WeaponSwap.holds(s.backstabWeapon, v);
  }

  /**
   * Whether to `sneak` now (counted against this room's tries in a row): Sneak is on, the character can, it isn't sneaking, nothing
   * hostile is here (with one here the move is the escape, and a sneak only costs a turn), and no refusal in the last
   * SNEAK_REFUSED_WAIT_MS.
   */
  sneakNow(s: Pick<StealthSettings, "stealth">, v: StealthView, now: number): boolean {
    if (this.sneaking(v)) this.tries = 0;
    if (!v.sneakBlocked) this.refusedSince = null;
    else {
      this.refusedSince ??= now;
      if (now - this.refusedSince < SNEAK_REFUSED_WAIT_MS) return false;
    }
    if (!s.stealth || !v.canSneak || this.sneaking(v) || v.hostile.length > 0 || this.tries >= MAX_SNEAKS) return false;
    this.tries++;
    const cleared = this.void;
    this.typed.typing("sneak", () => {
      this.tries = Math.max(0, this.tries - 1);
      this.void = cleared;
    });
    this.refusedSince = null; // a refusal to this try starts the wait over
    return true;
  }

  /** The opener sent: `bs` waits for its round before the fight weapon; anything else forgets one. */
  opened(verb: string, foe: string, v: Pick<StealthView, "ownSwings">, now: number): void {
    this.bs = verb === "bs" ? { swings: v.ownSwings, at: now, foe } : null;
  }

  /**
   * In the fight: the backstab's round hasn't swung yet (nor a round and a bit passed, `roundMs`), so nothing is wielded yet.
   * Returns "wait", the foe `bs` was sent at once its round is over (for the martial follow-up), or null.
   */
  afterBs(v: Pick<StealthView, "ownSwings">, now: number, roundMs: number): "wait" | { foe: string } | null {
    const bs = this.bs;
    if (bs && v.ownSwings === bs.swings && now - bs.at < roundMs + BS_SLACK_MS) return "wait";
    this.bs = null;
    return bs ? { foe: bs.foe } : null;
  }

  /** Out of the fight: no `bs` round to wait on. */
  calm(): void {
    this.bs = null;
  }
}
