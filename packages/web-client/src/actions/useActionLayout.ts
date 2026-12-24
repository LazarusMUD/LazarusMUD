import { createContext, useCallback, useContext, useState } from "react";
import { shareSave, useSharedSave } from "../storage/storeSync.js";
import { useForgotten } from "../storage/worldReset.js";
import { actionsKey, layoutOf, loadStore, ownerOf, saveStore, type ActionLayout, type ActionStore } from "./layout.js";

/**
 * The character's Actions layout (`SYS-platform-beta/client-actions-editor`), loaded from the account's store and saved on
 * every change. The panel, the phone row and the editor each hold a copy; a save from one reaches the others
 * (`storage/storeSync.ts`). Before `st` has given the character's name nothing is saved and the default shows.
 */
export function useActionLayout(account: string | null, characterName: string): [ActionLayout, (next: ActionLayout) => void] {
  const [held, setHeld] = useState(() => ({ account, store: loadStore(account) }));
  const store: ActionStore = held.account === account ? held.store : loadStore(account);
  if (held.account !== account) setHeld({ account, store });
  const origin = useSharedSave<ActionStore>(account ? actionsKey(account) : null, (next) => setHeld({ account, store: next }));
  useForgotten(() => setHeld({ account, store: loadStore(account) }));
  const owner = ownerOf(characterName);

  const update = useCallback(
    (next: ActionLayout) => {
      if (!owner) return;
      const saved: ActionStore = { v: 1, characters: { ...store.characters, [owner]: next } };
      saveStore(account, saved);
      setHeld({ account, store: saved });
      shareSave(account ? actionsKey(account) : null, saved, origin);
    },
    [account, owner, origin, store],
  );
  return [layoutOf(store, characterName), update];
}

/** Opens the Actions editor (the panel's gear and Settings → Actions); null where there is no editor to open. */
export const ActionsEditorContext = createContext<(() => void) | null>(null);
export const useOpenActionsEditor = () => useContext(ActionsEditorContext);

/** Switches to the next character in the window (CharacterView `onNextCharacter`); null with fewer than two characters. */
export const NextCharacterContext = createContext<(() => void) | null>(null);
export const useNextCharacter = () => useContext(NextCharacterContext);
/** Step Back (travel-step-back): stops the run and goes to the previous room on the trail; null until there is one. */
export const StepBackContext = createContext<(() => void) | null>(null);
export const useStepBack = () => useContext(StepBackContext);
