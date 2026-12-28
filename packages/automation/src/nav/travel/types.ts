/** The travel runner's types and setting defaults (`nav/travel.ts`): what it is given, what it reads each decision, and what it reports. */

import type { DropsView, LostAsk } from "../../automation/droppedMembers.js";
import type { PartyView } from "../../automation/partyProtocol.js";
import type { CombatLayer, CombatView, FightView } from "../../automation/combat.js";
import { type CombatProfile, SETTINGS_V } from "../../automation/profile.js";
import type { RunReason } from "../../automation/reasons.js";
import type { BuffKeeper, BuffWait } from "../../automation/buffs.js";
import type { CoinSplitView } from "../../automation/coinSplit.js";
import type { TrainView } from "../../automation/partyTrain.js";
import type { FundView } from "../../automation/partyFunds.js";
import type { BankAskView } from "../../automation/partyBank.js";
import type { WeaponView } from "../../automation/weapons.js";
import type { RouteStep } from "../route.js";
import type { RunnerSettings } from "../../automation/runner.js";
import type { GameState, KnownSpell } from "../../model/stream/game-state.js";
import type { StatEditorView, StatGoal } from "../stats.js";
import type { Purse, Weight } from "../loot.js";
import type { Denomination } from "../../model/currency.js";
import type { CrowdView } from "../crowd.js";
import type { KeyOffer } from "../keyDetour.js";
import type { CureAsk, DoorCallRec, ExitCallRec, SearchCallRec, TrapCallRec, PartyAil } from "../../model/partySignal.js";
import type { ItemUseView } from "../../automation/itemUse.js";

/** The whole combat profile (`automation/profile.ts`: thresholds, attacked, backstab, heal spells) and the movement settings. */
export interface TravelSettings extends RunnerSettings, CombatProfile {
  /** Bots: run at or under a hostile monster's hardest blow too (`CombatSettings.runBeforeHardestHit`, owner s510). */
  runBeforeHardestHit?: boolean;
  /** Bots: the heavy-round rule (`CombatSettings.heavyStart`, `nav/heavyRound.ts`). */
  heavyStart?: number;
  /** Sneak before moving when the character can (default on). */
  stealth: boolean;
  /**
   * Go Around Deadly Rooms (SYS-platform-beta/way-round-every-trip, ADR-0021 "One setting for every trip"): one setting per
   * character, off until ticked; every plan's box and the settings page tick this one.
   */
  aroundDeadly: boolean;
  /** Loops: pick up coins and listed items only while encumbrance stays at or under this % (`nav/loot.ts`; default 32). */
  pickupLimit: number;
  /** Loops: something wanted won't fit under the limit: leave it and carry on (default), or stop. */
  overLimit: "skip" | "stop";
  /**
   * Loops and auto-combat: coin types left on the floor (loop-coin-pickup-leave-coins; default none, every coin is taken),
   * e.g. copper for a caster kept light. Never picked up, so never "won't fit". Death recovery and the Actions pick-up ignore it.
   */
  leaveCoins: Denomination[];
  /** Loops: at this encumbrance % (0 = never), walk to the nearest bank, `deposit` every coin, and go back. */
  bankAt: number;
  /** Loops: the bank must be this many steps away or fewer (0 = any distance); farther, the loop carries on. */
  bankWithin: number;
  /**
   * Loops: gold a bank trip leaves in the purse (0 = none beyond the loop's tolls). The loop's own tolls are kept
   * regardless, and when the purse is short for the toll ahead the runner withdraws the difference first.
   */
  bankKeep: number;
  /** Loops: when the experience for the next level is in, walk to a trainer for your class and level, `train`, then go back. */
  trainOnLevel: boolean;
  /**
   * Loops: never train at or past this level (0 = no cap). Set only by the server for a bot's run (SYS-platform-beta/
   * bots-governor, ADR-0031 d4): experience may pile up, the level holds. A player's runs leave it 0.
   */
  trainCap: number;
  /**
   * Loops: gear to buy and put on, first to last (SYS-platform-beta/bots-starter-kit). Set only by the server for a bot's
   * run (`botKit`, engine platform/bots/kit.ts): an item carried is worn or wielded; one not carried is bought at the
   * nearest of its shop rooms once the purse (after a withdrawal) covers it. A player's runs leave it empty.
   */
  kit: KitItem[];
  /** Loops: after a level is trained, spend the character points on these stats in this order (`nav/stats.ts`); empty = leave them banked. */
  statGoals: StatGoal[];
  /**
   * A player attacks (SYS-platform-beta/offline-pvp-response, owner s354): stop the run (the tab's runs; offline, the
   * wind-down then walks back the way it came and quits: "Run"), or fight back at that player ("Fight back", offline only).
   * A player who only walks in changes nothing but the room spell, which waits (owner 2026-11-09).
   */
  playerAttacked: "stop" | "fight";
}

