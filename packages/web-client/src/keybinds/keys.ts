/**
 * Key combos for the Controls page (client-requests-2026-10-22 item 6). A combo is bound on
 * `KeyboardEvent.code`, the physical key, never `key`: macOS turns Option+1 into "¡", but the code
 * is still `Digit1`. Modifiers come first in a fixed order, e.g. `Alt+Digit1`, `Numpad5`.
 */

const MODIFIER_CODES = new Set([
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight",
  "MetaLeft", "MetaRight", "CapsLock", "NumLock", "Fn", "FnLock", "OSLeft", "OSRight",
]);

type ComboEvent = Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/** True for a key pressed alone as a modifier: the capture keeps waiting for the real key. */
export const isModifierOnly = (e: Pick<KeyboardEvent, "code">) => MODIFIER_CODES.has(e.code);

export function comboFromEvent(e: ComboEvent): string {
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Meta"].filter(Boolean);
  return [...mods, e.code].join("+");
}

const splitCombo = (combo: string) => {
  const parts = combo.split("+");
  const code = parts.pop() ?? "";
  return { code, mods: new Set(parts) };
};

/** Numpad keys obey the NumLock gate: with NumLock on they type digits, as before (owner 2026-10-22). */
export const isNumpadCombo = (combo: string) => splitCombo(combo).code.startsWith("Numpad");

/**
 * Whether a numpad press types a digit instead of moving: with NumLock on (owner 2026-10-22). A Mac has no NumLock
 * (its keypad's Clear key isn't one, and browsers there report the state as on, or not at all), so there the keypad
 * always moves (owner 2026-10-23, external keyboard in Firefox).
 */
export const numpadTypes = (combo: string, numLock: boolean, mac = isMac()) => isNumpadCombo(combo) && numLock && !mac;

const BROWSER_KEPT = new Set(["KeyW", "KeyT", "KeyN", "KeyQ"]);
const EDITING_KEPT = new Set(["KeyC", "KeyV", "KeyX", "KeyA", "KeyZ"]);
const COMMAND_LINE_KEPT = new Set(["Enter", "NumpadEnter", "Tab", "Escape"]);
const FREE_FUNCTION_KEY = /^F([1-9]|10)$/;

const ACTION_MODE_BAR_KEYS = new Set(["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0", "Minus", "Equal"]);

/** A typing key with no Ctrl, Alt or Cmd (Shift allowed): bound only in Action Mode, and fires only while the line is closed. */
export function isPlainCombo(combo: string): boolean {
  const { code, mods } = splitCombo(combo);
  return !mods.has("Ctrl") && !mods.has("Alt") && !mods.has("Meta") && !code.startsWith("Numpad") && !FREE_FUNCTION_KEY.test(code) &&
    !COMMAND_LINE_KEPT.has(code) && code !== "F11" && code !== "F12";
}

/**
 * Why `combo` can't be bound, or null when it can. The Controls page shows the reason as given. In Action Mode
 * (v15-bar-action-mode-k4) plain typing keys may be bound, except 1-0, -, = (with or without Shift), which fire the bars.
 */
export function refuseCombo(combo: string, actionMode = false): string | null {
  const { code, mods } = splitCombo(combo);
  if (actionMode && isPlainCombo(combo)) {
    return ACTION_MODE_BAR_KEYS.has(code) ? "Fires your bars" : null;
  }
  const command = mods.has("Ctrl") || mods.has("Meta");
  if (COMMAND_LINE_KEPT.has(code)) return "Kept for the command line";
  if (command && BROWSER_KEPT.has(code)) return "Kept by the browser";
  if (command && EDITING_KEPT.has(code)) return "Kept for editing text";
  if (code === "F11" || code === "F12") return "Kept by the browser";
  const plain = !mods.has("Ctrl") && !mods.has("Alt") && !mods.has("Meta");
  if (plain && !code.startsWith("Numpad") && !FREE_FUNCTION_KEY.test(code)) {
    return `Needs ${heldKeys()}`;
  }
  return null;
}

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The keys a typing key must be held with, by the names on this keyboard. */
export const heldKeys = () => (isMac() ? "Option, Ctrl, or Cmd" : "Alt or Ctrl");

const NUMPAD_NAMES: Record<string, string> = {
  Add: "+", Subtract: "−", Multiply: "*", Divide: "/", Decimal: ".", Equal: "=", Comma: ",",
};

function codeLabel(code: string): string {
  if (code.startsWith("Numpad")) {
    const rest = code.slice(6);
    return `Num ${NUMPAD_NAMES[rest] ?? rest}`;
  }
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Key")) return code.slice(3);
  return code;
}

/** What the Controls page prints for a combo, e.g. "Option+1" on a Mac, "Alt+1" elsewhere. */
export function comboLabel(combo: string): string {
  const { code, mods } = splitCombo(combo);
  const mac = isMac();
  const names = [
    mods.has("Ctrl") && "Ctrl",
    mods.has("Alt") && (mac ? "Option" : "Alt"),
    mods.has("Shift") && "Shift",
    mods.has("Meta") && (mac ? "Cmd" : "Meta"),
  ].filter(Boolean);
  return [...names, codeLabel(code)].join("+");
}
