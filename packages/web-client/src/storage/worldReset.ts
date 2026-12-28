import { useEffect, useRef } from "react";

/**
 * SYS-platform-beta/reset-world step 4: the server names the world its characters belong to (`lastReset` in the settings `all`
 * reply; absent when it was never reset or switched). When the name is not the one this browser last saw, in either direction (a restored backup
 * can take it away), everything kept here for a character belongs to one that is gone: it is forgotten before the sync runs,
 * which would otherwise upload it to a new character of the same name. What is the account's or the device's stays.
 * `cli.js wipe --all` does not set a new name yet (SYS-platform-beta/wipe-all-keeps-browser-settings).
 *
 * `STORED` names every key the client keeps. `worldReset.test.ts` reads the source for keys and writes and goes red on one that
 * is not named here, so a new store has to say whose it is.
 */

/**
 * Whose a key's value is:
 * - `character`: one key per character (or an account's whole store by character): the key goes.
 * - `characterOfAccount`: prefix + account + "." + character: goes; the older account-wide copy (no character) is the account's.
 *   An account name may hold a "." too (net/server/auth.ts has no rule on it): its older copy then reads as a character's and
 *   goes, never the other way round.
 * - `slices`: an account's store with fields kept by character: those fields go (`fields`).
 * - `owed`: the sync's list of parts still to send: the characters' entries go, the account's stay.
 * - `account`, `device`: kept.
 */
export type Holds = "character" | "characterOfAccount" | "slices" | "owed" | "account" | "device";

export interface StoredKey {
  key: string;
  holds: Holds;
  /** `slices`: the fields that are kept by character name. */
  fields?: readonly string[];
}

/** The browser's key for the world it last saw. */
export const WORLD_KEY = "lazarusmud.world";

/** Every stored key, in local and tab storage: a prefix when it ends in "." or ":", else the whole key. The longest match names a key. */
export const STORED: readonly StoredKey[] = [
  // the parts kept on the server too (serverSettings.ts PARTS)
  { key: "lazarusmud.profile.", holds: "characterOfAccount" },
  { key: "lazarusmud.automation.", holds: "characterOfAccount" },
  { key: "lazarusmud.paths.", holds: "characterOfAccount" },
  { key: "lazarusmud.travel.", holds: "slices", fields: ["profiles", "pins", "lastLoop"] },
  { key: "lazarusmud.actions.", holds: "slices", fields: ["characters"] },
  { key: "lazarusmud.danger.", holds: "character" },
  { key: "lazarusmud.found-exits.", holds: "character" },
  { key: "lazarusmud.quest-floors.", holds: "character" },
  { key: "lazarusmud.key-drops.", holds: "character" },
  { key: "lazarusmud.death.", holds: "character" },
  { key: "lazarusmud.gear.", holds: "character" },
  { key: "lazarusmud.yields.", holds: "character" },
  { key: "lazarusmud.prices.", holds: "character" },
  { key: "lazarusmud.sync.", holds: "owed" },
  // a character's, on this device only
  { key: "lazarusmud.inplay.", holds: "character" },
  { key: "lazarusmud.chat.", holds: "character" },
  { key: "lazarusmud.chat-seen.", holds: "character" },
  { key: "lazarusmud.vellum.shortbar.", holds: "character" },
  { key: "lazarusmud.vellum.starter.", holds: "character" },
  { key: "lazarusmud.vellum.spellsSeen.", holds: "character" },
  { key: "lazarusmud.partyBank.", holds: "character" },
  { key: "travel.reloadRun.", holds: "character" },
  { key: "lazarusmud.companions.mounted.", holds: "character" },
  // the account's
  { key: "lazarusmud.keybinds.", holds: "account" },
  { key: "lazarusmud.companions.ranks.", holds: "account" },
  { key: "lazarusmud.onboarding.", holds: "account" },
  { key: "lazarusmud.mapStyle.", holds: "account" },
  { key: "lazarusmud.interface.", holds: "account" },
  { key: "lazarusmud.actionMode.", holds: "account" },
  { key: "lazarusmud.vellum.", holds: "account" },
  { key: "lazarusmud.layout.", holds: "account" },
  { key: "lazarusmud.skin.", holds: "account" },
  { key: "lazarusmud.avatars.", holds: "account" },
  { key: "lazarusmud.chat-shown.", holds: "account" },
  { key: "lazarusmud.chat-window.", holds: "account" },
  { key: "bugOutbox:", holds: "account" },
  // this browser's or this tab's
  { key: WORLD_KEY, holds: "device" },
  { key: "lazarusmud.mapStyle", holds: "device" },
  { key: "lazarusmud.appIcon", holds: "device" },
  { key: "lazarusmud.awayAlerts", holds: "device" },
  { key: "lazarusmud.foldTab", holds: "device" },
  { key: "lazarusmud.minimapZoom", holds: "device" },
  { key: "lazarusmud.vellum.mapZoom", holds: "device" },
  { key: "lazarusmud.packNumbers.shown", holds: "device" },
  { key: "lazarusmud.sleepNoticeSeen", holds: "device" },
  { key: "lazarusmud.debugTravel", holds: "device" },
  { key: "lazarusmud.fixtures", holds: "device" }, // the world's placed items, by room
  { key: "lazarus.originals", holds: "device" }, // checked against the server's hash
  { key: "mmud.panelView", holds: "device" },
  { key: "mmud.leftPoint", holds: "device" }, // names a server stream; a restarted server knows none of them
  { key: "wsDrop", holds: "device" },
  { key: "session", holds: "device" },
  { key: "username", holds: "device" },
  { key: "authMode", holds: "device" },
  { key: "codeStep", holds: "device" },
  { key: "deviceKeys", holds: "device" },
  { key: "turnstileInfo", holds: "device" },
  { key: "keepSignedIn", holds: "device" },
];

