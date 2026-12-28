/** The travel runner's state (`nav/travel.ts`), all of it in one place: what the run was given and where it stands. The parts read and write it; it decides nothing. */

import { TypedLines } from "../../automation/typedLines.js";
import { RefusedHeals } from "../../automation/refusedHeals.js";
import type { HurtingRooms } from "../roomHurts.js";
import type { WithdrawWhy } from "../errandSteps.js";
import type { OpenHold } from "../openSteps.js";
import type { PartyRecount } from "../partyRecount.js";
import { CombatLayer, CastRound } from "../../automation/combat.js";
import type { ExitCallBack, ExitGather, ExitRegroup } from "../../automation/partyExit.js";
import type { DoorAnswer, DoorTries } from "../doorState.js";
import type { RouteStep, RoomSet, Traveller } from "../route.js";
import { ANSWER_TIMEOUT_MS } from "./limits.js";
import type { TravelSettings, TravelView, MoveInFlight, Pending, Leg, LootList, MonsterRule, TravelTarget, TravelStatus, TravelDanger } from "./types.js";
import { PartyDrops } from "../../automation/droppedMembers.js";
import { DownWatch, HoldSignal, RestWatch } from "../../automation/partyProtocol.js";
import { BlindWatch } from "../../automation/blind.js";
import { CannotActWatch } from "../../automation/cannotAct.js";
import { FearHold } from "../../automation/fear.js";
import { PartyAid, PartySupport } from "../../automation/partySupport.js";
import { KillEnter } from "../../automation/killEnter.js";
import { PlayerPause } from "../../automation/pause.js";
import { LinkHold, RelinkSync } from "../../automation/linkHold.js";
import { NoEffectMemory } from "../../automation/noEffect.js";
import { RunReasons, type ReasonWords, type RunReason } from "../../automation/reasons.js";
import { BuffKeeper, type BuffWait } from "../../automation/buffs.js";
import { PartyLightWait } from "../../automation/darkHold.js";
import type { StepFacts, Tier } from "../../automation/stepOrder.js";
import { CoinSplit } from "../../automation/coinSplit.js";
import { PartyDoorLead } from "../../automation/partyDoor.js";
import { PartyTrapLead } from "../../automation/partyTrap.js";
import { PartySearchLead } from "../../automation/partySearch.js";
import { TrainHost } from "../../automation/partyTrain.js";
import { FundHost } from "../../automation/partyFunds.js";
import { NO_STORE } from "../../automation/partyBank.js";
import { BackstabArm, FightArm, WeaponSwap } from "../../automation/weapons.js";
import { Stealth } from "../../automation/stealth.js";
import type { RoomGraph } from "../../model/stream/room-graph.js";
import type { StatKey } from "../stats.js";
import { ItemPickups } from "../pickups.js";
import type { KeyOffer } from "../keyDetour.js";
import type { LoopDrops } from "../../model/serverOptions.js";
import { noTell, type PartyTeller } from "../../model/partySignal.js";

