import { givenName, type Party } from "./party.js";
import type { GameState } from "./stream/game-state.js";
import type { BankRefusal, BuffGave, CureAil, DoorCall, ExitCall, HeavyState, LeaderState, PartySignal, SearchCall, TrapCall } from "@lazarus/protocol/partySignal";
import { MAX_BANK_WAIT, MAX_DOOR_DIR, MAX_DOOR_TRIES, MAX_DOOR_MOD, MAX_BUFF_LINES, MAX_BUFF_LINE, MAX_BUFF_NAME, MAX_BUFF_NAMES, MAX_GAVE_MEMBERS, MAX_FUND_COPPER, MAX_FUND_ITEMS, MAX_FUND_ITEM, EXIT_ROOM, deadlyLists } from "@lazarus/protocol/partySignal";
export type { BankRefusal, BuffGave, CureAil, DoorCall, ExitCall, HeavyState, LeaderState, PartySignal, SearchCall, TrapCall };
export { MAX_BANK_WAIT, MAX_FUND_ITEMS };

/** The party channel (ADR-0032): the signal types and bounds live in `@lazarus/protocol/partySignal`; this file builds, checks and reads them. */

const DOOR_CALLS = new Set<string>(["ask", "tried", "done", "unlocked", "opened", "stop"]);

/** A sender's last `door` signal (`GameState.doorCalls`), when it came and how many came, so a runner reads each one once. */
export interface DoorCallRec {
  dir: string;
  state: DoorCall;
  tries?: number;
  mod?: number;
  bash?: true;
  at: number;
  count: number;
}

const TRAP_CALLS = new Set<string>(["ask", "found", "disarmed", "failed", "stop"]);

/** A sender's last `trap` signal (`GameState.trapCalls`), when it came and how many came, so a runner reads each one once. */
export interface TrapCallRec {
  dir: string;
  state: TrapCall;
  at: number;
  count: number;
}

/** A `trap` step to the whole party (null `to`; party-trap-assist, ADR-0032 amendment owner s736). */
export const tellTrap = (dir: string, state: TrapCall): PartyTell => ({ to: null, signal: { v: 1, kind: "trap", dir, state } });

const EXIT_CALLS = new Set<string>(["ask", "ready", "blocked", "stop"]);

/** A sender's last `exit` signal (`GameState.exitCalls`), when it came and how many came, so a runner reads each one once. */
export interface ExitCallRec {
  from: string;
  to: string;
  state: ExitCall;
  at: number;
  count: number;
}

/** An `exit` step to the whole party (party-typed-exits, ADR-0032 amendment owner 2026-12-15). */
export const tellExit = (from: string, to: string, state: ExitCall): PartyTell => ({ to: null, signal: { v: 1, kind: "exit", from, to, state } });

const SEARCH_CALLS = new Set<string>(["ask", "found", "stop"]);

/** A sender's last `search` signal (`GameState.searchCalls`), when it came and how many came, so a runner reads each one once. */
export interface SearchCallRec {
  dir: string;
  state: SearchCall;
  at: number;
  count: number;
}

/** A `search` step to the whole party (null `to`; party-search-assist, ADR-0032 amendment owner s796). */
export const tellSearch = (dir: string, state: SearchCall): PartyTell => ({ to: null, signal: { v: 1, kind: "search", dir, state } });

/** A `door` step to the whole party (null `to`). */
export const tellDoor = (dir: string, state: DoorCall, more: { tries?: number; mod?: number; bash?: boolean } = {}): PartyTell => ({
  to: null,
  signal: {
    v: 1, kind: "door", dir, state,
    ...(state === "tried" && more.tries !== undefined ? { tries: more.tries } : {}),
    ...(state === "ask" && more.mod !== undefined ? { mod: more.mod } : {}),
    ...(state === "ask" && more.bash ? { bash: true as const } : {}),
  },
});

/** What a `cure` asks the curer to end (engine `net/partySignal.ts`; ADR-0032 amendment, owner s686). */
const CURE_AILS = new Set<string>(["held", "blind"]);

/** A member's last `ail` (`GameState.partyAils`): held and/or blind now; `self`: its client cures itself. */
export interface PartyAil {
  held: boolean;
  blind: boolean;
  self: boolean;
  at: number;
}

