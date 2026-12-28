import { withCasterDefaults } from "@lazarus/automation/automation/casterDefaults";
import { useCasterDefaults } from "./useCasterDefaults.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NoEffectMemory } from "@lazarus/automation/automation/noEffect";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { hereList, bareName } from "@lazarus/automation/model/occupants";
import { strangers } from "@lazarus/automation/model/party";
import { lineEffect } from "@lazarus/automation/automation/passthrough";
import { isMartialClass, useProfile } from "./profile.js";
import { AutoCombat, type AutoCombatStatus, type AutoCombatView, type MonsterRuleOf } from "@lazarus/automation/automation/autocombat";
import { noTell, type PartyTeller } from "@lazarus/automation/model/partySignal";
import { gameNow, pollMs } from "@lazarus/automation/model/gameClock";
import { carriedCounts } from "../nav/useTravel.js";
import type { KeySale } from "@lazarus/automation/model/stream/rooms-layout";
import { NO_LOOT, type LootList } from "@lazarus/automation/nav/travel";
import type { Denomination } from "@lazarus/automation/model/currency";

const NO_LEAVE: readonly Denomination[] = [];
import type { PartyDrops } from "@lazarus/automation/automation/droppedMembers";
import type { KeyDoorFollow } from "@lazarus/automation/automation/keyDoorFollow";
import { canSneakWith } from "@lazarus/automation/nav/settingsModel";
import { lampLitOf } from "@lazarus/automation/automation/carriedLight";

/**
 * The session's shared memories into a new auto-combat (the drop memory, the key-door follow-through): the tab's hook and the
 * headless member host (`HeadlessClient.assist`) arm through this alone, as travel runs arm through `armRunner`.
 */
export function armAutoCombat(c: AutoCombat, drops?: PartyDrops, keyDoor?: KeyDoorFollow): AutoCombat {
  if (drops) c.shareDrops(drops);
  if (keyDoor) c.shareKeyDoor(keyDoor);
  return c;
}