export class TravelState {
  running = true;
  note = "starting";
  route: RouteStep[] = [];
  index = 0;
  leg: Leg = "approach";
  lap = 1;
  pending: Pending | null = null;
  replans = 0;
  retryCount = 0;
  /** The misses so far at a chance lever pulled in place (`chanceLever`): its step, and how many. */
  pulls: { key: string; n: number } | null = null;
  /** A map-known hidden exit searched past its first tries: its step key, the searches past them, when the next may go. */
  searchOn: { key: string; extra: number; next: number } | null = null;
  /** The door work a back-off left (room, tries so far, until when), taken up again on coming back (travel-walk-door-under-blows). */
  doorBackOff: { room: string; tries: number; door: { key: string; tries: DoorTries } | null; until: number } | null = null;
  /** Back-offs from each door's room this run (`SYS-platform-beta/travel-door-backoff-pingpong`): the third stops the trip. */
  readonly doorBackOffs = new Map<string, number>();
  /** Jumps missed in this lap, or in the whole trip for a destination (`MAX_JUMP_MISSES`); a new lap starts it over. */
  jumpMisses = 0;
  /** A door back-off under way: in the clear room it rests to the rest-until mark before going back, or stops (`stop`). */
  backOffRest: { stop: string | null } | null = null;
  /** The shut door being worked in this room (`workDoor`): its step key and what was sent at it (travel-door-state-aware). */
  door: { key: string; tries: DoorTries } | null = null;
  /** party-door-assist (owner s694): the party's count at the door being worked, and the hold while members try past the solo cap. */
  readonly partyDoor = new PartyDoorLead();
  readonly partyTrap = new PartyTrapLead();
  /** party-search-assist: the hidden exit the party was asked to search with this runner. */
  readonly partySearch = new PartySearchLead();
  partyDoorWait: { key: string } | null = null;
  /** The trap exit being searched and disarmed (`trapPrep`): its step key, the phase and the tries so far. */
  trap: { key: string; phase: "search" | "disarm" | "party" | "walk"; searches: number; disarms: number; spent: boolean } | null = null;
  /** When each trap exit was last disarmed (ms), so a lap does not disarm the same one again inside its 300 s. */
  readonly disarmedAt = new Map<string, number>();
  /**
   * A key exit this run went through (a room ticket's stairs): its item may be used up (move.ts keyExitMove deducts a
   * charge), so a refused step after it is never avoided and re-planned round, which could need the key again; the run stops
   * and says why (`SYS-platform-beta/bolted-door-bash-retry`).
   */
  keyPassed: string | null = null;
  /** travel-route-keys: the room where a door's key was last picked up (one `get` a room visit), until the run leaves it. */
  keyGotAt: string | null = null;
  /** The members to wait for past a key gate (`KEY_DOOR_WAIT_MS`): the room it opened on, its direction, and until when. */
  keyWait: { room: string; how: string; back: ExitCallBack | null; names: string[]; until: number; recount: PartyRecount } | null = null;
  at: string | null = null;
  /**
   * After a spell gate whose cast teleports (`gate.lands`, the 17:3056 squares): the game showed the exit's own room
   * (`shown`) and moved the player on without a room display, so the map stays on `shown` (owner 2026-11-04, ADR-0021,
   * SYS-platform-beta/client-silent-teleport-reveal). The runner knows the gate from the layout and walks on from `at`
   * until the next room display replaces `shown`.
   */
  landed: { shown: string; at: string } | null = null;
  /** `TravelView.heardCount` at the last decide: a move remembers it, to read only the lines after it. */
  heard = 0;
  /** A look sent after a moving room's line moved us (`swept`): the room we were in and when it went. */
  sweptLook: { from: string; at: number } | null = null;
  /** The room the last decide saw, and the rooms left since with when (`swept` reads their late signs for `LATE_SIGN_MS`). */
  sweptRoom: string | null = null;
  roomsLeft: { room: string; at: number }[] = [];
  lastEmpty: string | null = null;
  /** Rooms last seen with no monster in them, newest last (a flight heads for these first). */
  emptySeen: string[] = [];
  /** Under HP-run: keeps moving until a room has nothing hostile in it (`flee`), then rests. */
  fleeing = false;
  fleeFrom: string | null = null;
  fleeSteps = 0;
  /** This flight turned back from deadly rooms: it goes on between the rooms it fled, until one is empty or MAX_FLEE_STEPS. */
  fleeBack = false;
  /** Why it is moving off, for its note and stop line: a back-off (crowd, struck at rest or at a door) says so, not the run mark. */
  fleeWhy: string | null = null;
  /** The flight is a Leave on Sight (automation-monster-priority-flee): its note reads "leaving: <monster> is here". */
  fleeLeaving = false;
  /** The flight leaves a crowd (solo-crowd-limit): over once those that followed are no crowd (`Flight.followersOnly`). */
  fleeCrowd = false;
  /** The flight leaves the room a Leave on Sight monster was met in: over once out, for one that followed is walked on with. */
  fleeMet = false;
  /** Rooms this flight found hostile or already passed through. */
  readonly fleeBad = new Set<string>();
  readonly fleeSeen = new Set<string>();
  /** Rooms this flight left with everything hostile in them following it out: open to run back to (`Flight.followedOut`). */
  readonly fleeEmptied = new Set<string>();
  fleeWait: { line: number; at: number; step: RouteStep; heard: number; hp?: number; foes: readonly string[] } | null = null;
  /** A flight due while a move was unanswered (`Answers.moveUnanswered`): if the answer finds the run still in `room`, it goes then. */
  fleeOwed: { room: string; unsafe: boolean; monster: string | null } | null = null;
  /** The exit a move was refused at as this flight began: this flight doesn't try it, and the route may again later. */
  fleeShut: string | null = null;
  /** The move still unanswered when the run stopped (`Lines.moveInFlight`). */
  leftMoving: MoveInFlight | null = null;
  /** The move the run before this one left unanswered (`TravelRunner.after`): nothing is planned or typed before its answer. */
  after: MoveInFlight | null = null;
  /** Moves in a row that took a blow and stayed put (`STRUCK_STAYS`). */
  struckStays = 0;
  /** The last held answer was the game's own line, with no wear-off line after it (`heldAnswer`). */
  heldSaid = false;
  /** The last line sent, and `heardCount` as it went (`holdMove`). */
  lastSentText = "";
  lastSentHeard = 0;
  lastHp = -1;
  /** `playerAttacks` already answered; the player who attacked, while they stay in this room, and the attacks sent back. */
  pvpSeen = -1;
  pvp: { name: string; room: string; tries: number } | null = null;
  attacked = false;
  /** `unseenBlows` already answered, or seen on arriving in `room` (travel-unseen-attacker, as auto-combat's `unseenAt`). */
  unseen: { room: string; seen: number } | null = null;
  /** `strikes` already counted, or seen on arriving in `room` (SYS-platform-beta/travel-fight-back-on-miss). */
  struck: { room: string; seen: number } | null = null;
  tries = { coins: 0 };
  /** SYS-platform-beta/automation-ground-refresh-enter: one bare Enter after every kill (only the killer is told what a kill dropped). */
  readonly killEnter = new KillEnter();
  /** `rest` sent before a hurting move that never took (walk); reset once resting or the move is taken. */
  restsBeforeHurt = 0;
  readonly combat: CombatLayer;
  /** What each typed line marked, taken back when the game refuses it (`typedLines.ts`): one for every layer below. */
  readonly typed = new TypedLines();
  /** Heals and cures the game refused. */
  readonly heals = new RefusedHeals();
  readonly support = new PartySupport(this.heals, this.typed);
  readonly aid = new PartyAid(this.typed);
  readonly downs = new DownWatch();
  readonly rests = new RestWatch();
  /** Who dropped out of the party here, and the leader to rejoin: the session's (`shareDrops`), else this runner's own. */
  drops = new PartyDrops(NO_STORE);
  ownDrops = true;
  readonly weapons = new WeaponSwap(this.typed);
  /** The backstab weapon between fights; one that is gone or won't wield never ends the run (bring-refused-after-pickup). */
  readonly backstabArm = new BackstabArm(this.weapons);
  /** The Fight Weapon on a trip to a place: given up, the trip fights on with what is in hand (travel-missing-fight-weapon). */
  readonly fightArm = new FightArm(this.weapons);
  /**
   * The reason the fight weapon couldn't be wielded DURING a fight (client-weapon-missing-in-fight): the fight goes on with what
   * is in hand, the wield isn't tried again, and the run stops with this once nothing is left to fight.
   */
  weaponGaveUp: string | null = null;
  readonly buffs = new BuffKeeper(this.typed);
  buffWaits: BuffWait[] = [];
  /** party-coin-split: the lap's coins shared with SHARE at each lap end; `lapDone` waits for the next decision between fights. */
  readonly split = new CoinSplit(this.typed);
  /** party-wait-rests: `wait`/`resume` to the party as this runner's hold starts and ends. */
  readonly holdSignal = new HoldSignal();
  readonly blindWatch = new BlindWatch();
  readonly cannotActWatch = new CannotActWatch(this.typed);
  readonly fear = new FearHold();
  lapDone = false;
  /** The last lap of a laps-limited run is done: its coins are shared too, then the run stops (owner s361). */
  finishing = false;
  /** One cast per round (client-heal-selection-live): heals, buffs, member heals and spell openers wait for the next. */
  readonly round = new CastRound();
  /** Item pickups: what a `get` was refused, what this run picked up since the last `i` (`pickups.ts`, shared with auto-combat). */
  readonly pickups = new ItemPickups();
  /** party-leader-coin-retries: the room where a refused pickup was followed by a fresh look (once per room visit). */
  relooked: string | null = null;
  /** Sneak and the backstab opener (`automation/stealth.ts`, shared with auto-combat). */
  readonly stealth = new Stealth(this.typed);
  readonly avoid = new Map<string, number>();
  /** Exits the game refused (`exitKey`), until when: routed round, even into a goal (nav-goal-door-retries). */
  readonly avoidExits = new Map<string, number>();
  /** The refused timed exits (`gate.k` "timed") among `avoidExits`: until when, and the exit's name for the note. */
  readonly timedShut = new Map<string, { until: number; name: string }>();
  /** Refused command moves whose script needs the room clear of monsters (12:1799 `climb out`): step key -> phrase. */
  readonly crowded = new Map<string, string>();
  /** The only way on is a refused timed exit: walk nothing until `until` (it is open by then), then re-plan. */
  timedWait: { until: number; name: string } | null = null;
  /**
   * Held at a move (`heldLine`): when the move goes again, and, when the game said so, the wear-off lines seen by then
   * (`freedLines`; one more ends it at once). Cleared by a move that goes, or any other refusal.
   */
  held: { next: number; freed?: number } | null = null;
  /** A monster was in view since this lap began; an empty lap (`emptyLap`) waits in a spawn room (`spawnWaitMs`). */
  lapSawMonster = false;
  /** The room the run stands in, while it is too dark to see in; and whether this lap left one unseen: such a lap is not known to be empty. */
  darkRoom: string | null = null;
  lapUnseen = false;
  emptyLap = false;
  emptyWait: { room: string; until: number } | null = null;
  /** Rooms last seen with something hostile in them, until when: a back-off never heads for one (nav-retreat-hostile-pingpong). */
  readonly hostileAt = new Map<string, number>();
  /** The run's last move, until the room it led to is seen: the side a follower comes in from, and `heardCount` as it went. */
  lastMove: { back: string | null; heard: number } | null = null;
  /** The room the character is in, what is listed and what is hostile there, the side it came in from, and the monsters the game said came in behind it (`Flight.seeFollowers`). `blank`: the last list named no monster; `listed` is then the one before it. */
  behind: { room: string | null; blank: boolean; listed: readonly string[]; hostile: readonly string[]; back: string | null; names: readonly string[] } = { room: null, blank: true, listed: [], hostile: [], back: null, names: [] };
  /** Back-offs from a crowd per room this run (solo-crowd-limit). */
  readonly crowdBackOffs = new Map<string, number>();
  /** The room whose crowd decision waits for the leader's followers, and until when (`CROWD_PARTY_WAIT_MS`). */
  crowdWait: { room: string; until: number; asked?: boolean } | null = null;
  /** The fight opening holding with nothing sent, since when (`openHeld`, `OPEN_HOLD_MS`). */
  openHold: OpenHold | null = null;
  /** The last walk-past note and until when the walking note keeps it (`SKIP_NOTE_MS`). */
  skipNote: { text: string; until: number } | null = null;
  /** This decision, off a lap: a Leave on Sight monster is here that only followed in. */
  besideFollower = false;
  /** Since when the party's marks hold the run beside one (`FOLLOWED_REST_WAIT_MS`); null once they are met. */
  restHoldAt: number | null = null;
  /** Since when no follower was seen in that wait (`FOLLOWER_LOST_MS`); null while one is here. */
  followerGoneAt: number | null = null;
  /** Back-offs from a room that hurts since the last rest (MAX_HARM_RETREATS). */
  harmRetreats = 0;
  lastView: TravelView | null = null;
  readonly pause = new PlayerPause(ANSWER_TIMEOUT_MS);
  /** The page's link-quiet signal (`LinkHold`, client-travel-stops-on-silent-drop): a silent cut holds the run. */
  readonly link = new LinkHold();
  /** A move on its way over a resume is judged only once the room is known again. */
  readonly relink = new RelinkSync();
  /** On the way to a trainer (`trainOnLevel`): the training rooms, and the level it set out at. */
  trainTrip: { goals: readonly string[]; level: number; member?: string } | null = null;
  /**
   * party-level-trip: a trainer trip is under way that trains levels until none is in, so `trainAfter` (levels to bank before
   * going) doesn't stop it between two levels. Cleared when no more experience is in, or no trainer is reachable.
   */
  trainRun = false;
  /** party-level-trip: members' `train <level>` requests, one trip at a time. */
  readonly host = new TrainHost();
  /** A level the runner won't set out to train from again: no trainer reachable for it. */
  noTrainer = -1;
  /** On the way to a bank (`bankAt`), and the coins (in copper) held when the deposit went out. */
  bankTrip: {
    goals: readonly string[];
    /** The copper held when the deposit or withdrawal went out. */
    sent: number | null;
    /** A withdrawal instead of a deposit (copper): the toll ahead (`float`), the training fee (`train`), or a trip for the
     *  members' toll coins (`party`: 0 = the leader's own purse already covers its tolls). */
    withdraw?: { copper: number; why: WithdrawWhy };
    /** party-member-bank-request: the member (given name) who asked for this trip; at the bank the members deposit even if the leader has nothing to. */
    member?: string;
  } | null = null;
  /**
   * On the way to buy a key item the way needs (SYS-platform-beta/key-item-auto-buy, the Bard's Room room ticket): the shop
   * rooms that sell it at a price the purse covers (`keyBuyPlan`). Each item is bought at most once a run (`keysBought`);
   * on a loop, once a lap (`lap`: key-item-auto-buy-loops, its `item@lap` mark), and the run then walks back to the lap step
   * that wants it (`rejoin`), which is no longer avoided.
   */
  /** The last withdrawal was held back to stay able to move (owner s630); read by `withdrawn` for its note. */
  heavyBank = false;
  buyTrip: { goals: readonly string[]; item: string; copper: number; lap?: { mark: string; rejoin: RouteStep }; kit?: true; party?: true; note?: string } | null = null;
  /** Starter-kit items this run has set out to buy, and those it has put on or given up on (bots-starter-kit). */
  readonly kitTried = new Set<string>();
  readonly kitDone = new Set<string>();
  /** The price the purse was short of for the next kit item: no new try until it covers it or a deposit is made. */
  kitPoor: number | null = null;
  readonly keysBought = new Set<string>();
  /**
   * SYS-platform-beta/travel-key-detour (owner s642/s643): where a key can be had (`shareKeys`: floors seen this sitting, then
   * lairs by the sysop's LOOPDROPS option) and that option, for the stop line.
   */
  keySources: () => { offers: readonly KeyOffer[]; mode: LoopDrops } = () => ({ offers: [], mode: "off" });
  /** On the way to a key: a floor it was seen on (A), or a monster's lair (B, `monster`; fought in since `since`). */
  /** Who this run's key fetches ask for an item, as `room|name word`: not fought before the lap (nav-lap-unreached-high-bands). */
  readonly keyAsked = new Set<string>();
  /** The kill (`TravelView.kills`) a lair fetch last looked at the floor after. */
  keyLooked = -1;
  /** That look: its room, when it was sent, and the answers that saw nothing by then (`blindLooks` + `tooDark` + `unreadRooms`); one more, and it is sent again after `KEY_RELOOK_MS`. */
  keyLook: { room: string; at: number; unseen: number } | null = null;
  /**
   * `noWayOut`: the fight room has no exit out without the key (`KeyStop.noWayOut`, travel-guard-fight-no-retreat): there the
   * run never leaves the fight. `rested`: the recovery up to the Rest Until / Recover Until marks before the fight was asked for (owner s653).
   * `phrase`: typed in the room for the item (a room script's `giveitem`, travel-room-script-item-source); `typed` once it was.
   * `foe`: its monster is in the lair; `fell`: it was and is gone, so the floor is owed a look (nav-lap-unreached-high-bands).
   */
  keyTrip: { goals: readonly string[]; room: string; item: string; later?: readonly string[]; monster?: string; by?: string; phrase?: string; typed?: true; foe?: true; fell?: true; since?: number; note: string; noWayOut?: true; rested?: true; seen?: number; killed?: number } | null = null;
  /**
   * SYS-platform-beta/party-key-items-trip-shop-detour: a trip whose way takes a key item members lack, with no way round, first
   * walks to the nearest shop selling it (the trip itself kept), asks there, then sets out again. `exits`: the key exits the
   * round avoided, passable again once the members have bought.
   */
  shopFirst: { goals: readonly string[]; exits: readonly string[]; note: string } | null = null;
  /** `room|item` fetches tried this run: a key that wasn't there, or wasn't taken, isn't walked to again. */
  readonly keysTried = new Set<string>();
  /**
   * The loop step the current lap began at, and the lap step a lap's key buy walks back to (s480 live pass): after the buy
   * the run finishes that lap from the step, so laps keep starting where they did (a lap ending in the shop room buys there,
   * with no step out and back). `partLap`: the route is the rest of a lap, so its end always re-plans a whole one.
   */
  lapFrom: number | null = null;
  rejoinAt: RouteStep | null = null;
  partLap = false;
  /**
   * The lap step a rest, flight or trip left unwalked (nav-loop-lap-count-after-rest): after it, the run walks back there and
   * finishes that lap (the key-buy rejoin above), so a long lap broken by rests is still counted once all its steps are walked.
   */
  lapPlace: RouteStep | null = null;
  /** A top-up trip has been made for the toll ahead, or the bank had nothing: not again until the purse covers a toll. */
  topUpDone = false;
  /** A withdrawal brought nothing: the bank holds no coins to speak of until the next deposit. */
  bankEmpty = false;
  /** `GameState.bankDeposit.count` when the leader's `bankbook` went out: a higher count is that answer. */
  bookSeen = 0;
  /** Training the level at `level` costs `cost` and the purse is short: the loop collects until it isn't. */
  poorFor: { level: number; cost: number } | null = null;
  /** Since when an errand due has waited behind fights (`Training.overdue`); null = none waits, or the errands had their turn. */
  errandWait: number | null = null;
  /** The errands' turn is on: no new fight is opened until the pickups and errands have been gone through once. */
  errandTurn = false;
  tollTotal: number | null = null;
  /** `train stats` has been sent and the editor is not yet answered. */
  statsPending = false;
  /** Refused `train stats` for altered stats: when to ask again, and when to give up (`STATS_RETRY_MS`). */
  statsWait: { next: number; until: number } | null = null;
  /** `statsAltered` when the last `train stats` was sent. */
  statsAlteredBefore = 0;
  /** No bank trip until encumbrance has been under the mark again: one is under way, done, or no bank was in reach. */
  bankDone = false;
  /**
   * SYS-platform-beta/automation-item-economy (owner picks s710: 1 = a, 2 = d): on the way to a shop to sell what is over
   * Sell Over and buy back what is under Restock To (`tradeDue`); `lines` are the sells and buys still to send there, `refused` the items a shop on this trip didn't take.
   */
  tradeTrip: { goals: readonly string[]; lines: string[] | null; refused: Set<string> } | null = null;
  /**
   * SYS-platform-beta/loop-replaces-its-light (`LightBack`): the last light carried, whether the loop is out to get one back (`need`), what it
   * buys on this trip, the shops found to have none and whether the bank was asked for it.
   */
  light: { had: string | null; need: boolean; buy: { item: string; want: number } | null; dry: Set<string>; banked: boolean } = { had: null, need: false, buy: null, dry: new Set(), banked: false };
  /** No light to be had: the rooms it may stop in, and the reason it stops with there. */
  safeStop: { goals: readonly string[]; why: string } | null = null;
  /** No trade trip until nothing is due again (as `bankDone`) or `tradeAgain`: one is under way, done, or no shop was in reach. */
  tradeDone = false;
  /** When a trip that left something to buy may be tried again (`Shops.retryTrade`). */
  tradeAgain = 0;
  /** loot-restock-at-no-trip: why the shop trip due was not set out on (no way there), until nothing is due; and the run line's words. */
  tradeSkip: ReasonWords | null = null;
  /** The items the last shop trip left over Sell Over (`Shops.sellWait`). */
  sellLeft: ReadonlySet<string> = new Set();
  /** Why the bank or trainer trip due was not set out on, and why the points stay after a stat train; read only while that holds (`Purse.wait`, `Training.waits`). */
  bankSkip: ReasonWords | null = null;
  trainSkip: ReasonWords | null = null;
  statSkip: { goals: string; text: string } | null = null;
  readonly why = new RunReasons();
  reasons: RunReason[] = [];
  /** automation-silent-feature-sweep (b): the last recovery step had a rest due and walked on, with a monster here. */
  restBlocked = false;
  /** loot-restock-at: an item still at or under its Restock At as a trade trip ended, and how many were carried then (`Shops.restockDue`). */
  restockShort = new Map<string, number>();
  /**
   * party-toll-funds: the members' toll coins are checked before the walk, at each lap's end and at each bank trip
   * (`partyFunds.ts`); `fundDue` is the check waiting for the next decision between fights. A trip off the loop (bank,
   * trainer, shop) whose way crosses a toll is checked as it sets out ("trip", owner s528: into town from Darkwood):
   * that bill is the trip's own tolls, and no bank is in reach before them, so a short member is given its gap there.
   */
  readonly funds = new FundHost();
  fundDue: "start" | "lap" | "bank" | "trip" | "shop" | null = null;
  /** party-deposit-with-leader: the "bank" check after the leader's own deposit; the members are told to bank too. */
  fundDeposit = false;
  /** The open round's bill is a trip's tolls (true) or the way to the loop plus a lap (false). */
  fundTrip = false;
  /**
   * SYS-platform-beta/party-key-items: the open round's key items and tickets (each member carries its own) and their
   * prices in copper, fixed when it asks. `itemsDue`: ask again once no trip is under way (members lacking an item while a
   * trip went on, or the leader just bought a key item: the party stands in the shop). `shopsTried`: shops already asked
   * in, so a member still lacking an item there stops the run instead of walking back (cleared when a round ends well).
   */
  fundItems: { items: string[]; copper: number } = { items: [], copper: 0 };
  itemsDue = false;
  readonly shopsTried = new Set<string>();
  /** The trip whose tolls have been asked for (one ask per trip, re-plans included). */
  tripAsked: object | null = null;