/** The leader's last `cure` ask to this client (`GameState.cureAsks`): cure `who` (lower-cased given name) of `ail`. */
export interface CureAsk {
  who: string;
  ail: CureAil;
  at: number;
  count: number;
}

/** This client's held/blind state to the whole party (both false: neither any more); `self`: it cures itself. */
export const tellAil = (held: boolean, blind: boolean, self: boolean): PartyTell => ({
  to: null, signal: { v: 1, kind: "ail", ...(held ? { held: true as const } : {}), ...(blind ? { blind: true as const } : {}), ...(self && (held || blind) ? { self: true as const } : {}) },
});

/** The leader's ask to the member `to`: cure `who` of `ail`. */
export const tellCure = (to: string, who: string, ail: CureAil): PartyTell => ({ to, signal: { v: 1, kind: "cure", who, ail } });

/** A `bank` refusal's reason (engine `net/partySignal.ts` BankRefusal): no requests taken, not on a loop, no bank in reach, cap used up. */
const BANK_REFUSALS = new Set<string>(["off", "loop", "banks", "cap"]);
/** A `cap` refusal's `wait` bound in seconds (engine MAX_BANK_WAIT): the cap counts a rolling hour. */

/** One sender's `bank` signals (`GameState.bankCalls`): how many, when the last came, and its refusal if it was one. */
export interface BankCall {
  count: number;
  at: number;
  no?: BankRefusal;
  wait?: number;
}

/** A member's `bank` ask to its leader (`no` absent), or the leader's refusal to that member. */
export const tellBank = (to: string, no?: BankRefusal, wait?: number): PartyTell => ({
  to, signal: no === undefined ? { v: 1, kind: "bank" } : { v: 1, kind: "bank", no, ...(no === "cap" && wait !== undefined ? { wait: Math.min(MAX_BANK_WAIT, Math.max(1, Math.ceil(wait))) } : {}) },
});

/** The `heavy` signal's state (ADR-0032 amendments, owner s629; `held`, owner s648). Restates engine net/partySignal.ts. */
const HEAVY_STATES = new Set<string>(["over", "held", "ready", "stuck", "lost"]);

/** A `heavy` tell to the leader the member fell out of. */
export const tellHeavy = (to: string, state: HeavyState): PartyTell => ({ to, signal: { v: 1, kind: "heavy", state } });

/** A knocked-down leader to the players who followed it (party-leader-down-member-behind): the server knows who they are. */
export const tellLeader = (state: LeaderState): PartyTell => ({ to: null, signal: { v: 1, kind: "leader", state } });

/** `gave` on the wire: member (lower-cased given name) -> `st` line -> the spell name(s) this client learned it cast there. */

/** The toll-fund signals (party-toll-funds), as `GameState.fundCalls` keeps the last one per sender. */
export type FundSignal = Extract<PartySignal, { kind: "needs" | "ready" | "short" }>;

/** One sender's toll-fund signals: how many, and the last one. */
export interface FundCall {
  count: number;
  signal: FundSignal;
}

/** A signal to send: to one member (a given name) or, `null`, to every member PARTY lists. */
export interface PartyTell {
  to: string | null;
  signal: PartySignal;
}

/** The runners' second sender: puts a signal on the channel at once (not a typed line; no line number, no pacing). */
export type PartyTeller = (to: string | null, signal: PartySignal) => void;

/** The sender when there is no channel (a runner built without one tells nobody). */
export const noTell: PartyTeller = () => undefined;

/** A tell for a plain kind. */
export const tellOf = (to: string | null, kind: "wait" | "resume" | "light" | "share" | "trained" | "ready" | "down" | "up" | "loop"): PartyTell => ({ to, signal: { v: 1, kind } });

/** A tell for a `train` ask (`level`) or the go signal (no level). */
export const tellTrain = (to: string, level?: number): PartyTell => ({ to, signal: level === undefined ? { v: 1, kind: "train" } : { v: 1, kind: "train", level } });

/** The frame a client sends to the server (`protocol.ts` `partySignal`); `to` is left out for the whole party. */
export const signalFrame = (to: string | null, signal: PartySignal): string => JSON.stringify({ type: "partySignal", ...(to === null ? {} : { to }), signal });

const PLAIN = new Set(["wait", "resume", "light", "share", "trained", "ready", "down", "up", "loop"]);

