import { useCallback, useState } from "react";
import type { PanelView } from "./registry.js";

const KEY = "mmud.panelView";
const VIEWS: readonly PanelView[] = ["party", "online", "session"];

/** The folded Session/Online pick, kept on this device (owner s629: a folded Session opens on the tab picked last). */
const FOLD_KEY = "lazarusmud.foldTab";
const FOLD_VIEWS: readonly PanelView[] = ["online", "session"];

function read(store: () => Storage, key: string, views: readonly PanelView[]): PanelView | null {
  try {
    const v = store().getItem(key) as PanelView | null;
    return v && views.includes(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * The shared panel's tab the player picked by hand (owner s528: Party is shown on joining a party, and a manual switch is
 * remembered for the session). null = never picked, so Party. Kept in sessionStorage: a per-tab convenience that can be absent.
 * The second value is the last Online/Session pick on this device (localStorage, owner s629), which `resolveView` falls back
 * to outside a party, so a folded Session opens where the player left it after a reload.
 */
export function usePanelView(): [PanelView | null, (v: PanelView) => void, PanelView | null] {
  const [chosen, set] = useState<PanelView | null>(() => read(() => sessionStorage, KEY, VIEWS));
  const [remembered, setRemembered] = useState<PanelView | null>(() => read(() => localStorage, FOLD_KEY, FOLD_VIEWS));
  const choose = useCallback((v: PanelView) => {
    set(v);
    try {
      sessionStorage.setItem(KEY, v);
    } catch {
      /* private window: the pick lasts until reload */
    }
    if (!FOLD_VIEWS.includes(v)) return;
    setRemembered(v);
    try {
      localStorage.setItem(FOLD_KEY, v);
    } catch {
      /* blocked store: the session pick still holds */
    }
  }, []);
  return [chosen, choose, remembered];
}