  constructor(
    readonly target: TravelTarget,
    public settings: TravelSettings,
    readonly graph: RoomGraph,
    readonly who: () => Traveller,
    public rules: ReadonlyMap<string, MonsterRule>,
    public loot: LootList,
    /** Sends a line; returns its number on this connection (for `linesDone`). */
    readonly send: (command: string, opts?: { echo?: boolean }) => number,
    readonly onChange: (status: TravelStatus) => void,
    readonly now: () => number,
    /** The lap to count from: a resumed loop keeps its count (nav-resume). */
    lap = 1,
    /** Answers the open stat editor with these stats (`statGoals`); absent = never ask. */
    readonly submitStats?: (stats: Record<StatKey, number>) => void,
    /**
     * Learned danger (`nav/danger.ts`): `map:room` -> why. Routes go round these rooms when they can and say so when they
     * can't; `learn` notes a room where an avoided monster was seen. `lethal`: rooms where a monster can kill the character in
     * one round (`lethalRooms`, ADR-0021's fourth reveal exception): named in the walk note as the route
     * reaches each one, and routed round only with Go Around Deadly Rooms on (`shutRooms`).
     */
    public danger: { rooms: ReadonlyMap<string, string>; learn?: (room: string, why: string) => void; lethal?: ReadonlyMap<string, string> } = { rooms: new Map() },
    /** Puts a party-channel signal out at once (ADR-0032); not a typed line, so no line number and no pacing. */
    readonly tell: PartyTeller = noTell,
    /** What failed on which monster (automation-no-effect-handling): one per connection, shared with the other runners (owner s683). */
    noEffect: NoEffectMemory = new NoEffectMemory(),
  ) {
    this.lap = lap;
    this.leaveNow = target.kind === "destination" && target.leaveNow ? { from: null } : null;
    this.fundDue = "start";
    this.combat = new CombatLayer(settings, new Set(), noEffect, this.heals, this.typed);
    onChange(this.status);
  }

