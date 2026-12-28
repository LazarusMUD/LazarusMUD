/*
 * A stamp's name / description pattern (SYS-platform-beta/editor-map-build S3: room templates). Pure and browser-safe: the
 * engine's `room.stamp` op (content/ops/stamp.ts) and the editor's drag label share it, so the label names the rooms the
 * stamp will make. `{n}` counts 1, 2, 3; `{thick|thin|in hollows}` takes each word in turn; other braces stay as typed.
 */

/** The most rooms one stamp lays (a row the map can show; a longer one is a second stamp). */
export const STAMP_MAX = 20; // cap: screen a row the map can show; a longer one is a second stamp

/** The pattern's text for the `n`th room (from 1). */
export function fillPattern(pattern: string, n: number): string {
  return pattern.replace(/\{([^{}]*)\}/g, (whole, body: string) => {
    if (body === "n") return String(n);
    if (!body.includes("|")) return whole;
    const words = body.split("|");
    return words[(n - 1) % words.length]!;
  });
}