/** A `buffs` report's bounds, as the engine's (`net/partySignal.ts` MAX_BUFF_LINES / MAX_BUFF_LINE). */

/** A `buffs` report's `names` bound on a short name (engine `MAX_BUFF_NAME`; an item spell's full name stands in for one). */

/** Names kept per line (buffSources `MAX_NAMES_PER_LINE`; engine `MAX_BUFF_NAMES`). */
const okName = (n: unknown): n is string => typeof n === "string" && n.length > 0 && n.length <= MAX_BUFF_NAME && !/[\x00-\x1f\x7f]/.test(n);

/**
 * The `names` of a `buffs` report, kept only for lines in `up`, each a list of printable names within bounds (a lone string
 * is a list of one: party-buff-names-shared-line); undefined when none is left. A malformed entry is dropped, never the
 * report (an older client sends none; a newer one's extra is a claim only).
 */
export function buffReportNames(up: readonly string[], raw: unknown): Record<string, string[]> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string[]> = {};
  for (const line of new Set(up)) {
    if (!Object.prototype.hasOwnProperty.call(raw, line)) continue;
    const v = (raw as Record<string, unknown>)[line];
    const list = typeof v === "string" ? [v] : Array.isArray(v) && v.length <= MAX_BUFF_NAMES ? v : null;
    if (list && list.length > 0 && list.every(okName)) out[line] = [...new Set(list)];
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The `named` of a `buffs` report (buff-strip-server-names): the full name the sender's server gave for each line of `up`, in the
 * same order ("" = none). Malformed or nameless = undefined, never the report dropped.
 */
export function buffReportNamed(up: readonly string[], raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length !== up.length || !raw.every((n) => n === "" || okName(n))) return undefined;
  return raw.some((n) => n !== "") ? [...(raw as string[])] : undefined;
}

/** `gave` bounds (engine `net/partySignal.ts`; members as buffSources MAX_WHO). */
const GAVE_MEMBER = /^[a-z]{1,30}$/;
const okLine = (l: unknown): l is string => typeof l === "string" && l.length > 0 && l.length <= MAX_BUFF_LINE && !/[\x00-\x1f\x7f]/.test(l);

/**
 * The `gave` of a `buffs` report, as lists: members by lower-cased given name, each at most `MAX_BUFF_LINES` lines of at most
 * `MAX_BUFF_NAMES` valid names. A malformed member or line entry is dropped, never the report; undefined when none is left.
 */
export function buffReportGave(raw: unknown): Record<string, Record<string, string[]>> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, Record<string, string[]>> = {};
  for (const who of Object.keys(raw)) {
    if (Object.keys(out).length >= MAX_GAVE_MEMBERS) break;
    const lines = (raw as Record<string, unknown>)[who];
    if (!GAVE_MEMBER.test(who) || !lines || typeof lines !== "object" || Array.isArray(lines)) continue;
    const kept: Record<string, string[]> = {};
    for (const line of Object.keys(lines)) {
      if (Object.keys(kept).length >= MAX_BUFF_LINES) break;
      const v = (lines as Record<string, unknown>)[line];
      const list = typeof v === "string" ? [v] : Array.isArray(v) && v.length <= MAX_BUFF_NAMES ? v : null;
      if (okLine(line) && list && list.length > 0 && list.every(okName)) kept[line] = [...new Set(list)];
    }
    if (Object.keys(kept).length) out[who] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}

/** `gave` in its wire form: one name as a string, several as a list. */
const wireGave = (g: Record<string, Record<string, string[]>>): BuffGave => Object.fromEntries(Object.entries(g).map(([w, l]) => [w, wireNames(l)]));

/** The wire form of report names: one name as a string (what an older client reads), several as a list. */
const wireNames = (n: Record<string, string[]>): Record<string, string | string[]> =>
  Object.fromEntries(Object.entries(n).map(([l, v]) => [l, v.length === 1 ? v[0] : v]));

/**
 * The `buffs` report of these `st` lines (party-buff-reports), with the spells learned for them (`names`), to the whole party.
 * `gave` (party-buff-bare-blocks): the spells this client learned it cast on other members, by member.
 * `named` (buff-strip-server-names): the full name its server gave for each line.
 */
