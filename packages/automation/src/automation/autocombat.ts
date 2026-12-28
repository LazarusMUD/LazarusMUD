import { TypedLines } from "./typedLines.js";
import { READ_PACK } from "./readPack.js";
import type { Party } from "../model/party.js";
import { WaitSignal, leaderWaits, type PartyView } from "./partyProtocol.js";
import { noTell, type CureAsk, type PartyAil, type PartyTeller } from "../model/partySignal.js";
import { PartyDrops } from "./droppedMembers.js";
import type { KeyDoorFollow } from "./keyDoorFollow.js";
import { KILL_ENTER_NOTE, LOOK_NOTE, PartyAid, PartySupport } from "./partySupport.js";
import { CAST_ROUND_MS, CastRound, CombatLayer, type CombatView, type FightView } from "./combat.js";
import { NoEffectMemory } from "./noEffect.js";
import { PlayerPause } from "./pause.js";
import { LinkHold } from "./linkHold.js";
import { BLIND_NOTE, BlindWatch } from "./blind.js";
import { CANNOT_ACT_NOTE, CannotActWatch, DOWN_NOTE, urgentNow } from "./cannotAct.js";
import { HeldWatch } from "./partyCure.js";
import { FEAR_NOTE, FearHold, fearView, isFightLine } from "./fear.js";
import { RefusedHeals } from "./refusedHeals.js";
import { careReasons } from "./careReasons.js";
import { RunReasons, buffReasons, type RunReason } from "./reasons.js";
import { BuffKeeper, type BuffView, type BuffWait } from "./buffs.js";
import { CoinSplit, splitView, type CoinSplitView } from "./coinSplit.js";
import { MemberDoor, type MemberDoorView } from "./partyDoor.js";
import { MemberTrap, type MemberTrapView } from "./partyTrap.js";
import { MemberSearch, type MemberSearchView } from "./partySearch.js";
import { TrainRequest, trainNeeds, type TrainView } from "./partyTrain.js";
import { FundRequest, purseCopper, type FundView } from "./partyFunds.js";
import { NO_STORE, type BankAskView } from "./partyBank.js";
import { BackstabArm, WeaponSwap, weaponView, type ArmStep, type WeaponView } from "./weapons.js";
import { Stealth, type StealthView } from "./stealth.js";
import { backstabOff, orderFoes, type CombatProfile } from "./profile.js";
import { NO_COINS, type Purse, type Weight } from "../nav/loot.js";
import type { Denomination } from "../model/currency.js";
import { ItemPickups, type PickupView } from "../nav/pickups.js";
import { NO_LOOT, type LootList } from "../nav/travel.js";
import { holdsForGround, KillEnter } from "./killEnter.js";
import { PartyVanish, type VanishView } from "./partyVanish.js";
import { CarriedLight } from "./carriedLight.js";

/**
 * Auto-combat (`SYS-platform-beta/client-autocombat-mode`, design `mmud/docs/ideas/client-combat-profile.md` §1, A1): the
 * combat layer with no movement layer. While it's on and no run is going, it attacks what's here, rests when the profile
 * says, and never moves: the player walks, or the engine's own `follow` moves a party member (D1). It types only what a
 * player could, one line at a time, waiting for the engine's `done` on each. Players in the room don't stop it (a
 * party is always in the room). Below the run mark it starts no new fight: with no route it can't step away, so it says
 * so and leaves the escape to the player (there is no flee command, F-021). A monster already striking the player has
 * started its fight, so that one it answers (SYS-platform-beta/autocombat-fight-back-below-run). With the travel settings'
 * Sneak on it sneaks once a room is quiet and opens with `bs` while sneaking, as the travel runner does (`stealth.ts`,
 * SYS-platform-beta/autocombat-follower-stealth): a follower walks in sneaking, since the engine keeps SNEAK on a follow hop.
 */

/**
 * Per monster name (the travel overlay's list): `attack` = start fights with it too; `avoid`/`ignore` = never start one; `leave`
 * (Leave on Sight) = never start one, and none with another while it is here (Auto-Combat alone never moves: the player does).
 */
export type MonsterRuleOf = (lowerName: string) => "attack" | "avoid" | "ignore" | "leave" | undefined;

