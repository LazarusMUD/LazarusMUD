import { buffWaitText, type BuffWait } from "./buffs.js";
import { CAST_ROUND_MS } from "./combat.js";

/** A reason's words: `text` in full, `short` for the run line where the full words would be cut on a phone. */
export interface ReasonWords {
  text: string;
  short?: string;
}

/** Why an automatic feature isn't acting, as the run line says it (SYS-platform-beta/automation-silent-feature-sweep). */
export interface RunReason extends ReasonWords {
  /** When its cause began: the line shows the newest. */
  at: number;
}

/** A cause that holds now; `key` names it when its words change while it lasts (a countdown). */
export interface DueReason extends ReasonWords {
  key?: string;
}

// cap: budget 10 s: long enough to read, also after the room it happened in is left (main s880o)
export const EVENT_SHOWN_MS = 10_000;

/**
 * The causes that hold, newest first. One is told once it has held for more than a round, so a wait that the next round ends never
 * flickers on the line; it goes with its cause, never on a timer. Something that happened (`tell`) shows at once, for a while.
 */
export class RunReasons {
  private since = new Map<string, number>();
  private events = new Map<string, RunReason>();

  /** Something that happened, not a cause that lasts: a pickup refused. */
  tell(what: ReasonWords, now: number): void {
    this.events.set(what.text, { ...what, at: now });
  }

  update(due: readonly (DueReason | null)[], now: number): RunReason[] {
    const held = new Map<string, number>();
    const out: RunReason[] = [];
    for (const d of due) {
      if (!d) continue;
      const key = d.key ?? d.text;
      if (held.has(key)) continue;
      const at = this.since.get(key) ?? now;
      held.set(key, at);
      // cap: derived one round (CAST_ROUND_MS)
      if (now - at > CAST_ROUND_MS) out.push({ text: d.text, ...(d.short ? { short: d.short } : {}), at });
    }
    this.since = held;
    for (const [text, e] of this.events) {
      if (now - e.at < EVENT_SHOWN_MS) out.push(e);
      else this.events.delete(text);
    }
    return out.sort((a, b) => b.at - a.at);
  }
}

/** The buff waits as reasons: a fizzle's countdown keeps its place while the seconds change. */
export const buffReasons = (waits: readonly BuffWait[]): DueReason[] =>
  waits.map((w) => ({ key: `buff:${w.spell}:${w.why}:${w.why === "fizzled" ? w.who ?? "" : ""}`, text: buffWaitText(w) }));

/** Heal and cure spells the game refused outright (`CombatLayer.refusedHeals`). */
export const refusedReasons = (names: readonly string[]): DueReason[] => names.map((n) => ({ text: `can't cast ${n}` }));
