import type { InterfaceMode } from "./mode.js";

/**
 * SYS-platform-beta/v15-settings-one-window (M1, owner s699 "M1 A"): under Lazarus, Settings, Automation, Actions, Keyboard
 * Shortcuts and the Layout editor are one window with a sidebar of places. Edit Layout moves panels in place on the game
 * screen, so it is a row in Screen that closes the window and unlocks the panels. Original keeps today's five windows
 * (v1.5 is opt-in and all or nothing, owner s699).
 */
export type PlaceId = "look" | "screen" | "bars" | "keys" | "actions" | "automation" | "options" | "ignored";

export interface SettingsPlace {
  id: PlaceId;
  /** The name the menu used for it, so a player finds the same words. */
  title: string;
}

/**
 * What can be opened: a phone has no keys to bind; Automation and Actions need a character. `bars`: the Action Bars show here
 * (Lazarus; on a phone the thumb bar, v15-phone-bars-empty-state), so Actions and Keyboard Shortcuts are one Action Bars place
 * (AB7, below; a phone's has no Keyboard Shortcuts).
 */
export interface PlaceOptions {
  phone: boolean;
  automation: boolean;
  actions: boolean;
  bars?: boolean;
}

const PLACES: SettingsPlace[] = [
  { id: "look", title: "Look" },
  { id: "screen", title: "Screen" },
  { id: "bars", title: "Action Bars" },
  { id: "keys", title: "Keyboard Shortcuts" },
  { id: "actions", title: "Actions" },
  { id: "automation", title: "Automation" },
  // SYS-platform-beta/v15-player-options (owner pick 1A, s739): the game's `set` switches; needs a character, like Automation.
  { id: "options", title: "Game Options" },
  // SYS-platform-beta/chat-ignore-player: changed only in the game, so it needs a character too.
  { id: "ignored", title: "Ignored Players" },
];

/**
 * The window's places, in order; a place with nothing to open is left out. SYS-platform-beta/v15-bars-editor (AB7, owner s699
 * "AB7 yes"): where the Action Bars show, Actions (the panel the bars replace), the bars' own editing and Keyboard Shortcuts
 * become one Action Bars place, so a player arranges every slot and key in one place.
 */
export function settingsPlaces(o: PlaceOptions): SettingsPlace[] {
  // v15-phone-bars-empty-state (main s730): a phone sets its bars up here too (it had no place to, once first bars start empty).
  const bars = !!o.bars;
  return PLACES.filter((p) => {
    if (p.id === "bars") return bars;
    if (p.id === "keys") return !o.phone && !bars;
    if (p.id === "actions") return o.actions && !bars;
    if (p.id === "automation" || p.id === "options" || p.id === "ignored") return o.automation;
    return true;
  });
}

/** The ways into the window: the menu's Settings row, and the old separate windows' openers. */
export type SettingsOpener = "settings" | "automation" | "actions" | "keys";

/**
 * The place an opener lands on; the first place when its own is not listed (or for the menu's Settings row). Actions and
 * Keyboard Shortcuts land on Action Bars where it stands for them (AB7).
 */
export function openAt(opener: SettingsOpener, places: SettingsPlace[]): PlaceId {
  if (opener === "settings") return places[0]?.id ?? "look";
  const own = places.find((p) => p.id === opener) ?? ((opener === "keys" || opener === "actions") ? places.find((p) => p.id === "bars") : undefined);
  return own?.id ?? places[0]?.id ?? "look";
}

/** Which part of the Action Bars place an opener lands on: Keyboard Shortcuts' opener on the keys, the rest on the bars. */
export const barsSectionFor = (opener: SettingsOpener): "bars" | "keys" => (opener === "keys" ? "keys" : "bars");

/** Only Lazarus uses the one window. */
export const usesSettingsWindow = (mode: InterfaceMode) => mode === "lazarus";

type Opener = (() => unknown) | undefined;

/**
 * Today's openers, routed: under Lazarus each one that exists opens the window on its place, and the menu's Settings row
 * opens it too (`settings`); under Original they are returned unchanged and `settings` is absent (the menu drills in).
 */
export function routeOpeners<T extends Partial<Record<Exclude<SettingsOpener, "settings">, Opener>>>(
  lazarus: boolean,
  openWindow: (opener: SettingsOpener) => void,
  old: T,
): T & { settings?: () => void } {
  if (!lazarus) return { ...old, settings: undefined };
  const routed: Record<string, Opener> = { settings: () => openWindow("settings") };
  for (const [k, fn] of Object.entries(old) as [string, Opener][]) routed[k] = fn === undefined ? undefined : () => openWindow(k as SettingsOpener);
  return routed as T & { settings?: () => void };
}