export interface AutoCombatView extends CombatView, Partial<WeaponView>, Partial<Omit<StealthView, keyof WeaponView | "hostile">>, Pick<BuffView, "wornOff" | "upLines" | "upSpells" | "castFails" | "castLocks" | "tooDark" | "roomDark" | "castsTyped" | "lightCalls" | "partyBuffs"> {
  room: string | null;
  /** Every monster here, and those the engine marks as possibly hostile. */
  monsters: readonly string[];
  hostile: readonly string[];
  /** Players here outside the party (`party.ts` `strangers`): the room spell waits while one is here (owner 2026-11-09). */
  strangers: readonly string[];
  /** Every player in the room (client-party-support: the members here it can cast at). */
  roomPlayers: readonly string[];
  /** automation-party-vanish (`partyVanish.ts`): the quit/hang-up/let-go lines and the follow moves seen; absent = none seen. */
  leftGame?: VanishView["leftGame"];
  letGo?: VanishView["letGo"];
  followMoves?: VanishView["followMoves"];
  heavyMoves?: number;
  exitCalls?: VanishView["exitCalls"];
  /** The party (client-party-protocol): following, it tells the leader `wait` on the party channel while recovering. */
  party: Party | null;
  /** Party-channel `wait` signals not yet resumed (`GameState.partyWaits`): the leader's holds a member rests through. */
  partyWaits?: PartyView["partyWaits"];
  /** party-auto-aid-downed-leaves-party: the drop and invite lines seen (`GameState.playerDrops`, `invitesReceived`). */
  playerDrops?: Readonly<Record<string, number>>;
  invitesReceived?: Readonly<Record<string, number>>;
  /** automation-cannot-act-hold (`GameState.cannotAct`): an ability-71 refusal ate the last command; the run holds and looks now and then. */
  cannotAct?: boolean;
  /** The lines so refused, by number (`GameState.refusedLines`). Absent = not known one by one. */
  refusedLines?: readonly number[];
  /** automation-fear-refusal (`GameState.afraid`): the fear refuses every attack and cast; the run holds them (fear.ts). */
  afraid?: boolean;
  /** automation-cure-blind-held (`GameState.blind`): blind, so no new fight, a `wait` to the leader, a look each minute. */
  blind?: boolean;
  /** party-coin-split (`coinSplit.ts`): this character's name, its coin pickups and `share` calls. */
  self?: string;
  /** automation-cures-beyond-poison-review (b): members' held/blind state and the leader's asks (`GameState.partyAils`, `cureAsks`). */
  partyAils?: Readonly<Record<string, PartyAil>>;
  cureAsks?: Readonly<Record<string, CureAsk>>;
  coinsPickedUp?: CoinSplitView["coinsPickedUp"];
  shareCalls?: CoinSplitView["shareCalls"];
  /** party-door-assist (ADR-0032 amendment, owner s694): the party's `door` signals, this character's door stats, the game lines. */
  doorCalls?: MemberDoorView["doorCalls"];
  doorSelf?: MemberDoorView["doorSelf"];
  /** party-trap-assist (ADR-0032 amendment, owner s736): the party's `trap` signals and this character's Traps (`st`). */
  trapCalls?: MemberTrapView["trapCalls"];
  traps?: number;
  /** party-search-assist (ADR-0032 amendment, owner s796): the party's `search` signals and the room's listed exits. */
  searchCalls?: MemberSearchView["searchCalls"];
  exits?: readonly string[];
  heardCount?: number;
  heardTail?: readonly string[];
  /**
   * automation-carried-light (`carriedLight.ts`): the brightest light carried (catalogue light, web-client `lampOf`), and whether a
   * carried light is lit (`lampLitOf`); absent = none known.
   */
  lamp?: string | null;
  lampLit?: boolean;
  /** This sitting's kills (`GameState.lastKill.n`): each new one gets a bare Enter (automation-ground-refresh-enter). */
  kills?: number;
  /** party-level-trip (`partyTrain.ts`): a member asks its leader for a trainer trip; absent = never asks. */
  level?: number;
  xpNeeded?: number | null;
  banked?: number;
  levelBank?: number;
  trainCalls?: TrainView["trainCalls"];
  trainedCalls?: TrainView["trainedCalls"];
  /** party-toll-funds (`partyFunds.ts`): the leader's `needs` toll bills (`GameState.fundCalls`); absent = never heard. */
  fundCalls?: FundView["fundCalls"];
  /** The last `bankbook` balance (`GameState.bankDeposit`): a member reads it before withdrawing its toll gap. */
  bankDeposit?: FundView["bankDeposit"];
  /** The travel settings' `bankKeep` gold (party-deposit-with-leader): what a member keeps when it banks with its leader. */
  bankKeep?: number;
  /** party-member-bank-request: the `bank` asks and refusals heard (`GameState.bankCalls`). */
  bankCalls?: BankAskView["bankCalls"];
  /** How many of the lines sent on this connection the engine has finished (`done`). */
  linesDone: number;
  /** Lines at the player from a monster no list here shows, and its name (`GameState.unseenBlows` / `unseenAttacker`). */
  unseenBlows?: number;
  unseenAttacker?: string;
  /** Blow lines at the player from a listed monster, and its list entry (`GameState.strikes` / `struckBy`). */
  strikes?: number;
  struckBy?: string;
  /** The ground list, carried weight and purse, for coin pickups (client-multichar-coin-pickup); absent = no pickups. */
  ground?: readonly string[];
  weight?: Weight | null;
  purse?: Purse | null;
  /** Item pickups (party-member-item-pickups): carried counts by lower-case name, `i` listings seen, the not-here answers to `get`. */
  carried?: ReadonlyMap<string, number>;
  /** The key items this room's shop sells (`FundView.sellsHere`). */
  sellsHere?: FundView["sellsHere"];
  carriedSeen?: number;
  getNoMatch?: number;
  /** The carry refusals seen (`GameState.carryRefused`). */
  carryRefused?: number;
  /** This character's own pickups this session by lower-case name (`GameState.sessionLoot`; `PickupView.taken`). */
  taken?: Readonly<Record<string, number>>;
}

export interface AutoCombatStatus {
  on: boolean;
  /** What it's doing ("watching", "fighting", "resting 64%"…), or why it went off. */
  note: string;
  /** Buffs that are down and wait, and why (`BuffKeeper.waits`, SYS-platform-beta/buff-skip-visible); absent = none. */
  buffWaits?: BuffWait[];
  /** Why a feature isn't acting, newest first (`RunReasons`); absent = none. */
  reasons?: RunReason[];
}

/** How long one of its lines may go unfinished before it turns itself off (the engine stopped answering). */
// cap: derived over the 12 s link-quiet window in packages/web-client/src/hooks/liveness.ts
export const ANSWER_TIMEOUT_MS = 20000;
/** Coin pickups in a row that left coins on the floor before giving up on them in this room. */
// cap: safety retry count (3 coin pickups) so a run never loops on coins it cannot take
const MAX_COIN_TRIES = 3;

/** What the pickups read (`ItemPickups`). */
const pickupView = (v: AutoCombatView, ground: readonly string[]): PickupView => ({ room: v.room, ground, weight: v.weight ?? null, purse: v.purse ?? null, carried: v.carried ?? new Map<string, number>(), carriedSeen: v.carriedSeen ?? 0, getNoMatch: v.getNoMatch, carryRefused: v.carryRefused, taken: v.taken });

/** How long after its sneaking ended a following member waits for the new room before it sneaks again. */
// cap: internal one 1 s tick, the noise line and the room it belongs to come in the same one
const HOP_NOISE_MS = 1_000;