/** One item of a bot's starter kit (`TravelSettings.kit`): the name `buy` takes, its dearest price, its shop rooms, the verb. */
export interface KitItem {
  item: string;
  copper: number;
  rooms: string[];
  /** wield / wear it; `read` a spell scroll (learns the spell); `light` a torch or lantern (bots-newhaven-start). */
  verb: "wield" | "wear" | "read" | "light";
  /** A light: seen to only once the run has met a room too dark to see in (`GameState.tooDark`), as a player would. */
  dark?: true;
}

export const DEFAULT_TRAVEL_SETTINGS: TravelSettings = {
  restBelow: 60, restUntil: 95, runBelow: 25, runBelowSet: false, manaRestSet: false, buffsSet: false, fightHealBelow: 50, healKeep: 1, settingsV: SETTINGS_V, laps: 0, attacked: "fight", stealth: true, aroundDeadly: true, backstab: true, backstabWeapon: "", martial: "", fightWeapon: "", altWeapon: "", afterFight: "keep", buffs: [], pickupLimit: 32,
  overLimit: "skip", leaveCoins: [], healSpells: true, bankAt: 0, bankWithin: 40, bankKeep: 0, trainOnLevel: false, trainCap: 0, kit: [], statGoals: [], attackSpells: [], attackSpellsSet: false, openerSpell: "", openerCasts: 1, attackCasts: 0, attackManaFloor: 0, spellStopTier: 0, monsterSpells: {}, monsterOrder: {}, noBackstab: [], buffManaBelow: 0, buffsMode: "on", roomSpell: "", roomMin: 3, roomCasts: 0, roomKeep: 0, crowdCap: 3,
  runManaBelow: 0, manaBelow: 0, manaUntil: 90, recoverWith: "auto", recoverWithV: 2, healList: [], healListSeeded: false, healItems: [], healItemBelow: 50, cureItems: [], partyWaitHp: 50, partyWaitMana: 0, partyWaitResting: true, partySignal: true, partyShare: true,
  partyWaitMinutes: 5, partyHealBelow: 50, partyFightHealBelow: 50, partyHeal: true, partyCure: true, fightCure: true, cureHeldBlind: false, partyAid: true, trainAfter: 1, partyTrain: true, partyBankAsks: 1, partyAcceptFrom: [], partyJoinNow: [], playerAttacked: "stop",
};

/** The account's item list (lower-case names), every gettable item's weight, and per-item carry limits, by lower-case name. */
export interface LootList {
  wanted: ReadonlySet<string>;
  weights: ReadonlyMap<string, number>;
  /** The most of an item to carry (nav-loot-limits); absent = no limit but the weight. */
  limits?: ReadonlyMap<string, number>;
  /** Sell Over (automation-item-economy): a loop sells any carried past this many; absent = never sold. */
  sellOver?: ReadonlyMap<string, number>;
  /** Restock To (automation-item-economy): a loop buys back up to this many when fewer are carried; absent = never bought. */
  restockTo?: ReadonlyMap<string, number>;
  /** Restock At (loot-restock-at): a trip to buy starts only with this many or fewer; absent, or not under Restock To = any under it. */
  restockAt?: ReadonlyMap<string, number>;
}

/**
 * A Loot row's shop marks (SYS-platform-beta/automation-item-economy, owner pick 1 = a): Sell Over sells any carried past it,
 * Restock To buys back up to it when fewer are carried (`TravelRunner` trade trip). Restock At (loot-restock-at) holds that trip
 * until this many or fewer are left. Absent = off.
 */
