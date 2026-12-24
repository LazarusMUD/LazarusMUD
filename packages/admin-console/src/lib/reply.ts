// SYS-platform-beta/admin-console-reply-unchecked: every reply the console reads from the console server or an admin CLI
// verb is checked against a guard before a page uses it, so a reply in another shape (an older or newer engine, an error
// printed as text) stops at the read with one plain message instead of breaking a page later.
//
// A guard checks what the page reads: the fields it uses and their kinds. Objects stay open (extra fields pass), so a newer
// engine that adds a field still reads; a field the guard marks optional may be absent. Build guards from the parts below
// and declare each with its type (`const isX: Guard<X> = shape({...})`) so the compiler holds the guard to the type.

/** A check that a value is a T. `what` names the kind in a failure. */
export type Guard<T> = (v: unknown) => v is T;
/** The type a guard checks for. */
export type Guarded<G> = G extends Guard<infer T> ? T : never;

export const isStr: Guard<string> = (v): v is string => typeof v === "string";
export const isNum: Guard<number> = (v): v is number => typeof v === "number" && Number.isFinite(v);
export const isBool: Guard<boolean> = (v): v is boolean => typeof v === "boolean";
/** Anything: for a field the page passes on without reading (it narrows it itself). */
export const isAny: Guard<unknown> = (v): v is unknown => true;
/** A plain JSON object (not null, not an array). */
export const isObj: Guard<Record<string, unknown>> = (v): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** May be absent (undefined). */
export const opt = <T>(g: Guard<T>): Guard<T | undefined> => (v): v is T | undefined => v === undefined || g(v);
/** May be null. */
export const nul = <T>(g: Guard<T>): Guard<T | null> => (v): v is T | null => v === null || g(v);
/** May be absent or null. */
export const optNul = <T>(g: Guard<T>): Guard<T | null | undefined> => (v): v is T | null | undefined => v == null || g(v);
/** An array whose every element passes. */
export const arrOf = <T>(g: Guard<T>): Guard<T[]> => (v): v is T[] => Array.isArray(v) && v.every((x) => g(x));
/** One of a fixed set of literals. */
export const lit = <const L extends readonly (string | number | boolean | null)[]>(...ls: L): Guard<L[number]> =>
  (v): v is L[number] => ls.includes(v as L[number]);
/** Passes when any of the guards passes. */
export function either<A, B>(a: Guard<A>, b: Guard<B>): Guard<A | B>;
export function either<A, B, C>(a: Guard<A>, b: Guard<B>, c: Guard<C>): Guard<A | B | C>;
export function either(...gs: Guard<unknown>[]): Guard<unknown> {
  return (v): v is unknown => gs.some((g) => g(v));
}
/** A record whose every value passes. */
export const recordOf = <T>(g: Guard<T>): Guard<Record<string, T>> => (v): v is Record<string, T> =>
  isObj(v) && Object.values(v).every((x) => g(x));

/** A nested object the page only passes on or narrows itself: checked to be an object, typed as T. Each use says why. */
export const looseObj = <T extends object>(): Guard<T> => isObj as unknown as Guard<T>;

type Fields = Record<string, Guard<unknown>>;
type OptKeys<S extends Fields> = { [K in keyof S]: undefined extends Guarded<S[K]> ? K : never }[keyof S];
type ReqKeys<S extends Fields> = Exclude<keyof S, OptKeys<S>>;
type Flat<T> = { [K in keyof T]: T[K] };
/** The object type a shape checks: a field whose guard accepts undefined is optional. */
export type Shape<S extends Fields> = Flat<{ [K in ReqKeys<S>]: Guarded<S[K]> } & { [K in OptKeys<S>]?: Guarded<S[K]> }>;

/** An object with these fields (extra fields pass). */
export const shape = <S extends Fields>(fields: S): Guard<Shape<S>> => (v): v is Shape<S> =>
  isObj(v) && Object.entries(fields).every(([k, g]) => g(v[k]));

/** The words a page shows when a reply fails its guard. */
export const replyError = (what: string): string =>
  `The reply to "${what}" was not in a form this console reads. Reload the page; if it stays, update on Server › Updates.`;

/** `v` as a T, or throw the plain reply error naming `what` (the verb or route). */
export function checked<T>(v: unknown, g: Guard<T>, what: string): T {
  if (!g(v)) throw new Error(replyError(what));
  return v;
}

/** JSON text (a queued verb's `result`) parsed and checked; null when absent or not JSON, throws when the shape is wrong. */
export function parsedAs<T>(s: string | null | undefined, g: Guard<T>, what: string): T | null {
  if (s == null) return null;
  let v: unknown;
  try {
    v = JSON.parse(s) as unknown;
  } catch {
    return null;
  }
  return checked(v, g, what);
}

/** A queued verb's reply: `result` is null until the game server has run it. */
export interface Queued { id: number; result: string | null }
export const isQueued: Guard<Queued> = shape({ id: isNum, result: nul(isStr) });
