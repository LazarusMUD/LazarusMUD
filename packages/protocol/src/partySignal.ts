// ADR-0032 party channel: a party member's signal as it crosses the wire (engine net/partySignal.ts checks and routes it).
/**
 * One signal. `wait`/`resume`: a member recovering asks its leader to hold, then to go on. `light`: a member in a room too
 * dark for it asks the party's light casters. `share`: the leader's lap-end coin split call. `train` with `level`: a
 * member asks for a trainer trip; bare `train`: the leader's go signal at the trainer; `trained`: the member's reply.
 * `buffs` (SYS-platform-beta/party-buff-reports): the lines the sender's own `st` shows for its active spells (the `self`
 * push's `upLines`), sent when they change, so a caster follows the member's own wear-off instead of a timer. `names`
 * (SYS-platform-beta/party-buff-names-from-casts): the spell the sender's client learned put each line there, from the cast
 * lines it was shown; a claim the receiving client checks against the game's spells, forwarded only for lines in `up`.
 * `gave` (SYS-platform-beta/party-buff-bare-blocks): what the sender's client learned it cast on other members (member given
 * name, lower-cased -> `st` line -> name or names), shared because a bare-target spell names itself to nobody but its caster;
 * a claim the receivers check, forwarded as sent within bounds.
 * `named` (SYS-platform-beta/buff-strip-server-names, ADR-0021 amendment 2026-12-15): the full name the sender's server gave for
 * each line of `up`, in the same order ("" = none); still a claim the receiving client checks against the spells that print that line.
 * `needs` / `ready` / `short` (SYS-platform-beta/party-toll-funds): the leader tells each member the copper the way and a
 * lap cost in tolls (`bank`: the leader stands in a bank, so the member may withdraw there); the member answers `ready` when
 * its purse covers it, or `short` with the copper it still lacks. SYS-platform-beta/party-key-items: `needs` may name the key
 * items and room tickets the way and a lap take (`items`) and say the leader stands in a shop selling them (`shop`), and
 * `short` the ones the member still lacks (its `copper` may then be 0).
 * `down` (SYS-platform-beta/party-auto-aid-dark-mark-lapse, ADR-0032 amendment owner s541): a member who dropped (HP < 1)
 * tells the leader it dropped from that it is still down, the fact a downed player can telepath in vanilla (speech passes the
 * mortally-wounded gate, commands/downedGate.ts). Routed by `partySignalRecipients`, not by the party list.
 * `up` (SYS-platform-beta/party-auto-aid-reinvite-after-long-down, ADR-0032 amendment owner 2026-11-22): that member is back
 * above 0 HP and not following anyone, so the leader may invite again (each check at HP <= 0 had run `_REMOVE_FROM_GROUP` and
 * wiped its invite). Also routed by `partySignalRecipients`: only from a member who dropped and is up, only to that leader.
 * `bank` (SYS-platform-beta/party-member-bank-request, ADR-0032 amendment owner s642/s643): bare, a following member stopped
 * picking up at its carry limit asks its leader for a bank trip; with `no`, the leader's refusal (`off`: it takes no bank
 * requests, `loop`: it is not on a loop, `banks`: its loop has no bank in reach, `cap`: its hourly count is used up, with
 * `wait`, the seconds until the member may ask again). Routed like `train`: the party, or the one `to` names.
 * Held/blind cures (SYS-platform-beta/automation-cures-beyond-poison-review, ADR-0032 amendment owner s686): `buffs.frees` /
 * `buffs.clearsSight` say the sender's client frees a held member / cures a blind one ("Cure Held and Blind" on and a spell that
 * reaches a member), like `heals`. `ail`: the sender is held and/or blind now (both absent: neither any more); `self`: its client
 * cures itself. `cure`: the leader asks one member's client to cure `who` (a given name) of `ail`. Ordinary party route.
 * `door` (SYS-platform-beta/party-door-assist, ADR-0032 amendment owner s694): the party works one shut door to `dir` in the
 * leader's room. `ask` (leader: its own pick or bash failed; `mod`, the door's bash/pick modifier, and `bash`, the door takes a
 * bash), `tried` (member: its own `tries` at this door so far), `done` (member: it can try no more), `unlocked` (a picker got
 * the lock: nobody bashes, the picker opens), `opened` (the door is open: everyone stops), `stop` (leader: the party gives it up).
 * `trap` (SYS-platform-beta/party-trap-assist, ADR-0032 amendment owner s736): the party works one trap exit to `dir` in the
 * leader's room. `ask` (leader: it has no Traps and its next step is that trap exit), `found` (member: its search found the
 * trap), `disarmed` (member: its disarm worked: everyone stops, the leader walks through), `failed` (member: no try left
 * there), `stop` (leader: the party goes on without it).
 * `search` (SYS-platform-beta/party-search-assist, ADR-0032 amendment owner s796): the party searches for one hidden exit the
 * leader's map knows to `dir` in the leader's room. `ask` (leader: it starts searching there), `found` (a member's search found
 * it: everyone stops, the exit is open for the room), `stop` (leader: it gives up or goes on).
 * `exit` (SYS-platform-beta/party-typed-exits, ADR-0032 amendment owner 2026-12-15): the typed exit between the rooms `from` and `to`
 * (`map:room`). `ask` (leader: it is about to take it, or took a text exit and you stayed behind), `ready` (member: it is in the room
 * and can take it), `blocked` (member: it can't), `stop` (leader: it no longer takes it). Never the phrase to type.
 * `leader` (SYS-platform-beta/party-leader-down-member-behind, ADR-0032 amendment owner s842): a leader whose knock-down broke
 * its party up tells the players who followed it then that it is down (`down`), and once that it is up again (`up`). Routed by
 * `partySignalRecipients`, not by the party list. No room and no HP.
 * `deadly` (SYS-platform-beta/way-round-every-trip, ADR-0032 amendment owner s851): the monsters (world numbers) that can `kill` the
 * sender in one round, and those that can only knock it out (`knockout`), as its own client works them out; both empty = none. Routed
 * by `partySignalRecipients` to the leader the sender follows and nobody else. No HP, armour or resistance, and no rooms.
 */
