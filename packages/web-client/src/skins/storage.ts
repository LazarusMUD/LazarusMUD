/**
 * The skin preference, per account, in browser storage (client-ui-spec §7.3) until
 * SYS-platform-beta/save-compat gives it an account column. Every access is guarded: storage
 * can be missing, blocked or full, and the client then falls back to the default skin.
 */
export const skinKey = (account: string) => `lazarusmud.skin.${account}`;

/** The saved skin id for `account`, or null when there is none or storage can't be read. */
export function loadSkinId(account: string | null, storage: () => Storage = () => localStorage): string | null {
  if (!account) return null;
  try {
    return storage().getItem(skinKey(account));
  } catch {
    return null;
  }
}

/** Saves the choice; a storage failure is ignored (the switch still applies for this page). */
export function saveSkinId(account: string | null, id: string, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(skinKey(account), id);
  } catch {
    // Private mode, blocked site data or a full quota: keep the in-memory choice only.
  }
}