  get status(): TravelStatus {
    const left = this.leg === "loop" ? 0 : Math.max(0, this.route.length - this.index);
    const target = this.trainTrip ? `trainer (then ${this.target.name})` : this.bankTrip ? `bank (then ${this.target.name})`
      : this.buyTrip || this.tradeTrip ? `shop (then ${this.target.name})` : this.target.name;
    const ahead = this.route.slice(this.index);
    const path = ahead.length ? [ahead[0].from, ...ahead.map((s) => s.to)] : [];
    const loop = this.target.kind === "loop" ? { loop: this.target.steps.map((s) => s.from) } : {};
    const notice = [this.darkNotice, this.running ? this.backstabArm.notice : null, this.running ? this.fightArm.notice : null].filter(Boolean).join(" ");
    const lost = this.running ? this.drops.heavyMembers.question() : null;
    return { running: this.running, target, kind: this.target.kind, stepsLeft: left, lap: this.lap, note: this.note, ...(this.running && this.buffWaits.length ? { buffWaits: this.buffWaits } : {}), ...(this.running && this.reasons.length ? { reasons: this.reasons } : {}), statsPending: this.statsPending, path, ...loop, ...(this.trainTrip || this.bankTrip || this.buyTrip || this.tradeTrip || this.safeStop ? { trip: true } : {}), ...(this.light.had ? { light: this.light.had } : {}), ...(notice ? { notice } : {}), ...(this.running && this.walkDanger ? { danger: this.walkDanger } : {}), ...(lost ? { lost } : {}) };
  }