export type PartySignal =
  | { v: 1; kind: "wait" | "resume" | "light" | "share" | "trained" | "down" | "up" | "loop" }
  | { v: 1; kind: "ready" }
  | { v: 1; kind: "train"; level?: number }
  | { v: 1; kind: "buffs"; up: string[]; names?: Record<string, string | string[]>; named?: string[]; heals?: true; frees?: true; clearsSight?: true; gave?: Record<string, Record<string, string | string[]>> }
  | { v: 1; kind: "needs"; copper: number; bank: boolean; items?: string[]; shop?: boolean; deposit?: true }
  | { v: 1; kind: "short"; copper: number; items?: string[] }
  | { v: 1; kind: "heavy"; state: HeavyState; room?: string }
  | { v: 1; kind: "leader"; state: LeaderState }
  | { v: 1; kind: "bank"; no?: BankRefusal; wait?: number }
  | { v: 1; kind: "ail"; held?: true; blind?: true; self?: true }
  | { v: 1; kind: "cure"; who: string; ail: CureAil }
  | { v: 1; kind: "door"; dir: string; state: DoorCall; tries?: number; mod?: number; bash?: true }
  | { v: 1; kind: "trap"; dir: string; state: TrapCall }
  | { v: 1; kind: "search"; dir: string; state: SearchCall }
  | { v: 1; kind: "exit"; from: string; to: string; state: ExitCall }
  | { v: 1; kind: "deadly"; kill: number[]; knockout: number[] };

/** A `door` signal's step (ADR-0032 amendment, owner s694; `party-door-assist`). */
export type DoorCall = "ask" | "tried" | "done" | "unlocked" | "opened" | "stop";

/** A `trap` signal's step (ADR-0032 amendment, owner s736; `party-trap-assist`). Its `dir` has the `door` bound (MAX_DOOR_DIR). */
export type TrapCall = "ask" | "found" | "disarmed" | "failed" | "stop";

/** A `search` signal's step (ADR-0032 amendment, owner s796; `party-search-assist`). Its `dir` has the `door` bound (MAX_DOOR_DIR). */
export type SearchCall = "ask" | "found" | "stop";