export const tellBuffs = (up: readonly string[], names?: Readonly<Record<string, readonly string[]>>, heals = false, gave?: unknown, cures?: { frees?: boolean; clearsSight?: boolean }, named?: readonly string[]): PartyTell => {
  const n = buffReportNames(up, names);
  const g = buffReportGave(gave);
  const by = buffReportNamed(up, named);
  return {
    to: null,
    signal: {
      v: 1, kind: "buffs", up: [...up], ...(n ? { names: wireNames(n) } : {}), ...(by ? { named: by } : {}), ...(heals ? { heals: true as const } : {}),
      ...(cures?.frees ? { frees: true as const } : {}), ...(cures?.clearsSight ? { clearsSight: true as const } : {}), ...(g ? { gave: wireGave(g) } : {}),
    },
  };
};

/** The engine's bound on a `needs` / `short` amount (`net/partySignal.ts` MAX_FUND_COPPER). */
const fundCopper = (c: unknown): c is number => typeof c === "number" && Number.isInteger(c) && c >= 0 && c <= MAX_FUND_COPPER;

/** The engine's bounds on a `needs` / `short` item list (`net/partySignal.ts` MAX_FUND_ITEMS / MAX_FUND_ITEM). */

/** The item list, trimmed; `undefined` when absent or empty, null when malformed (the whole signal is then dropped). */
function fundItems(raw: unknown): string[] | undefined | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > MAX_FUND_ITEMS) return null;
  const out: string[] = [];
  for (const it of raw) {
    const name = typeof it === "string" ? it.trim() : "";
    if (!name || name.length > MAX_FUND_ITEM || /[\x00-\x1f\x7f]/.test(name)) return null;
    out.push(name);
  }
  return out.length ? out : undefined;
}

/**
 * The leader's bill to one member (party-toll-funds): the copper, and (party-key-items) the key items and tickets it must
 * carry, with `shop` when the leader stands in a shop selling one. A list past the engine's bound is cut to it.
 */
export const tellNeeds = (to: string, copper: number, bank: boolean, items: readonly string[] = [], shop = false, deposit = false): PartyTell => {
  const list = items.slice(0, MAX_FUND_ITEMS);
  return { to, signal: { v: 1, kind: "needs", copper, bank, ...(list.length ? { items: [...list] } : {}), ...(list.length && shop ? { shop: true } : {}), ...(bank && deposit ? { deposit: true as const } : {}) } };
};

/** A member's answer: `short` with the copper and the items it still lacks, or `ready` (nothing lacking). */
export const tellFunds = (to: string, lacks: number, items: readonly string[] = []): PartyTell => {
  const list = items.slice(0, MAX_FUND_ITEMS);
  if (lacks <= 0 && !list.length) return { to, signal: { v: 1, kind: "ready" } };
  return { to, signal: { v: 1, kind: "short", copper: Math.max(0, lacks), ...(list.length ? { items: [...list] } : {}) } };
};