export class AutoCombat {
  private on = true;
  private note = "watching";
  private combat: CombatLayer;
  private room: string | null = null;
  /**
   * SYS-platform-beta/autocombat-retarget-after-move: the game keeps the fight flag on until its own Combat Off, which comes at
   * the next round, so a move out of a fight arrives in the new room with the flag still on. That flag is the old fight's, not
   * this room's: the "still fighting, type nothing" hold ignores it until the game clears it or this room's own attack is typed
   * (every other rule sees the true view). A member its leader moved is covered the same way.
   */
  private carriedFight = false;
  /**
   * The line waiting for its answer. `holdsIn`: the one room where it holds an opener back (party-member-arrival-attack-delay); in
   * any other, the attack on a monster there goes behind it without its answer. Absent: it holds everywhere.
   */
  private pending: { line: number; at: number; holdsIn?: string } | null = null;
  /** The last decision's sneaking, and when it was last seen to end (`hopNoise`). */
  private sneakSeen = false;
  private sneakEndedAt: number | null = null;
  private readonly pause = new PlayerPause(ANSWER_TIMEOUT_MS);
  /** The page's link-quiet signal (`LinkHold`, client-travel-stops-on-silent-drop): a silent cut holds it, still on. */
  readonly link = new LinkHold();
  private readonly signal = new WaitSignal();
  private readonly blindWatch = new BlindWatch();
  private readonly heldWatch = new HeldWatch();
  private readonly fear = new FearHold();
  /** What each typed line marked, taken back when the game refuses it (`typedLines.ts`): one for every layer below. */
  private readonly typed = new TypedLines();
  private readonly cannotActWatch = new CannotActWatch(this.typed);
  /** Heals and cures the game refused, kept across rooms and settings. */
  private readonly heals = new RefusedHeals();
  private readonly support = new PartySupport(this.heals, this.typed);
  private readonly aid = new PartyAid(this.typed);
  /** Who dropped out of the party here, and the leader to rejoin: the session's (`shareDrops`), else this runner's own. */
  private drops = new PartyDrops(NO_STORE);
  /** automation-party-vanish: the party gone mid-fight (the game's quit, hang-up and let-go lines) and the way back out. */
  private vanish = new PartyVanish();
  /** The step back sent (waiting for the room to change), and the room whose way back the game refused (no second try there). */
  private vanishStep: { from: string | null; text: string } | null = null;
  private vanishRefusedIn: string | null = null;
  private ownDrops = true;
  /**
   * party-member-bank-request: a pickup left something wanted on the floor for the carry limit (`LootPlan.overLimit`): the
   * weight carried then. It holds until the weight drops below that (a deposit, a drop), so the next rooms' pickups keep it.
   */
  private full: number | null = null;
  /** The profile's fight weapon (client-backstab-weapon-swap). */
  private readonly weapons = new WeaponSwap(this.typed);
  /** Why the fight weapon couldn't be wielded mid-fight (client-weapon-missing-in-fight): no more tries, and it goes off once the fight is over. */
  private weaponGaveUp: string | null = null;
  /** Spells the game refused as too powerful, kept across rooms (`CombatLayer` refused). */
  private readonly refused = new Set<string>();
  /** One cast per round (client-heal-selection-live). */
  private readonly round = new CastRound();
  private readonly buffs = new BuffKeeper(this.typed);
  private readonly carriedLight = new CarriedLight(this.typed);
  private buffWaits: BuffWait[] = [];
  private readonly why = new RunReasons();
  private reasons: RunReason[] = [];
  /** party-coin-split: a member answers its leader's `share` call with SHARE for its own pickups. */
  private readonly split = new CoinSplit(this.typed);
  /** party-door-assist: a member tries its leader's door with what its own character can. */
  private readonly memberDoor = new MemberDoor(this.typed);
  private readonly memberTrap = new MemberTrap(this.typed);
  private readonly memberSearch = new MemberSearch(this.typed);
  /** party-level-trip: a member asks its leader for a trainer trip when it can level, and trains when the leader says. */
  private readonly train = new TrainRequest();
  /** party-toll-funds: a member answers its leader's toll bill, withdrawing at the bank first when it can. */
  private readonly funds = new FundRequest();
  /** Coin pickups sent in this room: the coins a kill left that `get` keeps refusing are left after MAX_COIN_TRIES. */
  private coinTries = 0;
  /** SYS-platform-beta/party-member-item-pickups: the account's item list, picked up by a member in a cleared room like a loop's. */
  private loot: LootList = NO_LOOT;
  /** Coin types left on the floor (the travel settings' `leaveCoins`, loop-coin-pickup-leave-coins). */
  private leaveCoins: ReadonlySet<Denomination> = NO_COINS;
  private readonly pickups = new ItemPickups();
  /** SYS-platform-beta/automation-ground-refresh-enter: one bare Enter after every kill. */
  private readonly killEnter = new KillEnter();
  /** `unseenBlows` already answered (or seen on arriving here): only a new line from an unseen attacker starts a fight. */
  private unseenAt: number | null = null;
  /** `strikes` already seen: below the run mark only a newer blow from a listed monster is answered. */
  private struckAt = 0;
  /** Sneak and the backstab opener (shared with the travel runner). */
  private readonly stealth = new Stealth(this.typed);
  /** The backstab weapon between fights: one not carried or that won't wield is given up, opening with what's in hand (`a`),
   * until it is in hand or an `i` lists it carried, as Travel does (SYS-platform-beta/autocombat-backstab-rearm). */
  private readonly backstabArm = new BackstabArm(this.weapons);

  /** Read the session's drop memory (`StreamCore.partyDrops`, party-drops-session-memory) instead of this runner's own. */
  shareDrops(drops: PartyDrops): this {
    this.drops = drops;
    this.ownDrops = false;
    return this;
  }

  /** The session's key-door follow-through (`StreamCore.keyDoor`, nav-key-door-party); without it, none. */
  private keyDoor: KeyDoorFollow | null = null;

  shareKeyDoor(keyDoor: KeyDoorFollow): this {
    this.keyDoor = keyDoor;
    return this;
  }

  constructor(
    private profile: CombatProfile,
    private readonly rule: MonsterRuleOf,
    /** Sends a line; returns its number on this connection (for `linesDone`). */
    private readonly put: (command: string) => number,
    private readonly onChange: (status: AutoCombatStatus) => void,
    private readonly now: () => number,
    /** The character's pickup limit (the travel settings' `pickupLimit`, %); null = no pickups. */
    private pickupLimit: number | null = null,
    /** The travel settings' trainer-on-level option (`trainOnLevel`): off, a member never asks for a trip. */
    private trainOnLevel = true,
    /** The travel settings' "Sneak" (`stealth`): sneak between fights and open with `bs` (the profile's `backstab`). */
    private sneak = false,
    /** Puts a party-channel signal out at once (ADR-0032); not a typed line, so no line number and no pacing. */
    private readonly tell: PartyTeller = noTell,
    /** What failed on which monster (automation-no-effect-handling): one per connection, shared with the other runners (owner s683). */
    private readonly noEffect: NoEffectMemory = new NoEffectMemory(),
  ) {
    this.combat = this.newCombat();
    onChange(this.status);
  }

  /** A fresh fight layer (a room, a profile), with everything it shares with this runner. */
  private newCombat(): CombatLayer {
    return new CombatLayer(this.profile, this.refused, this.noEffect, this.heals, this.typed);
  }

  /** Every line this types. */
  private send(text: string): number {
    const line = this.put(text);
    this.cannotActWatch.sent(text, line, this.now());
    return line;
  }

  get status(): AutoCombatStatus {
    return { on: this.on, note: this.note, ...(this.on && this.buffWaits.length ? { buffWaits: this.buffWaits } : {}), ...(this.on && this.reasons.length ? { reasons: this.reasons } : {}) };
  }

  /**
   * A settings edit while it's on: the new profile applies from the next decision, and what's under way (a `train` ask out,
   * a `wait` sent, a share owed, buff timers) is kept. Rebuilding it lost them: the s362 member re-asked `train` on each edit.
   */
  reconfigure(profile: CombatProfile, pickupLimit: number | null, trainOnLevel: boolean, sneak = false): void {
    if (profile.backstabWeapon !== this.profile.backstabWeapon) {
      // A new backstab weapon may take: weapon refusals so far no longer rule out `bs`.
      this.stealth.rebase();
    }
    this.profile = profile;
    this.pickupLimit = pickupLimit;
    this.trainOnLevel = trainOnLevel;
    this.sneak = sneak;
    this.combat = this.newCombat();
  }

  /** The account's item list (travel settings), for a member's pickups; the next pickups use it. */
  setLoot(loot: LootList): void {
    this.loot = loot;
  }

  /** The coin types its pickups leave on the floor (travel settings' `leaveCoins`); the next pickups use it. */
  setLeaveCoins(leave: readonly Denomination[]): void {
    this.leaveCoins = new Set(leave);
  }

