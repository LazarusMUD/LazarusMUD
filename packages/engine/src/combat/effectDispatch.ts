/**
 * Effect-dispatch registry (P5.3) — one table keyed by ability id that says, for
 * each spell/item effect, which fidelity TIER it belongs to (strict-bar-registry,
 * ADR-0006) and by which KIND of path it resolves:
 *
 *   - `kind: "combat"` — the effect draws from the shared combat RNG stream (a
 *     damage or in-combat save roll) and MUST resolve byte-exact through the
 *     combat path (resolve.ts). These are the STRICT-tier ability ids. The timed
 *     buff subsystem never auto-applies them.
 *   - `kind: "stat"` — a deterministic magnitude that is simply summed into the
 *     target's stats while the effect is active (the existing
 *     `gatherAbilitySources` consumer already does this) and removed on expiry.
 *     This is the RELAXED-tier fixed-buff path the timed-effect subsystem drives.
 *
 * The registry is the seam ADR-0006 P5.3 asks for: adding a new deterministic
 * effect is a table row, not combat-core surgery. It is DATA — it carries no
 * damage formula for the strict effects (those live byte-exact in resolve.ts /
 * are open findings, e.g. F-054 poison decay); it only routes.
 *
 * Tier data is transcribed from `mmud/docs/strict-bar-registry.md` (the P3.1
 * classification). Its producer is the cast path's timed-effect add (`applyTimedSpell`,
 * world/timedEffects.ts); the spell layer it once waited for (F-097) has thawed.
 */

export type EffectTier = "strict" | "relaxed";

export interface EffectDescriptor {
  readonly id: number;
  readonly tier: EffectTier;
  /**
   * "combat" = resolves through the byte-exact combat RNG path (strict); "stat" =
   * a deterministic magnitude applied via stat aggregation (relaxed buff), which
   * the timed-effect subsystem may apply/expire generically.
   */
  readonly kind: "combat" | "stat";
}

/**
 * STRICT ability ids — those that hit a combat draw vector (damage roll or
 * in-combat save). From strict-bar-registry.md (P3.1): 19 confirmed + 6
 * provisional (jump table `seg1060:0x924e` ABI-blocked → conservative default,
 * ADR-0006 §2a). Anything not listed is deterministic → relaxed/stat.
 */
export const STRICT_ABILITY_IDS: ReadonlySet<number> = new Set([
  1, 6, 8, 17, 18, 19, 60, 68, 71, 74, 76, 79, 95, 99, 107, 117, 118, 150, 164,
  // provisional (STRICT until a trace/capture resolves the ABI-blocked jump table)
  29, 37, 141, 142, 152, 157,
]);

const REGISTRY = new Map<number, EffectDescriptor>();

/** Register (or override) a descriptor for an ability id. */
export function registerEffect(descriptor: EffectDescriptor): void {
  REGISTRY.set(descriptor.id, descriptor);
}

/**
 * The descriptor for an ability id. Falls back to the data-driven default: a
 * strict id resolves through combat, everything else is a relaxed stat buff. An
 * explicit `registerEffect` override wins (e.g. a strict id later proven
 * deterministic, or a special-cased apply).
 */
export function effectDescriptor(id: number): EffectDescriptor {
  const registered = REGISTRY.get(id);
  if (registered) return registered;
  return STRICT_ABILITY_IDS.has(id)
    ? { id, tier: "strict", kind: "combat" }
    : { id, tier: "relaxed", kind: "stat" };
}

/** Whether an ability id is a deterministic stat buff (relaxed, timed-effect eligible). */
export function isStatEffect(id: number): boolean {
  return effectDescriptor(id).kind === "stat";
}
