/**
 * The party channel (ADR-0032, SYS-platform-beta/party-channel): party automation's signals between members' clients, out of
 * band. The server checks the schema, rate-limits the sender and forwards the signal unchanged to current party members;
 * it adds nothing from its state and a signal never changes game state (every action is still a typed command).
 */
import type { Player } from "../types/player.js";
import { roomKey } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import { partyMates } from "../commands/party.js";
import { givenName } from "../player/names.js";
import { MAX_BANK_WAIT, MAX_DOOR_DIR, MAX_DOOR_TRIES, MAX_DOOR_MOD, MAX_BUFF_LINES, MAX_BUFF_LINE, MAX_BUFF_NAME, MAX_BUFF_NAMES, MAX_GAVE_MEMBERS, MAX_FUND_COPPER, MAX_FUND_ITEMS, MAX_FUND_ITEM, EXIT_ROOM, deadlyLists } from "@lazarus/protocol/partySignal";
export { MAX_BANK_WAIT, MAX_DOOR_DIR, MAX_DOOR_TRIES, MAX_DOOR_MOD, MAX_BUFF_LINES, MAX_BUFF_LINE, MAX_BUFF_NAME, MAX_BUFF_NAMES, MAX_GAVE_MEMBERS, MAX_FUND_COPPER, MAX_FUND_ITEMS, MAX_FUND_ITEM };
import type { BankRefusal, CureAil, DoorCall, ExitCall, HeavyState, LeaderState, PartySignal, SearchCall, TrapCall } from "@lazarus/protocol/partySignal";

/** Schema version; a receiver drops any other (ADR-0032 Consequences). */
export const PARTY_SIGNAL_VERSION = 1;

const BANK_REFUSALS = new Set<string>(["off", "loop", "banks", "cap"]);
/** A `cap` refusal's `wait` bound in seconds: the cap counts a rolling hour, so no wait is longer (a bound, not a game rule). */

const HEAVY_STATES = new Set<string>(["over", "held", "ready", "stuck", "lost"]);
const LEADER_STATES = new Set<string>(["down", "up"]);
const CURE_AILS = new Set<string>(["held", "blind"]);
const DOOR_CALLS = new Set<string>(["ask", "tried", "done", "unlocked", "opened", "stop"]);
const TRAP_CALLS = new Set<string>(["ask", "found", "disarmed", "failed", "stop"]);
const SEARCH_CALLS = new Set<string>(["ask", "found", "stop"]);
const EXIT_CALLS = new Set<string>(["ask", "ready", "blocked", "stop"]);
/** A `door` signal's bounds (party-door-assist): a direction word ("northeast" is the longest), a member's own tries (the party
 *  cap, 60), and the door's bash/pick modifier (map exits' para2 sit well inside; a bound, not a game rule). */

const PLAIN = new Set(["wait", "resume", "light", "share", "trained", "ready", "down", "up", "loop"]);

/** The highest level a `train` ask may name (well past any reachable level; a bound, not a game rule). */
// cap: input sanity bound on a level in a party signal
const MAX_LEVEL = 10_000;

/** A `buffs` report's bounds: more lines than any character's spell slots, each longer than any `st` line (a bound, not a game rule). */
/** A `buffs` report's `names` bound on one name: longer than any spell's short or full name (a bound, not a game rule). */

/** A `buffs` report's `names` bound on names per line: more than share any one `st` line (a bound, not a game rule). */
const okName = (n: unknown): n is string => typeof n === "string" && n.length > 0 && n.length <= MAX_BUFF_NAME && !/[\x00-\x1f\x7f]/.test(n);

/**
 * A `buffs` report's `names`, kept for lines in `up` only, each one printable name or a list of them within bounds (a line
 * two spells share can be up twice, party-buff-names-shared-line); a malformed entry is dropped, not the report. Forwarded
 * as sent: one name as a string, several as a list (deduped).
 */