/** A received signal, or null when it isn't one this schema allows (unknown kind or version are dropped, never guessed at). */
export function parsePartySignal(raw: unknown): PartySignal | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.kind !== "string") return null;
  if (PLAIN.has(r.kind)) return { v: 1, kind: r.kind as "wait" };
  if (r.kind === "buffs") {
    const up = r.up;
    if (!Array.isArray(up) || up.length > MAX_BUFF_LINES) return null;
    const ok = up.every((l) => typeof l === "string" && l.length > 0 && l.length <= MAX_BUFF_LINE && !/[\x00-\x1f\x7f]/.test(l));
    if (!ok) return null;
    const names = buffReportNames(up as string[], r.names);
    const named = buffReportNamed(up as string[], r.named);
    const gave = buffReportGave(r.gave);
    return {
      v: 1, kind: "buffs", up: [...(up as string[])], ...(names ? { names } : {}), ...(named ? { named } : {}), ...(r.heals === true ? { heals: true as const } : {}),
      ...(r.frees === true ? { frees: true as const } : {}), ...(r.clearsSight === true ? { clearsSight: true as const } : {}), ...(gave ? { gave: wireGave(gave) } : {}),
    };
  }
  if (r.kind === "needs") {
    const items = fundItems(r.items);
    if (!fundCopper(r.copper) || typeof r.bank !== "boolean" || items === null || (r.shop !== undefined && typeof r.shop !== "boolean")) return null;
    if (r.deposit !== undefined && typeof r.deposit !== "boolean") return null;
    // `deposit` (party-deposit-with-leader): the leader banked its coins here; only meaningful in a bank.
    return { v: 1, kind: "needs", copper: r.copper, bank: r.bank, ...(items ? { items } : {}), ...(items && r.shop ? { shop: true } : {}), ...(r.bank && r.deposit ? { deposit: true as const } : {}) };
  }
  if (r.kind === "short") {
    const items = fundItems(r.items);
    if (!fundCopper(r.copper) || items === null || (r.copper === 0 && !items)) return null;
    return { v: 1, kind: "short", copper: r.copper, ...(items ? { items } : {}) };
  }
  if (r.kind === "heavy") {
    if (typeof r.state !== "string" || !HEAVY_STATES.has(r.state)) return null;
    // `lost` alone says where the member stands (ADR-0032 amendment, owner s849).
    const room = r.state === "lost" && typeof r.room === "string" && EXIT_ROOM.test(r.room) ? { room: r.room } : {};
    return { v: 1, kind: "heavy", state: r.state as HeavyState, ...room };
  }
  if (r.kind === "leader") return r.state === "down" || r.state === "up" ? { v: 1, kind: "leader", state: r.state } : null;
  if (r.kind === "bank") {
    if (r.no === undefined) return { v: 1, kind: "bank" };
    if (typeof r.no !== "string" || !BANK_REFUSALS.has(r.no)) return null;
    const no = r.no as BankRefusal;
    if (no !== "cap" || r.wait === undefined) return { v: 1, kind: "bank", no };
    const w = r.wait;
    return typeof w === "number" && Number.isInteger(w) && w >= 1 && w <= MAX_BANK_WAIT ? { v: 1, kind: "bank", no, wait: w } : null;
  }
  if (r.kind === "ail") return { v: 1, kind: "ail", ...(r.held === true ? { held: true as const } : {}), ...(r.blind === true ? { blind: true as const } : {}), ...(r.self === true ? { self: true as const } : {}) };
  if (r.kind === "cure") {
    const who = typeof r.who === "string" ? r.who.trim() : "";
    if (!who || who.length > MAX_BUFF_NAME || /[\s\x00-\x1f\x7f]/.test(who) || typeof r.ail !== "string" || !CURE_AILS.has(r.ail)) return null;
    return { v: 1, kind: "cure", who, ail: r.ail as CureAil };
  }
  if (r.kind === "door") {
    const dir = r.dir;
    if (typeof dir !== "string" || !/^[a-z]+$/.test(dir) || dir.length > MAX_DOOR_DIR || typeof r.state !== "string" || !DOOR_CALLS.has(r.state)) return null;
    const state = r.state as DoorCall;
    if (state === "tried") {
      const n = r.tries;
      return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_DOOR_TRIES ? { v: 1, kind: "door", dir, state, tries: n } : null;
    }
    if (state !== "ask") return { v: 1, kind: "door", dir, state };
    const m = r.mod;
    if (m !== undefined && (typeof m !== "number" || !Number.isInteger(m) || Math.abs(m) > MAX_DOOR_MOD)) return null;
    return { v: 1, kind: "door", dir, state, ...(m !== undefined ? { mod: m } : {}), ...(r.bash === true ? { bash: true as const } : {}) };
  }
  if (r.kind === "trap") {
    const dir = r.dir;
    if (typeof dir !== "string" || !/^[a-z]+$/.test(dir) || dir.length > MAX_DOOR_DIR || typeof r.state !== "string" || !TRAP_CALLS.has(r.state)) return null;
    return { v: 1, kind: "trap", dir, state: r.state as TrapCall };
  }
  if (r.kind === "exit") {
    const { from, to, state } = r;
    if (typeof from !== "string" || typeof to !== "string" || !EXIT_ROOM.test(from) || !EXIT_ROOM.test(to) || typeof state !== "string" || !EXIT_CALLS.has(state)) return null;
    return { v: 1, kind: "exit", from, to, state: state as ExitCall };
  }
  if (r.kind === "search") {
    const dir = r.dir;
    if (typeof dir !== "string" || !/^[a-z]+$/.test(dir) || dir.length > MAX_DOOR_DIR || typeof r.state !== "string" || !SEARCH_CALLS.has(r.state)) return null;
    return { v: 1, kind: "search", dir, state: r.state as SearchCall };
  }
  if (r.kind === "deadly") {
    const lists = deadlyLists(r);
    return lists && { v: 1, kind: "deadly", ...lists };
  }
  if (r.kind !== "train") return null;
  if (r.level === undefined) return { v: 1, kind: "train" };
  const level = r.level;
  return typeof level === "number" && Number.isInteger(level) && level >= 1 ? { v: 1, kind: "train", level } : null;
}

