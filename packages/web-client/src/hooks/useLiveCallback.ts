import { useMemo, useRef } from "react";

/** Calls whatever `ref` holds now. At module level, so the function keeps hold of the ref and of no render. */
const through = <A extends unknown[], R>(ref: { readonly current: (...args: A) => R }) => (...args: A): R => ref.current(...args);

/**
 * `useCallback` for a callback that refreshes during play (SYS-platform-beta/floorp-tab-memory): a new function when `deps`
 * change, as there, so a memo or an effect that reads it runs again, but every one of them runs the last render's `fn`.
 *
 * Why not `useCallback`: the closures a component makes in one render share one scope, and each keeps all of it. With two
 * callbacks that refresh on different things (the room; the money), each new one holds a render that holds the other's old
 * one, and so on back to the first: no render is ever freed. Travel's tab reached 17 GB that way.
 *
 * Not for a callback an effect's cleanup calls to finish with the old value (the last account's run): it would see the new one.
 */
export function useLiveCallback<A extends unknown[], R>(fn: (...args: A) => R, deps: readonly unknown[]): (...args: A) => R {
  const ref = useRef(fn);
  ref.current = fn;
  return useMemo(() => through(ref), deps); // eslint-disable-line react-hooks/exhaustive-deps -- the caller's deps
}
