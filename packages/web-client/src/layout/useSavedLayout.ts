import { useCallback, useState } from "react";
import { shareSave, useSharedSave } from "../storage/storeSync.js";
import { DEFAULT_SAVED, clearLayout, layoutKey, loadLayout, saveLayout, type SavedLayout } from "./saved.js";

/**
 * The account's layout (client-ui-spec §7.3): loaded and validated on sign-in, saved on every change.
 * `reset` forgets the saved copy, so modules added in a later update still land in their default slots.
 */
export function useSavedLayout(account: string | null): { layout: SavedLayout; update(next: SavedLayout): void; reset(): void } {
  const [held, setHeld] = useState(() => ({ account, layout: loadLayout(account) }));
  const layout = held.account === account ? held.layout : loadLayout(account);
  if (held.account !== account) setHeld({ account, layout });
  // Another mounted character's view changed the account's layout (companions.md §8 step 5).
  const key = account ? layoutKey(account) : null;
  const origin = useSharedSave<SavedLayout>(key, (next) => setHeld({ account, layout: next }));

  const update = useCallback(
    (next: SavedLayout) => {
      saveLayout(account, next);
      setHeld({ account, layout: next });
      shareSave(key, next, origin);
    },
    [account, key, origin],
  );
  const reset = useCallback(() => {
    clearLayout(account);
    setHeld({ account, layout: DEFAULT_SAVED });
    shareSave(key, DEFAULT_SAVED, origin);
  }, [account, key, origin]);
  return { layout, update, reset };
}
