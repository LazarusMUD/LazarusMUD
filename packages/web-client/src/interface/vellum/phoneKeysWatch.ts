/**
 * SYS-platform-beta/vellum-phone-keys-per-row: the phone's whole-keys fit (VellumPhone useWholeKeys) watches its stage for a bar
 * switched or a key added. The stage also holds the game text, whose terminal and margin rewrite their rows on every frame of
 * output; a record from inside them can't change the keys' rows, so it must not run the fit (a forced layout per written row).
 */
export const TERMINAL_SELECTOR = ".vl-term";

interface Rec { target: Node }
const inside = (n: Node): boolean => {
  const el = n.nodeType === 1 ? (n as Element) : n.parentElement;
  return !!el?.closest(TERMINAL_SELECTOR);
};

/** True when the record changed the stage outside the game text, so the keys' rows may have changed. */
export function outsideTerminal(r: Rec): boolean {
  return !inside(r.target);
}