export interface LootTrade {
  sellOver?: number;
  restockTo?: number;
  restockAt?: number;
}

export const NO_LOOT: LootList = { wanted: new Set(), weights: new Map() };

/** Per monster name (as in the third-party auto-play clients): attack it, avoid its room for a while, or leave it be. */
export type MonsterRule = "attack" | "avoid" | "ignore" | "leave";

export type TravelTarget =
  | { kind: "destination"; name: string; goals: readonly string[]; avoid?: readonly string[]; leaveNow?: boolean }
  | {
      kind: "loop";
      name: string;
      steps: readonly RouteStep[];
      /** The rooms the walk to the loop aims at (`approachGoals`): a lap behind a gate, its first room; else every lap room. */
      approach?: readonly string[];
      /**
       * A gated loop's gate-key droppers' lairs (`gateDropOffers`, SYS-platform-beta/nav-gated-loop-drop-steer, owner s763):
       * B offers the approach adds under LOOPDROPS `seen` only.
       */
      gateOffers?: readonly KeyOffer[];
      /** The training rooms that can take a character of this level to the next (`trainOnLevel`). */
      trainers?: (level: number, className?: string) => readonly string[];
      /** Every bank room (`bankAt`): the walk goes to the nearest. */
      banks?: readonly string[];
      /** What `train` costs in copper at this training room for a character of this level (`trainOnLevel`); absent = not checked. */
      trainCost?: (level: number, room: string) => number;
      /**
       * How long a lap that showed no monster waits in this room for one (`spawnWaitMs`); undefined: not a room where monsters
       * spawn, so the wait is taken at the next one on the lap (SYS-platform-beta/bots-arena-door-pingpong).
       */
      spawnWait?: (room: string) => number | undefined;
    };

export type { MoveInFlight } from "../moveInFlight.js";