  /** `TravelView.tooDark` at the run's first decision, and the notice once a later too-dark line has been seen. */
  darkBase: number | null = null;
  darkNotice: string | null = null;
  /** runner-dark-light-retry: the dark room a carried light was lit in by the dark hold (once per visit: cleared once the room is seen). */
  darkLampRoom: string | null = null;
  /** party-light-request: the wait for a party member's light in a dark room this character can't light itself. */
  readonly partyLight = new PartyLightWait();
  /**
   * The runner's one priority order (`automation/stepOrder.ts`, SYS-platform-beta/runner-defend-first-foundation, owner s650):
   * the facts and tier of this decision. Built before the recovery step; until then (and on a fresh decision) nothing is due.
   */
  facts: StepFacts = { defend: false, dark: false, recover: false, obstacle: false };
  tier: Tier = 5;
  /**
   * An obstacle chain's answer, recorded by `settle` and acted on at the obstacle tier (`obstacleStep`): a door's answer, a
   * refused move's (held, or the door's state), or a retry's. `settle` never sends the chain's next line itself, so a fight,
   * the light hold or a rest comes first and the chain resumes at the same try.
   */
  /** The number of the last line the run sent (`sendLine`): an obstacle record is stale only once a line has gone after it. */
  lastSentLine = 0;
  /**
   * The last move refused while not held (`refusedAgain`): the line that sent it, when it was answered, the bare repeats before
   * it (the same move again with no other line between) and whether the guard let it go again.
   */
  refusedMove: { key: string; line: number; at: number; repeats: number; resent?: boolean } | null = null;
  obstacleDue:
    | ({ key: string; stale?: boolean; line: number } & (
      | { kind: "door"; answer: DoorAnswer }
      | { kind: "retry" }
      | { kind: "refused"; held: boolean; answer: DoorAnswer }))
    | null = null;

