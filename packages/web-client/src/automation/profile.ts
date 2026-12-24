import { useCallback, useEffect, useSyncExternalStore } from "react";
import { shareSave, subscribeSaves } from "../storage/storeSync.js";
import { onForgotten } from "../storage/worldReset.js";
import { DEFAULT_PROFILE, loadProfile, profileKey, readProfileFields, saveProfile, type CombatProfile, type ProfileStore } from "@lazarus/automation/automation/profile";

/**
 * The browser half of the combat profile (SYS-platform-beta/pkg-automation): the model, load/save and field rules live in
 * `@lazarus/automation/automation/profile`; this file binds them to this browser's storage and the React hook.
 */
export * from "@lazarus/automation/automation/profile";

export const browserProfiles: ProfileStore = {
  load: (a, c) => loadProfile(a, () => localStorage, c),
  save: (a, c, p) => saveProfile(a, p, () => localStorage, c),
};

/**
 * One live copy per character, so the paths runner, auto-combat and the travel runner see the same edits at once, and two
 * characters mounted in one window never share one (the account-wide mirror they fought over is retired, owner s314).
 */
const live = new Map<string, CombatProfile>();
const listeners = new Set<() => void>();
// reset-world: after a world reset the characters' stores are gone, and this page's copies with them.
onForgotten(() => {
  live.clear();
  for (const fn of listeners) fn();
});
/**
 * The profile hooks' bus origin (`storage/storeSync.ts`): every save is announced, so the server sync
 * (`storage/serverSettings.ts`) sends it; a copy from the server comes back on the bus into the live copy. One origin for
 * every hook, as they already share the live copy.
 */
const PROFILE_ORIGIN = {};

/**
 * The character's profile and a setter that merges a change onto the live copy (two saves in one tick both land). The
 * defaults, and no saving, until the character's name is known.
 */
export function useProfile(account: string | null, characterName: string, store: ProfileStore = browserProfiles): [CombatProfile, (change: Partial<CombatProfile>) => void] {
  const character = characterName.trim().toLowerCase();
  const owner = account && character ? `${account}\n${character}` : null;
  const subscribe = useCallback((fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  const get = useCallback(() => {
    if (!owner) return DEFAULT_PROFILE;
    let p = live.get(owner);
    if (!p) live.set(owner, (p = store.load(account!, character)));
    return p;
  }, [owner, account, character, store]);
  const profile = useSyncExternalStore(subscribe, get);
  useEffect(() => {
    if (!owner) return;
    return subscribeSaves(profileKey(account!, character), PROFILE_ORIGIN, (value) => {
      live.set(owner, readProfileFields({ ...DEFAULT_PROFILE }, (value ?? {}) as Record<string, unknown>));
      for (const fn of listeners) fn();
    });
  }, [owner, account, character]);
  const set = useCallback((change: Partial<CombatProfile>) => {
    if (!owner) return;
    const next = { ...get(), ...change };
    live.set(owner, next);
    store.save(account!, character, next);
    shareSave(profileKey(account!, character), next, PROFILE_ORIGIN);
    for (const fn of listeners) fn();
  }, [owner, account, character, store, get]);
  return [profile, set];
}