/** What the runner reads from the game state each time it changes. */
export interface TravelView extends WeaponView, ItemUseView {
  /** automation-carried-light: the carried light the stream last saw lit (`GameState.litLight`); absent = none seen. */
  litLight?: string | null;
  /** This sitting's kills (`GameState.lastKill.n`; 0 = none) and the room of the last: a lair fetch looks at the floor after each (travel-key-detour-live). */
  kills?: number;
  killRoom?: string | null;
  /** Wear-off lines and fizzled casts seen (client-buffs, `GameState.wornOff` / `castFails`). */
  wornOff: Readonly<Record<string, number>>;
  castFails: Readonly<Record<string, number>>;
  /** The lines `st` prints for the active spells (buff-recast-while-active, `GameState.upLines`); null = not pushed. */
  upLines?: readonly string[] | null;
  /** The server's name for each of them (buff-keeper-shared-line-names, `GameState.upSpells`). */
  upSpells?: GameState["upSpells"];
  /** The already-cast lines (with the cast-a-spell word) seen (`GameState.castLocks`). */
  castLocks: number;
  /** Too-dark refusals seen (`GameState.tooDark`): a light rule casts on a new one while the current room is dark. */
  tooDark?: number;
  /** answers seen (`GameState.blindLooks`): a lair fetch's look that saw nothing is tried again. */
  blindLooks?: number;
  /** Silent room reads that told nothing (`GameState.unreadRooms`): who is here and the floor are still the old ones. */
  unreadRooms?: number;
  /**
   * automation-cures-beyond-poison-review (b): the held / blind signs `CombatLayer.recover` reads with `cureHeldBlind`
   * (`GameState.heldMoves`, `freedLines`); see `CombatView`.
   */
  heldMoves?: number;
  freedLines?: number;
  /** `GameState.roomDark` / `castsTyped` (automation-light-late-recast). */
  roomDark?: boolean;
  castsTyped?: Readonly<Record<string, number>>;
  /** `GameState.lightCalls` (automation-light-party-ask). */
  lightCalls?: Readonly<Record<string, number>>;
  /** `GameState.partyBuffs` (party-buff-reports). */
  partyBuffs?: Readonly<Record<string, { up: readonly string[]; at: number; frees?: true; clearsSight?: true }>>;
  /** party-coin-split (`coinSplit.ts`): this character's name, its coin pickups and `share` calls. */
  self?: string;
  /** automation-cures-beyond-poison-review (b): members' held/blind state and the leader's asks (`GameState.partyAils`, `cureAsks`). */
  partyAils?: Readonly<Record<string, PartyAil>>;
  cureAsks?: Readonly<Record<string, CureAsk>>;
  /** party-door-assist (ADR-0032 amendment, owner s694): the party's `door` signals (`GameState.doorCalls`). */
  doorCalls?: Readonly<Record<string, DoorCallRec>>;
  /** party-trap-assist (ADR-0032 amendment, owner s736): the party's `trap` signals (`GameState.trapCalls`). */
  trapCalls?: Readonly<Record<string, TrapCallRec>>;
  /** party-typed-exits (ADR-0032 amendment, owner 2026-12-15): the party's `exit` signals (`GameState.exitCalls`). */
  exitCalls?: Readonly<Record<string, ExitCallRec>>;
  /** party-search-assist (ADR-0032 amendment, owner s796): the party's `search` signals (`GameState.searchCalls`). */
  searchCalls?: Readonly<Record<string, SearchCallRec>>;
  coinsPickedUp?: CoinSplitView["coinsPickedUp"];
  shareCalls?: CoinSplitView["shareCalls"];
  /** party-level-trip (`partyTrain.ts`): untrained levels the experience covers, the server's cap on them, and the `train` / `trained` signals heard. */
  banked?: number;
  levelBank?: number;
  trainCalls?: TrainView["trainCalls"];
  trainedCalls?: TrainView["trainedCalls"];
  /** party-toll-funds (`partyFunds.ts`): the members' `ready` / `short` answers (`GameState.fundCalls`). */
  fundCalls?: FundView["fundCalls"];
  /** Spells refused as too powerful (`GameState.castRefused`): the opener skips them. */
  castRefused?: number;
  /** automation-no-effect-handling: weapon / spell no-effect lines seen (`GameState.weaponNoEffect`, `spellNoEffect`). */
  weaponNoEffect?: number;
  spellNoEffect?: number;
  /** automation-caster-attack-ladder: landed attack-spell casts and the last wound tier `look` showed (`CombatView`). */
  castLands?: Readonly<Record<string, number>>;
  /** lines seen (`GameState.roomNoEffect`, automation-room-spell-ladder). */
  noEffect?: number;
  foeCondition?: string | null;
  foeTier?: number | null;
  foeConditionOf?: string | null;
  conditionLines?: number;
  /** lines seen (`GameState.tooSick`): REST refused while poisoned. */
  tooSick?: number;
  /** lines seen (`GameState.illLines`): the slow tick's poison damage (automation-self-cure-poison). */
  ill?: number;
  /** The stats-altered refusals of `train stats` seen (`GameState.statsAltered`). */
  statsAltered?: number;
  /** The not-here answers to `get` (`GameState.getNoMatch`): a pickup someone else got to first. */
  getNoMatch?: number;
  /** The carry refusals seen (`GameState.carryRefused`): a pickup the pack had no room for. */
  carryRefused?: number;
  /** The player's own swing lines seen in combat (`GameState.ownSwings`): the backstab opener's round has resolved. */
  ownSwings: number;
  room: string | null;
  hp: number;
  maxHp: number;
  ma: number | null;
  maxMa: number | null;
  /** The pool is kai (powers are invoked). */
  kai: boolean;
  /** The class fights with martial arts (Mystic in vanilla): the profile's martial verb is used (`CombatView.martialClass`). */
  martialClass?: boolean;
  inCombat: boolean;
  resting: boolean;
  meditating: boolean;
  /** Players here outside the party (`party.ts` `strangers`): the room spell waits while one is here (owner 2026-11-09). */
  strangers: readonly string[];
  /** Attacks by a player seen so far and the last attacker (`GameState.playerAttacks`); optional so a view without them reads none. */
  playerAttacks?: number;
  playerAttacker?: string;
  /** Lines at the player from a monster no list here shows, and the last one's name (`GameState.unseenBlows` /
   *  `unseenAttacker`); optional so a view without them reads none. */
  unseenBlows?: number;
  unseenAttacker?: string;
  /** Blow lines at the player from a listed monster, hit or miss, and its list entry (`GameState.strikes` / `struckBy`):
   *  a miss is an attack too (SYS-platform-beta/travel-fight-back-on-miss). Optional so a view without them reads none. */
  strikes?: number;
  struckBy?: string;
  /** Every player in the room (client-party-support: the members here it can cast at). */
  roomPlayers: readonly string[];
  /** The party and its `wait` signals (client-party-protocol, party channel): the next move holds for a member below the marks. */
  party: PartyView["party"];
  partyWaits: PartyView["partyWaits"];
  partyResumes?: PartyView["partyResumes"];
  /** party-auto-aid-downed-leaves-party: the drop and invite lines seen (`GameState.playerDrops`, `invitesReceived`). */
  playerDrops?: Readonly<Record<string, number>>;
  invitesReceived?: Readonly<Record<string, number>>;
  /** party-rejoin-after-drop: the `heavy` calls from members our move dropped too heavy (`GameState.heavyCalls`). */
  heavyCalls?: DropsView["heavyCalls"];
  /** party-member-bank-request: the members' `bank` asks (`GameState.bankCalls`). */
  bankCalls?: BankAskView["bankCalls"];
  /** Every monster in the room, and those the engine marks as possibly hostile. */
  monsters: readonly string[];
  hostile: readonly string[];
  /** automation-cannot-act-hold (`GameState.cannotAct`): an ability-71 refusal ate the last command; the run holds and looks now and then. */
  cannotAct?: boolean;
  /** The lines so refused, by number (`GameState.refusedLines`). Absent = not known one by one. */
  refusedLines?: readonly number[];
  /** `GameState.sessionDeaths`: a death ends the run (a knock-down alone is waited out). Absent = not known. */
  deaths?: number;
  /** automation-fear-refusal (`GameState.afraid`): the fear refuses every attack and cast; the run holds them (automation/fear.ts). */
  afraid?: boolean;
  /** automation-cure-blind-held (`GameState.blind`): blind, the run holds (no move on, no new fight) and looks each minute. */
  blind?: boolean;
  /** The hardest blow a hostile monster here has landed this session (`GameState.hardestHits`); absent = none. */
  hardestHit?: number;
  /** Bots: the heavy rounds of the hostile monsters here, added (`nav/heavyRound.ts`); absent = not read. */
  heavyRound?: number;
  /** The notice entries (a count plus a coin name, or a count plus an item). */
  ground: readonly string[];
  /** Carried weight and the most the player can carry (the `self` push); null before it. */
  weight: Weight | null;
  /** Coins carried by type (the `purse` push); null before it. */
  purse: Purse | null;
  /** The last `bankbook` balance read (`GameState.bankDeposit`): the leader reads it before withdrawing (party-toll-funds-leader-partial-bank). */
  bankDeposit?: { copper: number; count: number } | null;
  /** Items and keys held as of the last `i`, by lower-case name (nav-loot-limits). */
  carried: ReadonlyMap<string, number>;
  /** How many `i` listings the client has read: a change means `carried` is fresh. */
  carriedSeen: number;
  /** lines seen so far. */
  backstabRefused: number;
  /** Game lines seen, and the last few (`GameState.heardTail`); optional so a view without them reads none. */
  heardCount?: number;
  heardTail?: readonly string[];
  /** The room's obvious-exits entries as last shown (`GameState.exits`): (travel-door-state-aware). */
  exits?: readonly string[];
  /** How many of the lines sent on this connection the engine has finished (`done`). */
  linesDone: number;
  /** Resumes on a new socket so far (`RelinkSync`); absent = none. */
  relinks?: number;
  /** Sneak as the terminal shows it (`stream/matchers.ts` sneakLine); null before any sign. */
  sneaking: boolean | null;
  /** in this room. */
  sneakBlocked: boolean;
  /** The character can sneak (the engine's `stealth` capability). */
  canSneak: boolean;
  spells: readonly KnownSpell[];
  level: number;
  /** Experience still needed for the next level (the engine's `exp` push); null before the first one. */
  xpNeeded: number | null;
  /** The stat editor the server has open (`train stats`), or null/absent. */
  statEditor?: StatEditorView | null;
}

