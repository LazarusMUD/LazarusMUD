/**
 * SYS-platform-beta/client-message-validator (audit s503): a client frame is checked against the `ClientMessage` union before
 * any handler sees it. An unknown `type`, a missing required field or a field of the wrong kind rejects the whole frame; a
 * field the union doesn't name is dropped (a tolerant reader: an old tab's retired field must not refuse the request), and
 * the server logs the dropped names once per connection. Fields typed `unknown` in the union (a party signal, an offline spec, a push subscription,
 * a bug report's automation snapshot) are passed on as they came: their own handlers check them. So is `resume`'s `drop`:
 * a diagnostic only, so a malformed one is dropped by its handler and the resume goes on (heartbeat.test.ts).
 *
 * The schema below is tied to the union at compile time (`SchemaMatchesUnion`): adding a message type or a field to
 * `ClientMessage` without adding it here fails the typecheck, and so does a field here the union doesn't have.
 */
import type { ClientMessage } from "./messages.js";

/** A field's kind: `s` string, `n` whole number (every number a client sends is an id, a count, a slot, a stat or a version), `b` boolean, `u` anything, `[...]` one of these strings, `s[]` string list, `n[]` whole-number list, or a nested object. */
type Kind = "s" | "n" | "b" | "u" | "s[]" | "n[]" | readonly string[] | { readonly [field: string]: Field };
/** A field: its kind, and whether it may be left out. */
type Field = Kind | { readonly opt: Kind };
type Fields = { readonly [field: string]: Field };
/** A type with one shape, or one shape per value of a discriminating field (`op`). */
type Spec = Fields | { readonly by: string; readonly variants: { readonly [value: string]: Fields } };

const opt = <K extends Kind>(k: K) => ({ opt: k }) as const;
const os = opt("s");
const on = opt("n");
const ob = opt("b");

const STATS = { str: "n", int: "n", wil: "n", agi: "n", hea: "n", chr: "n" } as const;
const TURNSTILE = { turnstileToken: os, turnstileUnavailable: ob } as const;
const ENTER = { enter: ob, slot: on, offlineAck: ob, beats: ob } as const;
const SHEET = { givenName: "s", familyName: "s", gender: "n", stats: STATS, hairLength: "s", hairColor: "s", eyeColor: "s" } as const;

const SCHEMA = {
  auth: {
    name: "s", password: "s", originalsHash: os, mode: ["create", "login"], invite: os, ...ENTER, email: os, notices: ob,
    privacyVersion: on, replaces: os, deviceKey: os, keep: ob, ...TURNSTILE,
  },
  code: { action: ["confirm", "resend", "address", "cancel"], ticket: "s", code: os, email: os, ...ENTER, keep: ob },
  resume: {
    name: "s", token: "s", originalsHash: os, ...ENTER, drop: opt("u"), last: opt({ stream: "s", seq: "n" }), ...TURNSTILE,
  },
  deleteCharacter: { name: "s", token: "s", slot: "n", password: os },
  menu: { name: "s", token: "s", view: ["topten", "gangs", "who", "help", "helpindex"], topic: os },
  logout: { name: os, token: os },
  command: { text: "s" },
  beat: {},
  characters: {},
  dropsQuery: { monsters: "s[]", ids: opt("n[]") },
  deathsQuery: {},
  recover: { name: "s", code: "s", newPassword: "s", ...TURNSTILE },
  signupInfo: {},
  serverFacts: {},
  forgotPassword: { email: "s", ...TURNSTILE },
  emailLink: { action: ["verify", "unsubscribe", "reset"], token: "s", newPassword: os },
  avatarCosmetics: { beard: os },
  packNumbers: { on: "b" },
  query: {
    by: "what",
    variants: { statSheet: {}, shop: {}, spellBook: {}, bankBook: {}, pack: { line: ob }, room: { line: "b" }, wound: { line: "b", name: "s" }, itemDesc: { from: ["pack", "shop"], name: "s" } },
  },
  partySignal: { to: os, signal: "u" },
  runnerEvent: { reason: "s" },
  ignore: { action: ["list", "add", "remove"], name: os },
  settings: {
    by: "op",
    variants: {
      get: {},
      put: { scope: ["character", "account"], part: "s", value: "s", world: os, index: on, count: on },
    },
  },
  offline: { by: "op", variants: { get: {}, go: { spec: "u" } } },
  push: { by: "op", variants: { get: { endpoint: os }, subscribe: { sub: "u" }, unsubscribe: { endpoint: "s" } } },
  account: {
    name: os, token: os,
    action: [
      "info", "changePassword", "signOutOthers", "revokeDevice", "newRecoveryCode", "deleteAccount", "cancelDelete", "requests", "requestsSeen",
      "request", "setEmail", "confirmEmail", "resendEmailCode", "cancelEmailChange", "setNotices", "removeEmail", "acceptPrivacy",
      "exportData",
    ],
    code: os, version: on, password: os, email: os, on: ob, newPassword: os, device: os, confirmName: os,
    kind: opt(["account", "password", "player", "other"]), text: os, contact: os, marks: opt("s[]"),
  },
  bugReport: {
    text: "s", ref: os,
    client: opt({
      skin: os, viewport: os, userAgent: os, build: os, recentLines: opt("s[]"), automation: opt("u"), queued: ob, writtenAt: os,
    }),
  },
  statEditorSubmit: SHEET,
  statEditorQuit: {},
  creationSubmit: { raceId: "n", classId: "n", lawful: "b", ...SHEET, beard: os },
  nameCheck: { givenName: "s", familyName: "s" },
} as const satisfies Record<ClientMessage["type"], Spec>;