const isPrefix = (s: StoredKey) => /[.:]$/.test(s.key);

/** The entry that names `key`; null = none does (it is never touched). */
export const storedKey = (key: string): StoredKey | null =>
  STORED.reduce<StoredKey | null>((best, s) =>
    ((isPrefix(s) ? key.startsWith(s.key) : key === s.key) && s.key.length > (best?.key.length ?? -1) ? s : best), null);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The value `s` keeps for a key's text once its characters are gone; null = the key goes. */
function without(s: StoredKey, rest: string, text: string): string | null {
  if (s.holds === "account" || s.holds === "device") return text;
  if (s.holds === "character") return null;
  if (s.holds === "characterOfAccount") return rest.includes(".") ? null : text;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null; // garbled: every reader takes it as nothing
  }
  if (s.holds === "owed") return Array.isArray(v) ? JSON.stringify(v.filter((id) => typeof id === "string" && id.startsWith("\n"))) : null;
  if (!isObj(v)) return null;
  const out = { ...v };
  for (const f of s.fields ?? []) delete out[f];
  return JSON.stringify(out);
}

/** Forgets every character's stores in `storage`, for every account of this browser. */
export function forgetCharacters(storage: Storage): void {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k): k is string => k !== null);
  for (const key of keys) {
    const s = storedKey(key);
    const text = s && storage.getItem(key);
    if (!s || text === null) continue;
    const next = without(s, key.slice(s.key.length), text);
    if (next === null) storage.removeItem(key);
    else if (next !== text) storage.setItem(key, next);
  }
}

const readers = new Set<() => void>();
let forgotten = 0;

/** Runs `fn` after the characters' stores were forgotten: a view or a module's copy reads its store again. Returns the unsubscribe. */
export function onForgotten(fn: () => void): () => void {
  readers.add(fn);
  return () => void readers.delete(fn);
}

/** `onForgotten` for a mounted view (the latest `fn` runs). */
export function useForgotten(fn: () => void): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => onForgotten(() => latest.current()), []);
}

/** How many times this page forgot: something read before the last one is the old world's. */
export const timesForgotten = () => forgotten;

function readWorld(storage: () => Storage): string | null {
  try {
    return storage().getItem(WORLD_KEY);
  } catch {
    return null;
  }
}

/**
 * The world this page's own copies (module caches, mounted views) were read in: another tab may have met the new one and
 * cleaned the storage while this page still holds the old characters in memory.
 */
let pageWorld = readWorld(() => localStorage);

/**
 * The server named its world (undefined: never reset). Forgets the characters' stores when it is not the one this browser, or
 * this page, last saw; returns whether it did. The name is written last, so a page closed in between does it again.
 */
export function meetWorld(lastReset: string | undefined, storage: () => Storage): boolean {
  const now = lastReset ?? null;
  const seen = readWorld(storage);
  if (seen === now && pageWorld === now) return false;
  try {
    forgetCharacters(storage());
    if (typeof sessionStorage !== "undefined") forgetCharacters(sessionStorage);
    if (now === null) storage().removeItem(WORLD_KEY);
    else storage().setItem(WORLD_KEY, now);
  } catch {
    // Storage blocked: nothing is kept there; this page's copies are still read again below.
  }
  pageWorld = now;
  forgotten++;
  for (const fn of [...readers]) fn();
  return true;
}