/** The runner's view as the party trip reads it. */
export const trainView = (v: TravelView): TrainView => ({
  party: v.party, self: v.self, level: v.level, xpNeeded: v.xpNeeded, banked: v.banked, levelBank: v.levelBank,
  trainCalls: v.trainCalls, trainedCalls: v.trainedCalls,
});

export interface TravelStatus {
  running: boolean;
  target: string;
  kind: TravelTarget["kind"];
  /** Steps left to the destination, or to the loop's start. */
  stepsLeft: number;
  lap: number;
  /** What it's doing ("walking", "resting 64%"…), or why it stopped. */
  note: string;
  /** Buffs that are down and wait, and why (`BuffKeeper.waits`, SYS-platform-beta/buff-skip-visible); absent = none. */
  buffWaits?: BuffWait[];
  /** Why a feature isn't acting (a shop, bank or trainer trip, a buff, a heal), newest first (`RunReasons`); absent = none. */
  reasons?: RunReason[];
  /** The runner has opened the stat editor and answers it itself: the modal stays hidden. */
  statsPending?: boolean;
  /** The rooms (`map:room`) still ahead on the leg being walked, from the step's room on (the map draws it). */
  path: string[];
  /** A loop's lap, room by room (the map draws it); absent for a destination. */
  loop?: string[];
  /** A trainer or bank trip off the loop is under way: the chip never shows the lap then (party-trip-lost-on-retreat:
   *  resting after a run, the empty route read as "lap 1" and looked like the trip was dropped). */
  trip?: boolean;
  /** A word to the player that doesn't stop the run: the room is too dark to see monsters in (`DARK_NOTICE`). */
  notice?: string;
  /** A danger room the route walks through, next ahead (the status line warns of it); absent = none ahead. */
  danger?: TravelDanger;
  /** A member left behind the leader doesn't go back for unasked: Go Back or Go On Without (`TravelRunner.answerLost`); absent = none. */
  lost?: LostAsk;
  /** The last light carried: the next runner of this run (Resume, a reload, Autopilot) knows of it (loop-replaces-its-light). */
  light?: string;
}

