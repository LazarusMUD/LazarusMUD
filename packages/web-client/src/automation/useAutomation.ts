import { lampLitOf } from "@lazarus/automation/automation/carriedLight";
import { shareSave, useSharedSave } from "../storage/storeSync.js";
import type { NoEffectMemory } from "@lazarus/automation/automation/noEffect";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomTracker } from "../stream/room-tracker.js";
import { coinCommands } from "../actions/filter.js";
import { planLoot } from "@lazarus/automation/nav/loot";
import { pathTradeWait } from "@lazarus/automation/nav/errands";
import type { LootList } from "@lazarus/automation/nav/travel";
import { carriedCounts } from "../nav/travelPlan.js";
import { coinEntry, type Denomination } from "@lazarus/automation/model/currency";
import { hereList, bareName } from "@lazarus/automation/model/occupants";
import { strangers } from "@lazarus/automation/model/party";
import { PathRecorder, loadPaths, offPathRefusal, pathsKey, savePaths, type SavedPath } from "@lazarus/automation/automation/paths";
import { automationBlock, VANILLA_SERVER_OPTIONS } from "@lazarus/automation/model/serverOptions";
import { lineEffect, mayMove } from "@lazarus/automation/automation/passthrough";
import { isMartialClass, useProfile } from "./profile.js";
import { latestMove, type MoveInFlight } from "@lazarus/automation/nav/moveInFlight";
import { LoopRunner, DEFAULT_SETTINGS, resumeStep, type RunnerSettings, type RunnerStatus, type RunnerView } from "@lazarus/automation/automation/runner";
import { gameNow, pollMs } from "@lazarus/automation/model/gameClock";
import { noTell, type PartyTeller } from "@lazarus/automation/model/partySignal";
import { withCasterDefaults } from "@lazarus/automation/automation/casterDefaults";
import { useCasterDefaults } from "./useCasterDefaults.js";
import { useForgotten } from "../storage/worldReset.js";
import type { PartyDrops } from "@lazarus/automation/automation/droppedMembers";

/** The character's runner settings; with no character, the account-wide copy older clients kept. */
export const automationKey = (account: string, character = "") =>
  character.trim() ? `lazarusmud.automation.${account}.${character.trim().toLowerCase()}` : `lazarusmud.automation.${account}`;

