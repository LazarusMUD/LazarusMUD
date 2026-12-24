import { useCallback, useEffect, useState } from "react";
import { shareSave, useSharedSave } from "../storage/storeSync.js";

/** Whether the account has seen the welcome card (client-onboarding): `{v:1,seen:true}`, kept in the synced settings. */
export const onboardingKey = (account: string) => `lazarusmud.onboarding.${account}`;

export function loadSeen(account: string | null, storage: () => Storage = () => localStorage): boolean {
  if (!account) return false;
  try {
    const raw: unknown = JSON.parse(storage().getItem(onboardingKey(account)) ?? "null");
    return !!raw && typeof raw === "object" && (raw as { seen?: unknown }).seen === true;
  } catch {
    return false; // storage blocked or garbled: unseen
  }
}

/**
 * The welcome card shows once the server's copy has arrived and says unseen. Before that, "unseen" is only a guess:
 * a returning player on a fresh device must not get the card for a moment.
 */
export function showWelcome(synced: boolean, seen: boolean, active: boolean): boolean {
  return active && synced && !seen;
}

/**
 * The account's seen flag and a setter. Saves go on the store bus for the server sync, and the server's copy comes back
 * on it. The flag is read again whenever `synced` turns true, because the server's copy is written to storage just before.
 */
export function useOnboardingSeen(account: string | null, synced: boolean): [boolean, () => void] {
  const [seen, setSeen] = useState(() => loadSeen(account));
  useEffect(() => setSeen(loadSeen(account)), [account, synced]);
  const origin = useSharedSave<unknown>(account ? onboardingKey(account) : null, (value) => {
    setSeen(loadSeen(account, () => ({ getItem: () => JSON.stringify(value) }) as unknown as Storage));
  });
  const markSeen = useCallback(() => {
    setSeen(true);
    if (!account) return;
    const value = { v: 1, seen: true };
    try {
      localStorage.setItem(onboardingKey(account), JSON.stringify(value));
    } catch {
      // storage blocked: seen for this page only
    }
    shareSave(onboardingKey(account), value, origin);
  }, [account, origin]);
  return [seen, markSeen];
}
