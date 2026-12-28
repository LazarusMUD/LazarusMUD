/**
 * Fixed-width integer wraps for the DLL's 16-bit `int` and 8-bit `char` fields (SYS-platform-beta/int16-helper).
 *
 * The engine had two families of 16-bit sign-wrap spellings, which agree on every integer but not on fractions:
 *
 * - **Truncating** (`(n << 16) >> 16`, `((n & 0xffff) << 16) >> 16`, `((n & 0xffff) ^ 0x8000) - 0x8000`):
 *   JavaScript's ToInt32 drops the fraction toward zero first, then the value wraps. `s16(-1.5)` is -1.
 * - **Biased** (`((n + 0x8000) & 0xffff) - 0x8000`): the bias is added before ToInt32, so the truncation happens on
 *   `n + 0x8000`. For n >= -0x8000 that rounds a fraction down (floor); below -0x8000 it rounds it toward zero of
 *   the biased value. `s16Biased(-1.5)` is -2.
 *
 * A call site keeps its own family unless its input is proven an integer; `s16Biased` exists so a biased site can
 * move to the helper without a behaviour change. Non-finite input (NaN, +-Infinity) gives 0 in every truncating
 * helper, as ToInt32 does, and -0x8000 in `s16Biased` (0 minus the bias).
 */

/** Wrap to a signed 16-bit value, truncating any fraction toward zero first (the `(n << 16) >> 16` spelling). */
export function s16(n: number): number {
  return (n << 16) >> 16;
}

/** Wrap to a signed 16-bit value with the biased spelling `((n + 0x8000) & 0xffff) - 0x8000`; see the file note. */
export function s16Biased(n: number): number {
  return ((n + 0x8000) & 0xffff) - 0x8000;
}

/** Wrap to an unsigned 16-bit value, truncating any fraction toward zero first (`n & 0xffff`). */
export function u16(n: number): number {
  return n & 0xffff;
}

/** Wrap to a signed 8-bit value, truncating any fraction toward zero first (`(n << 24) >> 24`). */
export function s8(n: number): number {
  return (n << 24) >> 24;
}

/** Wrap to an unsigned 8-bit value, truncating any fraction toward zero first (`n & 0xff`). */
export function u8(n: number): number {
  return n & 0xff;
}