  /** Turns it off; `why` is shown to the player. */
  stop(why: string): void {
    this.weaponGaveUp = null; // the next fight tries the weapon again
    if (!this.on) return;
    this.on = false;
    this.pending = null;
    this.note = why;
    this.onChange(this.status);
  }

  /** The player sent a line: send nothing until the engine has finished it. Typing never turns auto-combat off. */
  holdFor(line: number): void {
    this.pause.hold(line, this.now());
  }

  /**
   * Every game-state change and timer tick. `busy`: a path or travel run is going, and it does its own fighting, so this
   * waits.
   */
  update(v: AutoCombatView, busy: boolean): void {
    if (!this.on) return;
    const link = this.link.check();
    if (link === "hold") return;
    if (link === "resumed") {
      if (this.pending) this.pending.at = this.now();
      this.pause.rearm(this.now());
    }
    const before = JSON.stringify(this.status);
    this.decide({ ...v, castReady: this.round.ready(this.now()) }, busy);
    // A path or travel run shows its own buff waits (it does the casting then).
    this.buffWaits = busy ? [] : this.buffs.waits(this.profile, v, this.now());
    for (const left of this.pickups.takeLeft()) this.why.tell(left, this.now());
    this.reasons = this.why.update(busy ? [] : [...buffReasons(this.buffWaits), ...careReasons({
      combat: this.combat, support: this.support, buffs: this.buffs, settings: this.profile, view: { ...v, dropped: this.drops.members }, now: this.now(), afraid: this.fear.holding, lightNote: true,
    }), this.pickupLimit !== null ? this.pickups.heavyWait({ weight: v.weight ?? null }, this.pickupLimit) : null,
      ...this.drops.bankHost.needs(v, this.now()), ...trainNeeds(v, this.now())], this.now());
    if (this.on && JSON.stringify(this.status) !== before) this.onChange(this.status);
  }

  /**
   * The monster to start a fight with: a hostile one not marked avoid/ignore/leave, else one the list says to attack; Attack
   * First / Attack Last reorder them, ties in the room's order (SYS-platform-beta/automation-monster-priority-flee).
   */
  foe(v: AutoCombatView): string | null {
    const ok = (m: string) => {
      const r = this.rule(m.toLowerCase());
      return r !== "ignore" && r !== "avoid" && r !== "leave";
    };
    const hostile = v.hostile.filter(ok);
    const listed = v.monsters.filter((m) => !hostile.includes(m) && this.rule(m.toLowerCase()) === "attack");
    return orderFoes([...hostile, ...listed], this.profile.monsterOrder)[0] ?? this.unseenFoe(v, ok);
  }

  /** A Leave on Sight monster here, or null (automation-monster-priority-flee). */
  private leaveMonster(v: AutoCombatView): string | null {
    return v.monsters.find((m) => this.rule(m.toLowerCase()) === "leave") ?? null;
  }

  /**
   * A monster attacking from out of sight (SYS-platform-beta/autocombat-rest-under-unseen-attack): a dark room lists none, so
   * auto-combat rested under its blows for ~4 min. Its attack line names it, and ATTACK needs no light (`cmd_any_attack`,
   * ): fight it by that name, once per new line from it.
   */
  private unseenFoe(v: AutoCombatView, ok: (m: string) => boolean): string | null {
    const n = v.unseenBlows ?? 0;
    if (this.unseenAt === null) this.unseenAt = n;
    if (n <= this.unseenAt || !v.unseenAttacker || v.inCombat || !ok(v.unseenAttacker)) return null;
    return v.unseenAttacker;
  }

  /**
   * Below the run mark, the monster that has struck the player since the last answer, or null. `foe` is `foe(v)`: an unseen
   * attacker comes back only with a new blow (`unseenFoe`); a listed one by a newer blow line (`strikes`), not avoid/ignore.
   */
  private striking(v: AutoCombatView, foe: string): string | null {
    if (foe === v.unseenAttacker && !v.monsters.includes(foe)) return foe;
    const by = v.struckBy;
    if ((v.strikes ?? 0) <= this.struckAt || !by || !v.monsters.includes(by)) return null;
    const r = this.rule(by.toLowerCase());
    return r === "ignore" || r === "avoid" || r === "leave" || this.combat.hopeless(by, v) ? null : by;
  }

  /** Every monster here it would fight (by name: two of a name are both hostile or both not). */
  private foes(v: AutoCombatView): string[] {
    return v.monsters.filter((m) => {
      const r = this.rule(m.toLowerCase());
      // automation-no-effect-handling: one the game said nothing we fight with can hurt is left to the player (no flee, F-021).
      return (r === "attack" || (r === undefined && v.hostile.includes(m))) && !this.combat.hopeless(m, v);
    });
  }

