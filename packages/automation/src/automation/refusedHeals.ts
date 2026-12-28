import type { KnownSpell } from "../model/stream/game-state.js";

/** What the game's answer to a cast is read from (`GameState.castRefused`, `CastRound`). */
interface CastAnswer {
  castRefused?: number;
  castReady?: boolean;
  level?: number;
}

/**
 * SYS-platform-beta/automation-silent-feature-sweep: a heal or cure the game refused outright is never sent again by this
 * runner, as an opener and a buff aren't: it would take every round's cast, before another heal, a heal item and the attack. One per
 * runner, shared by its own heals (`CombatLayer`) and its members' (`PartySupport`): what is refused for one is refused for all.
 * The refusal is a class, level or alignment gate, so a changed level forgets them all: each may be tried once more.
 */
export class RefusedHeals {
  private sent: { short: string; name: string; before: number } | null = null;
  private readonly refused = new Map<string, string>();
  private level: number | undefined;

  /** The spells refused so far, by name. */
  get names(): string[] {
    return [...this.refused.values()];
  }

  /** `spell` is being sent. */
  goes(spell: KnownSpell, v: CastAnswer): void {
    this.sent = { short: spell.short.toLowerCase(), name: spell.name, before: v.castRefused ?? 0 };
  }

  /** The answer to the last one sent: refused, or (its round over with no refusal) it went. */
  settle(v: CastAnswer): void {
    this.answer(v);
    if (v.level === undefined || v.level === this.level) return;
    if (this.level !== undefined) this.refused.clear();
    this.level = v.level;
  }

  private answer(v: CastAnswer): void {
    if (!this.sent) return;
    if ((v.castRefused ?? 0) > this.sent.before) this.refused.set(this.sent.short, this.sent.name);
    else if (v.castReady === false) return;
    this.sent = null;
  }

  /** The spell may be cast: the game hasn't refused it. */
  allowed(k: KnownSpell): boolean {
    return !this.refused.has(k.short.toLowerCase());
  }
}
