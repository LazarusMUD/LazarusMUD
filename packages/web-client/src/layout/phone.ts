/**
 * The phone layout (client-ui-spec §7.4, §7.4.1). Plain data, like the registry: which viewports
 * get it, where every module lives on it, and its fixed sizes.
 */
import type { ModuleId } from "./registry.js";

/** Under 768px wide, or under 500px tall (a phone held sideways is wider than 768px). §7.4.1 item 1. */
// cap: internal breakpoint of 768 px wide: a phone held sideways is wider (section 7.4.1 item 1)
export const PHONE_MAX_WIDTH = 768;
// cap: internal breakpoint of 500 px tall for a phone held sideways (section 7.4.1 item 1)
export const PHONE_MAX_HEIGHT = 500;

/** Give this and `isPhoneLandscape` the layout size (layoutSize.ts), never the window's own: the on-screen keyboard shrinks that. */
export function isPhoneViewport(width: number, height: number): boolean {
  return width < PHONE_MAX_WIDTH || height < PHONE_MAX_HEIGHT;
}

/** Sideways: the terminal takes the left, the strip, actions and tabs a side column. */
export function isPhoneLandscape(width: number, height: number): boolean {
  return width > height;
}

export const PHONE_TABS = [
  { id: "move", label: "Move" },
  { id: "map", label: "Map" },
  { id: "here", label: "Here" },
  { id: "pack", label: "Pack" },
  { id: "more", label: "More" },
] as const;
export type PhoneTabId = (typeof PHONE_TABS)[number]["id"];

/**
 * Where each module sits on a phone: the strip above the terminal, the actions row under the
 * command line, or a tab. A Record over every id, so a new module without a phone home fails
 * the typecheck (§4.4). "none": not on a phone.
 */
export const PHONE_PLACEMENT: Readonly<Record<ModuleId, "strip" | "row" | "none" | PhoneTabId>> = {
  character: "strip",
  target: "strip",
  actions: "row",
  pad: "move",
  map: "map",
  exits: "none", // owner pick s541 (ux-tap-targets-dense): the actions row already lists every exit at 44 px
  compass: "none", // desktop only until ux-compass-mobile
  here: "here",
  ground: "here",
  pack: "pack",
  online: "more",
  session: "more",
  party: "more",
  debug: "more",
};

/** The modules a tab shows, in registry order (the Party panel only while in a party). */
export function tabModules(tab: PhoneTabId, debug: boolean, party = false): ModuleId[] {
  return (Object.keys(PHONE_PLACEMENT) as ModuleId[]).filter(
    (id) => PHONE_PLACEMENT[id] === tab && (debug || id !== "debug") && (party || id !== "party"),
  );
}

/** Fixed sizes (px). Touch targets are at least `touch` square (§7.4.1 item 5). */
export const PHONE_GEOMETRY = {
  pad: 6,
  gap: 6,
  topBar: 52, // room for 44 px Help and Menu (ux-tap-targets-dense, owner pick s541)
  strip: 56,
  commandLine: 44,
  actionsRow: 56,
  tabBar: 48,
  touch: 44,
  /** The open tab sheet: this share of the screen height, capped. */
  sheetShare: 0.4,
  sheetMax: 320,
  /** The side column when sideways. */
  sideColumn: 300,
} as const;

// cap: measured  Original's level line under the strip (original-phone-exp-level-race, owner s817 pick A2): a 14 px text line,
// its 3 px padding and 1 px rule, and the 3 px row gap above it; about one line of the game text (ironbound's row is 18.5 px)
export const LEVEL_ROW = 21;

/** A drop of more than this between the window and the visual viewport is the on-screen keyboard. */
export const KEYBOARD_THRESHOLD = 120;

/**
 * The on-screen keyboard is up. Either the visual viewport sits well inside the window, or, on a touch
 * screen, a text field has focus: the owner's iPhone (iOS 26, device walk 2026-10-19, bugs #5/#6)
 * shrinks the window itself with the keyboard (440×593 upright, 956×330 sideways), so the drop never shows.
 * iOS's Done button blurs the field, so focus also tracks the keyboard closing.
 */
export function keyboardOpen(innerHeight: number, visualHeight: number, touchTextFocus = false, gapShowsKeyboard = false): boolean {
  const gap = innerHeight - visualHeight > KEYBOARD_THRESHOLD;
  // SYS-platform-beta/client-ipad-keyboard-hide-controls: an iPad's keyboard-hide key closes the keyboard but leaves the field
  // focused. A device that has shown its keyboard as a viewport gap (the iPad overlays it) is judged by the gap alone.
  return gapShowsKeyboard ? gap : touchTextFocus || gap;
}

/**
 * The keyboard puts the page's sheet, tabs and keys away, except while the large map is open: the map belongs to the sheet it was
 * opened from, so closing the sheet would take the map and its Save This Place box with it (client-my-paths-section).
 */
export function keyboardClearsPage(v: { keyboard: boolean; mapOpen: boolean }): boolean {
  return v.keyboard && !v.mapOpen;
}

/** A focused field with the keyboard showing as a viewport gap: this device's keyboard can be judged by the gap alone. */
export function keyboardShowsAsGap(innerHeight: number, visualHeight: number, touchTextFocus: boolean): boolean {
  return touchTextFocus && innerHeight - visualHeight > KEYBOARD_THRESHOLD;
}