  private decide(v: AutoCombatView, busy: boolean): void {
    if (this.ownDrops) this.drops.step(v, this.now());
    this.vanish.see(v);
    // party-leader-down-member-behind: knocked down or up again on a run, said to the members who followed (ADR-0032 `leader`
    // route). With no run, auto-combat stops here and nobody would invite them, so nothing is said.
    const leaderTell = busy ? this.drops.leaderTell() : null;
    if (leaderTell) this.tell(leaderTell.to, leaderTell.signal);
    if (v.maxHp > 0 && v.hp <= 0) {
      // A member following a leader waits to be aided (party-auto-aid-downed, owner s531: once above 0 HP its own rest rules
      // take over and ask the leader to wait); on its own, nobody is coming.
      // A run going waits to be up again and carries on (run-cannot-move-hold), so this stays on under it.
      if (!busy && !v.party?.following && !this.drops.rejoining(this.now())) return this.stop("Auto-combat off: you're down.");
      // party-auto-aid-dark-mark-lapse: tell the leader we dropped from that we are still down (it can't see us in the dark).
      const ping = this.drops.downPing(this.now(), v.hp);
      if (ping) this.tell(ping.to, ping.signal);
      this.note = DOWN_NOTE;
      return;
    }
    // automation-cannot-act-hold: the last line was refused. Something urgent goes on below, one line a refusal; else a look now and then.
    // Held (ability 74) is known from the leader's move or one typed: fights, heals and cures go on.
    const held = this.heldWatch.next(v, this.now());
    const { act, eaten } = this.cannotActWatch.step(v, () => urgentNow({ hostile: this.foes(v).length > 0, inCombat: v.inCombat }), this.now());
    for (const { text: line, back } of eaten) {
      this.round.eaten(line, this.combat.castsAttack(line));
      this.combat.lineEaten(line, back);
      if (this.vanishStep?.from === v.room) this.vanishStep = null; // the step back was refused, not the way: it goes again
    }
    if (act !== "free") {
      // A member who can't move tells its leader, who waits (run-cannot-move-hold); `resume` follows below, once it can.
      const stuck = this.signal.next(this.profile, v.party, true);
      if (stuck) this.tell(stuck.to, stuck.signal);
      this.note = CANNOT_ACT_NOTE;
      // A run going finds out by its own lines.
      if (act === "look" && !busy) return this.sendLine("l");
      if (act !== "try") return;
    }
    // automation-fear-refusal: afraid, no cast is chosen (the fear refuses heals and buffs too) and fight lines are held, one let
    // through now and then as the probe; moves and item heals go on. The refused attack was no failed try.
    const wasAfraid = this.fear.holding;
    if (this.fear.update(v.afraid === true, this.now())) {
      if (!wasAfraid) this.combat.attackEaten();
      if (!this.fear.probeDue(this.now())) v = fearView(v);
    }
    // party-auto-aid-reinvite-after-long-down: back up, tell that leader once so it invites again (its invite was wiped while down).
    const up = this.drops.upPing(this.now(), v.hp);
    if (up) this.tell(up.to, up.signal);
    const movedFrom = this.room;
    if (v.room !== this.room) {
      // A new room (walked, followed, moved by the game): its monsters and its rest start fresh.
      this.room = v.room;
      const old = this.combat;
      this.combat = this.newCombat();
      if (this.pending && v.linesDone < this.pending.line) this.combat.carryOpener(old, v);
      // A pile whose `get`s ran out of tries on an earlier visit, unchanged, is left (automation-get-spam-hour).
      const exhausted = this.coinTries >= MAX_COIN_TRIES;
      this.coinTries = this.pickups.newRoom({ room: v.room, ground: v.ground ?? [] }, exhausted) ? MAX_COIN_TRIES : 0;
      this.unseenAt = v.unseenBlows ?? 0;
      this.struckAt = v.strikes ?? 0;
      this.stealth.arrived();
      this.carriedFight = movedFrom !== null && v.inCombat;
    }
    if (!v.inCombat) this.carriedFight = false;
    const sv = stealthView(v);
    this.stealth.see(sv);
    const sneaking = this.stealth.sneaking(sv);
    if (this.sneakSeen && !sneaking) this.sneakEndedAt = this.now();
    this.sneakSeen = sneaking;
    // A line that started no fight (a share, a sneak, a pickup), typed as the leader walked on: its answer holds no attack in the
    // new room (party-member-arrival-attack-delay). It stays pending until that attack, or anything else, is typed.
    let unanswered = false;
    if (this.pending) {
      if (v.linesDone < this.pending.line) {
        if (this.now() - this.pending.at >= ANSWER_TIMEOUT_MS) return this.stop("Auto-combat off: the game didn't answer.");
        const { holdsIn } = this.pending;
        if (holdsIn === undefined || v.room === holdsIn || !this.foe(v)) return;
        unanswered = true;
      } else this.pending = null;
    }
    // automation-party-vanish: the step back is answered. Out of the room: off, as the run mark says. Still here (a shop that
    // refuses a fighter, held): the fight goes on, and this room's way back is not tried again.
    if (this.vanishStep) {
      const { from, text } = this.vanishStep;
      this.vanishStep = null;
      if (v.room !== from) return this.stop(text);
      this.vanishRefusedIn = from;
    }
    if (busy) {
      this.note = "waiting: a run is fighting";
      return;
    }
    if (this.pause.check(null, v.room, v.linesDone, this.now()) === "wait") {
      this.note = "waiting for your command";
      return;
    }
    if (!v.room) {
      this.note = "watching";
      return;
    }

    const fv: FightView = { ...v, foes: this.foes(v) };
    // A room spell's fight is held across a kill's (automation-room-spell-ladder).
    this.combat.watchRoom(fv, this.now());
    // A heal for the fight (client-heal-in-combat): cast it, and attack again next (the cast broke autocombat).
    const heal = this.combat.fightHeal(v, fv);
    if (heal && heal !== "hold") {
      this.combat.fightHealSent({ spell: heal.spell, v });
      this.note = `healing (${heal.spell.short}) in the fight`;
      // failed-room-heal-no-attack-behind: with no fight of this room's to go on with, no attack went behind the heal, so its
      // answer holds none back either.
      return this.sendLine(heal.command, this.combat.opened() ? undefined : "");
    }
    // automation-item-use: no heal spell due, a heal item over the run mark (owner Q2a). A use breaks no combat: no attack again.
    const healItem = heal ? null : this.combat.healItem(v, this.now());
    if (healItem) {
      this.note = `using ${healItem.item} in the fight`;
      return this.sendLine(healItem.command);
    }
    // automation-party-vanish: the party left the game mid-fight, so nobody runs for us: the run mark applies in the fight (a
    // heal due comes first, as in a run). One step back the way the follow came in, then off, as the setting says.
    let noWay: string | null = null;
    if (!heal && this.vanish.gone() && (v.inCombat || this.combat.engaged(v)) && this.combat.mustRun(v)) {
      const out = this.vanish.step()!;
      const why = this.combat.runWhy(v);
      if (out.kind === "step" && this.vanishRefusedIn !== v.room) {
        this.vanishStep = { from: v.room, text: `Auto-combat off: ${out.who} left the game, so you stepped ${out.command} (${why}).` };
        this.note = `${out.who} left the game: stepping ${out.command} (${why})`;
        return this.sendLine(out.command);
      }
      // No way back known, or the game refused it: the fight goes on as below the run mark today, and the note says so (the
      // escape is the player's, F-021).
      noWay = `${out.who} left the game: ${why}, move away to escape`;
    }
    // A member here who is down is aided next, in a fight too (party-auto-aid-downed): AID breaks no combat.
    const aid = this.aid.next(this.profile, { ...v, dropped: this.drops.members });
    if (aid?.command) {
      this.note = aid.note;
      return this.sendLine(aid.command);
    }
    // A dropped member left the party list: the leader re-invites, the member joins back (party-auto-aid-downed-leaves-party).
    // party-rejoin-after-drop: a member the leader's move dropped too heavy tells that leader (ADR-0032 `heavy` route).
    for (let t = this.drops.heavyTell(this.now()); t; t = this.drops.heavyTell(this.now())) this.tell(t.to, t.signal);
    const dropCmd = this.drops.command(this.typed);
    if (dropCmd) {
      this.note = `party: ${dropCmd}`;
      return this.sendLine(dropCmd);
    }
    // party-member-bank-request: following, a pickup that left something for the carry limit asks the leader for a bank trip
    // (`partyBank.ts`); leading with no loop or trip running (this runner yields to one), a member's ask gets "not on a loop".
    if (!v.party?.following || (this.full !== null && (v.weight?.carried ?? 0) < this.full)) this.full = null;
    const bankAsk = this.drops.bankRequest.next({
      party: v.party, self: v.self, bankCalls: v.bankCalls, full: this.full !== null,
      copper: purseCopper(v.purse), keep: Math.max(0, Math.floor(v.bankKeep ?? 0)) * 100,
    }, this.now());
    if (bankAsk) this.tell(bankAsk.to, bankAsk.signal);
    for (const t of this.drops.bankHost.next(this.profile.partyBankAsks, "none", false, v, this.now()).tells) this.tell(t.to, t.signal);
    // nav-key-door-party: the leader went through a key door and did not carry us (we are numbered above it and this room is not in its trail); follow it through, back to back.
    const through = v.party?.following ? this.keyDoor?.next(this.now()) : null;
    if (through) {
      this.note = `following ${v.party!.following} through the key door ${through[through.length - 1]}`;
      for (const c of through) this.sendLine(c);
      return;
    }
    // Then your poison (automation-self-cure-poison, owner s647): after your fight heal, before a member's heal or cure.
    const cure = heal ? null : this.combat.ownCastDue(v, fv) ? this.combat.selfCure(v, true) : null;
    if (cure && cure !== "hold") {
      this.combat.fightHealSent();
      this.note = `${cure.what} (${cure.spell.short}) in the fight`;
      return this.sendLine(cure.command);
    }
    // automation-item-use: no cure spell to cast, a cure item (same poison signs; `fightCure`), before a spell opens the fight too
    // (automation-cure-item-before-opener). A use breaks no combat.
    const cureItem = heal || cure ? null : this.combat.ownCastDue(v, fv) ? this.combat.cureItem(v, true, this.now()) : null;
    if (cureItem) {
      this.note = `${cureItem.what} (${cureItem.item}) in the fight`;
      return this.sendLine(cureItem.command);
    }
    // A member under their fight line is healed next (automation-healing-redesign), else cured (automation-party-cure-in-fight):
    // the round's one cast, so attack again next.
    const mate = heal || cure ? null : this.combat.castDue(fv) ? this.support.fightHeal(this.profile, { ...v, dropped: this.drops.members }, { now: this.now() }) : null;
    for (const t of this.support.takeTells()) this.tell(t.to, t.signal);
    const lookMate = this.support.takeLook();
    // After every kill, mid-fight too, a bare Enter (automation-ground-refresh-enter); a member's room view rides on the same one.
    if (this.killEnter.due(v.kills, { room: v.room, monsters: v.monsters, member: !!v.party?.following })) {
      // autocombat-round-after-kill-slow-link: the Enter's answer is awaited only for the ground (nothing here to fight). With a
      // monster to fight still here the Enter is typed without a wait and the decision goes on, now and on the next lines the
      // game shows (the kill's own Combat Off): the game swings only for a player engaged when its round comes, and an answer
      // that is slow to arrive must not cost that round.
      if (holdsForGround(fv.foes.length)) {
        this.note = KILL_ENTER_NOTE;
        return this.idleLine("", v);
      }
      this.send("");
    }
    if (lookMate !== null) {
      this.note = LOOK_NOTE;
      return this.idleLine(lookMate, v);
    }
    if (mate?.command) {
      this.combat.fightHealSent();
      this.note = `${mate.note} in the fight`;
      return this.sendLine(mate.command);
    }
    // A cure or member heal held for the next round counts as this round's cast, like a held heal of your own.
    const cast = heal ?? (cure || mate ? "hold" : null);
    // A too-dark room is lit before anything else (automation-light-late-recast): the cast ends autocombat, so attack again next.
    const lit = cast ? null : this.buffs.lightNow(this.profile, v, this.now());
    if (lit?.command) {
      if (v.inCombat || this.combat.engaged(v)) this.combat.fightHealSent();
      this.note = lit.note;
      return this.sendLine(lit.command);
    }
    // No light spell ready: a carried light, lit once, then one look (automation-carried-light).
    const lamp = cast ? null : this.carriedLight.step({
      room: v.room, roomDark: v.roomDark, rule: v.roomDark === true ? this.buffs.lightRule(this.profile, v) : null, cast: lit, lamp: v.lamp ?? null, lampLit: !!v.lampLit,
    });
    if (lamp) {
      if (v.inCombat || this.combat.engaged(v)) this.combat.fightHealSent();
      this.note = lamp.note;
      return this.sendLine(lamp.command);
    }
    // No light of ours for it (automation-light-party-ask): ask the party members here.
    const ask = cast ? null : this.buffs.askLight(this.profile, v);
    if (ask) {
      this.note = "asking the party for light";
      this.tell(ask.to, ask.signal);
    }
    const fb = this.combat.fightBuff(this.buffs, this.profile, v, this.now(), cast);
    if (fb && fb !== "hold") {
      this.combat.fightHealSent();
      this.note = `${fb.note} in the fight`;
      return this.sendLine(fb.command);
    }
    if (!this.carriedFight && this.combat.engaged(v)) {
      // Blows taken in a fight are that fight's: after its kill, none of them starts another (autocombat-fight-back-below-run-live
      // s369: a dark room's dodge line mid-fight sent a monster's name at its corpse, answered as plain speech).
      this.unseenAt = v.unseenBlows ?? 0;
      this.struckAt = v.strikes ?? 0;
      const out = this.combat.spellStep(fv, this.now());
      if (out) {
        this.note = out.note;
        return this.sendLine(out.command);
      }
      // After `bs`, the fight weapon waits for its round to swing: the wield ends combat and the backstab with it.
      const bs = this.stealth.afterBs(sv, this.now(), CAST_ROUND_MS);
      if (bs === "wait") {
        this.note = "backstabbing";
        return;
      }
      if (!this.combat.onSpell() && !this.weaponGaveUp) {
        const want = (fv.foes[0] ? this.combat.weaponFor(fv.foes[0], v) : null) ?? this.profile.fightWeapon;
        const arm = this.weapons.arm(want, weaponView(v));
        if (arm?.kind === "stop") {
          this.weaponGaveUp = arm.why;
          this.note = `Can't wield ${want}, so it fights with what's in hand.`;
          return;
        }
        if (arm) return this.armStep(arm);
      }
      // The backstab's round is over and nothing was wielded: the engine fights on with `a`, so a Mystic's martial verb is
      // sent once to switch (SYS-platform-beta/automation-martial-attack-choice).
      const follow = bs ? this.combat.followBackstab(fv.foes.includes(bs.foe) ? bs.foe : fv.foes[0], fv) : null;
      if (follow?.kind === "send") {
        this.note = `fighting (${follow.command.split(" ")[0]})`;
        return this.sendLine(follow.command);
      }
      if (!this.weaponGaveUp) this.note = noWay ?? "fighting";
      return;
    }
    // autocombat-delay-after-heal: a fight our own line broke is attacked again before the checks that keep a new one from starting.
    const owed = this.combat.owed(fv);
    if (owed) {
      this.note = `attacking ${owed.split(" ").slice(1).join(" ")} again`;
      return this.sendLine(owed);
    }
    let foe = this.foe(v);
    if (this.weaponGaveUp && !foe) return this.stop(this.weaponGaveUp.replace(/^Stopped:/, "Auto-combat off:"));
    // automation-cure-blind-held (owner s648): blind, it starts no fight (the room it knows is stale); a monster striking it is answered.
    const blind = this.blindWatch.update(v.blind === true, v.hp, this.now());
    if (foe && blind) foe = this.striking(v, foe);
    if (foe && !heal && this.combat.mustRun(v)) {
      // A monster striking the player has started its fight: standing still only gives it free rounds, so answer that one.
      foe = this.striking(v, foe);
      if (!foe) {
        this.note = `${this.combat.runWhy(v)}: no new fight (move away to escape)`;
        return;
      }
    }
    // Leave on Sight (automation-monster-priority-flee): Auto-Combat alone never moves, so it starts no fight while one is here;
    // a monster already striking the player is answered, as below the run mark.
    const leave = this.leaveMonster(v);
    if (leave && foe) foe = this.striking(v, foe);
    if (leave && !foe) {
      this.struckAt = v.strikes ?? 0;
      this.note = `${leave} is here: no new fight (move away to leave)`;
      return;
    }
    this.struckAt = v.strikes ?? 0;
    if (foe) {
      const verb = this.backstabs(sv) && !backstabOff(foe, this.profile.noBackstab) ? "bs" : "a";
      if (verb === "a" && !this.weaponGaveUp && this.combat.opensWithWeapon(fv, foe)) {
        const arm = this.weapons.arm(this.combat.weaponFor(foe, v) ?? this.profile.fightWeapon, weaponView(v));
        // Can't wield it (client-weapon-missing-unengaged): open with what's in hand, as the fight-on path does once engaged; it
        // stops when nothing is left to fight.
        if (arm?.kind === "stop") {
          this.weaponGaveUp = arm.why;
        } else if (arm) return this.armStep(arm);
      }
      if (foe === v.unseenAttacker && !v.monsters.includes(foe)) this.unseenAt = v.unseenBlows ?? 0;
      const a = this.combat.attack(foe, verb, fv, this.now());
      if (a.kind === "stop") return this.stop(a.why.replace(/^Stopped:/, "Auto-combat off:"));
      if (a.kind === "again") {
        // SYS-platform-beta/autocombat-repeat-refused-attack: the game answered the attack with no fight; the next goes next round.
        this.note = `attacking ${foe} again next round`;
        return;
      }
      if (a.kind === "leave") {
        this.note = a.why;
        return;
      }
      this.note = verb === "bs" ? `backstabbing ${foe}` : this.combat.onSpell() ? `casting at ${foe}` : `attacking ${foe}`;
      this.stealth.opened(verb, foe, sv, this.now());
      this.carriedFight = false;
      return this.sendLine(a.command);
    }
    // No fight to start here after all (blind): the line still waits for its answer before the next.
    if (unanswered) return;
    this.combat.calm();
    this.stealth.calm();
    // Between fights with a backstab weapon to open with: that weapon in hand (a wield ends sneak, so before sneaking), and
    // only a shield taken off goes back on ("restore" would wield the old weapon back, and this take it off again).
    let bsArm = !v.inCombat && this.backstabArmed(sv);
    if (bsArm) {
      const arm = this.backstabArm.step(this.profile.backstabWeapon, { ...weaponView(v), inventory: v.inventory, inventorySeen: v.inventorySeen });
      if (arm) return this.armStep(arm);
      bsArm = !this.backstabArm.without(this.profile.backstabWeapon);
    }
    if (!v.inCombat) {
      const back = this.profile.afterFight === "restore" && !bsArm ? this.weapons.afterFight(weaponView(v)) : this.weapons.restore(weaponView(v));
      if (back) return this.armStep(back);
    }
    // Coins on the floor (client-multichar-coin-pickup): only the killer is told what a kill dropped, so a
    // party member's own kills are its to pick up, under its own carry limit. A member following a leader also takes the
    // account's listed items from a cleared room, as a loop does (SYS-platform-beta/party-member-item-pickups).
    const member = !!v.party?.following;
    if (this.pickupLimit !== null && v.ground && !v.inCombat && this.coinTries < MAX_COIN_TRIES) {
      const pv = pickupView(v, v.ground);
      this.pickups.noteRefused(pv);
      const plan = this.pickups.plan(pv, member && v.monsters.length === 0 ? this.loot : NO_LOOT, this.pickupLimit, this.leaveCoins);
      if (member && plan.overLimit) this.full = v.weight?.carried ?? 0;
      const coins = plan.commands;
      if (coins.length > 0) {
        this.coinTries++;
        this.note = coins.some((c) => c.startsWith("get ")) ? "picking up" : "picking up coins";
        this.pickups.record(pv, coins);
        this.typed.together(coins, () => {
          this.coinTries = Math.max(0, this.coinTries - 1);
          this.pickups.forget();
        });
        for (const c of coins.slice(0, -1)) this.send(c);
        return this.idleLine(coins.at(-1)!, v);
      }
      this.coinTries = 0; // the floor is clear: the next kill's coins get their own tries
    } else if (this.pickupLimit !== null && v.ground && !v.inCombat) this.pickups.outOfTries(pickupView(v, v.ground), this.pickupLimit, this.leaveCoins);

    const help = this.support.next(this.profile, { ...v, dropped: this.drops.members }, { now: this.now() });
    for (const t of this.support.takeTells()) this.tell(t.to, t.signal);
    const look = this.support.takeLook();
    if (look !== null) {
      this.note = LOOK_NOTE;
      return this.idleLine(look, v);
    }
    if (help) {
      this.note = help.note;
      return help.command ? this.idleLine(help.command, v) : undefined;
    }
    const recovery = this.combat.recovery(v);
    // Blind counts as recovering for the leader: `wait` now, `resume` once it sees again (owner s648).
    const wait = this.signal.next(this.profile, v.party, recovery === "needed" || blind || held || act !== "free");
    if (wait) {
      this.note = recovery === "needed" || blind || held ? "asking the leader to wait" : "telling the leader to go on";
      this.tell(wait.to, wait.signal);
    }
    if (recovery === "needed") {
      const r = this.combat.recover(v, this.now());
      if (r.kind === "stop") return this.stop(r.why.replace(/^Stopped:/, "Auto-combat off:"));
      // While Resting buffs go out just before the rest (automation-rest-time-heal-spells).
      const restBuff = r.kind === "rest" ? this.buffs.next(this.profile, v, this.now(), false, true) : null;
      if (restBuff) {
        this.note = restBuff.note;
        return restBuff.command ? this.idleLine(restBuff.command, v) : undefined;
      }
      this.note = this.combat.noteFor(r, v);
      const line = CombatLayer.lineFor(r);
      if (line) return this.idleLine(line, v);
      return;
    }
    if (blind) {
      const look = this.blindWatch.relook(this.now());
      if (!wait) this.note = BLIND_NOTE;
      return look ? this.sendLine(look) : undefined;
    }
    // The leader holds for a member (SYS-platform-beta/party-wait-rests): top up while it does, never in a fight.
    if (!v.inCombat && v.hostile.length === 0 && leaderWaits(this.profile, { party: v.party, partyWaits: v.partyWaits ?? {} }, this.now())) {
      const idle = this.combat.idleRest(v);
      const restBuff = idle?.kind === "rest" ? this.buffs.next(this.profile, v, this.now(), false, true) : null;
      if (restBuff) {
        this.note = `${restBuff.note} while the party waits`;
        return restBuff.command ? this.idleLine(restBuff.command, v) : undefined;
      }
      if (idle) {
        this.note = `${this.combat.noteFor(idle, v)} while the party waits`;
        const line = CombatLayer.lineFor(idle);
        if (line) return this.idleLine(line, v);
        return;
      }
    } else {
      this.combat.idleDone();
    }
    const door = this.memberDoor.next(v, this.now());
    if (door) {
      for (const t of door.tells) this.tell(t.to, t.signal);
      if (door.note) this.note = door.note;
      if (door.command) return this.idleLine(door.command, v);
    }
    const trap = this.memberTrap.next(v, this.now());
    if (trap) {
      for (const t of trap.tells) this.tell(t.to, t.signal);
      if (trap.note) this.note = trap.note;
      if (trap.command) return this.idleLine(trap.command, v);
    }
    const search = this.memberSearch.next(v, this.now());
    if (search) {
      for (const t of search.tells) this.tell(t.to, t.signal);
      if (search.note) this.note = search.note;
      if (search.command) return this.idleLine(search.command, v);
    }
    const share = this.split.next(this.profile, splitView(v));
    if (share) {
      this.note = "sharing this lap's coins";
      return this.idleLine(share, v);
    }
    if (this.fundStep(v)) return;
    if (v.level !== undefined) {
      const line = this.train.next({ ...this.profile, trainOnLevel: this.trainOnLevel }, { ...v, level: v.level, xpNeeded: v.xpNeeded ?? null }, this.now());
      if (typeof line === "string") {
        this.note = "training";
        return this.idleLine(line, v);
      }
      if (line) {
        this.note = line.signal.kind === "trained" ? "telling the leader it trained" : "asking the leader for a trainer trip";
        this.tell(line.to, line.signal);
      }
    }
    const buff = this.buffs.next(this.profile, v, this.now());
    if (buff) {
      this.note = buff.note;
      return buff.command ? this.idleLine(buff.command, v) : undefined;
    }
    // Last, once nothing else is due (a cast, wield or SHARE ends sneak): sneak, so the next hop (its own or a follow) is made
    // sneaking. Not with something hostile here, nor in a fight.
    // Nor right on a follow's noise line: the room it entered comes next.
    if (!v.inCombat && !this.hopNoise(v) && this.stealth.sneakNow({ stealth: this.sneak }, sv, this.now())) {
      this.note = "sneaking";
      return this.idleLine("sneak", v);
    }
    this.note = "watching";
  }