/**
 * A danger room on the route: `room` its name, `why` the learned reason ("where you died", `nav/danger.ts`) or, `lethal`, the
 * one-round words (`lethalRooms`, ADR-0021's fourth reveal exception; owner s775 "Warn only": never routed round).
 */
export interface TravelDanger { room: string; why: string; lethal?: true }

export type Pending =
  | { kind: "move"; step: RouteStep; at: number; line: number; heard: number; looked?: boolean; sent?: number; hp?: number }
  | { kind: "answer"; at: number; line: number; heard?: number; then?: "trap" | "retry" | "door" | "advance" | "pulled" | "trained" | "banked" | "bookRead" | "withdrawn" | "statsOpened" | "buyLooked" | "bought" | "traded" | "tradeLooked";
    /** The line itself, when the character couldn't act as it ran: it goes again once the hold is over (`holdMove`). */
    again?: string };

export type Leg = "approach" | "loop" | "retreat" | "train" | "bank" | "buy" | "rejoin" | "key" | "shop" | "trade" | "safe";

/** What decision phase 1 (`decideStart`) hands on: the view as known, the combat view, the fight heal due, the run facts. */
export interface DecideStart {
  /** Phase 1 returned only once the room was known. */
  v: TravelView & { room: string };
  cv: CombatView;
  heal: ReturnType<CombatLayer["fightHeal"]>;
  cornered: boolean;
  runDue: boolean;
  striker: string | null;
}
/** Phase 2 (`decideFightAids`) adds the light cast this decision, if any. */
export interface DecideAids extends DecideStart {
  lit: ReturnType<BuffKeeper["lightNow"]>;
}
/** Phase 3 (`decideEngaged`) adds the foes and how this run answers them. */
export interface DecideFight extends DecideAids {
  fightBack: boolean;
  opens: boolean;
  foes: string[];
  hunt: string | undefined;
  fv: FightView;
  crowdView: CrowdView;
}
/** Phase 4 (`decideOpen`) adds the foe of this decision, an unseen striker, the crowd note and blindness. */
export interface DecideMet extends DecideFight {
  unseen: string | null;
  foe: string | null;
  crowd: string | null;
  blind: boolean;
  /** The foe here is left standing this once: an errand is overdue (`Training.overdue`). */
  leaving: boolean;
}