function buffNames(up: readonly string[], raw: unknown): Record<string, string | string[]> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string | string[]> = {};
  for (const line of new Set(up)) {
    if (!Object.prototype.hasOwnProperty.call(raw, line)) continue;
    const v = (raw as Record<string, unknown>)[line];
    if (okName(v)) out[line] = v;
    else if (Array.isArray(v) && v.length > 0 && v.length <= MAX_BUFF_NAMES && v.every(okName)) {
      const list = [...new Set(v)];
      out[line] = list.length === 1 ? list[0] : list;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** A `buffs` report's `named` (buff-strip-server-names): one printable name or "" per line of `up`; malformed = dropped, not the report. */
function buffNamed(up: readonly string[], raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length !== up.length || !raw.every((n) => n === "" || okName(n))) return undefined;
  return raw.some((n) => n !== "") ? [...(raw as string[])] : undefined;
}

/** A `buffs` report's `gave` bound on members: a party's size and some (a bound, not a game rule); lines per member are MAX_BUFF_LINES. */

/**
 * A `buffs` report's `gave`: member keys of 1-30 lower-case letters, each at most MAX_BUFF_LINES printable lines, each with
 * one name or a list of them (as `names`). A malformed member or line is dropped, not the report; undefined when none is left.
 */
function buffGave(raw: unknown): Record<string, Record<string, string | string[]>> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, Record<string, string | string[]>> = {};
  for (const who of Object.keys(raw)) {
    if (Object.keys(out).length >= MAX_GAVE_MEMBERS) break;
    const lines = (raw as Record<string, unknown>)[who];
    if (!/^[a-z]{1,30}$/.test(who) || !lines || typeof lines !== "object" || Array.isArray(lines)) continue;
    const kept: Record<string, string | string[]> = {};
    for (const line of Object.keys(lines)) {
      if (Object.keys(kept).length >= MAX_BUFF_LINES) break;
      if (line.length === 0 || line.length > MAX_BUFF_LINE || /[\x00-\x1f\x7f]/.test(line)) continue;
      const v = (lines as Record<string, unknown>)[line];
      if (okName(v)) kept[line] = v;
      else if (Array.isArray(v) && v.length > 0 && v.length <= MAX_BUFF_NAMES && v.every(okName)) {
        const list = [...new Set(v)];
        kept[line] = list.length === 1 ? list[0] : list;
      }
    }
    if (Object.keys(kept).length) out[who] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The most copper a `needs` / `short` may name: 2 000 runics, past any toll sum (a bound, not a game rule). */

const fundCopper = (c: unknown): c is number => typeof c === "number" && Number.isInteger(c) && c >= 0 && c <= MAX_FUND_COPPER;

/** A `needs` / `short` item list's bounds: more key items (a one-use ticket once a pass) than any way and lap take, each longer than any item name (a bound, not a game rule). */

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

/** A client's signal, or null when it isn't one this schema allows (unknown kind or version, stray fields dropped). */
export function cleanPartySignal(raw: unknown): PartySignal | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== PARTY_SIGNAL_VERSION || typeof r.kind !== "string") return null;
  if (PLAIN.has(r.kind)) return { v: 1, kind: r.kind as "wait" };
  if (r.kind === "buffs") {
    const up = r.up;
    if (!Array.isArray(up) || up.length > MAX_BUFF_LINES) return null;
    // Printable text only: a line `st` prints, never markup or control bytes.
    const ok = up.every((l) => typeof l === "string" && l.length > 0 && l.length <= MAX_BUFF_LINE && !/[\x00-\x1f\x7f]/.test(l));
    if (!ok) return null;
    const names = buffNames(up as string[], r.names);
    const named = buffNamed(up as string[], r.named);
    // `heals` (party-auto-aid-downed): the sender's client heals party members; anything but `true` is dropped.
    const gave = buffGave(r.gave);
    // `frees` / `clearsSight` (automation-cures-beyond-poison-review): the sender's client frees / cures the sight of members.
    return {
      v: 1, kind: "buffs", up: [...(up as string[])], ...(names ? { names } : {}), ...(named ? { named } : {}), ...(r.heals === true ? { heals: true as const } : {}),
      ...(r.frees === true ? { frees: true as const } : {}), ...(r.clearsSight === true ? { clearsSight: true as const } : {}), ...(gave ? { gave } : {}),
    };
  }
  // ADR-0032 amendment (owner s686): the sender's own held/blind state, and the leader's ask to one curer.
  if (r.kind === "ail") return { v: 1, kind: "ail", ...(r.held === true ? { held: true as const } : {}), ...(r.blind === true ? { blind: true as const } : {}), ...(r.self === true ? { self: true as const } : {}) };
  if (r.kind === "cure") {
    const who = typeof r.who === "string" ? r.who.trim() : "";
    if (!who || who.length > MAX_BUFF_NAME || /[\s\x00-\x1f\x7f]/.test(who) || typeof r.ail !== "string" || !CURE_AILS.has(r.ail)) return null;
    return { v: 1, kind: "cure", who, ail: r.ail as CureAil };
  }
  if (r.kind === "door") return cleanDoor(r);
  if (r.kind === "trap") return cleanTrap(r);
  if (r.kind === "search") return cleanSearch(r);
  if (r.kind === "exit") return cleanExit(r);
  if (r.kind === "deadly") {
    const lists = deadlyLists(r);
    return lists && { v: 1, kind: "deadly", ...lists };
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
  if (r.kind === "heavy") return typeof r.state === "string" && HEAVY_STATES.has(r.state) ? { v: 1, kind: "heavy", state: r.state as HeavyState } : null;
  if (r.kind === "leader") return typeof r.state === "string" && LEADER_STATES.has(r.state) ? { v: 1, kind: "leader", state: r.state as LeaderState } : null;
  if (r.kind === "bank") return cleanBank(r);
  if (r.kind !== "train") return null;
  if (r.level === undefined) return { v: 1, kind: "train" };
  const level = r.level;
  return typeof level === "number" && Number.isInteger(level) && level >= 1 && level <= MAX_LEVEL ? { v: 1, kind: "train", level } : null;
}

/**
 * A `door` step (ADR-0032 amendment, owner s694): `dir` a lower-case direction word; `tries` (1..60) kept on `tried` only and
 * required there; `mod` (an integer within bounds) and `bash` (true only) on `ask` only. A stray field elsewhere is dropped.
 */
/** A `trap` step (ADR-0032 amendment, owner s736): `dir` a lower-case direction word (the `door` bound), `state` one of TRAP_CALLS. */
function cleanTrap(r: Record<string, unknown>): PartySignal | null {
  const dir = r.dir;
  if (typeof dir !== "string" || !/^[a-z]+$/.test(dir) || dir.length > MAX_DOOR_DIR) return null;
  if (typeof r.state !== "string" || !TRAP_CALLS.has(r.state)) return null;
  return { v: 1, kind: "trap", dir, state: r.state as TrapCall };
}

/** A `search` step (ADR-0032 amendment, owner s796): `dir` a lower-case direction word (the `door` bound), `state` one of SEARCH_CALLS. */
function cleanSearch(r: Record<string, unknown>): PartySignal | null {
  const dir = r.dir;
  if (typeof dir !== "string" || !/^[a-z]+$/.test(dir) || dir.length > MAX_DOOR_DIR) return null;
  if (typeof r.state !== "string" || !SEARCH_CALLS.has(r.state)) return null;
  return { v: 1, kind: "search", dir, state: r.state as SearchCall };
}

/** An `exit` step (ADR-0032 amendment, owner 2026-12-15): `from` and `to` as `map:room`, `state` one of EXIT_CALLS; nothing else is forwarded. */
function cleanExit(r: Record<string, unknown>): PartySignal | null {
  const { from, to, state } = r;
  if (typeof from !== "string" || typeof to !== "string" || !EXIT_ROOM.test(from) || !EXIT_ROOM.test(to)) return null;
  if (typeof state !== "string" || !EXIT_CALLS.has(state)) return null;
  return { v: 1, kind: "exit", from, to, state: state as ExitCall };
}

function cleanDoor(r: Record<string, unknown>): PartySignal | null {
  const dir = r.dir;
  if (typeof dir !== "string" || !/^[a-z]+$/.test(dir) || dir.length > MAX_DOOR_DIR) return null;
  if (typeof r.state !== "string" || !DOOR_CALLS.has(r.state)) return null;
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

/** A `bank` ask (bare) or refusal (`no`; `wait` seconds kept only on `cap`, a stray one elsewhere dropped); null when malformed. */
function cleanBank(r: Record<string, unknown>): PartySignal | null {
  if (r.no === undefined) return { v: 1, kind: "bank" };
  if (typeof r.no !== "string" || !BANK_REFUSALS.has(r.no)) return null;
  const no = r.no as BankRefusal;
  if (no !== "cap" || r.wait === undefined) return { v: 1, kind: "bank", no };
  const w = r.wait;
  return typeof w === "number" && Number.isInteger(w) && w >= 1 && w <= MAX_BANK_WAIT ? { v: 1, kind: "bank", no, wait: w } : null;
}

/**
 * Who gets a signal from `me`: every member PARTY lists, or the one named `to` (a given name, any case) when it is one of
 * them. Nobody when `to` names someone outside the party (decision 2: party-gated at send time).
 *
 * A `down` signal (the amendment, owner s541) has its own route and no other: only while `me` is below 1 HP, only to the
 * leader `me` dropped from. The drop (`check_kill_user` -> `stop_following(unum, -1)`) empties `me`'s slots
 * and leaves `me`'s own follow (+0x69c, `leaderId`) until the next fast update lets go of it at HP < 1 (`pollFollower`), which
 * keeps it as `droppedFrom`. A FOLLOW/JOIN or a death or logoff (`leaveParty`) clears that. A `down` from a player who is up,
 * or who dropped from nobody, reaches nobody.
 *
 * An `up` signal (the amendment, owner 2026-11-22) has the same kind of route: only from a member at 1 HP or more who follows
 * nobody and still has `droppedFrom` (it dropped, got up, and has not joined anyone since), only to that leader. An `up` from a
 * member still down, still following, or who never dropped reaches nobody.
 *
 * A `heavy` signal (the amendments, owner s629, s648, s847, s849) has the third such route: only from a player who was following and
 * stopped for a reason neither it nor its leader chose (`lostFrom`), or who still follows but stands in another room, and only to
 * that leader. The ways a follow ends by choice clear `lostFrom` (types/player.ts); a FOLLOW/JOIN moves it to the new leader.
 * The member's client says `lost` after any end it didn't ask for, without knowing the cause: what is dropped here is dropped
 * without an answer, and nothing sent to the member says which it was.
 *
 * A `leader` signal (the amendment, owner s842) goes the other way: only from a leader whose knock-down broke its party up
 * (`dropParty`), only to the players who followed it then from its own room (`leaderDropped`; a member elsewhere is told nothing,
 * owner s854): `down` only while `me` is below 1 HP, `up` only at 1
 * or more. A player leaves that list when it follows anyone, dies or logs off; the list goes when `me` follows anyone, dies or
 * logs off. A leader who disbanded reaches nobody.
 *
 * A `deadly` signal (the amendment, owner s851) goes to the leader `me` follows now and to nobody else, whoever `to` names: only
 * while that leader lists `me` in its party. A leader, or a player in no party, reaches nobody.
 */
export function partySignalRecipients(world: WorldState, me: Player, to: unknown, signal: PartySignal): Player[] {
  const { kind } = signal;
  if (kind === "down") return me.hp >= 1 ? [] : droppedLeader(world, me, me.leaderId ?? me.droppedFrom ?? null, to);
  if (kind === "up") return me.hp < 1 || (me.leaderId ?? null) !== null ? [] : droppedLeader(world, me, me.droppedFrom ?? null, to);
  if (kind === "heavy") return droppedLeader(world, me, me.lostFrom ?? null, to).filter((l) => (me.leaderId ?? null) === null || (me.leaderId === l.id && roomKey(l.room) !== roomKey(me.room)));
  const mates = signal.kind === "leader" ? droppedFollowers(world, me, signal.state) : partyMates(world, me);
  if (kind === "deadly") return mates.filter((m) => m.id === me.leaderId && namedBy(m, to));
  if (to === undefined || to === null) return mates;
  if (typeof to !== "string") return [];
  const word = to.trim().toLowerCase();
  return mates.filter((m) => givenName(m).toLowerCase() === word);
}

/** The signal as it goes out: `lost` carries the room the sender really stands in, whatever its client said (ADR-0032 amendment, owner s849). */
export const withOwnRoom = (me: Player, signal: PartySignal): PartySignal =>
  signal.kind === "heavy" && signal.state === "lost" ? { ...signal, room: `${me.room.map}:${me.room.x}` } : signal;

/** The `down`/`up`/`heavy` route's one recipient: the leader `me` dropped from, in the game, and the one `to` names if any. */
function droppedLeader(world: WorldState, me: Player, from: number | null, to: unknown): Player[] {
  const leader = from === null ? undefined : world.getPlayer(from);
  if (!leader || leader.hungUp || leader.id === me.id) return [];
  return namedBy(leader, to) ? [leader] : [];
}

/** Whether `to` is left out, or names `who` (a given name, any case). */
const namedBy = (who: Player, to: unknown): boolean => to === undefined || to === null || (typeof to === "string" && givenName(who).toLowerCase() === to.trim().toLowerCase());

/** The `leader` route's recipients: who followed `me` when it was knocked down, in the game, while `state` is true of `me`. */
function droppedFollowers(world: WorldState, me: Player, state: LeaderState): Player[] {
  if ((state === "down") !== me.hp < 1) return [];
  return world.allPlayers().filter((p) => p.leaderDropped === me.id && p.id !== me.id && !p.hungUp);
}

/** Per-sender rate: a refill of 2 signals a second with a burst of 12 (a 5-member light ask plus a share round fits). */
export const PARTY_SIGNAL_RATE = { perSecond: 2, burst: 12 } as const;