  /**
   * party-toll-funds: answers the leader's `needs` (a `withdraw` at the bank, then `ready` or `short`); party-key-items: in
   * the leader's shop it first buys the key items it lacks. True = a line went out.
   */
  private fundStep(v: AutoCombatView): boolean {
    // s630 carry-cap audit: the member's buys follow the pickup limit, and its withdrawals stop at too heavy to move.
    const step = this.funds.next({ ...v, itemWeights: this.loot.weights, pickupLimit: this.pickupLimit }, this.now());
    if (typeof step === "string") {
      this.note = step === "bankbook" ? "checking the bank balance for toll coins" : step.startsWith("buy ") ? `buying a ${step.slice(4)} for the way`
        : step === READ_PACK ? "checking it has its keys" : "withdrawing toll coins";
      if (this.funds.capNote) this.note += ` (${this.funds.capNote})`;
      this.idleLine(step, v);
      return true;
    }
    if (step) {
      const items = step.signal.kind === "short" && step.signal.items?.length;
      this.note = step.signal.kind === "ready" ? "telling the leader it is ready for the way" : items ? "telling the leader it lacks a key item" : "telling the leader it is short of toll coins";
      if (this.funds.capNote) this.note += ` (${this.funds.capNote})`;
      this.tell(step.to, step.signal);
    }
    return false;
  }