  /** The room a Step Back trip leaves before anything else (`Destination.leaveNow`), until it is out of it. */
  leaveNow: { from: string | null } | null = null;

  /** party-member-bank-request: a pickup while following left something wanted on the floor for the carry limit: the weight carried then. */
  full: number | null = null;

  /**
   * A too-heavy member is `ready` (`HeavyMembers.back`): a route to the room it fell behind in, the way Travel walks any other
   * (round learned danger first). With the room unknown or no way there, the run stops and says so.
   */
  rejoinFor = "";

  /** party-typed-exits: who was in the party when the leader typed a `command` exit (given names), and that step. */
  exitParty: { step: RouteStep; names: string[] } | null = null;
  /** party-typed-exits: past that exit, the party forming again; `step`: the one to advance past once it has. */
  regroup: { room: string; step: RouteStep; group: ExitRegroup } | null = null;

  gather: ExitGather | null = null;
  /** The exit the members were asked about and may be ready for: a run that stops before it says `stop` (`stop`). */
  exitAsked: { from: string; to: string } | null = null;

  /** `TravelView.deaths` when the run began. */
  deathsSeen: number | null = null;

  /** No move of this run has arrived yet and it has not looked for that: a first move the game knows no exit for looks once (`settle`). */
  startUnproven = true;

