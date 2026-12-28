import { useEffect, useRef } from "react";

/**
 * Same-tab store sync (companions.md §8 step 5). Paths, the loop settings, travel, key bindings and the layout are saved per
 * account as one whole object. With several characters' views mounted, each holds its own copy, so the last view to save
 * would undo the others' changes. Every save is announced with the saved value; the other views take that value as their
 * copy, so the next save from any view starts from it. The value travels in the event, not through storage, so a blocked
 * or full storage (private mode) still keeps the views in step.
 */
const EVENT = "lazarusmud:store-saved";

interface Saved {
  key: string;
  value: unknown;
  origin: object;
}

/** Announce that `origin` saved `value` under `key`. */
export function shareSave(key: string | null, value: unknown, origin: object): void {
  if (!key || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<Saved>(EVENT, { detail: { key, value, origin } }));
}

/**
 * The subscribers, by key, behind ONE window listener (SYS-platform-beta/headless-store-listeners, s494). A listener per
 * subscription made every save scan them all, and the headless worker, where each offline character's settings sync
 * subscribes a dozen keys, passed Node's 10-listener warning at the 11th character (s493 live pass).
 */
interface Sub {
  origin: object;
  apply: (key: string, value: unknown) => void;
}
const byKey = new Map<string, Set<Sub>>();
const byPrefix = new Map<string, Set<Sub>>();
let listeningOn: EventTarget | null = null;

function onSaved(event: Event): void {
  const detail = (event as CustomEvent<Saved>).detail;
  if (!detail || typeof detail.key !== "string") return;
  const run = (subs: Set<Sub> | undefined, rest: string) => {
    for (const sub of [...(subs ?? [])]) if (sub.origin !== detail.origin) sub.apply(rest, detail.value);
  };
  run(byKey.get(detail.key), detail.key);
  for (const [prefix, subs] of byPrefix) if (detail.key.startsWith(prefix)) run(subs, detail.key.slice(prefix.length));
}

function add(map: Map<string, Set<Sub>>, key: string, sub: Sub): () => void {
  if (listeningOn !== window) {
    listeningOn?.removeEventListener(EVENT, onSaved);
    window.addEventListener(EVENT, onSaved);
    listeningOn = window;
  }
  let subs = map.get(key);
  if (!subs) map.set(key, (subs = new Set()));
  subs.add(sub);
  return () => {
    subs.delete(sub);
    if (subs.size === 0 && map.get(key) === subs) map.delete(key);
  };
}

/** Subscriptions open now (tests: a closed view or headless character leaves none behind). */
export function saveSubscriptions(): number {
  let n = 0;
  for (const subs of [...byKey.values(), ...byPrefix.values()]) n += subs.size;
  return n;
}

/** Listen for other origins' saves of `key`; returns the unsubscribe. */
export function subscribeSaves(key: string, origin: object, apply: (value: unknown) => void): () => void {
  return add(byKey, key, { origin, apply: (_key, value) => apply(value) });
}

/**
 * Listen for other origins' saves of every key that starts with `prefix` (a per-character store: `prefix` + the name);
 * `apply` gets the rest of the key and the value. Returns the unsubscribe; a no-op outside a browser.
 */
export function subscribeSavesPrefix(prefix: string, origin: object, apply: (rest: string, value: unknown) => void): () => void {
  if (typeof window === "undefined") return () => {};
  return add(byPrefix, prefix, { origin, apply });
}

/**
 * Take another view's save of `key`: `apply` receives the value it saved. Returns this view's origin token, passed to
 * `shareSave` so a view never re-applies its own save.
 */
export function useSharedSave<T>(key: string | null, apply: (value: T) => void): object {
  const origin = useRef<object>({}).current;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    if (!key) return;
    return subscribeSaves(key, origin, (value) => applyRef.current(value as T));
  }, [key, origin]);
  return origin;
}
