import { resumable } from "../layout/statusModel.js";
import { shareSave, useSharedSave } from "../storage/storeSync.js";
import type { LostAsk } from "@lazarus/automation/automation/droppedMembers";
import type { NoEffectMemory } from "@lazarus/automation/automation/noEffect";
import { useGameDataVersion } from "../gameData.js";
import { loadPrices, loadYields, mergeQuotes, pricesKey, recordRun, RunTracker, savePrices, saveYields, yieldKey, type PriceStore, type YieldRun, type YieldStore } from "@lazarus/automation/nav/yield";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { runnerReportKey } from "@lazarus/protocol/runnerStops";
import { backWaitDone, BACK_WAIT_MS, typedMoveInFlight, beginBack, endBack, enterRoom, EMPTY_TRAIL, NO_TRAIL, noWayBack, previousRoom, stepBackEntry, walkedTo, type BackWait, type Trail } from "@lazarus/automation/nav/trail";
import { latestMove, type MoveInFlight } from "@lazarus/automation/nav/moveInFlight";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { itemChoices, itemKinds } from "@lazarus/automation/automation/weapons";
import { packListing } from "../stream/packListing.js";
import type { RoomTracker } from "../stream/room-tracker.js";
import { leadsParty } from "@lazarus/automation/model/party";
import { automationBlock, VANILLA_SERVER_OPTIONS } from "@lazarus/automation/model/serverOptions";
import { isMoveLine, lineEffect, mayMove } from "@lazarus/automation/automation/passthrough";
import { withHealListCarry } from "@lazarus/automation/automation/healList";
import { asStored, editedSettings, withCasterDefaults } from "@lazarus/automation/automation/casterDefaults";
import { poolOf, useCasterDefaults } from "../automation/useCasterDefaults.js";
import { isMartialClass, pickProfile, useProfile, withLightRules, withoutUnknownSpells, type CombatProfile } from "../automation/profile.js";
import { canSneakWith, partyRole, type PresetId, type SettingsContext } from "@lazarus/automation/nav/settingsModel";
import { type NavCatalog } from "@lazarus/automation/nav/catalog";
import type { StatKey } from "@lazarus/automation/nav/stats";
import type { StatEditorData } from "../components/StatEditor.js";
import { type Destination } from "@lazarus/automation/nav/destinations";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { listRoomSets } from "@lazarus/automation/nav/overlay";
import { approachGoals, errandItems, withOpenSide } from "@lazarus/automation/nav/families";
import { generatedEntry, loopWorth, type Generated, type GenerateRequest } from "@lazarus/automation/nav/generate";
import { planLoops } from "@lazarus/automation/nav/planLoops";
import { areaOfRoom, placeDestination, placeRefusal, placesWith, type SavedPlace } from "./savedPlaces.js";
import { recordedLoopEntry } from "@lazarus/automation/nav/recordedLoop";
import type { SavedPath } from "@lazarus/automation/automation/paths";
import { approachRooms, useDeathMarker } from "../death/recovery.js";
import { useQuestFloors } from "./questStore.js";
import { armQuietStat, mayAskStat } from "../stream/quietReply.js";
import { needsAgility, lapGates, lapTraveller, specialMoves, type MoveKind, type RouteStep } from "@lazarus/automation/nav/route";
import { lapJumpOf, mergeJumps, type Jump, withOneWay, type OneWayChoice } from "@lazarus/automation/nav/routeJumps";
import { lapNoWay, lapShut } from "@lazarus/automation/nav/routeLevers";
import { lapKeyBuy, withoutLapKeys } from "@lazarus/automation/nav/routeKeys";
import { lapGearAhead } from "@lazarus/automation/nav/routeGear";
import { fetchItems, lapKeyFetches } from "@lazarus/automation/nav/keyDetour";
import { OfflineSession, buildRunSpec, parseOfflineMessage, planOfPick, type OfflineRunSpec } from "@lazarus/automation/nav/offline";
import { RELOAD_AGILITY_WAIT_MS, RELOAD_RESUMED_NOTICE, clearReloadRun, loadReloadRun, reloadDecision, reloadRunKey, saveReloadRun } from "./reloadResume.js";
import { OfflinePush, browserPushEnv, parsePushMessage, type PushSupport } from "./offlinePush.js";
import { TravelRunner, type LootList, type LootTrade, type MonsterRule, type TravelSettings, type TravelStatus, type TravelTarget } from "@lazarus/automation/nav/travel";
import { gameNow, pollMs } from "@lazarus/automation/model/gameClock";
import { leaderLoopStart, nextWindow, openWindow, pathLoopEvent, tellsLoopStart, type LoopWindow } from "@lazarus/automation/nav/loopWindow";
import { noTell, type PartyTeller } from "@lazarus/automation/model/partySignal";
import type { PartyDrops } from "@lazarus/automation/automation/droppedMembers";
import { dropsQueries, KeySources } from "./keyOffers.js";
import { gateDropOffers } from "@lazarus/automation/nav/gateDrops";
import { launchRunner } from "./runnerLaunch.js";
import { useRouteSearch } from "./routeSearch.js";
import { LoopWarmer } from "./warmLoops.js";
import { useLiveCallback } from "../hooks/useLiveCallback.js";
import { learnedUse, withLearned } from "@lazarus/automation/automation/useLearn";
import { loopEvent, rememberPick, resumeRefusal, startOneWay } from "@lazarus/automation/nav/runPick";
import { planFetches, planTrip, type DarkPlan, type OneWayPlan, type PlanBuy, type PlanFetch } from "@lazarus/automation/nav/planTrip";
import { MOVED_STOP } from "../stream/streamCore.js";
import { useForgotten } from "../storage/worldReset.js";
import { loopIdNow, type RecentPick } from "@lazarus/automation/nav/overlay";
import { whoEvilBands } from "@lazarus/automation/nav/alignment";
import { bossLap, bossNames, fightsOf, runRules, skipsBoss, type BossSkip } from "@lazarus/automation/nav/skipBoss";
import { travelKey, withoutPick, type Stored, RECENT_MAX, OPEN_MAX, PINS_MAX, loopsWith, type CharacterProfile, withTrade, loadTravel, profileOf, copiedProfile, pinOwner, pinsNow, loopMarkOf, pinsFor, saveTravel } from "./travelStore.js";
import { lethalWho, lapRooms, learnedDanger, lethalFor, tripDangers, TripDangers, withBossRooms, missBossRooms } from "./tripDangers.js";
import { travelTarget, travellerOf, travelView } from "./travelView.js";
import { planLethal, type BackAsk, NO_SAFE_WAY, loopWayRound, type TravelPlan, loadCatalog, lootList } from "./travelPlan.js";

/**
 * The travel overlay's state for one account (`SYS-platform-beta/nav-overlay`, spec §2): the built-in
 * catalogue, the runner, and the per-account settings, monster list and recent picks. Client only.
 */

const EMPTY_LEARNED: readonly string[] = [];

export { LETHAL_WHY, KNOCKOUT_WHY, lethalWho, lapRooms, learnedDanger, lethalFor, tripDangers, TripDangers, BOSS_WHY, withBossRooms, missBossRooms } from "./tripDangers.js";
export { classOfState, travelTarget, lightOf, lampOf, travellerOf, travelView } from "./travelView.js";
export { planLethal, type DeadlyRooms, type BackAsk, NO_SAFE_WAY, type WayRound, loopWayRound, type TravelPlan, loadCatalog, lootList, carriedCounts } from "./travelPlan.js";

export type { DarkPlan, OneWayPlan, PlanBuy, PlanFetch } from "@lazarus/automation/nav/planTrip";

/** No shop marks: one object, so a memo on `lootTrade` holds between renders. */
const NO_TRADE: Record<string, LootTrade> = {};

