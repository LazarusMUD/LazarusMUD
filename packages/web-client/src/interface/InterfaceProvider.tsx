import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "../auth/AuthContext.js";
import { ScreenProvider, type OpenScreen } from "./screen.js";
import { VellumProvider } from "./vellum/VellumProvider.js";
import type { VellumPrefs } from "./vellum/vellum.js";
import { shareSave, useSharedSave } from "../storage/storeSync.js";
import { InterfaceContext, LAZARUS_OFFERED, actionModeKey, asInterface, effectiveInterface, interfaceKey, loadActionMode, loadInterface, saveActionMode, saveInterface, type InterfaceMode } from "./mode.js";

/**
 * The signed-in account's interface (v15-opt-in-switch): Lazarus until the account picks Original (the default since owner
 * 2026-12-17, interface/mode.ts `DEFAULT_INTERFACE`), and Original whatever was saved while Lazarus isn't offered (the ship gate, interface/mode.ts). Sets `data-interface` on the root for the 1.5 styles.
 */
export function InterfaceProvider({ children, offered = LAZARUS_OFFERED }: { children: ReactNode; offered?: boolean }) {
  const { username } = useAuth();
  const [picked, setPicked] = useState(() => ({ account: username, mode: loadInterface(username), actionMode: loadActionMode(username) }));
  // A different account (sign-in, log-out) brings its own saved choice.
  const same = picked.account === username;
  const saved = same ? picked.mode : loadInterface(username);
  const actionMode = same ? picked.actionMode : loadActionMode(username);
  if (!same) setPicked({ account: username, mode: saved, actionMode });
  const mode = effectiveInterface(saved, offered);
  // vellum-prefs-server-sync: both are account parts of the settings sync; the server's copy (or another tab's save) lands live,
  // since a fresh device draws before the server answers.
  const modeOrigin = useSharedSave<unknown>(username ? interfaceKey(username) : null, (v) => setPicked((p) => ({ ...p, account: username, mode: asInterface(v) })));
  const actionOrigin = useSharedSave<unknown>(username ? actionModeKey(username) : null, (v) => setPicked((p) => ({ ...p, account: username, actionMode: v === true })));

  useLayoutEffect(() => {
    document.documentElement.dataset.interface = mode;
  }, [mode]);

  const pick = useCallback(
    (next: InterfaceMode) => {
      saveInterface(username, next);
      shareSave(username ? interfaceKey(username) : null, next, modeOrigin);
      setPicked((p) => ({ ...p, account: username, mode: next }));
    },
    [username, modeOrigin],
  );
  const setActionMode = useCallback(
    (on: boolean) => {
      saveActionMode(username, on);
      shareSave(username ? actionModeKey(username) : null, on, actionOrigin);
      setPicked((p) => ({ ...p, account: username, actionMode: on }));
    },
    [username, actionOrigin],
  );
  const value = useMemo(() => ({ mode, offered, pick, actionMode, setActionMode }), [mode, offered, pick, actionMode, setActionMode]);
  return (
    <InterfaceContext.Provider value={value}>
      <ScreenProvider mode={mode}>
        <VellumProvider account={username}>{children}</VellumProvider>
      </ScreenProvider>
    </InterfaceContext.Provider>
  );
}

/** No account, no storage: the fixture's interface (`?lazarus=1` offers the switch, `&interface=lazarus` starts in it).
 *  `prefsAccount` keeps the book's settings under that name in this browser (the D1 divider's saved-height spec). */
export function FixtureInterfaceProvider({ children, offered, initial, screen = null, actionMode: initialActionMode = false, vellum, prefsAccount = null }: { children: ReactNode; offered: boolean; initial: InterfaceMode; vellum?: Partial<VellumPrefs>; screen?: OpenScreen | null; actionMode?: boolean; prefsAccount?: string | null }) {
  const [saved, setSaved] = useState(initial);
  const [actionMode, setActionMode] = useState(initialActionMode);
  const mode = effectiveInterface(saved, offered);
  useLayoutEffect(() => {
    document.documentElement.dataset.interface = mode;
  }, [mode]);
  const value = useMemo(() => ({ mode, offered, pick: setSaved, actionMode, setActionMode }), [mode, offered, actionMode]);
  return (
    <InterfaceContext.Provider value={value}>
      <ScreenProvider mode={mode} initial={screen}>
        <VellumProvider account={prefsAccount} initial={vellum}>{children}</VellumProvider>
      </ScreenProvider>
    </InterfaceContext.Provider>
  );
}