/** A member's deadly monsters (`deadly`), as `GameState.partyDeadly` keeps them. */
export interface DeadlyMonsters { readonly kill: readonly number[]; readonly knockout: readonly number[] }

/**
 * The lists that outlive a party change (way-round-every-trip): those of members joined now, and none once this character follows
 * someone. A member who left, or dropped and came back, sends its list again (`DeadlyReporter`), so an old one is never used.
 */
export function keepDeadly(lists: GameState["partyDeadly"], party: Party): GameState["partyDeadly"] {
  const joined = new Set(party.following === null ? party.members.filter((m) => !m.invited).map((m) => givenName(m.name).toLowerCase()) : []);
  const stay = Object.entries(lists).filter(([who]) => joined.has(who));
  return stay.length === Object.keys(lists).length ? lists : Object.fromEntries(stay);
}

/**
 * What a signal from `from` (a given name) changes in the state: the fields the runners read (`partyWaits`, `lightCalls`,
 * `shareCalls`, `trainCalls`, `trainedCalls`, `partyBuffs`, `fundCalls`), kept by lower-cased sender. The runners honour only current party members'
 * (`party.ts` `partyNames`; the server sends only a member's anyway). `now`: the game clock.
 */
export function applyPartySignal(state: GameState, from: string, signal: PartySignal, now: number): Partial<GameState> {
  const who = from.trim().toLowerCase();
  if (!who) return {};
  switch (signal.kind) {
    // automation-light-party-ask: a member in a room too dark for them asks the party's light casters (`buffs.ts`).
    case "light":
      return { lightCalls: { ...state.lightCalls, [who]: (state.lightCalls[who] ?? 0) + 1 } };
    // party-coin-split: the leader's lap-end call; the member's runner honours only the one it follows (`coinSplit.ts`).
    case "share":
      return { shareCalls: { ...state.shareCalls, [who]: (state.shareCalls[who] ?? 0) + 1 } };
    // party-level-trip: `train <level>` is a member's request, a bare `train` the leader's go signal, `trained` the reply.
    // An ask's `at` stays until that member's `trained`: a leader whose run starts later still takes it (`TrainHost.observe`).
    case "trained": {
      const ask = state.trainCalls[who];
      return { trainedCalls: { ...state.trainedCalls, [who]: (state.trainedCalls[who] ?? 0) + 1 }, ...(ask ? { trainCalls: { ...state.trainCalls, [who]: { ...ask, at: null } } } : {}) };
    }
    case "train": {
      const level = signal.level ?? null;
      return { trainCalls: { ...state.trainCalls, [who]: { count: (state.trainCalls[who]?.count ?? 0) + 1, level, at: level === null ? null : now } } };
    }
    case "wait":
      return { partyWaits: { ...state.partyWaits, [who]: now } };
    // party-auto-aid-dark-mark-lapse: a member who dropped from us is still down; the leader's dark mark holds while these come.
    case "down":
      return { downPings: { ...state.downPings, [who]: now } };
    // party-auto-aid-reinvite-after-long-down: that member is back up, its invite wiped while it was down; the leader invites again.
    case "up":
      return { upPings: { ...state.upPings, [who]: now } };
    // party-rejoin-after-drop: a member our move dropped for weight; `ready`, and the leader walks back and invites.
    case "heavy":
      return { heavyCalls: { ...state.heavyCalls, [who]: { state: signal.state, at: now, count: (state.heavyCalls[who]?.count ?? 0) + 1, ...(signal.room ? { room: signal.room } : {}) } } };
    // party-leader-down-member-behind: the leader we followed was knocked down, or is up again; `Rejoin` waits for its invite.
    case "leader":
      return { leaderCalls: { ...state.leaderCalls, [who]: { state: signal.state, count: (state.leaderCalls[who]?.count ?? 0) + 1 } } };
    // party-member-bank-request: a member's ask (no `no`) or the leader's refusal; the count lets a runner read each one once.
    case "bank":
      return { bankCalls: { ...state.bankCalls, [who]: { count: (state.bankCalls[who]?.count ?? 0) + 1, at: now, ...(signal.no ? { no: signal.no } : {}), ...(signal.wait ? { wait: signal.wait } : {}) } } };
    // loop-stats-party-follows-leader: the leader started a new loop; a member following it opens a fresh This Loop window.
    case "loop":
      return { loopStarts: { ...state.loopStarts, [who]: now } };
    case "resume": {
      const partyWaits = { ...state.partyWaits };
      delete partyWaits[who];
      return { partyWaits, partyResumes: { ...state.partyResumes, [who]: now } };
    }
    // party-buff-reports: the member's `st` lines, replacing its last report; `at` tells a caster whether it came after a cast.
    case "buffs":
    {
      const names = buffReportNames(signal.up, signal.names);
      const named = buffReportNamed(signal.up, signal.named);
      const gave = buffReportGave(signal.gave);
      const cures = { ...(signal.frees ? { frees: true as const } : {}), ...(signal.clearsSight ? { clearsSight: true as const } : {}) };
      return { partyBuffs: { ...state.partyBuffs, [who]: { up: signal.up, at: now, ...(names ? { names } : {}), ...(named ? { named } : {}), ...(signal.heals ? { heals: true as const } : {}), ...cures, ...(gave ? { gave } : {}) } } };
    }
    // automation-cures-beyond-poison-review: a member's held/blind state (kept only while it is one), and the leader's ask to cure.
    case "ail": {
      const partyAils = { ...state.partyAils };
      if (signal.held || signal.blind) partyAils[who] = { held: signal.held === true, blind: signal.blind === true, self: signal.self === true, at: now };
      else delete partyAils[who];
      return { partyAils };
    }
    case "cure":
      return { cureAsks: { ...state.cureAsks, [who]: { who: signal.who.toLowerCase(), ail: signal.ail, at: now, count: (state.cureAsks[who]?.count ?? 0) + 1 } } };
    // party-door-assist: the sender's last step at a shut door; the count lets a runner read each one once.
    case "door":
      return {
        doorCalls: {
          ...state.doorCalls,
          [who]: {
            dir: signal.dir, state: signal.state, at: now, count: (state.doorCalls[who]?.count ?? 0) + 1,
            ...(signal.tries !== undefined ? { tries: signal.tries } : {}), ...(signal.mod !== undefined ? { mod: signal.mod } : {}), ...(signal.bash ? { bash: true as const } : {}),
          },
        },
      };
    // party-trap-assist: the sender's last step at a trap exit; the count lets a runner read each one once.
    case "trap":
      return { trapCalls: { ...state.trapCalls, [who]: { dir: signal.dir, state: signal.state, at: now, count: (state.trapCalls[who]?.count ?? 0) + 1 } } };
    // party-search-assist: the sender's last step at a hidden exit; the count lets a runner read each one once.
    case "search":
      return { searchCalls: { ...state.searchCalls, [who]: { dir: signal.dir, state: signal.state, at: now, count: (state.searchCalls[who]?.count ?? 0) + 1 } } };
    // party-typed-exits: the sender's last step at a typed exit; the count lets a runner read each one once.
    case "exit":
      return { exitCalls: { ...state.exitCalls, [who]: { from: signal.from, to: signal.to, state: signal.state, at: now, count: (state.exitCalls[who]?.count ?? 0) + 1 } } };
    // way-round-every-trip: the monsters deadly to a member, replacing its last list; the same list again changes nothing.
    case "deadly": {
      const list = { kill: signal.kill, knockout: signal.knockout };
      return JSON.stringify(state.partyDeadly[who]) === JSON.stringify(list) ? {} : { partyDeadly: { ...state.partyDeadly, [who]: list } };
    }
    // party-toll-funds: the sender's last toll-fund signal and a running count, so a runner reads each one once.
    case "needs":
    case "ready":
    case "short":
      return { fundCalls: { ...state.fundCalls, [who]: { count: (state.fundCalls[who]?.count ?? 0) + 1, signal } } };
  }
}