// ---- compile-time tie to the union: every message's fields, no more and no fewer ----
type KeysOf<T> = T extends unknown ? keyof T : never;
type SpecKeys<S> = S extends { by: infer B extends string; variants: infer V } ? B | KeysOf<V[keyof V]> : keyof S;
type Msg<K> = Extract<ClientMessage, { type: K }>;
type Mismatch = {
  [K in ClientMessage["type"]]: [Exclude<KeysOf<Msg<K>>, "type">] extends [SpecKeys<(typeof SCHEMA)[K]>]
    ? [SpecKeys<(typeof SCHEMA)[K]>] extends [Exclude<KeysOf<Msg<K>>, "type">] ? never : K
    : K;
}[ClientMessage["type"]];
/** `never` while the schema and the union name the same fields; a type name here is one that differs. */
export type SchemaMatchesUnion = Mismatch;
const schemaMatchesUnion: [Mismatch] extends [never] ? true : Mismatch = true;
void schemaMatchesUnion;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What reading a frame gives: the cleaned value, or null when it is refused; `stripped` collects the dropped field paths. */
function readKind(kind: Kind, v: unknown, path: string, stripped: string[]): { ok: true; value: unknown } | null {
  if (kind === "u") return { ok: true, value: v };
  if (kind === "s") return typeof v === "string" ? { ok: true, value: v } : null;
  if (kind === "n") return Number.isInteger(v) ? { ok: true, value: v } : null;
  if (kind === "b") return typeof v === "boolean" ? { ok: true, value: v } : null;
  if (kind === "s[]") return Array.isArray(v) && v.every((x) => typeof x === "string") ? { ok: true, value: v } : null;
  if (kind === "n[]") return Array.isArray(v) && v.every((x) => Number.isInteger(x)) ? { ok: true, value: v } : null;
  if (Array.isArray(kind)) return typeof v === "string" && (kind as readonly string[]).includes(v) ? { ok: true, value: v } : null;
  if (!isObject(v)) return null;
  const out = readFields(kind as Fields, v, [], `${path}.`, stripped);
  return out ? { ok: true, value: out } : null;
}

/** The known fields of `v`, checked and copied; a field the schema doesn't name is left out and its path noted. */
function readFields(fields: Fields, v: Record<string, unknown>, skip: readonly string[], prefix: string, stripped: string[]): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(v)) if (!skip.includes(key) && !Object.hasOwn(fields, key)) stripped.push(prefix + key);
  for (const [key, field] of Object.entries(fields)) {
    const optional = isObject(field) && "opt" in field;
    const kind = (optional ? (field as { opt: Kind }).opt : field) as Kind;
    if (!Object.hasOwn(v, key) || v[key] === undefined) {
      if (!optional) return null;
      continue;
    }
    const read = readKind(kind, v[key], prefix + key, stripped);
    if (!read) return null;
    out[key] = read.value; // keys come from the schema, so never `__proto__`
  }
  return out;
}

type Variants = { readonly by: string; readonly variants: { readonly [value: string]: Fields } };
const isVariants = (spec: Spec): spec is Variants => typeof spec.by === "string" && isObject(spec.variants);

/** A frame read as a `ClientMessage`, with the paths of the fields the union doesn't name (dropped, e.g. `client.extra`). */
export type ClientFrame = { msg: ClientMessage; stripped: string[] };

/**
 * A tolerant reader: an old tab after a release may still send a retired field (an avatar colour on `creationSubmit`), so a
 * field the union doesn't name is dropped, not refused. Refused (null): an unknown type, a missing required field, or a field
 * of the wrong kind (a word outside its list included).
 */
export function readClientMessage(v: unknown): ClientFrame | null {
  if (!isObject(v) || typeof v.type !== "string" || !Object.hasOwn(SCHEMA, v.type)) return null;
  const spec = SCHEMA[v.type as ClientMessage["type"]] as Spec;
  const stripped: string[] = [];
  let fields: Record<string, unknown> | null;
  if (isVariants(spec)) {
    const by = v[spec.by];
    if (typeof by !== "string" || !Object.hasOwn(spec.variants, by)) return null;
    fields = readFields(spec.variants[by]!, v, ["type", spec.by], "", stripped);
    if (fields) fields = { type: v.type, [spec.by]: by, ...fields };
  } else {
    fields = readFields(spec as Fields, v, ["type"], "", stripped);
    if (fields) fields = { type: v.type, ...fields };
  }
  return fields ? { msg: fields as unknown as ClientMessage, stripped } : null;
}

/** The frame as a `ClientMessage` (unknown fields dropped) when it is one, else null. */
export function asClientMessage(v: unknown): ClientMessage | null {
  return readClientMessage(v)?.msg ?? null;
}

/** Parses and reads one raw frame: the message and its dropped field paths, or null when it is not JSON or is refused. */
export function parseClientFrame(raw: string): ClientFrame | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  return readClientMessage(v);
}

/** Parses and reads one raw frame: the message (unknown fields dropped), or null when it is not JSON or is refused. */
export function parseClientMessage(raw: string): ClientMessage | null {
  return parseClientFrame(raw)?.msg ?? null;
}
