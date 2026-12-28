/** The travel runner's caps, waits and fixed notes (`nav/travel.ts`), each with its reason, and the small pure helpers that read them. */

import type { ExitGate } from "../gates.js";
import type { Purse } from "../loot.js";

/**
 * Said once per run when the game prints the too-dark line (`GameState.tooDark`): the loop
 * runner sees no monsters in such a room, so a light helps (`SYS-platform-beta/nav-dark-loop-light`, owner s469). It only
 * tells the player; the run goes on.
 */
export const DARK_NOTICE = "This room is too dark to see in. Light a torch or lantern to see the monsters here.";

/**
 * How long a line may go unfinished before the runner stops. It only fires when the engine stops answering:
 * re-sending instead could run the move twice.
 */
// cap: derived same as MOVE_TIMEOUT_MS in packages/automation/src/automation/runner.ts
export const ANSWER_TIMEOUT_MS = 20000;
/** A lost member is gone back for without asking when the way is this many steps or fewer, and none of them deadly. */
// cap: owner s849 "about 40 steps or fewer" (ADR-0032 amendment)
export const LOST_NEAR_STEPS = 40;
/** How often the question about a lost member works its way out again while the party walks on. */
// cap: engineering a route search over the whole map, kept off every step
export const ASK_FRESHEN_MS = 30_000;
/**
 * How long after leaving a room its late move's line (`DriftRule.lateSaid`) still means we were moved: the 151 recast fires at the
 * next MEDIUM tick, every 3 s (engine `world/timedEffects.ts`), twice that for the line to reach us.
 */
// cap: derived MEDIUM tick 3 s (engine world/timedEffects.ts) x2
export const LATE_SIGN_MS = 6000;
/**
 * The longest a one-way drop waits in its moving room for the fall (`SYS-platform-beta/nav-drift-fall-as-move`): the room's
 * spell drops you on a later MEDIUM tick, every other one (engine rig s585, the Dark Hole: 4 to 6 s after the move).
 */
// cap: measured engine rig s585, Dark Hole drop 4 to 6 s after the move: packages/engine/src/harness/engine-rig/scenario.ts
export const DROP_WAIT_MS = 30000;
/**
 * Held (`SYS-platform-beta/one-way-drop-live-flake`, s634): is the game's answer to any
 * move while the player is held (engine `commands/move.ts`: player[0x7ae]&0x20, a monster's HoldPerson), so it says nothing
 * about the exit. The run waits for the wear-off line, however long, and sends the move again then (or each HELD_PROBE_MS, a
 * wear-off line missed), rather than avoid the exit and re-plan round it (the Dark Hole's d is its only way on). A hold only
 * guessed from a blow (STRUCK_STAYS) has no wear-off line to wait for: its move goes again after HELD_RETRY_MS.
 */
// cap: safety wait before a move that a blow stopped goes again
export const HELD_RETRY_MS = 5000;
/**
 * The send guard (soak-planner-move-burst-throttled): a move refused on the last line sent, not held, goes again only once
 * another line has gone or REFUSED_RESEND_MS have passed; REFUSED_REPEATS_MAX such bare repeats in a row stop the run. A runner
 * safety stop, not game timing: the pause keeps a timed exit's wait-then-resend working (travel.test.ts, the timed-exit
 * wait-then-go-through case).
 */
export const REFUSED_RESEND_MS = HELD_RETRY_MS;
// cap: safety 5 bare repeats, a runner stop
export const REFUSED_REPEATS_MAX = 5;
/**
 * Knocked down on the way out (SYS-platform-beta/runner-move-answer-race, s653): the free attack as the player leaves a room
 * with monsters in it (F-125, engine combat/departureFreeAttack.ts) can leave him held (a monster's
 * knock-down hit spell, HoldPerson), and the move then just doesn't happen, with no line of its own. A move that took a blow
 * and stayed put, with no "no exit" line, is waited out as held, at most STRUCK_STAYS times in a row; after that it is the
 * exit refusing.
 */
export const STRUCK_STAYS = 3;
/**
 * SYS-platform-beta/stat-train-buff-wait (owner s510): a run with stat goals refused `train stats` for altered stats (a
 * stat spell is up, engine commands/train.ts) waits in the trainer's room and asks again this often, for at most
 * `STATS_WAIT_MAX_MS`; then it carries on and the points stay banked for the next train. Host pacing of an addition.
 */
// cap: owner s510 stat-train-buff-wait
export const STATS_RETRY_MS = 30_000;
// cap: safety wait for the stats screen at most 600 s
export const STATS_WAIT_MAX_MS = 10 * 60_000;
/**
 * SYS-platform-beta/bots-arena-attack-stall, loop-errands-starve-never-clear: a loop with an errand due (`Training.overdue`) that
 * got to neither its pickups nor its errands for this long, because a monster stood here at every decision, opens no new fight
 * once: it takes the coins, or sets out.
 */
