/**
 * SYS-platform-beta/automation-fear-refusal (owner s816, spec approved by main): ABL_FLEE (ability 60) sets ST2_AFRAID while it
 * lasts (cleared :1200). It is a hard block, not a chance: every attack is refused (`cmd_any_attack`)
 * and every cast too, heals and buffs included (`cmd_cast`, before the spell is looked up), each with the same line
 * (role `afraid`, `GameState.afraid`). Moving and using items are not refused, and monsters still hit (attack_monster_user,
 * has no victim check). Each medium round the fear may also move the player through a random walkable exit
 * (perform_routine_spell_player_upk, engine world/playerRoutineSpell.ts): the runs take that as any room they
 * didn't ask for and plan again from there.
 *
 * So while afraid the runs hold every fight line (attack, backstab, martial verb, cast) and send the rest (moves, item heals and
 * cures, looks) as usual. A held line is not one of the tries that stop a run. Most fears end with the wear-off line (`fearEnd`),
 * which clears the state; dragon fear (532) and spell 1027 end silently, so one fight line goes through every `FEAR_PROBE_MS` as a
 * probe: refused again, the hold goes on; a fight that starts clears it (matchers.ts).
 *
 * Whether a forced move drags the player's party along is not traced (no-finding: main s816, not needed for this row; the runs
 * plan from whatever room they land in either way).
 */
export class FearHold {
  private since: number | null = null;
  private probedAt = -Infinity;

  /** Whether a hold is on (from the last `update`). */
  get holding(): boolean {
    return this.since !== null;
  }

  /** Each step: whether the fear holds fight lines now. The refusal that set it was a try, so the first probe waits a full gap. */
  update(afraid: boolean, now: number): boolean {
    if (!afraid) {
      this.since = null;
      this.probedAt = -Infinity;
      return false;
    }
    if (this.since === null) {
      this.since = now;
      this.probedAt = now;
    }
    return true;
  }

  /** Held, and one fight line may go now as the probe: the step decides with its spells as usual. */
  probeDue(now: number): boolean {
    return this.since !== null && now - this.probedAt >= FEAR_PROBE_MS;
  }

  /**
   * Whether `text` may be typed now: anything but a fight line; a fight line only when no hold is on, or as the probe when one is
   * due (it then counts as sent).
   */
  allows(text: string, now: number): boolean {
    if (this.since === null || !isFightLine(text)) return true;
    if (!this.probeDue(now)) return false;
    this.probedAt = now;
    return true;
  }
}

/** A held step's view: no spells, so no layer picks a cast the fear would refuse (heals and buffs included). */
export function fearView<V extends { spells: readonly unknown[] }>(v: V): V {
  return v.spells.length ? { ...v, spells: [] } : v;
}

/**
 * The lines the fear refuses, as the runs type them: `a` / `bs` / a martial verb (profile.ts `MARTIAL_VERBS`) at a target, or a
 * cast (`c`, kai `invo`: combat.ts `castVerb`).
 */
export function isFightLine(text: string): boolean {
  return /^(a|bs|punch|kick|jumpkick|c|invo)\s+\S/i.test(text.trim());
}

/**
 * How often a held run tries one fight line while still afraid.
 */
// cap: source a hard block, so a try only tells whether a silent fear (532, 1027: no wear-off line) ended; three 5 s combat rounds apart, never a burst
export const FEAR_PROBE_MS = 15_000;

/** The runs' note while a fight line is held (plain words, client-style-guide). */
export const FEAR_NOTE = "Waiting: afraid";