  private settings(): { stealth: boolean; backstab: boolean; backstabWeapon: string } {
    return { stealth: this.sneak, backstab: this.profile.backstab, backstabWeapon: this.profile.backstabWeapon };
  }

  /** Backstab wanted with a weapon set for it (`backstabArm.without` says whether it is given up until carried). */
  private backstabArmed(sv: StealthView): boolean {
    return !!this.profile.backstabWeapon.trim() && this.stealth.backstabWanted(this.settings(), sv);
  }

  /** Open with `bs`: backstab wanted, sneaking, the backstab weapon in hand (one that wouldn't wield: never). */
  private backstabs(sv: StealthView): boolean {
    return !(this.backstabArm.without(this.profile.backstabWeapon) && this.profile.backstabWeapon.trim()) && this.stealth.backstabs(this.settings(), sv);
  }

  private armStep(step: ArmStep): void {
    if (step.kind === "stop") return this.stop(step.why.replace(/^Stopped:/, "Auto-combat off:"));
    this.note = step.note;
    this.sendLine(step.command);
  }

  /** A line typed with nothing to fight: it holds the next one in this room, never an attack in the next. */
  private idleLine(text: string, v: AutoCombatView): void {
    this.sendLine(text, v.room ?? undefined);
  }

  /**
   * Following, and sneaking just ended by itself: the game says the hop made noise (`sneakNoise`) before it shows that
   * room, so a `sneak` now would be typed at whatever stands there and cost the first attack its turn.
   */
  private hopNoise(v: AutoCombatView): boolean {
    return !!v.party?.following && this.sneakEndedAt !== null && this.now() - this.sneakEndedAt < HOP_NOISE_MS;
  }

