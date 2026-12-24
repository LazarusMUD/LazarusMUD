import { KEYBOARD_THRESHOLD, PHONE_MAX_HEIGHT, isPhoneLandscape } from "./phone.js";

/**
 * SYS-platform-beta/client-ipad-keyboard-layout-flip: the size every layout choice is made from. On a touch screen the on-screen
 * keyboard can shrink the window itself (an iPad mini upright, 744x1133, became wider than tall, so the client changed to its
 * sideways form). The layout size is the window's as it was without the keyboard; a rotation or a window resize still changes it.
 *
 * Whatever picks a layout reads this, never window.innerHeight and never a CSS `orientation` or `max-height` query:
 * components through `useViewport` / `onLayoutSize`, CSS through the page's `data-shape` ("upright" | "sideways") and `data-short`.
 * What only fits itself into the visible area (a sheet's height, a menu's place) reads the real window.
 */
export interface LayoutSize { width: number; height: number }

export interface WindowReading extends LayoutSize {
  /** The visual viewport's height: an overlaying keyboard shrinks this and leaves the window alone. */
  visibleHeight: number;
  /** The screen's two sides, in either order (iOS never swaps them, Android does). */
  screenWidth: number;
  screenHeight: number;
  /** The device is held sideways, where the browser says so. */
  screenSideways: boolean | undefined;
  /** A touch text field has focus, or lost it so recently that the keyboard may still be closing. */
  keyboardPossible: boolean;
}

/** The window's height with no keyboard, when it changed width (a rotation, split view) while the keyboard could be up. */
function fullHeight(r: WindowReading): number {
  if (r.height - r.visibleHeight > KEYBOARD_THRESHOLD) return r.height; // the keyboard lies over the window, which kept its size
  const short = Math.min(r.screenWidth, r.screenHeight);
  const long = Math.max(r.screenWidth, r.screenHeight);
  const sideways = r.width > short || r.screenSideways === true;
  return Math.max(r.height, sideways ? short : long);
}

export function nextLayoutSize(prev: LayoutSize | null, r: WindowReading): LayoutSize {
  if (!r.keyboardPossible) return { width: r.width, height: r.height };
  // A keyboard takes height, never width: at the same width a lower window is the keyboard.
  if (prev && prev.width === r.width) return { width: r.width, height: Math.max(prev.height, r.height) };
  return { width: r.width, height: fullHeight(r) };
}

/** How long after a field loses focus the window may still be short: the keyboard slides away after the blur. */
// cap: engineering  the keyboard's closing slide is well under a second; after this the window's own size counts again
export const KEYBOARD_CLOSE_MS = 1000;

/** A text field has focus on a touch screen: the on-screen keyboard is up (phone.ts `keyboardOpen`). */
export function touchTextFocus(): boolean {
  const el = document.activeElement;
  const text = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(el.type));
  // inputmode="none" shows no keyboard (the terminal's hidden textarea outside raw mode).
  if (!text || el.getAttribute("inputmode") === "none") return false;
  try {
    return window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

let size: LayoutSize | null = null;
/** A touch field had focus at the last reading, and when the last one lost it (`performance.now()`). */
let focused = false;
let blurredAt = -Infinity;

/** The layout size now. */
export function layoutSize(): LayoutSize {
  const now = performance.now();
  const was = focused;
  focused = touchTextFocus();
  if (was && !focused) blurredAt = now;
  const type = window.screen?.orientation?.type;
  const next = nextLayoutSize(size, {
    width: window.innerWidth,
    height: window.innerHeight,
    visibleHeight: window.visualViewport?.height ?? window.innerHeight,
    screenWidth: window.screen?.width ?? window.innerWidth,
    screenHeight: window.screen?.height ?? window.innerHeight,
    screenSideways: type ? type.startsWith("landscape") : undefined,
    keyboardPossible: focused || now - blurredAt < KEYBOARD_CLOSE_MS,
  });
  if (!size || size.width !== next.width || size.height !== next.height) size = next;
  return size;
}

/** The large map is on screen. Not read from the focus: a keyboard's Done key drops the focus while the keyboard is still closing. */
export const mapOnScreen = (): boolean => document.querySelector(".map-overlay") !== null;

/** The keyboard has taken height from the window: true until the window grows back, past the field's blur; false with a real keyboard. */
export const keyboardTookHeight = (): boolean => layoutSize().height - window.innerHeight > KEYBOARD_THRESHOLD;

const listeners = new Set<() => void>();
let closing: ReturnType<typeof setTimeout> | undefined;

function update(): void {
  const { width, height } = layoutSize();
  // read once more when the keyboard has had its time to close (here, not on blur: a removed field may send no blur)
  clearTimeout(closing);
  if (performance.now() - blurredAt < KEYBOARD_CLOSE_MS) closing = setTimeout(update, KEYBOARD_CLOSE_MS + 50);
  const root = document.documentElement;
  root.dataset.shape = isPhoneLandscape(width, height) ? "sideways" : "upright";
  root.toggleAttribute("data-short", height < PHONE_MAX_HEIGHT);
  for (const fn of listeners) fn();
}

/**
 * Follows the window for the page's life. main.tsx calls it before the first render, so the size without the keyboard is known
 * before any field can open one.
 */
export function followLayoutSize(): void {
  window.addEventListener("resize", update);
  window.visualViewport?.addEventListener("resize", update);
  document.addEventListener("focusin", update);
  document.addEventListener("focusout", update);
  update();
}

/** Calls `fn` after every reading; returns the stop. */
export function onLayoutSize(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
