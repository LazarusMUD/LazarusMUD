import { useCallback, useEffect, useRef, useState } from "react";
import type { Rank } from "./companions.js";
import { shareSave, useSharedSave } from "../storage/storeSync.js";

/** Each character's group rank (§3.4: an alt sets FRONTRANK/MIDRANK/BACKRANK from its own settings), by lower-cased given name. */
export const ranksKey = (account: string) => `lazarusmud.companions.ranks.${account}`;

const RANKS: readonly Rank[] = ["front", "mid", "back"];

export function loadRanks(account: string | null, storage: () => Storage = () => localStorage): Record<string, Rank> {
  if (!account) return {};
  try {
    const raw: unknown = JSON.parse(storage().getItem(ranksKey(account)) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, Rank] => RANKS.includes(e[1] as Rank)));
  } catch {
    return {}; // storage blocked or garbled: every character mid rank
  }
}

/**
 * The account's ranks and a setter that saves them. Saves go on the store bus for the server sync (settings-sync-scope-rest),
 * and the server's copy comes back on it.
 */
export function useRanks(account: string | null): [Record<string, Rank>, (name: string, rank: Rank) => void] {
  const [ranks, setRanks] = useState(() => loadRanks(account));
  useEffect(() => setRanks(loadRanks(account)), [account]);
  const origin = useSharedSave<unknown>(account ? ranksKey(account) : null, (value) => setRanks(loadRanks(account, () => ({ getItem: () => JSON.stringify(value) }) as unknown as Storage)));
  // The save goes out beside the state change, never inside its updater: another mounted view (the Invites settings and the
  // Characters list both hold the ranks) takes it at once.
  const latest = useRef(ranks);
  latest.current = ranks;
  const set = useCallback((name: string, rank: Rank) => {
    const next = { ...latest.current, [name]: rank };
    latest.current = next;
    setRanks(next);
    try {
      if (account) localStorage.setItem(ranksKey(account), JSON.stringify(next));
    } catch {
      // storage blocked: the rank holds for this page only
    }
    shareSave(account ? ranksKey(account) : null, next, origin);
  }, [account, origin]);
  return [ranks, set];
}