/** What auto-combat reads from the game state (`autocombat.ts`). */
export function autoCombatView(state: GameState): AutoCombatView {
  const here = hereList(state);
  return {
    room: state.currentRoomId,
    hp: state.hp,
    blind: state.blind,
    cannotAct: state.cannotAct,
    refusedLines: state.refusedLines,
    afraid: state.afraid,
    maxHp: state.maxHp,
    ma: state.ma,
    maxMa: state.maxMa,
    kai: state.poolLabel === "KAI", martialClass: isMartialClass(state.caps),
    inCombat: state.inCombat,
    resting: state.resting,
    meditating: state.meditating,
    ...(state.caps ? { canMeditate: state.caps.includes("meditate") } : {}),
    spells: state.spells ?? [],
    monsters: here.monsters,
    strangers: strangers(here.players.map(bareName), state.party),
    roomPlayers: here.players.map(bareName),
    party: state.party,
    weapon: state.weapon,
    weaponKnown: state.weaponKnown,
    wornOff: state.wornOff,
    upLines: state.upLines,
    upSpells: state.upSpells,
    castFails: state.castFails,
    castLocks: state.castLocks,
    tooDark: state.tooDark,
    lampLit: lampLitOf(state.litLight, state.inventory),
    roomDark: state.roomDark,
    castsTyped: state.castsTyped,
    lightCalls: state.lightCalls,
    partyBuffs: state.partyBuffs,
    partyAils: state.partyAils, cureAsks: state.cureAsks,
    // party-door-assist: the party's door signals, this character's door stats (picklock, STR, Picklocks), the game lines.
    doorCalls: state.doorCalls, heardCount: state.heardCount, heardTail: state.heardTail, kills: state.lastKill?.n ?? 0,
    // party-trap-assist: the party's trap signals and this character's Traps.
    trapCalls: state.trapCalls, ...(state.traps !== undefined ? { traps: state.traps } : {}),
    // party-search-assist: the party's search signals and the room's listed exits.
    searchCalls: state.searchCalls, exits: state.exits,
    doorSelf: { picklock: state.caps?.includes("picklock") ?? false, ...(state.doorStats ? { str: state.doorStats.str, picklocks: state.doorStats.picklocks } : {}) },
    partyWaits: state.partyWaits,
    playerDrops: state.playerDrops, invitesReceived: state.invitesReceived,
    // automation-party-vanish: the game's quit, hang-up and let-go lines and the follow moves (the way back out).
    leftGame: state.leftGame, letGo: state.letGo, followMoves: state.followMoves, heavyMoves: state.heavyMoves, exitCalls: state.exitCalls,
    self: state.characterName, coinsPickedUp: state.coinsPickedUp, shareCalls: state.shareCalls,
    level: state.level, xpNeeded: state.xpLevelTotal > 0 ? state.xpNeeded : null, banked: state.xpBanked,
    levelBank: state.serverOptions?.levelBank ?? 3, trainCalls: state.trainCalls, trainedCalls: state.trainedCalls,
    fundCalls: state.fundCalls,
    bankCalls: state.bankCalls,
    bankDeposit: state.bankDeposit,
    castRefused: state.castRefused,
    weaponNoEffect: state.weaponNoEffect,
    spellNoEffect: state.spellNoEffect,
    // automation-item-use: what `use` said back, and the carried items (an emptied item is skipped until the next logon).
    inventory: state.inventory, inventorySeen: state.inventorySeen, itemEmpty: state.itemEmpty, itemMissing: state.itemMissing, useRefused: state.useRefused,
    // automation-cures-beyond-poison-review (b): held/blind signs and what each Cure Item cures (owner picks s686).
    itemCures: state.itemCures, heldMoves: state.heldMoves, freedLines: state.freedLines, blindLooks: state.blindLooks,
    castLands: state.castLands, noEffect: state.roomNoEffect, foeCondition: state.enemyCondition, foeTier: state.enemyTier, foeConditionOf: state.enemyConditionOf, conditionLines: state.conditionLines,
    tooSick: state.tooSick,
    ill: state.illLines,
    shieldBlocks: state.shieldBlocks,
    blockingShield: state.blockingShield,
    // Absent hostile list (a bad push, occupants.ts): the runners treat every monster as hostile; auto-combat, which starts
    // fights unasked, treats none as hostile and fights only what the monster list names.
    hostile: (here.hostile ?? []).map((i) => here.monsters[i]).filter(Boolean),
    linesDone: state.linesDone,
    unseenBlows: state.unseenBlows,
    unseenAttacker: state.unseenAttacker,
    strikes: state.strikes,
    struckBy: state.struckBy,
    ground: state.itemsOnGround,
    weight: state.weight,
    purse: state.purse,
    carried: carriedCounts(state), carriedSeen: state.inventorySeen, getNoMatch: state.getNoMatch, carryRefused: state.carryRefused,
    taken: state.sessionLoot,
    sneaking: state.sneaking,
    sneakBlocked: state.sneakBlocked,
    canSneak: canSneakWith(state.caps),
    backstabRefused: state.backstabRefused,
    ownSwings: state.ownSwings,
  };
}

/**
 * The auto-combat toggle for one account (`SYS-platform-beta/client-autocombat-mode`). Off on every page load: turning it
 * on is the player's choice each session. `busy`: a path or travel run is going (they fight for themselves).
 * `blocked`: the operator has client automation off (`serverOptions`), which turns it off and keeps it off.
 * `pickupLimit`: the character's carry limit for coin pickups (its travel settings); `sneak`: its travel settings' Sneak.
 */