export function useTravel(account: string | null, state: GameState, roomTracker: RefObject<RoomTracker | null>, send: (command: string, opts?: { echo?: boolean }) => number,
    /** The stat editor the server has open, and how to answer it (the runner's `statGoals`; nav/stats.ts). */
    statEditor?: { editor: StatEditorData | null; submit: (stats: Record<StatKey, number>) => void },
    /** The account's other characters in this window (lower-cased given names; `travelView`). */
    companions: readonly string[] = [],
    /** The character's socket, for autopilot (`offline` frames). */
    ws: WebSocket | null = null,
    /** Puts a party-channel signal out at once (ADR-0032): the runner's second sender, beside `send`. */
    tell: PartyTeller = noTell,
    /** The session's drop memory (`StreamCore.partyDrops`, party-drops-session-memory); absent, each run keeps its own. */
    drops?: PartyDrops,
    /** What failed on which monster (`StreamCore.noEffect`, automation-no-effect-handling): one per connection; absent, each run keeps its own. */
    noEffect?: NoEffectMemory,
    /** Whether the link is quiet (useGameConnection `linkQuiet`, client-travel-stops-on-silent-drop): the runner holds while it is. */
    linkQuiet: () => boolean = () => false,
    /** Ends a running path and gives the move it still has on its way (`useAutomation` stopForStepBack): Step Back waits on that
     * move, and every trip `start` ends the path first. */
    stopPath: () => MoveInFlight | null = () => null,
    /** Reads the pack silently (`StreamCore.checkPack`); the screens that show a trip call it as they open. */
    checkPack: () => void = () => {},) {
  const linkQuietRef = useRef(linkQuiet);
  linkQuietRef.current = linkQuiet;
  const [catalog, setCatalog] = useState<NavCatalog | null>(null);
  const [stored, setStored] = useState<Stored>(() => loadTravel(account));
  const [profile, setProfile] = useProfile(account, state.characterName);
  const who = pinOwner(state.characterName);
  /** This character's profile (the defaults the first time; owner s314). */
  const mine = useMemo(() => profileOf(stored, state.characterName), [stored, state.characterName]);
  const kinds = useMemo(() => itemKinds(catalog?.items), [catalog]);
  const weaponChoices = useMemo(() => {
    const { items, seen } = packListing(state);
    return itemChoices({ weapon: state.weapon, weaponKnown: state.weaponKnown, inventory: items, inventorySeen: seen ? 1 : 0 }, kinds);
  }, [state.weapon, state.weaponKnown, state.pack, state.inventory, state.inventorySeen, kinds]); // eslint-disable-line react-hooks/exhaustive-deps
  // U47 healing layout A: once the spellbook is seen, Best Heal Available reads as its suggested list even before the profile is
  // stored (the effect below stores it for a stored profile); the first edit stores it for a new one.
  const carried = useMemo(() => (state.spells ? withHealListCarry(mine.settings, state.spells) : mine.settings), [mine.settings, state.spells]);
  // nav-caster-safe-defaults: a caster's own defaults stand in for what the player never set; every write goes through
  // `editedSettings` or `asStored`, so none of them is stored as the player's choice.
  const casterOwn = useCasterDefaults(state);
  const settings = useMemo(() => withCasterDefaults(carried, casterOwn), [carried, casterOwn]);
  const [status, setStatus] = useState<TravelStatus | null>(null);
  /**
   * SYS-platform-beta/test-telemetry-runner-stops: a run's start and its stop reason go to the server as one fixed key (never
   * the stop line), counted in the hourly totals. `TravelRunner.stop` is the one place a run ends: it emits a status that is no
   * longer running.
   */
  const wasRunning = useRef(false);
  const reportStatus = useCallback((s: TravelStatus) => {
    const reason = runnerReportKey(wasRunning.current, s);
    wasRunning.current = s.running;
    if (reason && ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "runnerEvent", reason }));
    setStatus(s);
  }, [ws]);
  /** The Session panel's "This Loop" window (loopWindow.ts): opened by a loop the player starts, kept by Resume. */
  const [loopWindow, setLoopWindow] = useState<LoopWindow | null>(null);
  /** loop-stats-party-follows-leader: the leader's last `loop` signal already acted on (one heard before this mount is not). */
  const loopSeenRef = useRef<number | null>(leaderLoopStart(state, null));
  useEffect(() => {
    const at = leaderLoopStart(state, loopSeenRef.current);
    if (at === null) return;
    loopSeenRef.current = at;
    setLoopWindow(openWindow(stateRef.current, gameNow()));
  }, [state.loopStarts, state.party]); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * loop-stats-path-runs: a recorded Path started or resumed (`automation/useAutomation.ts` onRun) moves This Loop as a loop
   * does: Run opens a fresh window and, for a party's leader, tells the party; Resume keeps it (`loopWindow.ts` pathLoopEvent).
   * Gives the trip's move still on its way, which the path waits for (path-start-trip-move-in-flight).
   */
  const pathRun = useCallback((how: "run" | "resume"): MoveInFlight | null => {
    const event = pathLoopEvent(how);
    setLoopWindow((w) => nextWindow(w, event, stateRef.current, gameNow()));
    if (tellsLoopStart(event, stateRef.current.party)) tell(null, { v: 1, kind: "loop" });
    return runnerRef.current?.moveInFlight() ?? null;
  }, [tell]); // eslint-disable-line react-hooks/exhaustive-deps
  const runnerRef = useRef<TravelRunner | null>(null);
  /** The last run's target and what it was started with, for Resume. */
  const lastRunRef = useRef<{ loopId?: string; oneWay?: OneWayChoice; deadlyOk?: true; around?: true; target: TravelTarget; settings: TravelSettings; monsters: ReadonlyMap<string, MonsterRule>; loot: LootList } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  /** The settings as they are now: a live edit (a new Light rule) reaches the running route's light at once. */
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Autopilot (ADR-0027 decision 3 amended s477): the player hands the running run over with `go`; the server answers
  // `status` / `refused` / `started` (useGameConnection then goes back to the picker).
  const [, setOfflineTick] = useState(0);
  const offlinePickRef = useRef<OfflineRunSpec["pick"] | null>(null);
  /** The running run's one-way choice (`start` `oneWay`), for the reload record. */
  const offlineOneWayRef = useRef<OneWayChoice | undefined>(undefined);
  /** The running run's yes to deadly rooms (`start` `deadlyOk`), for the reload record. */
  const offlineDeadlyRef = useRef(false);
  /**
   * SYS-platform-beta/nav-resume-after-step-back (owner s732): the run a Step Back stopped, kept while its one-room trips walk
   * back, so Resume Run still offers it (from the room you're in, with its lap count) and the chip shows its stop, not the
   * trip's "Done:". Any other start, or Close, drops it.
   */
  const heldRef = useRef<{ last: NonNullable<typeof lastRunRef.current>; status: TravelStatus; pick: OfflineRunSpec["pick"] | null; oneWay: OneWayChoice | undefined } | null>(null);
  const offline = useMemo(() => new OfflineSession((frame) => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  }, () => setOfflineTick((n) => n + 1)), [ws]);
  // Stable, because the confirm sheet runs them from an effect.
  const refreshOffline = useCallback(() => offline.refresh(), [offline]);
  const openOfflineSheet = useCallback(() => offline.openSheet(), [offline]);
  const characterName = state.characterName.trim();
  /** The server's first word on this mount: did this socket take back its own held character (reloadResume.ts)? */
  const rejoinRef = useRef<boolean | null>(null);
  const [rejoinAsk, setRejoinAsk] = useState(0);
  /** The run was picked up again after a reload: the chip says so while it goes. */
  const [reloadResumed, setReloadResumed] = useState(false);
  useEffect(() => {
    if (!ws || !characterName) return;
    const onMessage = (event: MessageEvent) => {
      const msg = parseOfflineMessage(event.data);
      if (msg?.op === "status" && rejoinRef.current === null) {
        rejoinRef.current = !!msg.status.rejoined;
        setRejoinAsk((n) => n + 1);
      }
      if (msg) offline.onServer(msg);
    };
    ws.addEventListener("message", onMessage);
    offline.ask();
    // offline-checkbox-missing: a lost or negative reply must not hide the control all session. Ask again when the page
    // comes back to the front (a phone's Home Screen app resumes its socket in the background).
    const onVisible = () => {
      if (document.visibilityState === "visible") offline.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      ws.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ws, characterName, offline]);
  useEffect(() => offline.setRunning(!!status?.running), [offline, status?.running]);
  useEffect(() => offline.setLap(status?.lap), [offline, status?.lap]);
  useEffect(() => offline.setLight(status?.light), [offline, status?.light]);
  // SYS-platform-beta/offline-push: "Tell me when it ends", for this device (kept per account by the server).
  const push = useMemo(() => new OfflinePush((frame) => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  }, browserPushEnv(), () => setOfflineTick((n) => n + 1)), [ws]);
  useEffect(() => {
    if (!ws || !characterName || !offline.status?.allowed) return;
    const onMessage = (event: MessageEvent) => {
      const msg = parsePushMessage(event.data);
      if (msg) push.onServer(msg);
    };
    ws.addEventListener("message", onMessage);
    void push.ask();
    // offline-push-tick-missing (s440): a lost reply must not leave the tick waiting all session; ask again when the page
    // comes back to the front, as the offline box does.
    const onVisible = () => {
      if (document.visibilityState === "visible") void push.ask();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      ws.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ws, characterName, push, offline.status?.allowed]);

  // The character's own loop runs (`SYS-platform-beta/loop-yield-stats`): per account, by character and loop.
  const [yields, setYields] = useState<YieldStore>(() => loadYields(account, () => localStorage));
  const yieldsRef = useRef(yields);
  yieldsRef.current = yields;
  useEffect(() => setYields(loadYields(account, () => localStorage)), [account]);
  // settings-sync-scope-rest: the server's copy (and another view's save) comes on the store bus.
  const fromValue = (value: unknown) => () => ({ getItem: () => JSON.stringify(value) }) as unknown as Storage;
  const yieldsOrigin = useSharedSave<unknown>(account ? yieldKey(account) : null, (value) => {
    const next = loadYields(account, fromValue(value));
    yieldsRef.current = next;
    setYields(next);
  });
  const trackerRef = useRef<{ loopId: string; who: string; tracker: RunTracker } | null>(null);
  // The shop quotes this character was given (APPRAISE, SELL) price its loot on the loop row (loop-yield-loot-value). Merged
  // into the stored copy as read now, so another mounted character's quotes are kept.
  const [prices, setPrices] = useState<PriceStore>(() => loadPrices(account, () => localStorage));
  useEffect(() => setPrices(loadPrices(account, () => localStorage)), [account]);
  const pricesOrigin = useSharedSave<unknown>(account ? pricesKey(account) : null, (value) => setPrices(loadPrices(account, fromValue(value))));
  useEffect(() => {
    const owner = pinOwner(state.characterName);
    if (!owner || Object.keys(state.priceQuotes).length === 0) return;
    const stored = loadPrices(account, () => localStorage);
    const next = mergeQuotes(stored, owner, state.priceQuotes);
    if (next !== stored) {
      savePrices(account, next, () => localStorage);
      shareSave(account ? pricesKey(account) : null, next, pricesOrigin);
    }
    setPrices(next);
  }, [account, state.characterName, state.priceQuotes, pricesOrigin]);
  const snapshot = (s: GameState) => ({ xp: s.sessionXp, kills: s.sessionKills, copper: s.sessionCopper, loot: s.sessionLoot });
  /** Ends the run being tracked (if any) and files it when it ran long enough. */
  const finishTracker = useCallback(() => {
    const t = trackerRef.current;
    trackerRef.current = null;
    const run: YieldRun | null | undefined = t?.tracker.finish(gameNow());
    if (!t || !run || !t.who) return;
    const next = recordRun(yieldsRef.current, t.who, t.loopId, run);
    yieldsRef.current = next;
    setYields(next);
    saveYields(account, next, () => localStorage);
    shareSave(account ? yieldKey(account) : null, next, yieldsOrigin);
  }, [account, yieldsOrigin]);
  const trackLoop = useCallback((loopId: string | undefined) => {
    finishTracker();
    if (loopId) trackerRef.current = { loopId, who: pinOwner(stateRef.current.characterName), tracker: new RunTracker(snapshot(stateRef.current), gameNow()) };
  }, [finishTracker]);
  const running = !!status?.running;
  useEffect(() => {
    const t = trackerRef.current;
    if (!t) return;
    t.tracker.sample(running, gameNow(), snapshot(state));
    if (!running) finishTracker();
  }, [running, state.sessionXp, state.sessionKills, state.sessionCopper, state.sessionLoot]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => finishTracker(), [finishTracker]);
  const editorRef = useRef(statEditor);
  editorRef.current = statEditor;
  const submitStats = useCallback((stats: Record<StatKey, number>) => editorRef.current?.submit(stats), []);
  /** The game state plus the open stat editor. */
  const companionsRef = useRef(companions);
  companionsRef.current = companions;
  const viewNow = () => ({ ...travelView(stateRef.current, companionsRef.current), statEditor: editorRef.current?.editor ?? null });
  // Opt-in debug view for the live specs (SYS-platform-beta/fight-back-on-miss-live-flaky): with localStorage
  // `lazarusmud.debugTravel` set, `window.__lazTravel` reads the runner, the view it decides on and the This Loop window. Off by default.
  useEffect(() => {
    let on = false;
    try { on = localStorage.getItem("lazarusmud.debugTravel") !== null; } catch { /* storage blocked: stays off */ }
    if (!on) return;
    (window as unknown as { __lazTravel?: unknown }).__lazTravel = { runner: () => runnerRef.current, view: viewNow, state: () => stateRef.current, loopWindow: () => loopWindow };
  });

  const dataVersion = useGameDataVersion(); // client-map-refetch-after-publish: a publish's new catalogue, loaded quietly
  useEffect(() => {
    let live = true;
    void loadCatalog().then((c) => live && setCatalog(c));
    return () => {
      live = false;
    };
  }, [dataVersion]);

  useEffect(() => setStored(loadTravel(account)), [account]);

  // Another mounted character's view saved the account's travel store: take its copy (companions.md §8 step 5).
  const origin = useSharedSave<Stored>(account ? travelKey(account) : null, setStored);
  // reset-world: the old characters' slices are gone from the stores.
  useForgotten(() => {
    setStored(loadTravel(account));
    yieldsRef.current = loadYields(account, () => localStorage);
    setYields(yieldsRef.current);
    setPrices(loadPrices(account, () => localStorage));
  });
  const update = useCallback((next: Stored) => {
    setStored(next);
    saveTravel(account, next);
    shareSave(account ? travelKey(account) : null, next, origin);
  }, [account, origin]);

  /**
   * The paths runner and autocombat read the character's combat profile (`automation/profile.ts`, its own store), so it
   * mirrors this one: on a character's first sight its profile is saved, else its combat fields go to the combat profile;
   * after that, a change made there (the paths tab's rest marks) comes back into the character's profile.
   */
  const syncedRef = useRef<string | null>(null);
  useEffect(() => {
    syncedRef.current = null;
  }, [account]);
  useEffect(() => {
    if (!who) return;
    const own = stored.profiles[who];
    const same = (a: CombatProfile, b: CombatProfile) => JSON.stringify(pickProfile(a)) === JSON.stringify(pickProfile(b));
    if (syncedRef.current !== who) {
      syncedRef.current = who;
      if (!own) update({ ...stored, profiles: { ...stored.profiles, [who]: profileOf(stored, who) } });
      else if (!same(own.settings, profile)) setProfile(pickProfile(own.settings));
      return;
    }
    if (own && !same(own.settings, profile)) {
      update({ ...stored, profiles: { ...stored.profiles, [who]: { ...own, settings: { ...own.settings, ...pickProfile(profile) } } } });
    }
  }, [who, stored, profile, update, setProfile]);

  /**
   * Writes a change to this character's profile; nothing before its name is known. The account-level copy is no longer
   * written (owner s314): it is what leaked one character's settings into the next.
   */
  const writeMine = useCallback((change: Partial<CharacterProfile>) => {
    if (!who) return;
    const next = { ...stored, profiles: { ...stored.profiles, [who]: { ...mine, ...change } } };
    update(next);
    if (change.settings) setProfile(pickProfile(change.settings));
  }, [mine, stored, who, update, setProfile]);

  // automation-item-use-learned-items (owner pick L-A, s688): a use the game didn't refuse is learned for this character.
  useEffect(() => {
    if (!who) return;
    const name = learnedUse(state.useSent, state);
    const have = mine.learnedItems ?? [];
    if (!name || have.some((n) => n.toLowerCase() === name.toLowerCase())) return;
    writeMine({ learnedItems: withLearned(have, name) });
  }, [who, state, mine.learnedItems, writeMine]);
  // loop-replaces-its-light: the light a run carried is remembered past it, for a loop started fresh once it is lost.
  const runLit = status?.running ? status.light : undefined;
  useEffect(() => {
    if (who && runLit && runLit !== mine.lastLight) writeMine({ lastLight: runLit });
  }, [who, runLit, mine.lastLight, writeMine]);

  // Spells this character cannot cast leave its profile once its spellbook is seen (owner s314: a copy from before the
  // split, or from another character, can hold another class's spells).
  useEffect(() => {
    if (!who || !state.spells || !stored.profiles[who]) return;
    const own = stored.profiles[who];
    // A timed buff whose spell lights moves to the Light rule (light-timed-buff-migration). Best Heal Available carries over
    // to a suggested heal list, and a kept list is sorted by mark (U47 healing layout A, `withHealListCarry`).
    const pruned = withHealListCarry(withLightRules(withoutUnknownSpells(own.settings, state.spells), state.spells), state.spells);
    if (pruned !== own.settings) writeMine({ settings: pruned });
  }, [who, state.spells, stored.profiles, writeMine]);

  // way-round-every-trip: a party member's list, someone joining or leaving, or this character's own level moves the deadly
  // rooms while a run goes on: the runner plans the way under way again. Before its own look at the same state, below.
  const dangersRef = useRef(new TripDangers());
  useEffect(() => {
    const lethal = dangersRef.current.next(stateRef.current, catalog?.spawnTable);
    if (lethal && runnerRef.current?.status.running) runnerRef.current.redanger(lethal);
  }, [catalog, state.maxHp, state.guard, state.serverOptions, state.playersOnline, state.characterName, state.party, state.partyDeadly]);

  useEffect(() => {
    runnerRef.current?.update({ ...travelView(state, companionsRef.current), statEditor: statEditor?.editor ?? null });
  }, [state, statEditor?.editor]);

  useEffect(() => {
    if (!status?.running) return;
    const id = setInterval(() => runnerRef.current?.tick(), pollMs(500));
    return () => clearInterval(id);
  }, [status?.running]);

  const graph = roomTracker.current?.roomGraph ?? null;
  const here = state.currentRoomId;
  const questFloors = useQuestFloors(state.characterName); // nav-quest-step-earned: a stage seen reached re-plans
  const traveller = useMemo(() => travellerOf(state, settings, catalog?.items, catalog), [questFloors, state.className, state.race, state.level, state.copper, state.inventory, state.keys, state.caps, state.spells, settings, catalog]); // eslint-disable-line react-hooks/exhaustive-deps
  // SYS-platform-beta/travel-key-detour: the door keys seen on floors this sitting (A), and the monsters seen dropping one
  // (B under LOOPDROPS seen, kept across sittings). The offers are composed in `keyOffers.ts`, shared with the headless
  // client (SYS-platform-beta/headless-key-offers-parity).
  const keySources = useMemo(() => new KeySources(), [state.characterName]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    keySources.note(graph, state);
  }, [graph, state.floorRoom, state.itemsOnGround, state.lastKill, keySources]); // eslint-disable-line react-hooks/exhaustive-deps
  const dropsMode = state.serverOptions.loopDrops ?? "seen";
  /** Where a key can be had now (the Travel window's plan reads the same offers a run does). */
  const keyOffers = useCallback((rules: ReadonlyMap<string, MonsterRule>) =>
    keySources.offers(roomTracker.current?.roomGraph ?? null, stateRef.current, catalog?.spawnTable, rules), [keySources, catalog, roomTracker]);
  // LOOPDROPS data: the drop rows of every monster that spawns, once a connection, for B's lairs.
  const dropsAskedRef = useRef<WebSocket | null>(null);
  useEffect(() => {
    const table = catalog?.spawnTable;
    if (dropsMode !== "data" || !table || !ws || ws.readyState !== WebSocket.OPEN || dropsAskedRef.current === ws) return;
    dropsAskedRef.current = ws;
    for (const q of dropsQueries(table)) ws.send(JSON.stringify(q));
  }, [dropsMode, catalog, ws]);
  /** A new runner's key and drop sources (`launchRunner` arms them): the key sources read at each re-plan, the session's drop memory. */
  const shares = useMemo(() => ({
    keys: keySources, graph: () => roomTracker.current?.roomGraph ?? null, state: () => stateRef.current, catalog: () => catalog, drops,
  }), [keySources, catalog, roomTracker, drops]);

  // The searches the lists ask (nav/routeSearch.ts), for this room and character only; read through the ref, so no old
  // render keeps a past room's (floorp-tab-memory). The ones below are new functions with each room or character, for the memos.
  const search = useRouteSearch(graph, here, traveller);
  const distanceTo = useLiveCallback((rooms: readonly string[]) => search.current.distanceTo(rooms), [graph, here, traveller]);
  const outgrown = useLiveCallback((steps: readonly RouteStep[]) => search.current.outgrown(steps), [graph, here, traveller]);
  const outgrownWhy = useLiveCallback((steps: readonly RouteStep[]) => search.current.outgrownWhy(steps), [graph, here, traveller]);
  const shut = useLiveCallback((loop: LoopEntry) => search.current.shut(loop), [graph, here, traveller]);
  const whyNoRoute = useLiveCallback((rooms: readonly string[]) => search.current.whyNoRoute(rooms), [graph, here, traveller]);
  const buyOnTheWay = useLiveCallback((rooms: readonly string[]) => search.current.buyOnTheWay(rooms), [graph, here, traveller]);
  const leversOnTheWay = useLiveCallback((rooms: readonly string[]) => search.current.leversOnTheWay(rooms), [graph, here, traveller]);

  /** Where the character died, as a destination that ends one room short of the death room (death/recovery.ts); null with none. */
  const deathMarker = useDeathMarker(state.characterName);
  const body = useMemo<Destination | null>(() => {
    if (!deathMarker || !graph) return null;
    const rooms = approachRooms(graph, deathMarker.room);
    if (rooms.length === 0) return null;
    const name = deathMarker.roomName || graph.rooms.get(deathMarker.room)?.name || "the death room";
    const label = deathMarker.cause === "hangup" ? `Outside ${name} (where you hung up)` : `Outside ${name} (your body)`;
    return { id: "body", name: label, area: "", kind: "other", rooms, avoid: [deathMarker.room] };
  }, [deathMarker, graph]);

  const bossLaps = useMemo(() => new WeakMap<LoopEntry, ReturnType<typeof bossLap>>(), [graph, catalog, mine.monsters, traveller, stored.bossFights]); // eslint-disable-line react-hooks/exhaustive-deps
  const bossLapOf = useLiveCallback((entry: LoopEntry) => {
    if (!bossLaps.has(entry)) bossLaps.set(entry, bossLap(entry, mine.monsters, graph, catalog, traveller, fightsOf(stored.bossFights, entry.id)));
    return bossLaps.get(entry) ?? null;
  }, [bossLaps, graph, catalog, mine.monsters, traveller, stored.bossFights]);
  /** The lap a loop is walked on: with Skip the Boss ticked, without its bosses' own rooms (`nav/skipBoss.ts`, skip-boss-own-room). */
  const walkedLap = useLiveCallback((entry: LoopEntry): { entry: LoopEntry; rooms: string[]; skip?: BossSkip } => {
    const lap = bossLapOf(entry);
    if (!lap) return { entry, rooms: [] };
    return skipsBoss(stored.skipBoss, entry.id) ? { entry: lap.entry, rooms: lap.skip.rooms, skip: lap.skip } : { entry, rooms: [], skip: lap.skip };
  }, [bossLapOf, stored.skipBoss]);

  // A word that comes or changes while a plan is open makes it plan again (the deadly rooms are judged by it).
  const lethalEvil = lethalWho(state).evil;
  const leads = leadsParty(state.party);
  /** The plan for a pick with the rooms in `shut` (the box's deadly rooms, a loop only) never walked on the way. */
  const planWith = useLiveCallback((pick: { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry }, shut: ReadonlySet<string> | null): TravelPlan | string => {
    if (!graph || graph.rooms.size === 0) return "The map isn't loaded.";
    if (!here) return "Look around first";
    // A lap behind a gate is reached at its first room, so the gate's errand runs (nav-gated-loop-approach-errands).
    const goals = pick.kind === "destination" ? pick.entry.rooms : approachGoals(pick.entry);
    const avoid: { avoid?: ReadonlySet<string> } = shut ? { avoid: shut } : pick.kind === "destination" && pick.entry.avoid ? { avoid: new Set(pick.entry.avoid) } : {};
    const whoHere = travellerOf(stateRef.current, settings, catalog?.items, catalog);
    const lapSteps = pick.kind === "loop" ? pick.entry.steps : [];
    // A lap no errand ever opens is refused before any is planned; `withOpenSide` then plans its open side.
    const never = lapShut(graph, lapSteps, whoHere);
    if (never) return `No way around a step of the loop: ${never}.`;
    // nav-lap-gear-before-one-way: gear the lap's moving room wants that no shop in the lap's reach sells (Inner Sanctum's raft,
    // behind the harness drop) is bought first; the way is planned from that shop, carrying it.
    const ahead = pick.kind === "loop" ? lapGearAhead(graph, here, lapSteps, whoHere, avoid) : null;
    const from = ahead ? ahead.toShop.to : here;
    const who = ahead ? { ...whoHere, items: [...(whoHere.items ?? []), ahead.item], copper: whoHere.copper! - ahead.copper } : whoHere;
    // nav-gated-loop-temple-fight: the plan reads the run's rules (Skip the Boss included), so it never fetches a key from a boss
    // the run would leave on sight: ticked, Black Fortress's amulet (from the hellion monster 180 becomes) walked a character
    // one way into 7:1284, where the run then backed off with no way out.
    const rules = new Map(Object.entries(pick.kind === "loop" ? runRules(mine.monsters, pick.entry, stored.skipBoss, stored.bossFights) : mine.monsters));
    // nav-gated-loop-drop-steer (owner s763): a gated loop's gate-key droppers under LOOPDROPS `seen` (none in other modes).
    const gate = pick.kind === "loop" ? gateDropOffers(pick.entry, dropsMode, catalog?.spawnTable, (m) => rules.get(m), catalog?.keyDrops) : [];
    const tripThere = planTrip({ graph, here: from, goals, who, opts: avoid, offers: () => [...keyOffers(rules), ...gate], dropsMode, lap: lapSteps });
    if (typeof tripThere === "string") return tripThere;
    const trip = ahead ? { ...tripThere, route: { steps: [...ahead.toShop.steps, ...tripThere.route.steps], to: tripThere.route.to, cost: ahead.toShop.cost + tripThere.route.cost } } : tripThere;
    const { route, buy, fetch, oneWay, cast } = trip;
    let { dark } = trip;
    let jump: Jump | null = trip.jump ?? null;
    const specials = specialMoves(route);
    const killers = tripDangers(stateRef.current, catalog?.spawnTable);
    const lethal = planLethal(graph, killers, route.steps, lapSteps) ?? undefined;
    if (pick.kind !== "loop") {
      // nav-route-lethal-way-round (ADR-0021 opt-in way round, owner s778): a way that misses every deadly room (not the goal).
      const missing = (to: readonly string[]) => planTrip({ graph, here, goals: to, who, opts: { avoid: new Set([...(avoid.avoid ?? []), ...[...killers.keys()].filter((k) => !to.includes(k))]) }, offers: () => keyOffers(rules), dropsMode, lap: [] });
      let round = lethal ? missing(goals) : null;
      if (!round || typeof round === "string") return { ...pick, ...trip, specials, ...(lethal ? { lethal, ...(settings.aroundDeadly ? { noSafeWay: true as const } : {}) } : {}) };
      if (!settings.aroundDeadly) return { ...pick, ...trip, specials, lethal, wayRound: { on: false } };
      // The goal's own room can be deadly. Another goal may be safe: the runner takes that one, however far, so the plan does too.
      let left = planLethal(graph, killers, round.route.steps);
      const safeGoals = left ? goals.filter((g) => !killers.has(g)) : [];
      const other = safeGoals.length ? missing(safeGoals) : null;
      if (other && typeof other !== "string") [round, left] = [other, null];
      return { ...pick, ...round, specials: specialMoves(round.route), ...(left ? { lethal: left, noSafeWay: true as const } : {}), wayRound: { on: true } };
    }
    const banks = (catalog?.destinations ?? []).filter((d) => d.kind === "bank").flatMap((d) => d.rooms);
    const lapBuy = lapKeyBuy(graph, pick.entry.steps, withoutLapKeys(graph, pick.entry.steps, who));
    // The lap is judged carrying what the approach's errands put in hand (a bought or fetched key for its gate).
    const got = errandItems(trip);
    const held = lapTraveller(graph, from, banks, got.length ? { ...who, items: [...(who.items ?? []), ...got] } : who);
    // The lap as walked with the item bought for it: its key exit is a special move, not a block.
    let lapWho = lapBuy ? { ...held, items: [...(held.items ?? []), lapBuy.item] } : held;
    let stuck = lapNoWay(graph, pick.entry.steps, lapWho);
    // A lap key no shop sells (nav-gated-loop-lap-second-key): fetched from the same sources the way uses, before the lap.
    // Each in turn when there are several (nav-gated-loop-level-way: the Castle's adamantite key, then its golden key).
    const lapKeys = stuck ? lapKeyFetches(graph, pick.entry.steps, lapWho, [...keyOffers(rules), ...gate]) : [];
    const lapFetch = lapKeys.length ? lapKeys.flatMap((f) => planFetches(graph, f)) : undefined;
    if (lapKeys.length) {
      lapWho = { ...lapWho, items: [...(lapWho.items ?? []), ...lapKeys.flatMap(fetchItems)] };
      stuck = lapNoWay(graph, pick.entry.steps, lapWho);
    }
    // A jump on the lap itself with no way round (nav-jump-loop-laps-ask, owner s638 "ask once per loop"): the one confirmation
    // covers it, the way to the loop and every lap, so the lap is judged as a run with the choice, and Go Anyway starts with it.
    const lapJump = stuck ? lapJumpOf(graph, pick.entry.steps, lapWho) : null;
    if (lapJump) {
      jump = mergeJumps(jump, lapJump);
      stuck = lapNoWay(graph, pick.entry.steps, withOneWay(lapWho, "jump"));
    }
    if (stuck && dark && !dark.short) {
      // A dark search on the lap with no way round (nav-light-buy-on-way): walkable with the light, so the buy is the only way.
      const lit = { ...lapWho, lamp: { item: dark.item, light: Number.MAX_SAFE_INTEGER } };
      if (!lapNoWay(graph, pick.entry.steps, lit)) {
        stuck = null;
        dark = { ...dark, only: true };
      }
    }
    if (stuck) return `No way around a step of the loop: ${stuck}.`;
    const lap = lapGates(graph, pick.entry.steps, lapJump ? withOneWay(lapWho, "jump") : lapWho);
    for (const [k, n] of Object.entries(lap.specials) as [MoveKind, number][]) specials[k] = (specials[k] ?? 0) + n;
    return { ...pick, route, specials, lapBlocks: lap.blocks, ...(buy ? { buy } : {}), ...(fetch ? { fetch } : {}), ...(oneWay ? { oneWay } : {}), ...(jump ? { jump } : {}), ...(cast ? { cast } : {}), ...(dark ? { dark } : {}), ...(lethal ? { lethal } : {}), ...(lapBuy ? { lapBuy: { item: lapBuy.item, copper: lapBuy.copper } } : {}), ...(lapFetch ? { lapFetch } : {}), ...(ahead ? { lapGear: { item: ahead.item, copper: ahead.copper } } : {}) };
  }, [graph, here, catalog, settings, state.agility, questFloors, keyOffers, dropsMode, mine.monsters, stored.skipBoss, stored.bossFights, state.itemsOnGround, state.maxHp, state.guard?.ac, state.guard?.dr, state.guard?.magicRes, state.guard?.antiMagic, lethalEvil, state.serverOptions?.deathHp, leads, state.partyDeadly]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Plans an entry from the player's room, a loop with its way round the deadly rooms (`loopWayRound`); why not, as a string, when it can't. */
  const planOne = useLiveCallback((whole: { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry }): TravelPlan | string => {
    if (whole.kind !== "loop" || !graph) return planWith(whole, null);
    const { entry, rooms, skip } = walkedLap(whole.entry);
    const pick = { kind: "loop" as const, entry };
    const told = { ...(skip ? { boss: skip } : {}), ...(rooms.length ? { skipRooms: rooms } : {}) };
    const planShut = (shut: ReadonlySet<string> | null) => missBossRooms((s) => planWith(pick, s), shut, rooms);
    const plain = planShut(null);
    if (typeof plain === "string") return plain;
    const killers = tripDangers(stateRef.current, catalog?.spawnTable);
    return { ...loopWayRound(plain, entry.steps, killers, settings.aroundDeadly, planShut), ...told } as TravelPlan;
  }, [planWith, walkedLap, graph, catalog, settings.aroundDeadly, state.maxHp, state.guard?.ac, state.guard?.dr, state.guard?.magicRes, state.guard?.antiMagic, lethalEvil, state.serverOptions?.deathHp, leads, state.partyDeadly]); // eslint-disable-line react-hooks/exhaustive-deps
  /** As `planOne`; a loop through a gate this character can't meet falls back to its open side (owner s761). */
  const planFor = useLiveCallback((pick: { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry }): TravelPlan | string => {
    const p = withOpenSide(pick, planOne);
    return leads && typeof p !== "string" && p.lethal ? { ...p, lethal: { ...p.lethal, party: true } } : p;
  }, [planOne, leads]);

  /**
   * nav-jump-agility-needs-st (owner s638): a plan that waits only on Agility sends `st` once, on its own, and hides that
   * one reply from the terminal (`stream/quietReply.ts`); the reply sets `state.agility`, which makes `plan` plan again.
   * Never in a fight, a modal editor or a running run, where it falls back to the hint; asked again only when Agility is
   * unknown again after it was read (a reply with no Agility line never asks twice).
   */
  const statAskedRef = useRef(false);
  if (state.agility !== undefined) statAskedRef.current = false;
  const editorOpen = !!statEditor?.editor;
  const askAgility = useCallback(() => {
    const st = stateRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (!mayAskStat({ agility: st.agility, asked: statAskedRef.current, inCombat: st.inCombat, editorOpen, running: !!runnerRef.current?.status.running })) return;
    statAskedRef.current = true;
    armQuietStat(ws);
    send("st");
  }, [ws, send, editorOpen]);
  const plan = useLiveCallback((pick: { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry }): TravelPlan | string => {
    const result = planFor(pick);
    if (typeof result === "string" && needsAgility(result)) queueMicrotask(askAgility);
    return result;
  }, [planFor, askAgility]);

  /** Every loop: the player's saved generated ones first, then the catalogue's. */
  const loops = useMemo(() => [...stored.loops, ...(catalog?.loops ?? [])], [stored.loops, catalog]);
  const placeEntries = useMemo(() => stored.places.map((p) => placeDestination(p, areaOfRoom(catalog?.spawnTable, p.room))), [stored.places, catalog]);
  const loopIds = useMemo(() => new Set(loops.map((l) => l.id)), [loops]);

  /**
   * One step of the search's shared work ahead of the first keystroke (nav-search-first-key-explainer-trees): the no-route
   * reasons' two trees, then the key-buy reach, then each list row's own answers (nav-travel-search-cold-first-key). A row's
   * steps, buy, lever way and reason depend on the room and character, never on the search, so every row the lists can show
   * is answered here once, in list order, through the same memoized calls a row makes; a first keystroke then finds its rows
   * answered. True while a step is left; the overlay runs one per idle moment. A row that has a route costs a lookup and is
   * skipped in the same step.
   */
  // loop-worth-counts-calm: a loop's worth asks who walks it. Kept until the character's word, a monster rule, a boss choice or the
  // catalogue changes; the word is read here, not off `traveller`, which a new word alone doesn't make again.
  const evilWord = JSON.stringify(whoEvilBands(state.playersOnline, state.characterName));
  const worth = useMemo(() => {
    const kept = new Map<LoopEntry, number | undefined>();
    const evilBands = JSON.parse(evilWord) as ReturnType<typeof whoEvilBands>;
    return (entry: LoopEntry): number | undefined => {
      if (!graph || !catalog?.spawnTable) return entry.why?.exp;
      if (!kept.has(entry)) kept.set(entry, loopWorth(entry, catalog.spawnTable, graph, { evilBands, rules: runRules(mine.monsters, entry, stored.skipBoss, stored.bossFights) }));
      return kept.get(entry);
    };
  }, [graph, catalog, evilWord, mine.monsters, stored.skipBoss, stored.bossFights]);
  const warmSets = useMemo(() => listRoomSets(catalog?.destinations ?? [], loops), [catalog, loops]);
  const warmSearch = useLiveCallback(() => search.current.warmStep(warmSets, loops), [graph, here, traveller, warmSets, loops]);

  const warmer = useRef<LoopWarmer>(null as unknown as LoopWarmer);
  warmer.current ??= new LoopWarmer();
  /** One loop's door check ahead of Travel's first draw (`useWarmLoops`); true while one is left. */
  const warmLoops = useLiveCallback(() => !!graph && !!here && !!catalog && warmer.current.step(graph, loops, traveller, { distanceTo, worth }, catalog.classLower), [graph, !here, loops, traveller]);

  /** Generates loops for a request from the player's room (`nav/planLoops.ts`): up to three, best first, or why none. */
  const generate = useLiveCallback((req: GenerateRequest): Generated[] | { why: string } =>
    planLoops(req, catalog, graph, here, travellerOf(stateRef.current, settings, catalog?.items, catalog)), [catalog, graph, here, settings]);

  const stop = useCallback((why = "Stopped.") => runnerRef.current?.stop(why), []);
  /** The monster rules a run uses: the player's, plus Skip the Boss for the loop it walks (`nav/skipBoss.ts`). */
  const rulesOf = useCallback((loopId: string | undefined) =>
    runRules(mine.monsters, loopId ? loops.find((l) => l.id === loopId) : null, stored.skipBoss, stored.bossFights), [mine.monsters, loops, stored.skipBoss, stored.bossFights]);

  // A settings, monster-rule or item-list edit while a run goes on applies at once (SYS-platform-beta/run-settings-live,
  // owner s478: a buff added mid-loop never cast until the loop restarted), and Start autopilot hands over the new ones.
  useEffect(() => {
    const runner = runnerRef.current;
    if (!runner?.status.running) return;
    const rules = rulesOf(lastRunRef.current?.loopId);
    const monsters = new Map(Object.entries(rules));
    const loot = lootList(mine.loot, catalog, mine.lootLimits, mine.lootTrade);
    runner.reconfigure(settings, monsters, loot);
    if (lastRunRef.current) lastRunRef.current = { ...lastRunRef.current, settings, monsters, loot };
    offline.retune({ settings, monsters: rules, loot: mine.loot, lootLimits: mine.lootLimits, ...withTrade(mine.lootTrade ?? {}) });
  }, [settings, rulesOf, mine.loot, mine.lootLimits, mine.lootTrade, catalog, offline]);

  // The operator can switch automation off mid-session (`serverOptions`): end a run in progress.
  const blocked = automationBlock(state.serverOptions ?? VANILLA_SERVER_OPTIONS);
  useEffect(() => {
    if (blocked) runnerRef.current?.stop(blocked);
  }, [blocked]);

  /**
   * Starts a planned entry; returns why it can't, or null. `remember: false` keeps it out of Recent (a room tapped on
   * the map, `SYS-platform-beta/client-map-expand`, is no catalogue entry). `oneWay`: what the player chose on a plan's
   * one-way confirmation (`withOneWay`), kept by the run's resume, autopilot and reload record. `deadlyOk`: the player's yes to
   * deadly rooms, kept the same way; a plan with `noSafeWay` is refused without it.
   */
  const start = useLiveCallback((asked: TravelPlan | { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry }, { remember = true, lap = 1, stopped, oneWay, deadlyOk = false, light = mine.lastLight, side = false }: { light?: string; remember?: boolean; side?: boolean; lap?: number; stopped?: string; oneWay?: OneWayChoice; deadlyOk?: boolean } = {}): string | null => {
    if (blocked) return blocked;
    if (!graph) return "The map isn't loaded.";
    // Before anything is stopped: a refused plan leaves the run going as it was.
    if ("route" in asked && asked.noSafeWay && !deadlyOk) return NO_SAFE_WAY;
    // A plan carries the lap it showed; a pick started without one (a reload's) has its lap cut here, as Skip the Boss stands now.
    const lapNow = asked.kind === "loop" && !("route" in asked) ? walkedLap(asked.entry) : null;
    const p = (lapNow ? { ...asked, entry: lapNow.entry } : asked) as typeof asked;
    const skipRooms = lapNow?.rooms ?? (asked.kind === "loop" && "route" in asked ? asked.skipRooms : undefined) ?? [];
    // A plan whose only way buys gear (`PlanBuy.gear`) runs as the one-way "gear" choice, so re-plans keep the buy.
    oneWay = startOneWay({ oneWay, planned: "route" in p, gearBuy: "route" in p && !!p.buy?.gear });
    if (!side) heldRef.current = null;
    runnerRef.current?.stop("Stopped.");
    // SYS-platform-beta/map-go-leaves-path-running: a trip and a saved path never run together. Every start (Travel's Start,
    // a slot, the large map's Go and ring, Resume, Step Back, Come To) ends a running path here, past the refusals above;
    // a reload's stopped chip sends nothing, so it leaves one be.
    const path = stopped === undefined ? stopPath() : null;
    // Nor is a step typed before the old run's own move has landed (travel-escape-move-in-flight).
    const after = latestMove(runnerRef.current?.moveInFlight() ?? null, path);
    const use = { settings, monsters: p.kind === "loop" ? runRules(mine.monsters, p.entry, stored.skipBoss, stored.bossFights) : mine.monsters, loot: mine.loot, lootLimits: mine.lootLimits, ...withTrade(mine.lootTrade ?? {}) };
    const target = travelTarget(p, catalog, () => stateRef.current.className);
    const run = { target, settings: use.settings, monsters: new Map(Object.entries(use.monsters)), loot: lootList(use.loot, catalog, use.lootLimits, use.lootTrade) };
    lastRunRef.current = { ...run, loopId: p.kind === "loop" ? p.entry.id : undefined, ...(oneWay ? { oneWay } : {}), ...(deadlyOk ? { deadlyOk: true as const } : {}) };
    const spec = buildRunSpec(p, catalog, use, oneWay, skipRooms, deadlyOk);
    offlinePickRef.current = spec.pick;
    offlineOneWayRef.current = oneWay;
    offlineDeadlyRef.current = deadlyOk;
    trackLoop(p.kind === "loop" ? p.entry.id : undefined);
    // A loop the player starts (the list, or another loop) opens a fresh This Loop window; a reload's pick-up (`remember: false`) does not.
    const event = loopEvent({ kind: p.kind, remember });
    setLoopWindow((w) => nextWindow(w, event, stateRef.current, gameNow()));
    // loop-stats-party-follows-leader: a leader's new loop tells its party, and members on this client open a fresh window too.
    if (tellsLoopStart(event, stateRef.current.party)) tell(null, { v: 1, kind: "loop" });
    // A reload's pick-up that the once rule refuses (reloadResume.ts): a stopped chip, with Resume, and no step sent.
    runnerRef.current = launchRunner({ run, graph, traveller: () => travellerOf(stateRef.current, settingsRef.current, catalog?.items, catalog), oneWay, deadlyOk,
      send, onStatus: reportStatus, now: gameNow, lap, light, submitStats, danger: withBossRooms(learnedDanger(stateRef.current.characterName, lethalFor(stateRef.current, catalog?.spawnTable)), skipRooms, lapRooms(target)), tell, noEffect,
      shares, linkQuiet: () => linkQuietRef.current(), view: viewNow, stopped, after });
    if (stopped !== undefined) return null;
    if (remember) {
      update({ ...stored, ...rememberPick(stored, { kind: p.kind, id: p.entry.id }, pinOwner(stateRef.current.characterName), RECENT_MAX) });
    }
    offline.begin(spec);
    offline.refresh(); // a run starts: ask again, in case the first answer never came or said no
    return null;
  }, [graph, stored, settings, mine, send, update, catalog, blocked, trackLoop, offline, tell, reportStatus, walkedLap]);

  // SYS-platform-beta/travel-run-reload-resume (owner s482): a running run is kept for this tab, and a page reloaded inside
  // the reconnect grace picks it back up once the server has said so and the map and catalogue are in (reloadResume.ts).
  const reloadKey = characterName ? reloadRunKey(account, characterName) : null;
  const resumedAtRef = useRef<number | undefined>(undefined);
  const pickKey = status?.running && offlinePickRef.current ? JSON.stringify(offlinePickRef.current) : null;
  useEffect(() => {
    if (!reloadKey || !status) return; // nothing yet on a fresh page: the record waits for the server's word
    if (status.running && offlinePickRef.current) {
      const oneWay = offlineOneWayRef.current;
      saveReloadRun(reloadKey, { pick: offlinePickRef.current, lap: status.lap, ...(status.light ? { light: status.light } : {}), ...(resumedAtRef.current !== undefined ? { resumedAt: resumedAtRef.current } : {}), ...(oneWay ? { oneWay } : {}), ...(offlineDeadlyRef.current ? { deadlyOk: true as const } : {}) });
    } else {
      clearReloadRun(reloadKey);
      resumedAtRef.current = undefined;
      setReloadResumed(false);
    }
  }, [reloadKey, status?.running, status?.lap, status?.light, pickKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const reloadDoneRef = useRef(false);
  /**
   * nav-jump-loop-real-loops (s639 live): a fresh page has not read `st`, so a picked-up run that jumps would stop at once on
   * an unknown Agility. The pick-up waits for one quiet `st` (`askAgility`) first: it goes on when the reply sets Agility,
   * or after `RELOAD_AGILITY_WAIT_MS` with none (no reply, a fight, an editor), and then falls back to the hint as before.
   */
  const reloadAgilityRef = useRef<number | null>(null);
  const [reloadAgilityLapsed, setReloadAgilityLapsed] = useState(0);
  useEffect(() => {
    if (reloadDoneRef.current || !reloadKey || rejoinRef.current === null) return;
    const kept = loadReloadRun(reloadKey);
    const decision = reloadDecision(runnerRef.current ? null : kept, rejoinRef.current, Date.now());
    if (decision.kind === "drop") {
      reloadDoneRef.current = true;
      if (!runnerRef.current) clearReloadRun(reloadKey);
      return;
    }
    if (!graph || !catalog) return; // wait for the map and catalogue
    reloadDoneRef.current = true;
    const pick = decision.kind === "resume" ? decision.run.pick : kept!.pick;
    const plan = planOfPick(pick, catalog, stored.loops);
    if ("why" in plan) {
      clearReloadRun(reloadKey);
      return;
    }
    if (decision.kind === "stop") {
      start(plan, { remember: false, lap: kept!.lap, light: kept!.light, stopped: decision.note, oneWay: kept!.oneWay, deadlyOk: kept!.deadlyOk });
      return;
    }
    // Asked, and neither the reply nor the time limit has come: another change (settings or saves landing) is no reason to start.
    if (stateRef.current.agility === undefined && reloadAgilityRef.current !== null && reloadAgilityLapsed === 0) {
      reloadDoneRef.current = false;
      return;
    }
    if (stateRef.current.agility === undefined && reloadAgilityRef.current === null) {
      const pre = decision.run.oneWay === "jump" ? null : planFor(plan);
      if (pre === null || (typeof pre === "string" && needsAgility(pre))) {
        reloadAgilityRef.current = Date.now();
        reloadDoneRef.current = false;
        askAgility();
        setTimeout(() => setReloadAgilityLapsed((n) => n + 1), RELOAD_AGILITY_WAIT_MS);
        return;
      }
    }
    resumedAtRef.current = Date.now();
    const why = start(plan, { remember: false, lap: decision.run.lap, light: decision.run.light, oneWay: decision.run.oneWay, deadlyOk: decision.run.deadlyOk });
    if (why) {
      clearReloadRun(reloadKey);
      resumedAtRef.current = undefined;
    } else setReloadResumed(true);
  }, [rejoinAsk, reloadKey, graph, catalog, stored.loops, start, state.agility, reloadAgilityLapsed]); // eslint-disable-line react-hooks/exhaustive-deps
  // A Step Back walked home while a stopped run waits (nav-resume-after-step-back): the chip shows that run's stop, with Resume.
  const shownStatus = useMemo(() => {
    const held = heldRef.current;
    if (held && status && !status.running && !resumable(status.note)) return held.status;
    return status && reloadResumed && status.running && !status.notice ? { ...status, notice: RELOAD_RESUMED_NOTICE } : status;
  }, [status, reloadResumed]);

  /**
   * Picks a stopped run up again from the player's room with its lap count (`SYS-platform-beta/nav-resume`): a destination
   * re-plans, a loop rejoins at its nearest room. It takes the settings, monster rules and item list as they are now, so a
   * change made while stopped (a new fight weapon) counts (`SYS-platform-beta/client-resume-settings`). Why not, or null.
   */
  const resume = useLiveCallback((): string | null => {
    const last = lastRunRef.current;
    const was = runnerRef.current?.status;
    const held = heldRef.current;
    const refused = resumeRefusal({ blocked, map: !!graph, kept: !!(held ?? last), was });
    if (refused || !graph || !was) return refused;
    heldRef.current = null;
    if (held) {
      offlinePickRef.current = held.pick;
      offlineOneWayRef.current = held.oneWay;
      offlineDeadlyRef.current = held.last.deadlyOk === true;
      backRunnerRef.current = null;
    }
    const from = held ? held.last : last!;
    const lap = held ? held.status.lap : was.lap;
    const light = held ? held.status.light : was.light;
    const rules = rulesOf(from.loopId);
    // Skip the Boss as it stands now: the loop's lap is cut again from the whole one (skip-boss-own-room).
    const again = from.target.kind === "loop" && offlinePickRef.current ? planOfPick(offlinePickRef.current, catalog, stored.loops) : null;
    const lapNow = again && !("why" in again) && again.kind === "loop" ? walkedLap(again.entry) : null;
    const target = lapNow ? travelTarget({ kind: "loop", entry: lapNow.entry }, catalog, () => stateRef.current.className) : from.target;
    const skipRooms = lapNow?.rooms ?? [];
    const run = { target, settings, monsters: new Map(Object.entries(rules)), loot: lootList(mine.loot, catalog, mine.lootLimits, mine.lootTrade) };
    lastRunRef.current = { ...run, loopId: from.loopId, ...(from.oneWay ? { oneWay: from.oneWay } : {}), ...(from.deadlyOk ? { deadlyOk: true as const } : {}) };
    trackLoop(from.loopId);
    runnerRef.current = launchRunner({ run, graph, traveller: () => travellerOf(stateRef.current, settingsRef.current, catalog?.items, catalog), oneWay: from.oneWay, deadlyOk: from.deadlyOk,
      send, onStatus: reportStatus, now: gameNow, lap, light, submitStats, danger: withBossRooms(learnedDanger(stateRef.current.characterName, lethalFor(stateRef.current, catalog?.spawnTable)), skipRooms, lapRooms(target)), tell, noEffect,
      shares, linkQuiet: () => linkQuietRef.current(), view: viewNow, after: runnerRef.current?.moveInFlight() ?? null });
    if (offlinePickRef.current) {
      offline.begin({ pick: offlinePickRef.current, settings, monsters: rules, loot: mine.loot, lootLimits: mine.lootLimits, ...withTrade(mine.lootTrade ?? {}), ...(from.oneWay ? { oneWay: from.oneWay } : {}), ...(from.deadlyOk ? { deadlyOk: true as const } : {}), ...(skipRooms.length ? { skipRooms } : {}) });
    }
    return null;
  }, [graph, send, blocked, settings, mine, rulesOf, catalog, trackLoop, offline, tell, reportStatus, walkedLap, stored.loops]);

  /** A line the player sends takes control back, as with paths, unless it is information or chat (`passthrough.ts`). */
  /** A line the player sent, and its number: it leaves the run alone, holds it until done, or stops it (`passthrough.ts`). */
  // SYS-platform-beta/travel-step-back-typed-move-in-flight: the last move the player typed, until the game finishes the line.
  const typedMoveRef = useRef<{ from: string | null; line: number } | null>(null);
  const userCommand = useLiveCallback((command: string, line: number) => {
    if (isMoveLine(command)) typedMoveRef.current = { from: stateRef.current.currentRoomId ?? null, line };
    const runner = runnerRef.current;
    if (!runner?.status.running) return;
    const effect = lineEffect(command);
    if (effect === "take") runner.stop(`Stopped: you typed "${command}".`);
    else if (effect === "pause") runner.holdFor(line, mayMove(command));
  }, []);

  // SYS-platform-beta/travel-step-back (owner s607): the rooms entered, and Step Back to the one before.
  const [trail, setTrail] = useState<Trail>(EMPTY_TRAIL);
  const backRunnerRef = useRef<TravelRunner | null>(null);
  /** The run `status` speaks of is a Step Back (path-status-step-back: the status line then shows the path it stopped). */
  const steppedBack = useMemo(() => !!status && !!backRunnerRef.current && runnerRef.current === backRunnerRef.current, [status]);
  // SYS-platform-beta/map-trail-heading: the rooms entered by any move, for the map's chevrons.
  const [walked, setWalked] = useState<readonly string[]>([]);
  useEffect(() => {
    if (state.currentRoomId) setWalked((w) => walkedTo(w, state.currentRoomId!));
  }, [state.currentRoomId]);
  useEffect(() => {
    if (state.currentRoomId) setTrail((t) => enterRoom(t, state.currentRoomId!));
  }, [state.currentRoomId]);
  // A Step Back run that has ended, or been replaced by another run, settles the trail (`endBack`).
  useEffect(() => {
    if (trail.back && (!status?.running || runnerRef.current !== backRunnerRef.current)) setTrail((t) => endBack(t, stateRef.current.currentRoomId ?? null));
  }, [trail.back, status]);
  const previous = previousRoom(trail);
  /**
   * Stops any run, then goes to the previous room on the trail: one room per press, the move out of this room before any fight, heal
   * or rest (`stepBackEntry`, step-back-in-fight). Why not, as a plain line, or null. With no safe way (`noSafeWay`) the run still
   * stops, then the page asks (`backAsk`). `yes`: the question the player said yes to; other deadly rooms by now ask again.
   */
  const [backAsk, setBackAsk] = useState<BackAsk | null>(null);
  const planBack = useLiveCallback((yes?: BackAsk): string | null => {
    setBackAsk(null);
    const prev = previousRoom(trail);
    const refuse = (note: string): string => {
      setStatus({ running: false, target: "", kind: "destination", stepsLeft: 0, lap: 1, note, path: [] });
      return note;
    };
    if (prev === null) return refuse(NO_TRAIL);
    const cur = runnerRef.current;
    cur?.stop("Stopped.");
    // The run this press stops is kept for Resume Run (nav-resume-after-step-back); a press during an earlier Step Back keeps
    // the run that one kept. A finished run ("Done:") has nothing to resume.
    if (cur && cur !== backRunnerRef.current) {
      heldRef.current = lastRunRef.current && resumable(cur.status.note)
        ? { last: lastRunRef.current, status: cur.status, pick: offlinePickRef.current, oneWay: offlineOneWayRef.current }
        : null;
    }
    const name = graph?.rooms.get(prev)?.name ?? prev;
    const routed = plan({ kind: "destination", entry: stepBackEntry(prev, name) });
    if (typeof routed === "string") return refuse(`${noWayBack(name)} ${routed}`);
    const { noSafeWay, lethal } = routed;
    if (noSafeWay && lethal && JSON.stringify(lethal) !== JSON.stringify(yes?.lethal)) {
      setBackAsk({ from: stateRef.current.currentRoomId ?? null, to: prev, plan: routed, lethal });
      return null;
    }
    const why = start(routed, { remember: false, side: true, ...(noSafeWay ? { deadlyOk: true as const } : {}) });
    if (why) return refuse(why);
    backRunnerRef.current = runnerRef.current;
    setTrail((t) => beginBack(t));
    return null;
  }, [trail, graph, plan, start]);
  // The question stands only where it was asked: a move, another run or automation switched off drops it unanswered.
  const askStands = !!backAsk && !blocked && backAsk.from === (state.currentRoomId ?? null) && backAsk.to === previous && !status?.running;
  useEffect(() => {
    if (backAsk && !askStands) setBackAsk(null);
  }, [backAsk, askStands]);
  /** The answer to the run's question about a member left behind (`TravelStatus.lost`, follower-left-behind-other-causes). */
  const answerLost = useLiveCallback((ask: LostAsk, goBack: boolean): void => runnerRef.current?.answerLost(ask, goBack), []);
  const answerBack = useLiveCallback((yes: boolean): void => {
    if (yes && backAsk && askStands) planBack(backAsk);
    else setBackAsk(null);
  }, [backAsk, askStands, planBack]);
  // SYS-platform-beta/travel-step-back-in-flight: a press with a run's move still on its way waits for it to land, then plans
  // from the arrival room to the room just left (the trail has taken the arrival by then). A move that never lands is waited
  // out (BACK_WAIT_MS), then planned from where the character stands.
  const [backWait, setBackWait] = useState<BackWait | null>(null);
  const stepBack = useLiveCallback((): string | null => {
    const path = stopPath();
    const flying = latestMove(runnerRef.current?.moveInFlight() ?? null, path);
    const here = stateRef.current.currentRoomId ?? null;
    // A typed move in flight waits the same way: the line is not done and the character is still in the room it left.
    const wait: BackWait | null = flying && flying.from === here ? flying : typedMoveInFlight(typedMoveRef.current, here, stateRef.current.linesDone);
    if (!wait) return planBack();
    runnerRef.current?.stop("Stopped.");
    setBackWait(wait);
    return null;
  }, [planBack, stopPath]);
  /** The character was put in another room from outside the game (`StreamEvents.moved`): the run stops, and a waiting Step Back goes. */
  const moved = useCallback(() => {
    runnerRef.current?.stop(MOVED_STOP);
    setBackWait(null);
  }, []);
  useEffect(() => {
    if (!backWait) return;
    // A run the player started meanwhile wins: the press is dropped, not fired after it.
    if (runnerRef.current?.status.running) {
      setBackWait(null);
      return;
    }
    if (backWaitDone(backWait, state.currentRoomId ?? null, trail, state.linesDone)) {
      setBackWait(null);
      planBack();
      return;
    }
    const timer = setTimeout(() => setBackWait((w) => (w ? { from: null } : w)), BACK_WAIT_MS);
    return () => clearTimeout(timer);
  }, [backWait, state.currentRoomId, state.linesDone, trail, planBack, status?.running]);

  return {
    /** This character's runs on a loop, newest first (`nav/yield.ts`). */
    yieldsFor: (loopId: string): readonly YieldRun[] => yields[who]?.[loopId] ?? [],
    /** Copper a shop quoted this character per item (lower-cased), to value its loot. */
    prices: prices[who] ?? {},
    /** Autopilot: the server's allowance, whether this run can go now, the sheet's attack choice, and `go` (null note = no refusal). */
    offline: {
      status: offline.status, note: offline.note, canGo: offline.canGo, going: offline.going,
      /** Asks the server for the allowance again (the confirm sheet opens). */
      refresh: refreshOffline,
      /** The autopilot sheet opened: a fresh attack choice and allowance. */
      openSheet: openOfflineSheet,
      onAttack: offline.onAttack, setOnAttack: (choice: "run" | "fight") => offline.setOnAttack(choice),
      /** Start autopilot now; false when there is no run going or a `go` is waiting. */
      go: () => offline.go(),
    },
    /** Tell me when it ends (this device): the browser's support, the server's word, a refusal note, and the setter. */
    offlinePush: { support: push.support as PushSupport, ready: push.key !== null, on: push.on, busy: push.busy, note: push.note, set: (on: boolean) => void push.set(on) },
    /** The loop on the Session panel: its window (null = none opened here) and the Reset that opens a fresh one. Null `onLoop` = no loop to show. */
    /** loop-stats-path-runs: a Path's Run / Resume, for This Loop (wired from `useAutomation`'s onRun). */
    pathRun,
    loopStats: { window: loopWindow, onLoop: !!status?.loop || !!loopWindow, reset: () => setLoopWindow((w) => nextWindow(w, "reset", stateRef.current, gameNow())) },
    blocked, catalog, body, here, traveller, distanceTo, outgrown, outgrownWhy, shut, worth, whyNoRoute, warmSearch, warmLoops, buyOnTheWay, leversOnTheWay, checkPack, plan, start, resume, stop, moved, stepBack, backAsk: askStands ? backAsk : null, answerBack, answerLost, steppingBack: backWait !== null, steppedBack, walked, canStepBack: previous !== null, status: shownStatus, dismissStatus: () => { heldRef.current = null; setStatus(null); }, userCommand,
    settings,
    /** Whose settings these are (the Invites group's rank is kept per account, by character: companions/useRanks.ts). */
    account,
    /** The weapon in hand and the carried items, for the weapon pickers (`SYS-platform-beta/automation-weapon-picker`). */
    itemChoices: weaponChoices,
    /** Every item in the pack listing, worn ones too, for the Heal Items / Cure Items lists (automation-item-use); `seen` false before one. */
    carried: packListing(state),
    /** Items this character used that the game didn't refuse (automation-item-use-learned-items): the Add lists offer their weapons and armour. */
    learnedItems: mine.learnedItems ?? EMPTY_LEARNED,
    /** The spellbook (the engine's `self` push), for the attack-spell pickers; null before it. */
    spellbook: state.spells,
    /** What the settings cards know of the character: what to hide and why (settingsModel.ts). */
    context: {
      name: state.characterName.trim(),
      pool: poolOf(state),
      spellbook: state.spells,
      maxHp: state.maxHp > 0 ? state.maxHp : null, maxMa: state.maxMa !== null && state.maxMa > 0 ? state.maxMa : null,
      canSneak: canSneakWith(state.caps), martialClass: isMartialClass(state.caps),
      party: partyRole(state.party),
      levelBank: state.serverOptions?.levelBank ?? 3,
      ...(state.serverOptions?.kindNames ? { kindNames: state.serverOptions.kindNames } : {}),
    } satisfies Omit<SettingsContext, "loop">,
    /** The preset this character's settings were last started from. */
    preset: mine.preset ?? null,
    /** Saves the settings to the character's profile and the combat fields to the shared profile (a copy stays account-level). */
    setSettings: (next: TravelSettings) => writeMine({ settings: editedSettings(settings, next) }),
    /** Starts from a preset, or (Undo) puts back the settings and preset there were before it, as one change. */
    setPreset: (shown: TravelSettings, preset: PresetId | null) => {
      const next = asStored(shown);
      const { preset: _old, ...rest } = mine;
      const own: CharacterProfile = preset ? { ...rest, settings: next, preset } : { ...rest, settings: next };
      if (!who) return;
      update({ ...stored, profiles: { ...stored.profiles, [who]: own } });
      setProfile(pickProfile(next));
    },
    /** The account's other characters with settings to copy (lower-cased names; "Copy from", owner s314). */
    copySources: Object.keys(stored.profiles).filter((k) => k !== who).sort(),
    /** Copies another character's settings, monster rules and item list over this one's; returns what it replaced (Undo). */
    copyFrom: (name: string): CharacterProfile | null => {
      const from = stored.profiles[name];
      if (!who || !from || name === who) return null;
      const next = copiedProfile(from, state.spells, mine);
      update({ ...stored, profiles: { ...stored.profiles, [who]: next } });
      setProfile(pickProfile(next.settings));
      return mine;
    },
    /** Puts back a whole profile (Undo of a copy). */
    restoreProfile: (p: CharacterProfile) => {
      if (!who) return;
      update({ ...stored, profiles: { ...stored.profiles, [who]: p } });
      setProfile(pickProfile(p.settings));
    },
    monsters: mine.monsters,
    setMonsters: (monsters: Record<string, MonsterRule>) => writeMine({ monsters }),
    /** A monster row's rule with its order and backstab settings, saved as one change (automation-monster-priority-flee). */
    setMonsterRules: (monsters: Record<string, MonsterRule>, next: TravelSettings) => writeMine({ monsters, settings: editedSettings(settings, next) }),
    loot: mine.loot,
    setLoot: (loot: string[]) =>
      writeMine({ loot, lootLimits: Object.fromEntries(Object.entries(mine.lootLimits).filter(([n]) => loot.includes(n))),
        lootTrade: Object.fromEntries(Object.entries(mine.lootTrade ?? {}).filter(([n]) => loot.includes(n))) }),
    lootLimits: mine.lootLimits,
    /** The most of a listed item to carry; null clears it (nav-loot-limits). */
    setLootLimit: (name: string, n: number | null) => {
      const { [name]: _old, ...rest } = mine.lootLimits;
      writeMine({ lootLimits: n === null ? rest : { ...rest, [name]: n } });
    },
    lootTrade: mine.lootTrade ?? NO_TRADE,
    /** A Loot row's Sell Over, Restock To or Restock At; null clears it (automation-item-economy). */
    setLootTrade: (name: string, mark: keyof LootTrade, n: number | null) => {
      const { [name]: old, ...rest } = mine.lootTrade ?? {};
      const { [mark]: _gone, ...keep } = old ?? {};
      const row: LootTrade = n === null ? keep : { ...keep, [mark]: n };
      writeMine({ lootTrade: Object.keys(row).length ? { ...rest, [name]: row } : rest });
    },
    recent: stored.recent,
    open: stored.open,
    /** The Loops list's marked row (nav-loop-list-outline-current): this character's last-started loop, and whether it is running. */
    loopMark: ((m) => (m ? { ...m, id: loopIdNow(m.id, loopIds) } : m))(loopMarkOf(stored, state.characterName, status, lastRunRef.current?.loopId)),
    /** This character's pins, in pin order; none until the character's name is known. */
    pins: pinsNow(pinsFor(stored, state.characterName), loopIds),
    /** Whether rows can be pinned yet: pins are per character, so the name must be known. */
    canPin: pinOwner(state.characterName) !== "",
    /** Pins a destination or loop at the end of this character's pins, or unpins it. */
    togglePin: (pick: RecentPick) => {
      const who = pinOwner(state.characterName);
      if (!who) return;
      const mine = pinsNow(stored.pins[who] ?? [], loopIds);
      const has = mine.some((p) => p.kind === pick.kind && p.id === pick.id);
      const next = has ? mine.filter((p) => !(p.kind === pick.kind && p.id === pick.id)) : [...mine, { kind: pick.kind, id: pick.id }].slice(-PINS_MAX);
      const { [who]: _old, ...others } = stored.pins;
      update({ ...stored, pins: next.length ? { ...others, [who]: next } : others });
    },
    loops,
    /** The saved places (Save This Place) as destinations, newest first, and as stored. */
    places: stored.places,
    placeEntries,
    /** Why a room can't be saved now, or null. */
    cantSavePlace: (room: string): string | null => placeRefusal(stored.places, room),
    /** A room's name on the map, or its key when the map has none. */
    roomName: (room: string): string => graph?.rooms.get(room)?.name ?? room,
    /** Saves a room, by its own name unless given one; returns the place, or why not. */
    savePlace: (room: string, name?: string): SavedPlace | string => {
      const next = placesWith(stored.places, room, name?.trim() || graph?.rooms.get(room)?.name || room, Date.now());
      if (typeof next === "string") return next;
      update({ ...stored, places: next });
      return next[0];
    },
    /** Renames a saved place; a blank name is ignored. */
    renamePlace: (id: string, name: string) => {
      if (!name.trim()) return;
      update({ ...stored, places: stored.places.map((p) => (p.id === id ? { ...p, name: name.trim() } : p)) });
    },
    /** Deletes a saved place, with its pins and its Recent pick. */
    deletePlace: (id: string) => update({ ...stored, places: stored.places.filter((p) => p.id !== id), ...withoutPick(stored, { kind: "destination", id }) }),
    generate,
    /** Saves a generated loop as an ordinary loop, newest first; returns the saved entry. */
    saveLoop: (g: Generated, name?: string): LoopEntry | string => {
      const entry = generatedEntry(g, `gen:${Date.now().toString(36)}`, name);
      const next = loopsWith(stored.loops, entry);
      if (typeof next === "string") return next;
      update({ ...stored, loops: next });
      return entry;
    },
    /**
     * Adds a recorded loop path to Loops (`SYS-platform-beta/nav-path-banking`), so the Travel runner walks it with the bank
     * trip, toll top-up and training; adding it again replaces the earlier copy. Returns the entry, or why not.
     */
    addPathLoop: (path: SavedPath): LoopEntry | string => {
      if (!graph || graph.rooms.size === 0) return "The map isn't loaded.";
      const entry = recordedLoopEntry(path, graph, catalog?.spawnTable);
      if (typeof entry === "string") return entry;
      const next = loopsWith(stored.loops, entry);
      if (typeof next === "string") return next;
      update({ ...stored, loops: next });
      return entry;
    },
    /** Renames a saved generated loop; a blank name is ignored. */
    renameLoop: (id: string, name: string) => {
      if (!name.trim()) return;
      update({ ...stored, loops: stored.loops.map((l) => (l.id === id ? { ...l, name: name.trim() } : l)) });
    },
    /** Deletes a saved generated loop, with its pins and its Recent pick. */
    deleteLoop: (id: string) => {
      update({ ...stored, loops: stored.loops.filter((l) => l.id !== id), ...withoutPick(stored, { kind: "loop", id }) });
    },
    /** Whether Skip the Boss is ticked for a loop (default on). */
    /** What Skip the Boss does about a loop's bosses, ticked; null for a loop with none. */
    bossSkip: (entry: LoopEntry) => bossLapOf(entry)?.skip ?? null,
    skipBoss: (loopId: string) => skipsBoss(stored.skipBoss, loopId),
    /** Ticks or unticks Skip the Boss for a loop; a run of that loop takes it at once. */
    setSkipBoss: (loopId: string, on: boolean) => {
      const { [loopId]: _was, ...rest } = stored.skipBoss ?? {};
      const next = on ? rest : { ...rest, [loopId]: false };
      update({ ...stored, skipBoss: Object.keys(next).length ? next : undefined });
    },
    /**
     * Choose Bosses (loop-choose-bosses): a loop with two or more bosses lists each, with whether the player chose to fight it and
     * whether their own monster rule already decides it. Null for a loop with fewer.
     */
    bossChoices: (entry: LoopEntry): { name: string; fight: boolean; ruled: boolean }[] | null => {
      const names = bossNames(entry);
      if (names.length < 2) return null;
      const fights = fightsOf(stored.bossFights, entry.id);
      return names.map((name) => ({ name, fight: fights.includes(name.toLowerCase()), ruled: name.toLowerCase() in mine.monsters }));
    },
    /** Ticks or unticks one boss to fight on a loop; a run of that loop takes it at once. */
    setBossFight: (loopId: string, name: string, on: boolean) => {
      const { [loopId]: was = [], ...rest } = stored.bossFights ?? {};
      const names = [...was.filter((n) => n.toLowerCase() !== name.toLowerCase()), ...(on ? [name] : [])];
      const next = names.length ? { ...rest, [loopId]: names } : rest;
      update({ ...stored, bossFights: Object.keys(next).length ? next : undefined });
    },
    /** Ticks or unticks Go Around Deadly Rooms for this character (way-round-every-trip); an open plan changes at once. */
    setAroundDeadly: (on: boolean) => writeMine({ settings: { ...mine.settings, aroundDeadly: on } }),
    /** Expands or collapses one overlay group, remembered for the account. */
    toggleOpen: (key: string) =>
      update({ ...stored, open: stored.open.includes(key) ? stored.open.filter((k) => k !== key) : [...stored.open, key].slice(-OPEN_MAX) }),
  };
}

export type Travel = ReturnType<typeof useTravel>;
