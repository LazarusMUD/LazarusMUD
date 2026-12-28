import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useAuth } from "../auth/AuthContext.js";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";

/**
 * Settings → Avatars (SYS-platform-beta/client-avatars-toggle, owner s319; shown only while the server has avatars, s380): one switch for every avatar in the game screen
 * (the character panel and the phone strip, Here, the look card). Off by default, so a small screen spends no room on
 * them; a player who wants them turns them on. Per device and account in browser storage, like the skin (layout and skin
 * stay per device, s318). The lobby and the creation wizard keep theirs: they are where the look is chosen.
 */
export const avatarsKey = (account: string) => `lazarusmud.avatars.${account}`;

/** The saved choice for `account`: true only when it was turned on; off when unset or storage can't be read. */
export function loadAvatarsShown(account: string | null, storage: () => Storage = () => localStorage): boolean {
  if (!account) return false;
  try {
    return storage().getItem(avatarsKey(account)) === "on";
  } catch {
    return false;
  }
}

/** Saves the choice; a storage failure is ignored (the switch still applies for this page). */
export function saveAvatarsShown(account: string | null, shown: boolean, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(avatarsKey(account), shown ? "on" : "off");
  } catch {
    // Private mode, blocked site data or a full quota: keep the in-memory choice only.
  }
}

/** The player's own switch. Outside a provider (tests, previews) it is on. */
export const AvatarsShownContext = createContext(true);
export const useAvatarsShown = () => useContext(AvatarsShownContext);

/**
 * Whether the server has avatars (owner s380, SYS-platform-beta/avatars-server-toggle): the Avatars switch is on and an avatar
 * pack is installed. From `characters.avatars` in the lobby and `serverOptions.avatars` in the game; absent (an older
 * engine) = off. Provided by the lobby page and the game view.
 */
export const ServerAvatarsContext = createContext(false);
// Parked (owner s869, mmud/docs/ideas/avatars-parked-s869.md): never on while avatars are unavailable, whatever the server says.
export const useServerAvatars = () => AVATARS_AVAILABLE && useContext(ServerAvatarsContext);

/**
 * Whether avatars are drawn at all: the server has them AND the player's own switch is on. Both hooks run on every render:
 * `a() && useB()` skipped the second while the server's switch was off, so the hook list changed when it flipped and React
 * logged a hook-order error in every consumer (`SYS-platform-beta/client-hooks-order-hmr-check`, s482: not HMR-only).
 */
export const useAvatarsOn = () => {
  const server = useServerAvatars();
  const mine = useAvatarsShown();
  return server && mine;
};

/** Turns avatars on or off for the signed-in account (Settings menu). */
export const AvatarsSetterContext = createContext<((shown: boolean) => void) | null>(null);
export const useSetAvatarsShown = () => useContext(AvatarsSetterContext);

/** The signed-in account's avatar switch, shared by every character view in the window. */
export function AvatarsShownProvider({ children }: { children: ReactNode }) {
  const { username } = useAuth();
  const [picked, setPicked] = useState(() => ({ account: username, shown: loadAvatarsShown(username) }));
  // A different account (sign-in, log-out) brings its own saved choice.
  const shown = picked.account === username ? picked.shown : loadAvatarsShown(username);
  if (picked.account !== username) setPicked({ account: username, shown });
  const set = useCallback(
    (next: boolean) => {
      saveAvatarsShown(username, next);
      setPicked({ account: username, shown: next });
    },
    [username],
  );
  return (
    <AvatarsShownContext.Provider value={shown}>
      <AvatarsSetterContext.Provider value={set}>{children}</AvatarsSetterContext.Provider>
    </AvatarsShownContext.Provider>
  );
}
