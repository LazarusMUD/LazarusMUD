/**
 * The keys each monster was seen to drop, per character (SYS-platform-beta/travel-key-detour B, LOOPDROPS `seen`; owner s643:
 * remembered across sittings, like the seen loot). Kept like the learned quest floors (`nav/questStore.ts`): in this browser's
 * storage, and on the server as the character's `keyDrops` part (`storage/serverSettings.ts`). Only grows.
 */

import { onForgotten } from "../storage/worldReset.js";
import { shareSave, subscribeSavesPrefix } from "../storage/storeSync.js";

/** Monster (lower-cased) -> the keys (lower-cased) this character saw it drop. */
export type KeyDrops = Readonly<Record<string, readonly string[]>>;

/** The store's key prefix (+ the lower-cased name): kept on the server too (part `keyDrops`). */
export const KEY_DROPS_KEY = "lazarusmud.key-drops.";
const cache = new Map<string, KeyDrops>();
const ORIGIN = {};
const owner = (character: string) => character.trim().toLowerCase();
const EMPTY: KeyDrops = {};
/** Past this many monsters the store keeps no more (a bound on the part's size; a world has far fewer key droppers). */
// cap: internal bounds the synced keyDrops part (200 x ~60 B, far under the 2 MiB account blob); a world has far fewer key droppers
const MAX_MONSTERS = 200;

/** A stored value read back: monster -> key names, strings only, lower-cased. */
export function parseKeyDrops(raw: unknown): KeyDrops {
  const out: Record<string, string[]> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [m, items] of Object.entries(raw)) {
      if (!Array.isArray(items)) continue;
      const keys = [...new Set(items.filter((i): i is string => typeof i === "string" && i.trim() !== "").map((i) => i.toLowerCase()))];
      if (keys.length) out[m.toLowerCase()] = keys;
    }
  }
  return out;
}

subscribeSavesPrefix(KEY_DROPS_KEY, ORIGIN, (who, value) => {
  cache.set(who, parseKeyDrops(value));
});
// reset-world: after a world reset the characters' stores are gone, and this page's copies with them.
onForgotten(() => cache.clear());

export function getKeyDrops(character: string, storage: () => Storage = () => localStorage): KeyDrops {
  const who = owner(character);
  if (!who) return EMPTY;
  let drops = cache.get(who);
  if (!drops) {
    try {
      const raw = storage().getItem(KEY_DROPS_KEY + who);
      drops = parseKeyDrops(raw ? JSON.parse(raw) : {});
    } catch {
      drops = {};
    }
    cache.set(who, drops);
  }
  return drops;
}

/** Notes that `monster` dropped `item` where this character saw it; saved only when it is new. */
export function learnKeyDrop(character: string, monster: string, item: string, storage: () => Storage = () => localStorage): void {
  const who = owner(character);
  const m = monster.trim().toLowerCase();
  const k = item.trim().toLowerCase();
  if (!who || !m || !k) return;
  const now = getKeyDrops(who, storage);
  if (now[m]?.includes(k) || (!now[m] && Object.keys(now).length >= MAX_MONSTERS)) return;
  const next = { ...now, [m]: [...(now[m] ?? []), k] };
  cache.set(who, next);
  try {
    storage().setItem(KEY_DROPS_KEY + who, JSON.stringify(next));
  } catch {
    // Storage blocked: the drops last this page load only.
  }
  shareSave(KEY_DROPS_KEY + who, next, ORIGIN);
}