/** The character's runner settings; the first time, the account-wide ones (owner s314: laps carry no class). */
function loadSettings(account: string | null, character: string): RunnerSettings {
  if (!account || !character.trim()) return DEFAULT_SETTINGS;
  try {
    const raw = JSON.parse(localStorage.getItem(automationKey(account, character)) ?? localStorage.getItem(automationKey(account)) ?? "{}");
    const out = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(out) as (keyof RunnerSettings)[]) {
      if (Number.isFinite(raw[k]) && raw[k] >= 0) out[k] = raw[k];
    }
    return out;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** What the runner reads from the game state (`runner.ts` RunnerView). */
export function runnerView(state: GameState, pickupLimit: number | null = null, leaveCoins: readonly Denomination[] = [], lamp: string | null = null, loot: LootList | null = null): RunnerView {
  // loop-coin-pickup-leave-coins: the coin types the player leaves are never picked up, with or without a limit.
  const leave = new Set(leaveCoins);
  const ground = leave.size ? state.itemsOnGround.filter((g) => !leave.has(coinEntry(g)?.key as Denomination)) : state.itemsOnGround;
  const coins = pickupLimit === null ? null : planLoot(ground, new Set(), new Map(), state.weight ?? null, state.purse ?? null, pickupLimit);
  const here = hereList(state);
  const hostile = here.hostile?.length ? here.monsters[here.hostile[0]] ?? null : null;
  return {
    room: state.currentRoomId,
    // automation-carried-light-recorded-path: the light Travel finds from the catalogue (`lampOf`), and whether one is lit.
    lamp, lampLit: lampLitOf(state.litLight, state.inventory),
    // loot-restock-at-no-trip: the shop trip the loot rows ask for, which a recorded path never makes; unknown before the first `i`.
    tradeWait: loot && state.inventorySeen > 0 ? pathTradeWait(loot, carriedCounts(state)) : null,
    heardCount: state.heardCount,
    heardTail: state.heardTail,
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
    strangers: strangers(here.players.map(bareName), state.party),
    roomPlayers: here.players.map(bareName),
    playerAttacks: state.playerAttacks,
    playerAttacker: state.lastPlayerAttacker,
    party: state.party,
    partyWaits: state.partyWaits,
    partyResumes: state.partyResumes,
    playerDrops: state.playerDrops, invitesReceived: state.invitesReceived,
    weapon: state.weapon,
    weaponKnown: state.weaponKnown,
    wornOff: state.wornOff,
    upLines: state.upLines,
    upSpells: state.upSpells,
    castFails: state.castFails,
    castLocks: state.castLocks,
    tooDark: state.tooDark,
    roomDark: state.roomDark,
    castsTyped: state.castsTyped,
    lightCalls: state.lightCalls,
    bankCalls: state.bankCalls, trainCalls: state.trainCalls,
    partyBuffs: state.partyBuffs,
    partyAils: state.partyAils, cureAsks: state.cureAsks,
    self: state.characterName, coinsPickedUp: state.coinsPickedUp, shareCalls: state.shareCalls,
    castRefused: state.castRefused, level: state.level,
    weaponNoEffect: state.weaponNoEffect,
    spellNoEffect: state.spellNoEffect,
    // automation-item-use: what `use` said back, and the carried items (an emptied item is skipped until the next logon).
    inventory: state.inventory, inventorySeen: state.inventorySeen, itemEmpty: state.itemEmpty, itemMissing: state.itemMissing, useRefused: state.useRefused,
    // automation-cures-beyond-poison-review (b): held/blind signs and what each Cure Item cures (owner picks s686).
    itemCures: state.itemCures, heldMoves: state.heldMoves, freedLines: state.freedLines, deaths: state.sessionDeaths, blindLooks: state.blindLooks,
    castLands: state.castLands, noEffect: state.roomNoEffect, foeCondition: state.enemyCondition, foeTier: state.enemyTier, foeConditionOf: state.enemyConditionOf, conditionLines: state.conditionLines,
    tooSick: state.tooSick,
    ill: state.illLines,
    shieldBlocks: state.shieldBlocks,
    blockingShield: state.blockingShield,
    hostile,
    monsters: here.monsters,
    hostiles: (here.hostile ?? []).map((i) => here.monsters[i]).filter(Boolean),
    // s630 carry-cap audit (owner s629): the recorded path's coin pickups stay under the pickup cap too.
    coins: coins ? coins.commands : coinCommands(ground),
    coinsOver: coins && pickupLimit !== null ? { over: coins.overLimit, weight: state.weight ?? null, limit: pickupLimit } : null,
    getNoMatch: state.getNoMatch,
    linesDone: state.linesDone,
    relinks: state.relinks,
  };
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Paths and the loop runner for one account (`SYS-platform-beta/client-automation`). `userCommand`
 * goes on every command the player sends themselves: it feeds a recording, and a line that steers
 * (`passthrough.ts` `take`) takes back control from a running loop; one that only changes what it re-reads holds it. The runner sends through `send` directly.
 */
export function useAutomation(account: string | null, state: GameState, roomTracker: RefObject<RoomTracker | null>, send: (command: string) => number,
  /** Puts a party-channel signal out at once (ADR-0032): the runner's second sender, beside `send`. */
  tell: PartyTeller = noTell,
  /** The session's drop memory (`StreamCore.partyDrops`, party-drops-session-memory); absent, each run keeps its own. */
  drops?: PartyDrops,
  /** Reads the character's pickup limit (its travel settings, %; a getter, as the travel hook is made after this one): coin pickups stay under it; null = whole piles. */
  pickupLimit: () => number | null = () => null,
  /** What failed on which monster (`StreamCore.noEffect`, automation-no-effect-handling): one per connection; absent, each run keeps its own. */
  noEffect?: NoEffectMemory,
  /** Whether the link is quiet (useGameConnection `linkQuiet`, client-travel-stops-on-silent-drop): the runner holds while it is. */
  linkQuiet: () => boolean = () => false,
  /** Reads the travel settings' coin types left on the floor (loop-coin-pickup-leave-coins; a getter, as `pickupLimit`). */
  leaveCoins: () => readonly Denomination[] = () => [],
  /** Told when a Path starts or resumes (loop-stats-path-runs: the This Loop window, `nav/useTravel.ts` pathRun; a getter, as `pickupLimit`). */
  onRun: () => ((how: "run" | "resume") => MoveInFlight | null) | undefined = () => undefined,
  /** The brightest carried light (Travel's `traveller.lamp`, from the catalogue; a getter, as `pickupLimit`): lit in a dark room. */
  lamp: () => string | null = () => null,
  /** The loot rows with their shop marks (a getter, as `pickupLimit`): the run line says when they ask for a shop trip. */
  loot: () => LootList | null = () => null) {
  const linkQuietRef = useRef(linkQuiet);
  linkQuietRef.current = linkQuiet;
  const limitRef = { get current() { return pickupLimit(); } };
  // Per character (owner s314): its own paths, laps and profile.
  const character = state.characterName.trim().toLowerCase();
  const [paths, setPathsState] = useState<SavedPath[]>(() => loadPaths(account, () => localStorage, character));
  const [stored, setSettingsState] = useState<RunnerSettings>(() => loadSettings(account, character));
  const [storedProfile, setProfile] = useProfile(account, character);
  /** The profile in use: a caster's defaults where the player set nothing (nav-caster-safe-defaults). */
  const casterOwn = useCasterDefaults(state);
  const profile = useMemo(() => withCasterDefaults(storedProfile, casterOwn), [storedProfile, casterOwn]);
  /** The laps from here; the thresholds from the shared combat profile. */
  const settings = useMemo<RunnerSettings>(
    () => ({ ...stored, restBelow: profile.restBelow, restUntil: profile.restUntil, runBelow: profile.runBelow }),
    [stored, profile],
  );
  /** What a run starts with: the laps and the whole profile (heal and attack spells, mana recovery). */
  const runWith = useMemo(() => ({ ...profile, ...settings }), [profile, settings]);
  const [status, setStatus] = useState<RunnerStatus | null>(null);
  const [recording, setRecording] = useState<{ steps: number } | null>(null);
  const runnerRef = useRef<LoopRunner | null>(null);
  // A settings edit while a path runs applies at once (SYS-platform-beta/run-settings-live).
  useEffect(() => {
    if (runnerRef.current?.status.running) runnerRef.current.reconfigure(runWith);
  }, [runWith]);
  const recorderRef = useRef<PathRecorder | null>(null);
  /** The last path run and its settings, for Resume. */
  const lastRunRef = useRef<{ path: SavedPath; settings: typeof runWith } | null>(null);

  const readStores = () => {
    setPathsState(loadPaths(account, () => localStorage, character));
    setSettingsState(loadSettings(account, character));
  };
  useEffect(readStores, [account, character]); // eslint-disable-line react-hooks/exhaustive-deps
  useForgotten(readStores);

  // Other mounted characters' views share these stores (companions.md §8 step 5).
  const own = !!account && !!character;
  const pathsOrigin = useSharedSave<SavedPath[]>(own ? pathsKey(account, character) : null, setPathsState);
  const lapsOrigin = useSharedSave<RunnerSettings>(own ? automationKey(account, character) : null, setSettingsState);
  const setPaths = useCallback((next: SavedPath[]) => {
    setPathsState(next);
    if (!account || !character) return;
    savePaths(account, next, () => localStorage, character);
    shareSave(pathsKey(account, character), next, pathsOrigin);
  }, [account, character, pathsOrigin]);

  /** Saves the laps here and the rest marks to the profile (a copy stays here, for an older client). The leave mark is Travel's to save: here it may be a caster's default, not the player's. */
  const setSettings = useCallback((next: RunnerSettings) => {
    setSettingsState(next);
    setProfile({ restBelow: next.restBelow, restUntil: next.restUntil });
    if (!account || !character) return;
    shareSave(automationKey(account, character), next, lapsOrigin);
    try {
      localStorage.setItem(automationKey(account, character), JSON.stringify(next));
    } catch {
      // Storage blocked or full: the settings last for this page.
    }
  }, [account, character, setProfile, lapsOrigin]);

  // Every state change: the recording sees room arrivals, the runner decides its next command.
  useEffect(() => {
    const rec = recorderRef.current;
    if (rec && state.currentRoomId) {
      rec.onRoom(state.currentRoomId);
      setRecording({ steps: rec.steps.length });
    }
    runnerRef.current?.update(runnerView(state, limitRef.current, leaveCoins(), lamp(), loot()));
  }, [state]);

  // Timeouts need a clock even when the game is quiet.
  useEffect(() => {
    if (!status?.running) return;
    const id = setInterval(() => runnerRef.current?.tick(), pollMs(500));
    return () => clearInterval(id);
  }, [status?.running]);

  const stop = useCallback((why = "Stopped.") => runnerRef.current?.stop(why), []);
  /** Step Back takes over (SYS-platform-beta/step-back-in-fight): ends a running path, and gives the move it still has on its way, or null. */
  const stopForStepBack = useCallback((): MoveInFlight | null => {
    const flying = runnerRef.current?.moveInFlight() ?? null;
    runnerRef.current?.stop("Stopped.");
    return flying;
  }, []);

  // The operator can switch automation off mid-session (`serverOptions`): end a run and drop a recording.
  const blocked = automationBlock(state.serverOptions ?? VANILLA_SERVER_OPTIONS);
  useEffect(() => {
    if (!blocked) return;
    runnerRef.current?.stop(blocked);
    recorderRef.current = null;
    setRecording(null);
  }, [blocked]);

  const userCommand = useCallback((command: string, line: number) => {
    recorderRef.current?.onCommand(command);
    const runner = runnerRef.current;
    if (!runner?.status.running) return;
    const effect = lineEffect(command);
    if (effect === "take") runner.stop(`Stopped: you typed "${command}".`);
    else if (effect === "pause") runner.holdFor(line, mayMove(command));
  }, []);

  /** Starts a path from the step taken in the player's room; returns why it can't, or null. */
  const run = useCallback((path: SavedPath): string | null => {
    if (blocked) return blocked;
    const room = state.currentRoomId;
    if (!room) return "Look around first";
    const startAt = path.steps.findIndex((s) => s.from === room);
    if (startAt < 0) return offPathRefusal(path);
    runnerRef.current?.stop("Stopped.");
    recorderRef.current = null;
    setRecording(null);
    lastRunRef.current = { path, settings: runWith };
    // No step is typed before the last run's own move has landed (path-start-trip-move-in-flight).
    const after = latestMove(onRun()?.("run") ?? null, runnerRef.current?.moveInFlight() ?? null);
    runnerRef.current = new LoopRunner(path, runWith, roomTracker.current?.roomGraph ?? null, send, setStatus, gameNow, startAt, 1, tell, noEffect);
    runnerRef.current.after = after;
    if (drops) runnerRef.current.shareDrops(drops);
    runnerRef.current.link.watch(() => linkQuietRef.current());
    runnerRef.current.update(runnerView(state, limitRef.current, leaveCoins(), lamp(), loot()));
    return null;
  }, [roomTracker, state, runWith, send, blocked, tell]);

  /**
   * Picks a stopped path up again from the player's room with its lap count (nav-resume), on the settings as they are now
   * (`SYS-platform-beta/client-resume-settings`); why not, or null.
   */
  const resume = useCallback((): string | null => {
    if (blocked) return blocked;
    const last = lastRunRef.current;
    const was = runnerRef.current?.status;
    if (!last || !was || was.running) return "There's no stopped path to resume.";
    const room = state.currentRoomId;
    if (!room) return "Look around first";
    const startAt = resumeStep(last.path, room, was.step % Math.max(1, was.steps));
    if (startAt < 0) return offPathRefusal(last.path);
    lastRunRef.current = { path: last.path, settings: runWith };
    // No step is typed before the last run's own move has landed (path-start-trip-move-in-flight).
    const after = latestMove(onRun()?.("resume") ?? null, runnerRef.current?.moveInFlight() ?? null);
    runnerRef.current = new LoopRunner(last.path, runWith, roomTracker.current?.roomGraph ?? null, send, setStatus, gameNow, startAt, was.lap, tell, noEffect);
    runnerRef.current.after = after;
    if (drops) runnerRef.current.shareDrops(drops);
    runnerRef.current.link.watch(() => linkQuietRef.current());
    runnerRef.current.update(runnerView(state, limitRef.current, leaveCoins(), lamp(), loot()));
    return null;
  }, [roomTracker, state, runWith, send, blocked, tell]);

  const startRecording = useCallback((): string | null => {
    if (blocked) return blocked;
    if (!state.currentRoomId) return "Look around first";
    runnerRef.current?.stop("Stopped.");
    recorderRef.current = new PathRecorder(state.currentRoomId, roomTracker.current?.roomGraph);
    setRecording({ steps: 0 });
    setSaved(null);
    return null;
  }, [state.currentRoomId, roomTracker, blocked]);

  // The path Save Path just made (client-my-paths-section): its card shows until answered, and Travel marks its row until Travel closes.
  const [saved, setSaved] = useState<{ id: string; card: boolean } | null>(null);
  const savedPath = saved ? paths.find((p) => p.id === saved.id) ?? null : null;

  const finishRecording = useCallback((save: boolean) => {
    const rec = recorderRef.current;
    recorderRef.current = null;
    setRecording(null);
    if (!save || !rec || rec.steps.length === 0) return;
    const start = roomTracker.current?.roomGraph.rooms.get(rec.start)?.name ?? "Path";
    const path = rec.finish(`${start} ${rec.current === rec.start ? "loop" : "path"}`, newId());
    setPaths([...paths, path]);
    setSaved({ id: path.id, card: true });
  }, [paths, setPaths, roomTracker]);

  return {
    blocked, paths, setPaths, settings, setSettings, profile, status, dismissStatus: () => setStatus(null),
    savedPath, savedCard: savedPath !== null && saved!.card,
    closeSavedCard: () => setSaved((s) => s && { ...s, card: false }), forgetSaved: () => setSaved(null),
    recording, startRecording, finishRecording, run, resume, stop, stopForStepBack, userCommand,
  };
}

export type Automation = ReturnType<typeof useAutomation>;