/** An `exit` signal's step (ADR-0032 amendment, owner 2026-12-15; `party-typed-exits`). */
export type ExitCall = "ask" | "ready" | "blocked" | "stop";

/** An `exit` signal's room: `map:room`, whole numbers. One home for the engine's check and the client's. */
export const EXIT_ROOM = /^\d{1,6}:\d{1,6}$/;

/** What a `cure` asks the curer to end (ADR-0032 amendment, owner s686). */
export type CureAil = "held" | "blind";

/** A `bank` refusal's reason (ADR-0032 amendment, owner s643). */
export type BankRefusal = "off" | "loop" | "banks" | "cap";

/**
 * The `heavy` route's one field (ADR-0032 amendments, owner s629 + s648): fell out over 100% (`over`); fell out held, the
 * held line (`held`, s648); free to follow again: back at or under 100%, or the hold wore off (`ready`)
 * still over, copper gone (`stuck`); fell out, or stands apart from the leader it follows, for any other cause (`lost`, owner s847).
 * Only `lost` carries `room` (`map:room`, owner s849): the sender's own, set by the server as the signal goes out.
 */
export type HeavyState = "over" | "held" | "ready" | "stuck" | "lost";

/** The `leader` route's one field (ADR-0032 amendment, owner s842): the leader was knocked down, or is up again. */
export type LeaderState = "down" | "up";

/**
 * The party channel's bounds, one home for the engine's check and the client's builders (each a bound, not a game rule).
 */
/** A `cap` refusal's `wait` bound in seconds: the cap counts a rolling hour. */
export const MAX_BANK_WAIT = 3600; // cap: derived rolling hour (packages/protocol/src/partySignal.ts)
/** A `door` signal's bounds: a direction word ("northeast" is the longest), a member's own tries (the party cap), the door's modifier. */
export const MAX_DOOR_DIR = 9; // cap: derived longest direction word, northeast (packages/protocol/src/partySignal.ts)
export const MAX_DOOR_TRIES = 60; // cap: derived party cap 60, owner s694 (packages/protocol/src/partySignal.ts)
export const MAX_DOOR_MOD = 1000; // cap: input door modifier bound
/** A `buffs` report's bounds: lines, line length, name length, names per line, and `gave` members. */
export const MAX_BUFF_LINES = 32; // cap: input buffs report lines
export const MAX_BUFF_LINE = 120; // cap: input buffs report line length
export const MAX_BUFF_NAME = 40; // cap: input buff name length
export const MAX_BUFF_NAMES = 8; // cap: input buff names per line
export const MAX_GAVE_MEMBERS = 16; // cap: input gave members in a buffs report
/** The most copper a `needs` / `short` may name: 2 000 runics, past any toll sum. */
export const MAX_FUND_COPPER = 2_000_000_000; // cap: input most copper a needs or short names; past any toll sum
/** A `needs` / `short` item list: items, and the length of each. */
export const MAX_FUND_ITEMS = 8; // cap: input fund items per list
export const MAX_FUND_ITEM = 40; // cap: input fund item name length

/** `gave` on the wire: member (lower-cased given name) -> `st` line -> the spell name(s) learned. */
export type BuffGave = Record<string, Record<string, string | string[]>>;

/** A `deadly` signal's bounds: the most monsters in its two lists together, and the highest monster number. */
export const MAX_DEADLY_MONSTERS = 2000; // cap: derived 2000 numbers of 5 digits fit the 16 KB frame (rateLimit.ts maxPayloadBytes); the world has 935 monsters
export const MAX_MONSTER_NUMBER = 65_535; // cap: input highest monster number, 16 bits

/** A `deadly` signal's two lists, or null when they aren't lists of monster numbers within bounds. One home for the engine's check and the client's. */
export function deadlyLists(raw: { kill?: unknown; knockout?: unknown }): { kill: number[]; knockout: number[] } | null {
  const ok = (l: unknown): l is number[] => Array.isArray(l) && l.length <= MAX_DEADLY_MONSTERS && l.every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_MONSTER_NUMBER);
  const { kill, knockout } = raw;
  return ok(kill) && ok(knockout) && kill.length + knockout.length <= MAX_DEADLY_MONSTERS ? { kill: [...kill], knockout: [...knockout] } : null;
}