// cap: engineering several fights' worth, so a room that does clear is left the usual way
export const ERRAND_WAIT_MS = 30_000;
/**
 * SYS-platform-beta/bots-arena-door-pingpong (main s553): a lap that showed no monster waits in a spawn room for one before
 * the next lap, instead of walking the empty lap again at move pace (s508: 1:2150 n / 1:2152 s about once a second). The
 * wait is the room's expected time to its next monster from its spawn rate (`SpawnTable.supply`, `roomSupply`: the game's
 * generation pass every 5 s, `world/respawn.ts`, and the room's regen delay after a kill, or the server's
 * 5 minutes, `world/generate.ts`), held between one pass and 60 s game time.
 */
// cap: safety empty-lap wait of at least 5 s
export const EMPTY_LAP_WAIT_MIN_MS = 5_000;
// cap: safety empty-lap wait of at most 60 s
export const EMPTY_LAP_WAIT_MAX_MS = 60_000;

/** How long an empty lap waits in `room` (above); undefined where nothing spawns (not in the table, or a supply of 0). */
export function spawnWaitMs(table: { rooms: Record<string, number>; supply?: Record<string, number> } | null | undefined, room: string): number | undefined {
  if (!table || table.rooms[room] === undefined) return undefined;
  const perMinute = table.supply?.[room];
  if (perMinute === undefined) return EMPTY_LAP_WAIT_MAX_MS; // an older catalogue: no rate, the cap
  if (perMinute <= 0) return undefined;
  return Math.min(EMPTY_LAP_WAIT_MAX_MS, Math.max(EMPTY_LAP_WAIT_MIN_MS, Math.ceil(60_000 / perMinute)));
}

/**
 * SYS-platform-beta/loop-waits-in-the-dark: a shop trip that came back short, or found no way there, is tried again after this long
 * while something is still to buy. As long as a room is avoided (`AVOID_MS`): what shut the way or emptied the shop has had time to pass.
 */
// cap: safety a failed shop trip is tried again at most every 10 minutes
export const TRADE_RETRY_MS = 10 * 60_000;

/** An avoided monster's room is routed around for this long (spec §4.4). */
// cap: safety how long a run avoids a place
export const AVOID_MS = 10 * 60 * 1000;
/** The back-off from one door that ends the trip (owner s613, `SYS-platform-beta/travel-door-backoff-pingpong`). */
// cap: safety at most 3 back-offs from one door (owner s613)
export const MAX_DOOR_BACKOFFS = 3;
/** Back-offs from one room's crowd before the run stops (`nav/crowd.ts`): a lap that keeps walking back into it stops. */
// cap: safety at most 2 back-offs from one room's crowd
export const MAX_CROWD_BACKOFFS = 2;
/**
 * SYS-platform-beta/crowd-cap-party-arrival (owner hotfix s730): a leader's followers walk in a beat after it, so the first
 * view of a room lists none of them. While a crowd would be skipped only for want of followers the roster has, the leader
 * holds (no move, no fight start, no back-off) this long for them, then decides with whoever is here.
 */
// cap: owner s730 crowd-cap-party-arrival
export const CROWD_PARTY_WAIT_MS = 3000;
/**
 * SYS-platform-beta/crowd-skip-blows-check-party-blind (owner s732): a walk-past note ("skipped: 5 monsters here") stays on
 * the run's chip this long while the run walks on, so the player can read why it left a room after the line scrolled away.
 * Anything else the run does (a fight, a rest, a pickup) says so at once.
 */
// cap: owner s732 crowd-skip-blows-check-party-blind
export const SKIP_NOTE_MS = 10_000;
/**
 * SYS-monster-movement/post-boot-follow-chance: how long a leader followed by a Leave on Sight monster holds for its members' HP,
 * mana and rests, counted over the rooms until they are met. Nobody rests beside it, so without this the run held for ever.
 */
// cap: safety a rest hold beside a monster that follows and isn't fought
export const FOLLOWED_REST_WAIT_MS = 30_000;
/** The follower not seen for this long is lost, and a later one starts that wait anew; the chase itself comes in within a second or two. */
// cap: safety tells a late follower from one that is gone
export const FOLLOWER_LOST_MS = 5_000;
/** Missed jumps that end a run (owner s637 follow-up, as the third door back-off does): each miss is a fall. */
// cap: safety at most 3 missed jumps end a run (owner s637)
export const MAX_JUMP_MISSES = 3;
/** The stop when the way on is a phrase the game refuses while a monster is in the room (`nomonsters`). */
export const crowdedStop = (phrase: string): string => `Stopped: the way on ("${phrase}") needs this room clear of monsters.`;

