/**
 * Injectable RNG + clock (Faithfulness doctrine D7).
 *
 * Engine gameplay logic must never call ambient `Math.random()` / `Date.now()`
 * directly: every stochastic or time-dependent path takes an `Rng` / `Clock`
 * so the oracle harness can drive the engine deterministically and diff its
 * output byte-for-byte against captured fixtures.
 *
 * Production wiring uses `defaultRng` / `defaultClock` (which delegate to the
 * platform). The harness injects a seeded `mulberry32` RNG (and may inject a
 * fixed clock) to make captures reproducible.
 *
 * `roll(min, max)` returns an integer in the inclusive range [min, max] and is
 * exactly equal to the legacy `min + Math.floor(Math.random() * (max - min + 1))`
 * idiom under `defaultRng`, so converting existing call sites is behaviour-neutral.
 * Every stochastic engine path uses integer rolls, so `roll` is the whole
 * contract — there is no `float()`; a continuous draw would be added here if a
 * call site ever needs one.
 */
export interface Rng {
  /** Integer in the inclusive range [min, max]. */
  roll(min: number, max: number): number;
  /**
   * Alignment mode (ADR-0006 P5.1). Combat carries a handful of INERT
   * "alignment" draws — the wound-descriptor roll, the monster morale/flee
   * rolls, the energy-terminated phantom swing — that have no observable effect
   * and exist ONLY to keep the engine's `genrnd` stream matched to the DLL's for
   * byte-exact replay (ADR-0003). The *playable* runtime has no oracle trace to
   * stay aligned with, so it drops those dead draws; the byte-exact/replay suite
   * and unit tests keep them.
   *
   * `undefined` (the default everywhere) and `true` mean "draw the alignment
   * rolls" — so replay RNGs, seeded test RNGs, and `defaultRng` are all
   * unchanged. Only an RNG explicitly flagged `alignment: false` (see
   * `playableRng`) skips them. Read the flag via `alignmentDraw` in
   * `combat/resolve.ts`, never inline, so the boundary stays in one place.
   */
  alignment?: boolean;
}

export const defaultRng: Rng = {
  roll(min: number, max: number): number {
    return min + Math.floor(Math.random() * (max - min + 1));
  },
};

/**
 * Deterministic, seedable PRNG (mulberry32). Fast, well-distributed, and
 * dependency-free — adequate for oracle determinism (we do not need crypto).
 * Two RNGs created with the same seed produce identical streams.
 */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    roll(min: number, max: number): number {
      return min + Math.floor(next() * (max - min + 1));
    },
  };
}

/**
 * Wrap an RNG for the PLAYABLE runtime: identical draws, but the inert combat
 * alignment rolls (see `Rng.alignment`) are skipped, so the live game carries no
 * dead draws. The byte-exact/replay suite and every unit test keep the raw RNG
 * (alignment on) — this decorator is only wired at the production server
 * bootstrap. It is transparent otherwise: `roll` delegates straight through, so a
 * seeded stream stays reproducible for the draws that remain.
 */
export function playableRng(inner: Rng): Rng {
  return {
    roll: (min: number, max: number): number => inner.roll(min, max),
    alignment: false,
  };
}

/** Injectable wall clock — see module header. */
export interface Clock {
  /** Epoch milliseconds (drop-in for Date.now()). */
  now(): number;
  /** ISO-8601 timestamp (drop-in for new Date().toISOString()). */
  isoNow(): string;
}

export const defaultClock: Clock = {
  now(): number {
    return Date.now();
  },
  isoNow(): string {
    return new Date().toISOString();
  },
};
