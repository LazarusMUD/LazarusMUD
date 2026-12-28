/**
 * The per-character store of learned quest floors (`nav/questLearn.ts`; `SYS-platform-beta/nav-quest-step-earned`), kept like the
 * found secret exits (`nav/secrets.ts`): in this browser's storage, and on the server as the character's `quest` part
 * (`storage/serverSettings.ts`), so it survives a reload and follows the character to another device. Floors only rise.
 */

import { onForgotten } from "../storage/worldReset.js";
import { useSyncExternalStore } from "react";
import { QUEST_ABILITIES, type QuestFloors } from "@lazarus/automation/nav/questLearn";
import { shareSave, subscribeSavesPrefix } from "../storage/storeSync.js";

/** The store's key prefix (+ the lower-cased name): kept on the server too (`storage/serverSettings.ts`, part `quest`). */
export const QUEST_KEY = "lazarusmud.quest-floors.";
const cache = new Map<string, QuestFloors>();
const listeners = new Set<() => void>();
const ORIGIN = {};
const owner = (character: string) => character.trim().toLowerCase();
const EMPTY: QuestFloors = {};

/** A stored value read back: ability -> stage, both whole numbers, the ability one of the quest ones. */
export function parseFloors(raw: unknown): QuestFloors {
  const out: Record<number, number> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const a = Number(k);
      if (QUEST_ABILITIES.has(a) && typeof v === "number" && Number.isInteger(v) && v > 0) out[a] = v;
    }
  }
  return out;
}

subscribeSavesPrefix(QUEST_KEY, ORIGIN, (who, value) => {
  cache.set(who, parseFloors(value));
  listeners.forEach((l) => l());
});
// reset-world: after a world reset the characters' stores are gone, and this page's copies with them.
onForgotten(() => {
  cache.clear();
  listeners.forEach((l) => l());
});

export function getQuestFloors(character: string): QuestFloors {
  const who = owner(character);
  if (!who) return EMPTY;
  let floors = cache.get(who);
  if (!floors) {
    try {
      const raw = localStorage.getItem(QUEST_KEY + who);
      floors = parseFloors(raw ? JSON.parse(raw) : {});
    } catch {
      floors = {};
    }
    cache.set(who, floors);
  }
  return floors;
}

/** Raises the character's floors by what the game just showed. A new object (and a re-render) only when one rose. */
export function learnQuestFloors(character: string, learned: readonly [number, number][]): void {
  const who = owner(character);
  if (!who || !learned.length) return;
  const now = getQuestFloors(who);
  const next: Record<number, number> = { ...now };
  let rose = false;
  for (const [ability, floor] of learned) {
    if (floor > (next[ability] ?? 0)) {
      next[ability] = floor;
      rose = true;
    }
  }
  if (!rose) return;
  cache.set(who, next);
  try {
    localStorage.setItem(QUEST_KEY + who, JSON.stringify(next));
  } catch {
    // Storage blocked: the floors last this page load only.
  }
  shareSave(QUEST_KEY + who, next, ORIGIN);
  listeners.forEach((l) => l());
}

export function useQuestFloors(character: string): QuestFloors {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => getQuestFloors(character),
  );
}