/** A lever or phrase that works by chance never did, up to the cap (`SYS-platform-beta/nav-chance-lever-all-missed`). */
export const missedStop = (phrase: string): string => `Stopped: "${phrase}" didn't open the way.`;

/**
 * SYS-platform-beta/nav-key-door-party: past a key gate, how long the leader waits in the room for every member to come
 * through on its own (vanilla leaves a follower numbered above the leader behind when the room is not in the leader's trail:
 * it logged in or was teleported there; live-capture-s639.md "Reading"; the member's client,
 * automation/keyDoorFollow.ts, walks it within its `FOLLOW_WINDOW_MS`). Past this, the run stops rather than strand them.
 */
// cap: safety wait for a key door to open
export const KEY_DOOR_WAIT_MS = 30_000;
/** Surprises (a refused move, being moved off the route) the runner re-plans for before stopping (§4.1). */
// cap: safety at most 3 re-plans on a surprise
export const MAX_REPLANS = 3;
/** Tries per thing before giving up: coin pickups (sneaks per room: `stealth.ts`; attacks, rests and casts: `combat.ts`). */
// cap: safety at most 3 tries per thing before giving up
export const MAX_TRIES = 3;
/** Attacks a "Fight back" run sends at a player before it gives up (a refusal answers each: a safe room, a level gap). */
// cap: safety tries before leaving a player-kill room
export const PVP_TRIES = 3;
/** Moves one flight may take before the runner gives up looking for a room with nothing hostile in it. */
// cap: safety a flight takes at most 40 moves
export const MAX_FLEE_STEPS = 40;
/** `deposit` reads at most nine digits of copper (`commands/bank.ts` parseAmount). */
// cap: source packages/engine/src/commands/bank.ts:43 parseAmount reads at most nine digits of copper
/** The purse in copper (`commands/currency.ts` MULTIPLIERS: 1, 10, 100, 10 000, 1 000 000). */
export function copperOf(p: Purse | null): number {
  return p ? p.copper + p.silver * 10 + p.gold * 100 + p.platinum * 10_000 + p.runic * 1_000_000 : 0;
}
/** Rooms remembered as empty when last seen, for a flight to head for. */
export const EMPTY_MEMORY = 40;
/**
 * Back-offs from a room that hurts before a rest is sent: each one heads for a room not seen hostile, so a run that keeps
 * finding none stops instead of swapping rooms (s259: 133 `go hole` in 3.6 s, `SYS-platform-beta/nav-retreat-hostile-pingpong`).
 */
/** The note while the party works a door past the leader's own tries (party-door-assist). */
export const PARTY_DOOR_NOTE = "waiting while the party works the door";
/** Bashes before a door is gone round instead, when a way round needs no key spent this run (`refused`). */
export const BASHES_BEFORE_DETOUR = 5;
/** The most one bash can take (doors.ts bashSelfInjury: GENRDN(1,4) = 1..3). */
// cap: source packages/engine/src/commands/doors.ts:364 bashSelfInjury, GENRDN(1,4) is at most 3
export const BASH_MAX_DAMAGE = 3;
/** The moves a trap step can be: its short direction (`route.ts` SHORT), which `search` and `disarm trap` read. */
export const TRAP_DIR = /^(n|s|e|w|ne|nw|se|sw|u|d)$/;

/** `rejoin`: back to the room a member our move dropped too heavy stands in (party-rejoin-after-drop). */
/** Go Around Deadly Rooms is on, no way misses them, and the player gave no yes (SYS-platform-beta/way-round-every-trip). */
export const DEADLY_WAY_STOP = "Stopped: every way there goes through deadly rooms.";
export const DEADLY_LAP_STOP = "Stopped: every way around a step of the loop goes through deadly rooms.";

/** The way on goes back through deadly rooms an escape took (`fledInto`), which only happens when no other way is there. */
export const BACK_THROUGH_NOTE = "going back through the deadly rooms it ran through: there is no other way";

/** How long a trip fights in a lair for a key before it stops (SYS-platform-beta/travel-key-detour, B). */
// cap: owner s643 travel-key-detour
export const KEY_HUNT_MS = 30 * 60_000;
/** A lair fetch's floor look answered or by a too-dark line: the wait before it looks again (a blinding breath or a monster's darkness lasts tens of seconds). */
// cap: safety wait before looking for the key again
export const KEY_RELOOK_MS = 10_000;

/** A gate the leader holds past (a follower above it may be left behind, s639 trail rule): a key exit, or a door with a key. */
export function keyedGate(g: ExitGate | undefined): boolean {
  return g?.k === "key" || ((g?.k === "door" || g?.k === "locked") && !!g.key);
}
