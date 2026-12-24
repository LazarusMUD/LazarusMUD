import { createContext, useContext, type ReactNode } from "react";

/**
 * P28 (owner s689) and P28g (owner-reviewed mock, s691; SYS-platform-beta/client-topbar-overflow): on the desktop the top bar
 * holds navigation only. Everything else gets its own home, given to the screen as slots: runs, recordings, auto-combat and
 * buff waits are ONE status line under the command line (StatusLine.tsx; it replaced the terminal strips and the Target
 * panel's foot); the character name buttons are tabs on the Character panel, and the companion alerts sit under that head
 * (useCharacterAnchor); a sysop event is a tab on the terminal frame. A phone takes the status line alone, under its
 * command line (P28g phone B, owner s694); its bar keeps the place name, Help and the menu.
 */
export interface DesktopSlots {
  /** The status line under the command line. */
  status?: ReactNode;
  /** The line has nothing to say (`quietLine`): a phone leaves it out; the desktop shows its quiet "No run". */
  statusQuiet?: boolean;
  /** The sysop event, as a tab on the terminal frame. */
  frameTab?: ReactNode;
  /** The character name buttons, as tabs on the Character panel (only with more than one character). */
  characterTabs?: ReactNode;
}

/** Nothing on: the bar alone. */
export const NO_SLOTS: DesktopSlots = {};

const SlotsContext = createContext<DesktopSlots | null>(null);
export const SlotsProvider = SlotsContext.Provider;
export const useSlots = () => useContext(SlotsContext);