  /** The room `recountRoom` looked in, until the run leaves it. */
  recounted: string | null = null;

  /**
   * The player's yes, for this run, to a way through deadly rooms when no way misses them (SYS-platform-beta/way-round-every-trip).
   * Given on the plan's confirmation and kept by Resume, a reload and Autopilot (`launchRunner`); without it the run stops and says so.
   */
  deadlyOk = false;
  /** The deadly rooms a search under way may enter (`withYes`): some, or all of them; null = none. */
  letIn: ReadonlySet<string> | "all" | null = null;
  /** The trip set out on through deadly rooms by the player's yes: its re-plans may take them too. */
  openTrip: object | null = null;
  /**
   * The deadly rooms a flight or a back-off had to take (`escape`): the way back may take them again when no other way is
   * there, with no yes asked, or the escape would leave the player stuck behind them. Forgotten once the lap is walked again.
   */
  readonly fledInto = new Set<string>();
  /** The deadly rooms off the lap, worked out once for each set of them (`redanger`). */
  offLapDeadly?: RoomSet;

  /** The deadly rooms changed while the run goes on (`redanger`), and the way under way hasn't been planned again yet. */
  deadlyMoved = false;

  /** The first learned danger room the planned route can't avoid (Black Wasteland, "where you died"); null for none. */
  dangerAhead: { room: string; why: string } | null = null;
  /** The danger room the walk warns of now (`TravelStatus.danger`), set at each step of a leg; null for none. */
  walkDanger: TravelDanger | null = null;

  /** Every room whose spell can't hurt, for `retreatToSafe`: built once, and again when what hurts this character (`of`: `Flight.hurtKey`) changes. */
  safeRooms?: { of: ReadonlySet<string> | string; rooms: Set<string> };
  /** A bot's own hurting rooms, read in place of `RoomNode.harm` and `burns`; undefined for a player (SYS-platform-beta/bots-hurting-rooms). */
  hurting?: HurtingRooms;
  /** Rooms of `hurting` the run rests in after all (`Flight.restsAnyway`). */
  readonly restAnyway = new Set<string>();

  /** The lap whose walking note the stock words took, and the lap they were dismissed in (`stockNote`). */
  stockLap = -1;
  stockGone = -1;
  /** The lap whose start listed `i` after an item use (`ItemUser.listingDue`): once a lap. */
  stockListLap = -1;
}