  private sendLine(text: string, holdsIn?: string): void {
    // autocombat-delay-after-heal: a cast that breaks the fight takes the attack with it, in the same breath.
    // Confused, one line at a time: the attack goes next, once the cast is answered (`owed`).
    const follow = this.combat.takeFollow();
    const back = this.cannotActWatch.holding ? null : follow;
    if (this.fear.holding && isFightLine(text)) {
      // Held or the probe: neither is a try that stops the run (a probe the fear refuses tells only that it goes on).
      this.combat.attackEaten();
      if (!this.fear.allows(text, this.now())) {
        this.note = FEAR_NOTE;
        return;
      }
    }
    this.round.sent(text, this.now(), this.combat.castsAttack(text));
    this.stealth.sent(text);
    this.pending = { line: this.send(text), at: this.now(), holdsIn };
    if (back) this.pending = { line: this.send(back), at: this.now() };
  }
}

/** The stealth fields of a view; absent ones read as none (no sneak, no refusals). */
function stealthView(v: AutoCombatView): StealthView {
  return {
    ...weaponView(v), hostile: v.hostile, sneaking: v.sneaking ?? null, sneakBlocked: v.sneakBlocked ?? false, canSneak: v.canSneak ?? false,
    backstabRefused: v.backstabRefused ?? 0, ownSwings: v.ownSwings ?? 0,
  };
}