export function useAutoCombat(
  account: string | null, state: GameState, send: (command: string) => number,
  monsters: Readonly<Record<string, string>>, busy: boolean, blocked: string | null, pickupLimit: number | null = null,
  trainOnLevel = true, sneak = false,
  /** Puts a party-channel signal out at once (ADR-0032): the runner's second sender, beside `send`. */
  tell: PartyTeller = noTell,
  /** The account's item list (party-member-item-pickups): a following member picks these up in a cleared room, as a loop does. */
  loot: LootList = NO_LOOT,
  /**
   * The key items (and prices) the shop in a room sells, from this character's own map (`RoomNode.sells`): a member buys a
   * leader-named key item only when it is one of these (party-key-items security review s528).
   */
  sellsAt: (room: string | null) => readonly KeySale[] = () => [],
  /** The session's drop memory (`StreamCore.partyDrops`, party-drops-session-memory); absent, each run keeps its own. */
  drops?: PartyDrops,
  /** The travel settings' "…and Keep This Much Gold" (party-deposit-with-leader): kept when banking with the leader. */
  bankKeep = 0,
  /** The session's key-door follow-through (`StreamCore.keyDoor`, nav-key-door-party): this character's auto-combat sends it. */
  keyDoor?: KeyDoorFollow,
  /** What failed on which monster (`StreamCore.noEffect`, automation-no-effect-handling): one per connection; absent, each run keeps its own. */
  noEffect?: NoEffectMemory,
  /** Whether the link is quiet (useGameConnection `linkQuiet`, client-travel-stops-on-silent-drop): the runner holds while it is. */
  linkQuiet: () => boolean = () => false,
  /** The travel settings' coin types left on the floor (loop-coin-pickup-leave-coins); default none. */
  leaveCoins: readonly Denomination[] = NO_LEAVE,
  /** The brightest light carried (Travel's `traveller.lamp`, `lampOf`; automation-carried-light): lit in a dark room with no light spell ready. */
  lamp: string | null = null,
) {
  const linkQuietRef = useRef(linkQuiet);
  linkQuietRef.current = linkQuiet;
  const sellsRef = useRef(sellsAt);
  sellsRef.current = sellsAt;
  const keepRef = useRef(bankKeep);
  keepRef.current = bankKeep;
  const lampRef = useRef(lamp);
  lampRef.current = lamp;
  const viewOf = (s: GameState): AutoCombatView => ({ ...autoCombatView(s), sellsHere: sellsRef.current(s.currentRoomId), bankKeep: keepRef.current, lamp: lampRef.current });
  const [storedProfile] = useProfile(account, state.characterName);
  const casterOwn = useCasterDefaults(state);
  const profile = useMemo(() => withCasterDefaults(storedProfile, casterOwn), [storedProfile, casterOwn]);
  const [status, setStatus] = useState<AutoCombatStatus | null>(null);
  const ref = useRef<AutoCombat | null>(null);
  const rulesRef = useRef(monsters);
  rulesRef.current = monsters;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const lootRef = useRef(loot);
  lootRef.current = loot;
  const leaveRef = useRef(leaveCoins);
  leaveRef.current = leaveCoins;
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    ref.current?.update(viewOf(state), busy);
  }, [state, busy]);

  useEffect(() => {
    if (!status?.on) return;
    const id = setInterval(() => ref.current?.update(viewOf(stateRef.current), busyRef.current), pollMs(500));
    return () => clearInterval(id);
  }, [status?.on]);

  useEffect(() => {
    if (blocked) ref.current?.stop(blocked);
  }, [blocked]);

  // A new account (a different sign-in on this page) never inherits the last one's toggle.
  useEffect(() => () => ref.current?.stop("Auto-combat off."), [account]);

  const start = useCallback((): string | null => {
    if (blocked) return blocked;
    ref.current?.stop("Auto-combat off.");
    const rule: MonsterRuleOf = (m) => rulesRef.current[m] as ReturnType<MonsterRuleOf>;
    ref.current = new AutoCombat(profile, rule, send, setStatus, gameNow, pickupLimit, trainOnLevel, sneak, tell, noEffect);
    ref.current.link.watch(() => linkQuietRef.current());
    armAutoCombat(ref.current, drops, keyDoor);
    ref.current.setLoot(lootRef.current);
    ref.current.setLeaveCoins(leaveRef.current);
    ref.current.update(viewOf(stateRef.current), busyRef.current);
    return null;
  }, [blocked, profile, send, pickupLimit, trainOnLevel, sneak, tell]);

  const stop = useCallback(() => ref.current?.stop("Auto-combat off."), []);

  // A profile edit while it's on applies at once, keeping what's under way (`AutoCombat.reconfigure`).
  useEffect(() => {
    if (ref.current?.status.on) ref.current.reconfigure(profile, pickupLimit, trainOnLevel, sneak);
  }, [profile, pickupLimit, trainOnLevel, sneak]);

  useEffect(() => {
    ref.current?.setLoot(loot);
  }, [loot]);

  useEffect(() => {
    ref.current?.setLeaveCoins(leaveCoins);
  }, [leaveCoins]);

  /** Every line the player sends: auto-combat sends nothing until the engine has finished it (reads and chat aside). */
  const userCommand = useCallback((command: string, line: number) => {
    if (ref.current?.status.on && lineEffect(command) !== "pass") ref.current.holdFor(line);
  }, []);

  return { status, on: status?.on ?? false, start, stop, dismissStatus: () => setStatus(null), userCommand };
}

export type AutoCombatControl = ReturnType<typeof useAutoCombat>;
