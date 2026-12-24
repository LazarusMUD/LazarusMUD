import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useInterface } from "../mode.js";
import { syncSkinAttr } from "../../skins/index.js";
import { shareSave, useSharedSave } from "../../storage/storeSync.js";
import { DEFAULT_VELLUM, loadVellum, saveVellum, vellumKey, vellumPrefsOf, type Pages, type VellumPrefs } from "./vellum.js";

/** SYS-platform-beta/vellum-shell: the account's book preferences (vellum.ts). */
export interface VellumState extends VellumPrefs {
  set: (change: Partial<VellumPrefs>) => void;
}

const VellumContext = createContext<VellumState>({ ...DEFAULT_VELLUM, set: () => {} });

export function VellumProvider({ account, initial, children }: { account: string | null; initial?: Partial<VellumPrefs>; children: ReactNode }) {
  const [picked, setPicked] = useState(() => ({ account, prefs: { ...loadVellum(account), ...initial } }));
  const same = picked.account === account;
  const prefs = same ? picked.prefs : loadVellum(account);
  if (!same) setPicked({ account, prefs });
  // vellum-prefs-server-sync: an account part of the settings sync; the server's copy (or another tab's save) lands live.
  const origin = useSharedSave<unknown>(account ? vellumKey(account) : null, (v) => setPicked({ account, prefs: vellumPrefsOf(v) }));
  const latest = useRef(prefs);
  latest.current = prefs;
  const set = useCallback(
    (change: Partial<VellumPrefs>) => {
      const next = { ...latest.current, ...change };
      latest.current = next;
      saveVellum(account, next);
      shareSave(account ? vellumKey(account) : null, next, origin);
      setPicked({ account, prefs: next });
    },
    [account, origin],
  );
  const value = useMemo(() => ({ ...prefs, set }), [prefs, set]);
  return <VellumContext.Provider value={value}>{children}</VellumContext.Provider>;
}

export const useVellumState = () => useContext(VellumContext);

/**
 * The book is in force: the Lazarus interface on a desktop, or on a phone where the book's phone form exists (`phoneBook`: upright,
 * vellum-phone-layout). A phone held sideways keeps the phone screen (vellum-retire-15, main s794 pick a).
 */
export function useVellumBook(phone: boolean, phoneBook = false): boolean {
  const v = useVellumState();
  const lazarus = useInterface() === "lazarus";
  const on = lazarus && (!phone || phoneBook);
  useLayoutEffect(() => {
    if (!on) return;
    return holdBookLook(v.pages);
  }, [on, v.pages]);
  return on;
}

/**
 * The Lazarus lobby (U s805, owner "a vellum lobby makes a lot of sense"): an account on Lazarus sees the lobby in the book's
 * look on every device (phone held sideways included: the lobby has no book form to fall back to). Original keeps its lobby.
 */
export function useLobbyBook(): boolean {
  return useVellumBook(false);
}

// Every holder of the book's look (each character's book, the lobby) counts: the look stays while any of them is mounted, so a
// lobby closing over a character still in play never takes the book's look from it.
let bookHolders = 0;
function holdBookLook(pages: Pages): () => void {
  bookHolders++;
  document.documentElement.dataset.vellum = pages; // light, slate or dark (surfaces.css token sets)
  syncSkinAttr(); // data-skin="vellum": every surface opened from the book wears its look (skins/index.ts BOOK_SKIN)
  return () => {
    bookHolders--;
    if (bookHolders > 0) return;
    delete document.documentElement.dataset.vellum;
    syncSkinAttr();
  };
}
