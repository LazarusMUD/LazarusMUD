import { createContext, useContext } from "react";

/**
 * SYS-platform-beta/v15-opt-in-switch (owner s699, style-guide glossary "Interface: Original / Lazarus"): one two-way choice
 * between today's client (Original, the default and unchanged) and the v1.5 interface (Lazarus: screens, bars, verb ring).
 * All or nothing, switchable any time, kept per account like the theme, and independent of the theme.
 *
 * Ship gate (owner s699): Lazarus is offered to players only once 1.5.0, 1.5.1 and 1.5.2 are all done. Opened s748
 * (SYS-platform-beta/v15-ship-open, owner s748 "the new UI in tomorrow's cut"): every build offers the switch; Original stays the
 * default, so a player who never touches it sees no change. The old dev flag `VITE_LAZARUS_INTERFACE` is gone (the live specs
 * dropped it, live-specs-skipped-noop-flag), and the fixture's `?lazarus=1` keeps meaning "offer the switch" for fixture pages.
 * Owner 2026-12-17 (s858): Lazarus is the default for a beta cycle. An account that saved Original keeps
 * it; one that never chose starts in Lazarus. While the ship gate is closed the client still shows Original (`effectiveInterface`).
 */
export type InterfaceMode = "original" | "lazarus";

export const INTERFACE_MODES: readonly { id: InterfaceMode; name: string }[] = [
  { id: "original", name: "Original" },
  { id: "lazarus", name: "Lazarus" },
];

export const DEFAULT_INTERFACE: InterfaceMode = "lazarus";
/** What the client shows while Lazarus isn't offered (the ship gate closed, or no provider). */
export const GATED_INTERFACE: InterfaceMode = "original";

const isMode = (v: unknown): v is InterfaceMode => v === "original" || v === "lazarus";

/** The ship gate: open in every build since s748 (v15-ship-open). Kept as one constant so a test can render it closed. */
export const LAZARUS_OFFERED = true;

export const interfaceKey = (account: string) => `lazarusmud.interface.${account}`;

/**
 * SYS-platform-beta/vellum-prefs-server-sync: the interface choice and Action Mode are account parts of the settings sync
 * (storage/serverSettings.ts), which keeps every part as JSON. They were saved as bare text before (`lazarus`, `on`): a read
 * takes either, and a bare value found is written back as JSON, so the sync can offer it from this browser.
 */
function readStored(storage: () => Storage, key: string, legacy: (raw: string) => unknown): unknown {
  const raw = storage().getItem(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const value = legacy(raw);
    try {
      storage().setItem(key, JSON.stringify(value));
    } catch {
      // Storage blocked or full: the bare value still reads.
    }
    return value;
  }
}

/** The saved choice for `account`; the default (Lazarus) when there is none, it's unknown, or storage can't be read. */
export function loadInterface(account: string | null, storage: () => Storage = () => localStorage): InterfaceMode {
  if (!account) return DEFAULT_INTERFACE;
  try {
    const v = readStored(storage, interfaceKey(account), (raw) => raw);
    return isMode(v) ? v : DEFAULT_INTERFACE;
  } catch {
    return DEFAULT_INTERFACE;
  }
}

/** A bus or server value as a choice; the default when it isn't one. */
export const asInterface = (v: unknown): InterfaceMode => (isMode(v) ? v : DEFAULT_INTERFACE);

/** Saves the choice; a storage failure is ignored (the switch still applies for this page). */
export function saveInterface(account: string | null, mode: InterfaceMode, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(interfaceKey(account), JSON.stringify(mode));
  } catch {
    // Private mode, blocked site data or a full quota: keep the in-memory choice only.
  }
}

/** What the client shows: the saved choice only while Lazarus is offered; Original otherwise, whatever was saved. */
export const effectiveInterface = (saved: InterfaceMode, offered: boolean): InterfaceMode => (offered ? saved : GATED_INTERFACE);

export interface InterfaceState {
  mode: InterfaceMode;
  /** The switch shows in Settings (the ship gate is open, or a dev/fixture flag). */
  offered: boolean;
  pick: (mode: InterfaceMode) => void;
  /** Action Mode (v15-bar-action-mode-k4): saved per account, in force only under Lazarus (`useActionMode`). */
  actionMode: boolean;
  setActionMode: (on: boolean) => void;
}

export const actionModeKey = (account: string) => `lazarusmud.actionMode.${account}`;

/** The account's saved Action Mode: off when there is none or storage can't be read. */
export function loadActionMode(account: string | null, storage: () => Storage = () => localStorage): boolean {
  if (!account) return false;
  try {
    return readStored(storage, actionModeKey(account), (raw) => raw === "on") === true;
  } catch {
    return false;
  }
}

/** Saves Action Mode; a storage failure is ignored (it still applies for this page). */
export function saveActionMode(account: string | null, on: boolean, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(actionModeKey(account), JSON.stringify(on));
  } catch {
    // Private mode, blocked site data or a full quota: keep the in-memory choice only.
  }
}

export const InterfaceContext = createContext<InterfaceState>({ mode: GATED_INTERFACE, offered: false, pick: () => {}, actionMode: false, setActionMode: () => {} });
/** Action Mode in force: saved on and the Lazarus interface showing (the bars it fires are Lazarus's). */
export const useActionMode = () => {
  const s = useContext(InterfaceContext);
  return s.actionMode && s.mode === "lazarus";
};
/** The interface in force: later 1.5 rows branch on `=== "lazarus"`. */
export const useInterface = () => useContext(InterfaceContext).mode;
export const useInterfaceState = () => useContext(InterfaceContext);
