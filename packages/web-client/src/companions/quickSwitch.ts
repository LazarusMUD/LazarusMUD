/**
 * SYS-platform-beta/client-quick-char-switch (owner s301: switching was two clicks, Characters then Switch, and early levels
 * switch a lot). With two or more characters on in this window, the top bar shows one chip per character (one click), and
 * Alt+1..Alt+9 go to the Nth chip, Alt+` to the next one. A key the player bound in Keyboard Shortcuts wins: its listener runs first,
 * in the capture phase, and stops the event. Only the view on screen changes; every character keeps running (ADR-0024).
 */

/** The key a hotkey press goes to, or null when it isn't one (or names no other character). */
export function switchTarget(
  e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; code: string },
  keys: readonly number[],
  active: number | null,
): number | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || keys.length < 2) return null;
  const digit = /^Digit([1-9])$/.exec(e.code);
  if (digit) {
    const key = keys[Number(digit[1]) - 1];
    return key === undefined || key === active ? null : key;
  }
  if (e.code === "Backquote") return nextKey(keys, active);
  return null;
}

/** The character after `active` in the row, wrapping (the Alt+` key and the action bar's Next character button). */
export function nextKey(keys: readonly number[], active: number | null): number | null {
  if (keys.length < 2) return null;
  const at = active === null ? -1 : keys.indexOf(active);
  return keys[(at + 1) % keys.length];
}

/** A chip's state word: what it says before its name is read (screen readers, tooltip). */
export function chipState(s: { connected: boolean; dead: boolean; inCombat: boolean; stuck: string | null } | undefined, alerted: boolean): string {
  if (!s) return "starting";
  if (s.dead) return "dead";
  if (!s.connected) return "reconnecting";
  if (alerted) return "needs you";
  if (s.stuck) return "stopped";
  if (s.inCombat) return "fighting";
  return "";
}
