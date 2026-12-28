import { MOVED_STOP } from "../stream/streamCore.js";
import { useServerSettings } from "../storage/serverSettings.js";
import { useAwayAlerts } from "../interface/awayAlerts.js";
import type { MoveInFlight } from "@lazarus/automation/nav/moveInFlight";
import { clientLine } from "@lazarus/automation/automation/worldCommand";
import { ScreenSocketContext, useScreen } from "../interface/screen.js";
import { noteSentLine, RecoveryContext, useRecoveryDriver } from "../death/recovery.js";
import { useAutoAccept } from "../automation/autoAccept.js";
import { hereList } from "@lazarus/automation/model/occupants";
import { DeathSheet } from "../components/DeathSheet.js";
import { useState, useMemo, useCallback, useRef, useEffect, type ReactNode, type CSSProperties } from "react";
import { useHeldFor } from "../hooks/useHeldFor.js";
import { RECONNECTING_SHOW_AFTER_MS } from "../hooks/liveness.js";
import { BugReportModal } from "../components/BugReportModal.js";
import { ContactSysop } from "../components/ContactSysop.js";
import { flushOutbox, loadOutbox, sentNoticeText } from "../hooks/bugOutbox.js";
import { notices } from "../announcements/announcements.js";
import { useAuth } from "../auth/AuthContext.js";
import { useGameConnection, type CharacterList, type LobbyReason } from "../hooks/useGameConnection.js";
import { Terminal } from "../Terminal.js";
import { CommandInput } from "../components/CommandInput.js";
import { VerbRingProvider } from "../interface/VerbRing.js";
import { ViewShownContext } from "../components/escapeLayer.js";
import { givenName } from "@lazarus/automation/model/party";
import { useHelpWatch } from "../interface/helpTarget.js";
import { hereTargets } from "../interface/printedNames.js";
import { completionNames } from "../components/tabComplete.js";
import { downloadText, saveFileName } from "../interface/saveText.js";
import { isDebugEnabled } from "../debug/debugMode.js";
import { GameScreen } from "../layout/GameScreen.js";
import { useSavedLayout } from "../layout/useSavedLayout.js";
import { useViewport } from "../layout/useViewport.js";
import { SkinContext, useSkin } from "../skins/index.js";
import { useBindings, useKeybinds } from "../keybinds/useKeybinds.js";
import { attackTarget } from "../actions/filter.js";
import { ControlsDialog } from "../components/ControlsDialog.js";
import { ActionsEditor } from "../components/ActionsEditor.js";
import { AutomationSettings } from "../components/AutomationSettings.js";
import { DoorsStrip, doorsStripShows, StatusWithDoors } from "../interface/DoorsStrip.js";
import { useBarKeys, useFirstBars } from "../interface/ActionBars.js";
import { roomMarkOf } from "../modules/controls.js";
import { useActionMode, useInterface } from "../interface/mode.js";
import { VellumBook } from "../interface/vellum/VellumBook.js";
import { VellumMargin } from "../interface/vellum/VellumMargin.js";
import { useVellumState } from "../interface/vellum/VellumProvider.js";
import { useBookSurfaceSkin } from "../interface/vellum/surfaceSkin.js";
import { VellumPhone } from "../interface/vellum/VellumPhone.js";
import { vellumTerminalSkin } from "../skins/vellum/vellumSkin.js";
import { usePartyReports } from "./characterView/usePartyReports.js";
import { useExitFollow } from "./characterView/useExitFollow.js";
import { useEngineQueries } from "./characterView/useEngineQueries.js";
import { useTripReach } from "./characterView/useTripReach.js";
import { useComeTo } from "./characterView/useComeTo.js";
import { useSysopRequests } from "./characterView/useSysopRequests.js";
import { useEditorForms } from "./characterView/useEditorForms.js";
import { Connecting, ConnectionCard, GameUnreachable } from "./characterView/ConnectionScreens.js";
import { topBarParts } from "./characterView/topBar.js";
import { SettingsWindow } from "../interface/SettingsWindow.js";
import { useGameOptions } from "../interface/useGameOptions.js";
import { barsSectionFor, openAt, routeOpeners, settingsPlaces, type SettingsOpener } from "../interface/settingsPlaces.js";
import { ActionsEditorContext, NextCharacterContext, StepBackContext, useActionLayout } from "../actions/useActionLayout.js";
import { TravelOverlay } from "../components/TravelOverlay.js";
import { useWarmLoops } from "../nav/warmLoops.js";
import { AutopilotSheet } from "../components/travel/AutopilotSheet.js";
import { RunLeaveAsk } from "../components/LeaveDialog.js";
import { StepBackAsk } from "../components/StepBackAsk.js";
import { LostAskCard } from "../components/LostAskCard.js";
import { SavedPathCard } from "../components/SavedPathCard.js";
import { ownTabOf, pathEnd, pathRowId, renameOwn } from "../nav/mySaves.js";
import { StillThereCard, useInactiveAlert } from "../components/StillThereCard.js";
import { VANILLA_SERVER_OPTIONS } from "@lazarus/automation/model/serverOptions";
import { EventBadge, hasEvent } from "../components/ServerBadge.js";
import { NoticesButton } from "../components/NoticesButton.js";
import { RunStatusLine, runLineQuiet, useCloseStaleDone } from "../layout/RunStatusLine.js";
import { useTravel, lootList, lethalWho } from "../nav/useTravel.js";
import type { LootList } from "@lazarus/automation/nav/travel";
import { TravelContext } from "../nav/travelContext.js";
import { TripContext } from "../interface/tripContext.js";
import { useAutomation } from "../automation/useAutomation.js";
import { useAutoCombat } from "../automation/useAutoCombat.js";
import { bugReportAutomation } from "../components/bugReportAutomation.js";
import { useProfile } from "../automation/profile.js";
import { useStreamTap } from "../stream/useStreamTap.js";
import { CharacterForm } from "../components/CharacterForm.js";
import { StatEditor } from "../components/StatEditor.js";
import { CharacterCreationWizard } from "../components/CharacterCreationWizard.js";
import { requestVersionCheck } from "../update/version.js";
import { PHONE_COMMAND_HINT, BOOK_COMMAND_HINT } from "../layout/swipe.js";
import { lostLinesText } from "../hooks/linkWatch.js";
import { echoLinkNote, echoRunnerMove, echoRunnerNote } from "../stream/runnerEcho.js";
import { sendLine, sendRead, sendSignal } from "../stream/lines.js";
import { READ_PACK } from "@lazarus/automation/automation/readPack";
import { gameNow } from "@lazarus/automation/model/gameClock";
import type { PartySignal } from "@lazarus/automation/model/partySignal";
import { AvatarCosmeticsContext, pickFields, type AvatarPicks } from "../avatar/Avatar.js";
import { LookCard } from "../avatar/LookCard.js";
import { ServerAvatarsContext } from "../avatar/shown.js";
import { GameHelpSheet, ManualSheet, useGameHelp } from "../components/GameHelp.js";
import { useManual } from "../components/Manual.js";
import { TourOverlay, WelcomeCard } from "../onboarding/Onboarding.js";
import { showWelcome, useOnboardingSeen } from "../onboarding/useOnboarding.js";
import type { RealmViewReply } from "../hooks/useGameConnection.js";
import { useChat, useChatGeo, useChatShown } from "../chat/useChat.js";
import { useIgnore } from "../chat/useIgnore.js";
import { ChatChip, ChatDock, ChatDrawer, ChatCommandLine, ChatWindow } from "../chat/ChatPane.js";
import { comeToLabel, orderLabel, partyFields, stuckNote, whoColor, type CharacterHandle, type CharacterStatus, type ViewEntry } from "../companions/companions.js";
import type { Denomination } from "@lazarus/automation/model/currency";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";

export interface CharacterViewProps {
  entry: ViewEntry;
  /** On screen: the keyboard, focus, dialogs and key bindings act here only (companions.md §8 step 1). */
  active: boolean;
  /** More than one character is mounted: the identity colour frames the terminal (§4). */
  several: boolean;
  /** The shell's Characters button, shown in this view's top bar. */
  charactersButton: ReactNode;
  /** The character name chips: beside Characters in the phone's menu. */
  characterChips?: ReactNode;
  /** The same as tabs on the desktop Character panel (P28). */
  characterTabs?: ReactNode;
  /** The character left the game (quit, death, a refused entry, the wizard abandoned): the shell unmounts the view. */
  onExit: (key: number, reason: LobbyReason, notice?: string, offlineSlot?: number | null) => void;
  onStatus: (key: number, status: CharacterStatus) => void;
  onHandle: (key: number, handle: CharacterHandle | null) => void;
  /** The account's list, as this socket's in-game `characters` request returned it. */
  onCharacters: (list: CharacterList) => void;
  /** Sign out of the account (every character). */
  onSignOut: () => void;
  /** One help topic (the picker's `menu` request), for the in-game Help sheet. */
  fetchHelp: (topic: string) => Promise<RealmViewReply>;
  /** The game's help topics for the Help search (client-help-unified). */
  fetchHelpIndex?: () => Promise<RealmViewReply>;
  /** Come to Me (§3.3): walk to the primary's room, re-planned each time it moves; null = no such order. */
  comeTo: { roomId: string | null; name: string } | null;
  /** Lower-cased given names of the account's other characters in this window: no strangers to its runners. */
  companions: readonly string[];
  /** Leave the Realm with other characters in the window: the shell asks this one / all / Cancel. Null = quit at once. */
  onLeaveRealm: (() => void) | null;
  /** client-quick-char-switch: put the next character in this window on screen (the action bar's Next character); null with one. */
  onNextCharacter?: (() => void) | null;
  /** Brings this character's view on screen (a click on its away pop-up); null with one open. */
  onShow?: ((key: number) => void) | null;
  /**
   * SYS-platform-beta/resume-after-grace-notice: the automatic resume found the character logged out (the grace ran out) and
   * entered it again; the shell shows one line. `name`: the character's given name, when known.
   */
  onGraceEnded?: (key: number, name: string) => void;
  /**
   * The shell's companion alerts, on the active view only. In game they sit in the screen's overlay, under every dialog
   * opened there (SYS-platform-beta/client-alert-over-automation-dialog); before the game screen, after the view's page.
   */
  alerts?: ReactNode;
}

/**
 * One online character (companions.md §8 step 1): its own socket (`useGameConnection` entering `entry.slot`), stream tap,
 * runners and terminal. Every online character's view stays mounted; an inactive one is hidden but keeps its scrollback,
 * its socket and its runners.
 */
export function CharacterView({ entry, active, several, onShow, charactersButton, characterChips, characterTabs, onExit, onStatus, onHandle, onCharacters, onSignOut, fetchHelp, fetchHelpIndex, comeTo, companions, onLeaveRealm, onNextCharacter = null, onGraceEnded, alerts = null }: CharacterViewProps) {
  const { username, authMode, logout, getCredentials, clearCredentials } = useAuth();
  const [initial] = useState(() => ({ enter: true as const, ...(entry.slot !== undefined ? { slot: entry.slot } : {}), ...(entry.offlineAck ? { offlineAck: true } : {}), ...(entry.returning ? { returning: true } : {}) }));
  const { state, characters, requestCharacters, backToLobby, reconnect, graceNoticeDue, flushMessageBuffer, clearMessageBuffer, tapDetached, linkQuiet, linkHeld, inOrReturning } =
    useGameConnection(username, authMode, { getCredentials, clearCredentials }, initial);
  const [reporting, setReporting] = useState(false);
  // Owner s477: the autopilot sheet and the Leave the Realm ask with a run going.
  const [autopilotOpen, setAutopilotOpen] = useState(false);
  const [runLeaveAsk, setRunLeaveAsk] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [showDebug] = useState(isDebugEnabled);

  const wsRef = useRef<WebSocket | null>(null);
  if (state.status === "connected") {
    wsRef.current = state.ws;
  }

  const activeWs = state.status === "connected" ? state.ws : null;
  // The avatar's cosmetic picks (SYS-platform-beta/avatar-cosmetics-format): the whole record; the last pick while a colour
  // input drags is sent.
  const picksTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setAvatarPicks = useCallback((picks: AvatarPicks) => {
    if (picksTimer.current) clearTimeout(picksTimer.current);
    picksTimer.current = setTimeout(() => wsRef.current?.send(JSON.stringify({ type: "avatarCosmetics", ...pickFields(picks) })), 150);
  }, []);
  // On entering, a silent pack read and `l` fill the inventory and map panels (owner 2026-10-21; the pack silent, owner 2026-12-23).
  // The `l` shows in the terminal like a typed one. `who` and `exp` need none: the server pushes them (`online`, `exp`).
  const primeRef = useRef<() => void>(() => {});
  const respawnLookRef = useRef<() => void>(() => {});
  const lookAgainRef = useRef<() => void>(() => {});
  const graceEndedRef = useRef<() => void>(() => {});
  const movedRef = useRef<() => void>(() => {});
  const { lines: tapLines, chatFeed, clearLines, gameState, sendCommand: notifyTap, roomTracker, partyDrops, inactiveAlert, noEffect, checkPack, keyDoor, exitFollow, formState, dismissForm, statEditorData, dismissStatEditor, creationData, creationError, nameCheck, transcriptHold, endTranscript } = useStreamTap(activeWs, flushMessageBuffer, () => primeRef.current(), state.status === "connected" && state.resumed === true, tapDetached, () => respawnLookRef.current(), () => graceEndedRef.current(), () => movedRef.current(), () => lookAgainRef.current());
  const skin = useSkin();

  const commandInputRef = useRef<HTMLInputElement>(null);
  // vellum-phone-layout (V's `a-shop`): a leaf's Buy / Look / Telepath puts its line on the command line, unsent.
  const [written, setWritten] = useState<{ line: string; n: number } | null>(null);
  const writeLine = useCallback((line: string) => {
    setWritten((w) => ({ line, n: (w?.n ?? 0) + 1 }));
    // On a computer the player finishes the line at once; on a phone focus would open the keyboard unasked (§7.4.1 item 4).
    if (!phoneRef.current) commandInputRef.current?.focus();
  }, []);
  // On a phone, focusing the command line opens the keyboard: only the player's own tap on it does (§7.4.1 item 4).
  const viewport = useViewport();
  const lazarus = useInterface() === "lazarus";
  // The book (vellum-retire-15) and the Skin every surface opened from it reads (§7.1 rule 6): one rule with TerminalPage's dialogs.
  const { book, phone, phoneBook, upright, surfaceSkin } = useBookSurfaceSkin();
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  const vellum = useVellumState();
  const screens = useScreen();
  // SYS-platform-beta/v15-bar-action-mode-k4: desktop only (the phone has no keys); the line stays closed until Enter.
  const actionMode = useActionMode() && !phone;
  const actionModeRef = useRef(actionMode);
  actionModeRef.current = actionMode;
  const activeRef = useRef(active);
  activeRef.current = active;

  const focusInput = useCallback(() => {
    if (!phone && activeRef.current && !actionModeRef.current) commandInputRef.current?.focus();
  }, [phone]);
  // Message Sysop from the game: its window, the requests list, the replies badge (useSysopRequests).
  const { contacting, setContacting, unreadReplies, myRequests, contactPreset, reportChatLine, closeContact, submitRequest } = useSysopRequests(activeWs, username, focusInput);

  /** Sends a line; returns its number on the socket (`stream/lines.ts`), which the travel runner waits on. */
  const sendCommand = useCallback((command: string): number => {
    const line = sendLine(wsRef.current, command);
    notifyTap(command, line);
    // runner-hangup-gear-recovery: a line that can change the gear leaves the worn-gear snapshot stale until the next `i`.
    noteSentLine(nameRef.current, command);
    return line;
  }, [notifyTap]);
  /**
   * The runners' sender (Travel, loops and paths, Auto-Combat's follow, recovery): `sendCommand`, and a move it sends shows in
   * the terminal, dimmed, so the scrollback says which way it went (runner-move-echo). A typed line never takes this path.
   */
  const runnerSend = useCallback((command: string, opts?: { echo?: boolean }): number => {
    const read = sendRead(wsRef.current, command);
    if (read !== null) return read;
    // example-world-client-verbs: the runners' words as the running world spells them (a vanilla world: unchanged).
    command = clientLine(command);
    echoRunnerMove(wsRef.current, command, opts?.echo);
    return sendCommand(command);
  }, [sendCommand]);
  // party-rejoin-after-drop: the too-heavy member's copper shed is told in the terminal, dimmed, as the runner's own line.
  useEffect(() => {
    partyDrops.onNotice = (text) => echoRunnerNote(wsRef.current, text);
    return () => void (partyDrops.onNotice = null);
  }, [partyDrops]);
  /** Puts a party-channel signal out (ADR-0032): the runners' second sender, beside `sendCommand`. */
  const sendParty = useCallback((to: string | null, signal: PartySignal): void => sendSignal(wsRef.current, to, signal), []);

  const { queryDrops, queryDeaths } = useEngineQueries(wsRef);

  // The loop runner sends through `sendCommand`; everything the player sends goes through `playerSend`,
  // which feeds a recording and takes control back from a running loop (client-automation).
  // automation-settings-server-sync (owner s314): this character's settings follow the player to any device.
  const settingsSynced = useServerSettings(activeWs, username, gameState.characterName);
  const pickupLimitRef = useRef<number | null>(null);
  const leaveCoinsRef = useRef<readonly Denomination[]>([]);
  const lampRef = useRef<string | null>(null);
  const pathLootRef = useRef<LootList | null>(null);
  const pathRunRef = useRef<((how: "run" | "resume") => MoveInFlight | null) | undefined>(undefined);
  const automation = useAutomation(username, gameState, roomTracker, runnerSend, sendParty, partyDrops, () => pickupLimitRef.current, noEffect, linkQuiet,
    () => leaveCoinsRef.current, () => pathRunRef.current, () => lampRef.current, () => pathLootRef.current);
  const travel = useTravel(username, gameState, roomTracker, runnerSend, {
    editor: statEditorData,
    // stats only: blank looks keep the saved ones; the shown last name is sent back so it is kept (train-stats-last-name)
    submit: (stats) => handleStatEditorSubmit({ type: "statEditorSubmit", givenName: "", familyName: statEditorData?.familyName ?? "", gender: 0, stats, hairLength: "", hairColor: "", eyeColor: "" }),
  }, companions, activeWs, sendParty, partyDrops, noEffect, linkQuiet, automation.stopForStepBack, checkPack);
  // console-test-tools: put in another room from outside the game, the character stands still: Travel and a running path both stop.
  movedRef.current = () => {
    travel.moved();
    automation.stop(MOVED_STOP);
  };
  pickupLimitRef.current = travel.settings.pickupLimit;
  leaveCoinsRef.current = travel.settings.leaveCoins;
  lampRef.current = travel.traveller.lamp?.item ?? null;
  pathLootRef.current = useMemo(() => lootList(travel.loot, travel.catalog, travel.lootLimits, travel.lootTrade), [travel.loot, travel.catalog, travel.lootLimits, travel.lootTrade]);
  useCloseStaleDone(travel, automation);
  pathRunRef.current = travel.pathRun; // loop-stats-path-runs: a Path's start opens This Loop as a loop's does
  const recover = useRecoveryDriver(gameState, runnerSend, activeWs);
  const { userCommand } = automation;
  const { userCommand: travelUserCommand } = travel;
  /** The action bar's Step Back: offered once the trail has an earlier room; a refusal shows on the travel chip. */
  const stepBackPress = useMemo(() => (travel.canStepBack ? () => void travel.stepBack() : null), [travel.canStepBack, travel.stepBack]);
  // automation-buffs-toggle: the quick Buffs button edits the same per-character profile the runners read.
  const [, setBuffProfile] = useProfile(username, gameState.characterName);
  const partyLoot = useMemo(() => lootList(travel.loot, travel.catalog, travel.lootLimits), [travel.loot, travel.catalog, travel.lootLimits]);
  // party-key-items: what a room's shop sells, by this character's own map (a member buys only these for its leader).
  const sellsAt = useCallback((room: string | null) => (room ? roomTracker.current?.roomGraph?.rooms.get(room)?.sells ?? [] : []), [roomTracker]);
  // Busy while a Step Back waits for a move to land too: auto-combat opens no fight before it goes (step-back-in-fight).
  const autoCombat = useAutoCombat(username, gameState, runnerSend, travel.monsters,
    !!automation.status?.running || !!travel.status?.running || travel.steppingBack, travel.blocked, travel.settings.pickupLimit,
    travel.settings.trainOnLevel, travel.settings.stealth, sendParty, partyLoot, sellsAt, partyDrops,
    travel.settings.bankAt > 0 ? travel.settings.bankKeep : 0, keyDoor, noEffect, linkQuiet, travel.settings.leaveCoins, travel.traveller.lamp?.item ?? null); // the keep shows (and counts) only with Bank Coins on
  const { userCommand: autoUserCommand } = autoCombat;
  usePartyReports(gameState, automation.profile, sendParty, autoCombat.on, travel.catalog); // party-buff-reports, party ail reports, can't-move waits
  // party-auto-accept-invite-list: an invite from a name on this character's list is joined at once, unless busy or away.
  // Only the tab runs it: the headless autopilot is away by definition (owner s631).
  const acceptNote = useCallback((text: string) => echoRunnerNote(wsRef.current, text), []);
  useExitFollow(exitFollow, gameState, roomTracker, travel.catalog, autoCombat.on && !travel.blocked, runnerSend, sendParty, acceptNote); // party-typed-exits
  useAutoAccept({
    invitesReceived: gameState.invitesReceived, list: automation.profile.partyAcceptFrom, joinNow: automation.profile.partyJoinNow, party: gameState.party,
    // In a fight: engaged, or a hostile monster here (one attacking you before you fight back is a fight too).
    inCombat: gameState.inCombat || (hereList(gameState).hostile ?? []).length > 0,
    hp: gameState.hp, trip: !!travel.status?.running, loop: !!automation.status?.running,
  }, runnerSend, acceptNote, gameNow, (why) => {
    if (travel.status?.running) travel.stop(why);
    if (automation.status?.running) automation.stop(why);
  });
  /** client-dead-link-lines-lost: the player's own lines the game has not yet said it finished (its `done` count). */
  const typedRef = useRef<number[]>([]);
  /** A line the player typed (the command line, a button, the Chat pane's box): it takes control back from a running loop. */
  const typedSend = useCallback((command: string): boolean => {
    if (transcriptHold) return false; // the permadeath sheet is open: nothing the player does reaches the server (client-ui-spec §10)
    if (linkHeld) return false; // client-dead-link-lines-lost: it would not arrive; Reconnecting… is over the game
    const line = sendCommand(command);
    typedRef.current = [...typedRef.current.filter((n) => n > gameStateRef.current.linesDone), line];
    userCommand(command, line);
    travelUserCommand(command, line);
    autoUserCommand(command, line);
    return true;
  }, [userCommand, travelUserCommand, autoUserCommand, sendCommand, transcriptHold, linkHeld]);
  const playerSend = useCallback((command: string) => {
    // Only the player's own sends take the focus back: a loop or route step must not pull it out of the bug report
    // or any other field (tester #9).
    if (typedSend(command)) focusInput();
  }, [typedSend, focusInput]);
  // vellum-gap-phone-move-pad (owner s810): the room's exits line takes taps in both interfaces; a tap sends as typed.
  const exitTaps = useMemo(() => ({ list: gameState.exits, send: playerSend }), [gameState.exits, playerSend]);
  // vellum-terminal-font-flip: one terminal skin per look, not one per render (each new one reset the fitted font; Terminal.tsx).
  const terminalSkin = useMemo(() => (book ? vellumTerminalSkin(surfaceSkin, vellum.pages, upright) : skin), [book, surfaceSkin, vellum.pages, upright, skin]);
  // SYS-platform-beta/client-chat-pane: the Chat pane's copy of the chat lines; its box sends as typed and keeps its focus.
  const inactiveDue = useInactiveAlert(inactiveAlert); // long-wait-hung-up-inactive
  const stillThere = state.status === "connected" && !linkHeld ? inactiveDue : null;
  useAwayAlerts(chatFeed, gameState.hp, gameState.maxHp, stillThere !== null, several && gameState.characterName ? givenName(gameState.characterName) : null, onShow ? () => onShow(entry.key) : null); // mudplay-hidden-tab-alerts (opt-in)
  const chat = useChat(username, gameState.characterName, chatFeed, state.status === "connected", Date.now, !!gameState.gang);
  const ignore = useIgnore(activeWs, state.status === "connected" && !!gameState.characterName); // chat-ignore-player
  const [chatShown, setChatShown] = useChatShown(username);
  const [chatGeo, setChatGeo] = useChatGeo(username);
  const [chatOpen, setChatOpen] = useState(false); // the phone drawer
  const chatSend = useCallback((command: string) => void typedSend(command), [typedSend]);
  // SYS-platform-beta/v15-player-options: the Game Options place's view of the game's `set` switches (it sends as typed, keeping focus).
  const gameOptions = useGameOptions(chatFeed, gameState.characterName);
  const { savedPath } = automation;
  /** The room a one-way walk just saved ends in, for its card's Save Last Room. */
  const savedEnd = savedPath && !savedPath.loop ? pathEnd(savedPath, roomTracker.current?.roomGraph) : null;
  const { tripReach, automateOpen, setAutomateOpen, tripPreview, setTripPreview } = useTripReach(travel,
    { linesDone: gameState.linesDone, connected: state.status === "connected", readPack: () => sendRead(wsRef.current, READ_PACK) ?? 0 }); // v15-bar-travel-slots
  const help = useGameHelp();
  const helpOpen = active && help.at !== null;
  const manual = useManual("game");
  const manualOpen = active && manual.at !== null;
  // client-onboarding (owner s324): the welcome card once, after the account's synced copy says unseen; the tour re-opens from Help and the menu.
  const [tourSeen, markTourSeen] = useOnboardingSeen(username, settingsSynced);
  const [touring, setTouring] = useState(false);
  const welcomeOpen = showWelcome(settingsSynced, tourSeen, active && state.status === "connected" && !touring);
  const startTour = useCallback(() => {
    help.close();
    markTourSeen();
    setTouring(true);
  }, [help, markTourSeen]);
  const endTour = useCallback(() => {
    setTouring(false);
    focusInput();
  }, [focusInput]);

  primeRef.current = () => {
    sendRead(wsRef.current, READ_PACK);
    sendCommand(clientLine("l"));
  };
  /**
   * SYS-platform-beta/client-respawn-auto-look (owner s561): after a respawn the client looks once (StreamCore `respawnLook`),
   * so the top bar and room panels fill; vanilla shows no room there (F-068) and the player would type it. It goes out like
   * the prime above: `sendCommand`, the wire every typed line takes (the engine's delay queue holds it like any other), not
   * `typedSend`, since it is no player's line to take control from a run. The one owner of this look: travel and loops stop
   * on a room-less state ("doesn't know which room you're in") and auto-combat only watches, so none of them looks after a
   * death, and the headless runner (ADR-0027) does not subscribe: its own `awaitRoom` looks when a planned start needs one.
   */
  respawnLookRef.current = () => {
    if (!transcriptHold) sendCommand(clientLine("look"));
  };
  // automation-look-silent: a runner's silent read found a room the terminal has not shown, or one seen again after the dark.
  lookAgainRef.current = () => {
    if (!transcriptHold) runnerSend("look");
  };

  const connected = state.status === "connected";
  // travel-first-open-door-check-wait: never beside a run, a fight or the open Travel window, which asks ahead itself.
  useWarmLoops(travel.warmLoops, active && connected && !automateOpen && !gameState.inCombat && !travel.status?.running && !automation.status?.running);
  // client-dead-link-lines-lost: at a drop, the player's lines the game never answered. The card says so, and so does the terminal
  // once the link is back (a quick resume shows no card). `null` = no drop: a restart has its own word for it.
  const lostFrom = useRef<number | null>(null);
  const lostText = () => (lostFrom.current === null ? null : lostLinesText(typedRef.current.filter((n) => n > lostFrom.current!).length));
  const wasConnected = useRef(false);
  if (wasConnected.current && !connected) lostFrom.current = state.status !== "restarting" && gameState.linesDone > 0 ? gameState.linesDone : null;
  wasConnected.current = connected;
  useEffect(() => {
    if (!connected) return;
    const lost = lostText();
    if (lost) echoLinkNote(activeWs, lost);
    lostFrom.current = null;
    typedRef.current = [];
  }, [connected, activeWs]); // eslint-disable-line react-hooks/exhaustive-deps
  // The box has the cursor again when it opens after a drop or a held link, unless the player is in another field.
  const boxOpen = connected && !linkHeld;
  useEffect(() => {
    if (boxOpen && (document.activeElement === null || document.activeElement === document.body)) focusInput();
  }, [boxOpen, focusInput]);
  // SYS-platform-beta/ws-resume-hide-reconnecting-4s: a resume's "Reconnecting…" stays hidden for its first 4 s.
  const resuming = state.status === "authenticating" || state.status === "idle";
  const reconnectingShown = useHeldFor(resuming, RECONNECTING_SHOW_AFTER_MS);
  // A held link showed it already, so the drop that follows keeps it up.
  const wasHeld = useRef(false);
  if (linkHeld) wasHeld.current = true;
  else if (connected) wasHeld.current = false;

  // After the first connection the game screen stays mounted through drops and
  // reconnects (scrollback kept); before it, the full-page spinner/error applies.
  const [everConnected, setEverConnected] = useState(false);
  useEffect(() => {
    if (connected) setEverConnected(true);
    // A (re)connect is when a server redeploy shows up: look for a new client build too.
    if (connected) requestVersionCheck();
  }, [connected]);

  // An alt enters with combat mode on, in case its room is hostile (§3.2): once, when its first room has drawn.
  const altArmedRef = useRef(!entry.alt);
  const { start: startAutoCombat } = autoCombat;
  useEffect(() => {
    if (altArmedRef.current || !connected || !gameState.roomName) return;
    altArmedRef.current = true;
    startAutoCombat();
  }, [connected, gameState.roomName, startAutoCombat]);

  // Come to Me (§3.3): the shell drops the order; a refusal shows on the card (useComeTo).
  const graphReady = !!travel.here && !!roomTracker.current?.roomGraph;
  const { cantReach, comeName, coming } = useComeTo(comeTo, travel, connected, graphReady);

  // The shell's status card and handle (§8 steps 2-3).
  const order = comeName !== null && (coming || cantReach)
    ? comeToLabel(comeName, travel.status, cantReach)
    : orderLabel(travel.status, automation.status, autoCombat.status);
  const stuck = stuckNote(travel.status) ?? stuckNote(automation.status);
  const party = partyFields(gameState.party);
  useEffect(() => {
    onStatus(entry.key, {
      name: gameState.characterName, hp: gameState.hp, maxHp: gameState.maxHp, ma: gameState.ma, maxMa: gameState.maxMa,
      poolLabel: gameState.poolLabel, room: gameState.roomName, inCombat: gameState.inCombat, connected, order,
      roomId: gameState.currentRoomId, dead: transcriptHold, ...party, stuck, cantReach,
      // The mortal-wound refusal holds only while downed (live pass s281: it outlived an arena revive).
      quitting: gameState.quitting === "refused" && gameState.hp >= 1 ? null : gameState.quitting, quitBeats: gameState.quitBeats, inactive: stillThere !== null,
    });
  }, [entry.key, onStatus, gameState.characterName, gameState.hp, gameState.maxHp, gameState.ma, gameState.maxMa,
    gameState.poolLabel, gameState.roomName, gameState.inCombat, connected, order, gameState.currentRoomId, transcriptHold,
    party.following, party.partyKnown, party.members.join(), party.invited.join(), stuck, cantReach, gameState.quitting, gameState.quitBeats, stillThere !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  const sendRef = useRef(sendCommand);
  sendRef.current = sendCommand;
  const playerSendRef = useRef<(command: string) => void>(() => {});
  // A reload comes back to a character being played: not the creation wizard (no name yet), a death's sheet or a quit under way.
  const playingRef = useRef<() => boolean>(() => false);
  playingRef.current = () => !!gameState.characterName && !transcriptHold && (gameState.quitting === null || gameState.quitting === "refused") && inOrReturning();
  useEffect(() => {
    onHandle(entry.key, { send: (command) => sendRef.current(command), leave: () => playerSendRef.current("quit"), requestCharacters, playing: () => playingRef.current(), focus: focusInput });
    return () => onHandle(entry.key, null);
  }, [entry.key, onHandle, requestCharacters, focusInput]);
  useEffect(() => {
    if (characters) onCharacters(characters);
  }, [characters, onCharacters]);

  // Out of the game (quit, death, refused, the wizard left): the shell takes the picker back and unmounts this view.
  const exitReason = state.status === "lobby" ? state.reason ?? "quit" : null;
  const exitNotice = state.status === "lobby" ? state.notice : undefined;
  const exitSlot = state.status === "lobby" ? state.offlineSlot : undefined;
  useEffect(() => {
    if (exitReason) onExit(entry.key, exitReason, exitNotice, exitReason === "offline" ? exitSlot ?? entry.slot ?? null : undefined);
  }, [exitReason, exitNotice, exitSlot, entry.key, entry.slot, onExit]);

  // Bound keys (Settings → Keyboard Shortcuts) stand aside for every dialog, the full-screen editors and raw input.
  const [bindings, setBindings] = useBindings(username);
  const [controlsOpen, setControlsOpen] = useState(false);
  // Settings → Automation and Settings → Actions (client-automation-settings-ui, client-actions-editor).
  const [automationSettingsOpen, setAutomationSettingsOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [actionLayout, setActionLayout] = useActionLayout(username, gameState.characterName);
  // SYS-platform-beta/v15-settings-one-window (M1): under Lazarus one Settings window holds Settings, Automation, Actions,
  // Keyboard Shortcuts and Edit Layout; the old openers land on their place there. Original keeps the separate windows.
  const [settingsAt, setSettingsAt] = useState<SettingsOpener | null>(null);
  const openActions = useCallback(() => (lazarus ? setSettingsAt("actions") : setActionsOpen(true)), [lazarus]);
  const openers = routeOpeners(lazarus, setSettingsAt, {
    automation: () => setAutomationSettingsOpen(true),
    actions: openActions,
    keys: phone ? undefined : () => setControlsOpen(true),
  });
  // Settings → Edit Layout (client-ui-spec §7.1): desktop only; the phone layout is fixed.
  const savedLayout = useSavedLayout(username);
  const [layoutUnlocked, setLayoutUnlocked] = useState(false);
  const editingLayout = layoutUnlocked && !phone;
  const gameStateRef = useRef(gameState);
  // mudplay-save-text-to-file: the Menu's Save Game Text reads this character's terminal.
  const gameTextRef = useRef<(() => string) | null>(null);
  const saveGameText = () => {
    const text = gameTextRef.current?.();
    if (text) downloadText(saveFileName(`${gameStateRef.current.characterName ?? "game"} game text`, new Date()), text);
  };
  gameStateRef.current = gameState;
  const keybindTarget = useCallback(() => attackTarget(gameStateRef.current), []);
  const isCommandLine = useCallback((el: Element) => el === commandInputRef.current, []);
  const keysFree =
    active && connected && !reporting && !contacting && !autopilotOpen && !runLeaveAsk && !controlsOpen && !automationSettingsOpen && !actionsOpen && !settingsAt && !editingLayout && !(automateOpen && !travel.blocked) && !rawMode && !formState && !statEditorData && !transcriptHold && !helpOpen && !manualOpen && !touring && !welcomeOpen;
  const plainKeys = useCallback(() => actionModeRef.current && document.activeElement !== commandInputRef.current, []);
  useKeybinds(bindings, playerSend, keysFree, keybindTarget, isCommandLine, plainKeys);
  // SYS-platform-beta/v15-bar-keys-k1: digits on an empty line fire Bar 1 (Lazarus; the bars are desktop-only for now).
  const roomMark = roomMarkOf(roomTracker, gameState.currentRoomId);
  useHelpWatch(gameState, playerSend); // v15-help-target: held presses, the away window, clearing on leaving the party
  useBarKeys({ enabled: lazarus && !phone && keysFree, state: gameState, send: playerSend, account: username ?? "", commandLine: () => commandInputRef.current, nextCharacter: onNextCharacter, stepBack: stepBackPress, roomMark, trip: tripReach });
  useFirstBars({ on: lazarus && settingsSynced, account: username, state: gameState }); // v15-bars-move-over
  const closeControls = useCallback(() => {
    setControlsOpen(false);
    focusInput();
  }, [focusInput]);

  // A dead token (or no token and no password) sends the user back to sign in, with the server's reason.
  const signInAgain = state.status === "error" && state.signInAgain ? state.message : null;
  useEffect(() => {
    if (signInAgain === null) return;
    // Clearing the account sends ProtectedRoute to /login; the reason travels in the auth context.
    logout(signInAgain);
  }, [signInAgain, logout]);

  // Bug reports written while the game was down go out when a socket opens again, and the player is told.
  useEffect(() => {
    if (!activeWs || !username || loadOutbox(username).length === 0) return;
    let live = true;
    void flushOutbox(activeWs, username).then(({ sent }) => {
      if (live && sent > 0) notices.add({ id: -2_000_000 - Date.now(), text: sentNoticeText(sent), at: Date.now() });
    });
    return () => { live = false; };
  }, [activeWs, username]);
  const closeReport = useCallback(() => {
    setReporting(false);
    focusInput();
  }, [focusInput]);
  // SYS-platform-beta/resume-after-grace-notice: the server says this resume entered the character afresh.
  const nameRef = useRef("");
  nameRef.current = gameState.characterName ?? "";
  // From the stream (StreamCore `graceEnded`), not a listener on the socket: the frame comes right after the resume's reply, often
  // before React has attached a page listener to the new socket; the connection hook buffers it for the stream only.
  // grace-notice-on-deliberate-enter: only for an entry the player did not choose (a drop's resume, a restart, the card's Reconnect).
  graceEndedRef.current = () => {
    if (graceNoticeDue()) onGraceEnded?.(entry.key, nameRef.current);
  };

  const { appearanceLists, handleFormSubmit, handleFormCancel, handleStatEditorSubmit, handleStatEditorQuit, handleNameCheck, handleCreationSubmit } =
    useEditorForms(wsRef, { formState, dismissForm, statEditorData, dismissStatEditor, creationData }, gameState.characterName, chat.reset);

  // The game's own exit: the vanilla countdown, then the picker (a completed quit closes with CLOSE_QUIT). With other
  // characters in the window the shell asks first: this one, all, or Cancel (SYS-platform-beta/companions-leave-all).
  playerSendRef.current = playerSend;
  const quitRealm = useCallback(() => (onLeaveRealm ? onLeaveRealm() : playerSend("quit")), [playerSend, onLeaveRealm]);
  // Owner s477: with a run going and autopilot available, Leave the Realm asks first (keep going on autopilot, or stop and
  // leave); otherwise it is the game's exit as before.
  const runGoing = !!travel.status?.running && !!travel.offline.status?.allowed;
  const leaveRealm = useCallback(() => (runGoing ? setRunLeaveAsk(true) : quitRealm()), [runGoing, quitRealm]);
  const openAutopilot = useCallback(() => setAutopilotOpen(true), []);
  const closeAutopilot = useCallback(() => setAutopilotOpen(false), []);

  const color = whoColor(entry.slot);
  const name = gameState.characterName;
  // Hidden views stay laid out at full size (xterm measures its cells on open), invisible and out of the focus order.
  const wrapStyle = (active
    ? { display: "contents", "--who-color": color }
    : { position: "fixed", inset: 0, visibility: "hidden", pointerEvents: "none", zIndex: -1, "--who-color": color }) as unknown as CSSProperties;
  // The server has avatars (s380): the game's `serverOptions` once one arrives (so a console switch-off applies live), the
  // account list's flag before that.
  const serverAvatars = AVATARS_AVAILABLE && (gameState.serverOptions !== VANILLA_SERVER_OPTIONS ? gameState.serverOptions.avatars === true : characters?.avatars === true); // parked, owner s869
  const wrap = (body: ReactNode, alertsAfter = true) => (
    <ServerAvatarsContext.Provider value={serverAvatars}>
    <ViewShownContext.Provider value={active}>
      <div className="character-view" data-several={several ? "" : undefined} style={wrapStyle} inert={!active} aria-hidden={!active}>
        {body}
        {alertsAfter && alerts}
      </div>
    </ViewShownContext.Provider>
    </ServerAvatarsContext.Provider>
  );

  if (state.status === "lobby") return null; // the shell unmounts it (the exit effect above)

  if (creationData && !transcriptHold) {
    // Reached from the lobby: in the book's look (and its Skin) for a Lazarus account, as the lobby (U s805).
    return wrap(
      <SkinContext.Provider value={surfaceSkin}>
        <CharacterCreationWizard
          data={creationData}
          error={creationError}
          onSubmit={handleCreationSubmit}
          onBack={() => backToLobby("back")}
          onNameCheck={handleNameCheck}
          nameCheck={nameCheck}
        />
      </SkinContext.Provider>,
    );
  }

  if (state.status === "error" && !everConnected) return wrap(<GameUnreachable message={state.message} onReconnect={reconnect} onSignOut={onSignOut} />);
  if (!everConnected && state.status !== "connected") return wrap(<Connecting signingIn={state.status === "authenticating"} />);

  const lostAsk = travel.status?.lost;
  const overlay = (
    <>
      {alerts}
      {/* vellum-place-leaf: the book docks Chat in its page instead (the `chat` prop below) */}
      {chatShown && !book && (phone ? (
        <>
          {/* the Chat button itself is GameScreen's `chatButton` (the command bar upright, owner pick s815) */}
          {chatOpen && <ChatDrawer chat={chat} send={chatSend} canSend={connected && !linkHeld && !transcriptHold} onReport={reportChatLine} ignore={ignore} active={active} onClose={() => setChatOpen(false)} />}
        </>
      ) : (
        <>
          {/* owner s437: Hide turns the window into the phone's Chat chip (one control, the same on both layouts) */}
          <ChatChip total={chat.total} open={!(chatGeo?.hidden ?? false)} onToggle={() => chatGeo && setChatGeo({ ...chatGeo, hidden: false }, true)} />
          <ChatWindow chat={chat} send={chatSend} canSend={connected && !linkHeld && !transcriptHold} onReport={reportChatLine} ignore={ignore} active={active} geo={chatGeo} onGeo={setChatGeo} />
        </>
      ))}
      <LookCard card={gameState.lookCard} room={gameState.currentRoomId} />
      {(linkHeld || (!connected && (!resuming || reconnectingShown || wasHeld.current))) && <ConnectionCard state={state} held={linkHeld} lost={connected ? null : lostText()} active={active} onReconnect={reconnect} onLeave={() => backToLobby("back")} />}
      {transcriptHold && (
        <DeathSheet
          onBack={() => {
            clearMessageBuffer(); // none of the transcript replays into the next terminal
            endTranscript();
            backToLobby("death");
          }}
        />
      )}
      {formState && (
        <CharacterForm
          mode={formState.mode}
          initialValues={formState.values}
          onSubmit={handleFormSubmit}
          onCancel={handleFormCancel}
          appearance={appearanceLists}
          {...(gameState.serverOptions.kindNames ? { kindNames: gameState.serverOptions.kindNames } : {})}
        />
      )}
      {statEditorData && !travel.status?.statsPending && <StatEditor data={statEditorData} onSubmit={handleStatEditorSubmit} onQuit={handleStatEditorQuit} look={gameState.look} {...(gameState.serverOptions.kindNames ? { kindNames: gameState.serverOptions.kindNames } : {})} />}
      {contacting && <ContactSysop variant="game" onSubmit={submitRequest} requests={myRequests} onClose={closeContact} initialKind={contactPreset?.kind} initialText={contactPreset?.text} />}
      {autopilotOpen && <AutopilotSheet travel={travel} name={gameState.characterName} onClose={closeAutopilot} />}
      {/* One card at a time: the sign-out is the nearer of the two, and the question stands again once it is answered. */}
      {stillThere && <StillThereCard wait={stillThere} onStay={() => void typedSend("")} />}
      {!stillThere && lostAsk && <LostAskCard ask={lostAsk} onAnswer={(goBack) => travel.answerLost(lostAsk, goBack)} />}
      {!stillThere && !lostAsk && automation.savedCard && savedPath && (
        <SavedPathCard
          key={savedPath.id}
          name={savedPath.name}
          tab={ownTabOf({ path: savedPath })}
          onSaveEnd={savedEnd ? () => {
            const place = travel.savePlace(savedEnd);
            return typeof place === "string" ? place : `${place.name} saved to My Places`;
          } : undefined}
          onRename={(name) => renameOwn({ travel, automation }, { id: pathRowId(savedPath.id), name: savedPath.name, path: savedPath }, name)}
          onDone={() => {
            automation.closeSavedCard();
            focusInput();
          }}
          onShow={() => {
            automation.closeSavedCard();
            setAutomateOpen(true);
          }}
        />
      )}
      {travel.backAsk && <StepBackAsk ask={travel.backAsk} onGo={() => travel.answerBack(true)} onCancel={() => travel.answerBack(false)} />}
      {runLeaveAsk && (
        <RunLeaveAsk
          name={gameState.characterName}
          onAutopilot={() => {
            setRunLeaveAsk(false);
            setAutopilotOpen(true);
          }}
          onLeave={() => {
            setRunLeaveAsk(false);
            travel.stop();
            quitRealm();
          }}
          onCancel={() => setRunLeaveAsk(false)}
        />
      )}
      {reporting && (
        <BugReportModal ws={activeWs} account={username ?? ""} lines={tapLines} onClose={closeReport}
          automation={() => bugReportAutomation(gameState, travel.status, travel.blocked, automation.status, autoCombat.status)} />
      )}
      {controlsOpen && <ControlsDialog bindings={bindings} onChange={setBindings} onClose={closeControls} actionMode={actionMode} />}
      {welcomeOpen && <WelcomeCard onTour={startTour} onLater={markTourSeen} />}
      {active && touring && <TourOverlay phone={phone} onClose={endTour} onManual={manual.open} />}
      {automationSettingsOpen && (
        <AutomationSettings
          travel={travel}
          automation={automation}
          who={{ name: gameState.characterName, level: gameState.level, className: gameState.className }}
          onClose={() => {
            setAutomationSettingsOpen(false);
            focusInput();
          }}
        />
      )}
      {settingsAt && (
        <SettingsWindow
          places={settingsPlaces({ phone, automation: true, actions: true, bars: true })}
          at={openAt(settingsAt, settingsPlaces({ phone, automation: true, actions: true, bars: true }))}
          phone={phone}
          settings={{
            rawMode,
            onRawModeChange: setRawMode,
            // Desktop only (undefined on a phone): the Look place's Action Mode row needs it; the window hides its nav row.
            onOpenControls: openers.keys,
            onUnlockLayout: phone || book || layoutUnlocked ? undefined : () => setLayoutUnlocked(true),
            chatShown,
            onChatShownChange: setChatShown,
            ignore,
          }}
          keys={{ bindings, onChange: setBindings, actionMode }}
          actions={{ layout: actionLayout, onChange: setActionLayout, spells: gameState.spells }}
          automation={{ travel, automation }}
          bars={{ state: gameState, send: playerSend, account: username ?? "", roomMark, section: barsSectionFor(settingsAt) }}
          options={{ state: gameOptions, send: chatSend }}
          who={{ name: gameState.characterName, level: gameState.level, className: gameState.className }}
          onClose={() => {
            setSettingsAt(null);
            focusInput();
          }}
        />
      )}
      {actionsOpen && (
        <ActionsEditor
          layout={actionLayout}
          onChange={setActionLayout}
          spells={gameState.spells}
          onClose={() => {
            setActionsOpen(false);
            focusInput();
          }}
        />
      )}
      {helpOpen && (
        <GameHelpSheet
          topic={help.at ?? ""}
          fetchHelp={fetchHelp}
          {...(fetchHelpIndex ? { fetchIndex: fetchHelpIndex } : {})}
          onTopic={help.open}
          onBack={help.back}
          onTour={startTour}
          onManual={(id) => manual.open(id ?? "")}
          onClose={() => {
            help.close();
            focusInput();
          }}
        />
      )}
      {manualOpen && (
        <ManualSheet
          section={manual.at ?? ""}
          server={gameState.serverOptions}
          onSection={manual.open}
          onBack={manual.back}
          onClose={() => {
            manual.close();
            focusInput();
          }}
        />
      )}
      {automateOpen && !travel.blocked && (
        <TravelOverlay
          travel={travel}
          automation={automation}
          className={gameState.className}
          level={gameState.level}
          maxHp={gameState.maxHp}
          dangerWho={lethalWho(gameState)}
          preview={tripPreview ?? undefined}
          savedRow={savedPath && pathRowId(savedPath.id)}
          roomTracker={roomTracker}
          character={gameState.characterName}
          who={{ name: gameState.characterName, level: gameState.level, className: gameState.className }}
          loopDrops={gameState.serverOptions.loopDrops ?? "seen"}
          drops={gameState.loopDrops}
          queryDrops={queryDrops}
          onClose={() => {
            setAutomateOpen(false);
            setTripPreview(null);
            automation.forgetSaved();
            focusInput();
          }}
          onManual={(id) => {
            setAutomateOpen(false);
            setTripPreview(null);
            automation.forgetSaved();
            manual.open(id);
          }}
        />
      )}
    </>
  );

  // v15-door-buttons (owner s729 pick A): under Lazarus the doors the exits line printed end the status line.
  const runOnly = <RunStatusLine travel={travel} automation={automation} autoCombat={autoCombat} onAutopilot={openAutopilot} />;
  const runLine = lazarus ? <StatusWithDoors status={runOnly} exits={gameState.exits} send={playerSend} phone={phone} /> : runOnly;
  // The top bar for each layout; the book also puts Travel, Auto-Combat and Buffs by the run line (characterView/topBar.tsx).
  const { actions: topBarActions, bookPlay, phoneBookMenu, phoneBookNotices } = topBarParts({
    connected, travel, autoCombat, buffProfile: automation.profile, setBuffProfile, gameState, leaveRealm, commandInputRef, help, openers, rawMode, setRawMode,
    phone, book, layoutUnlocked, setLayoutUnlocked, chatShown, setChatShown, ignore, manual, startTour, lazarus, saveGameText, screens,
    setContacting, unreadReplies, setReporting, characterChips, charactersButton, queryDeaths, setAutomateOpen,
  });
  const terminalEl = (
        <>
        <Terminal
          ws={activeWs}
          flushMessageBuffer={flushMessageBuffer}
          onClickCapture={rawMode ? undefined : focusInput}
          rawMode={rawMode && !transcriptHold}
          skin={terminalSkin}
          names={lazarus ? hereTargets(gameState) : undefined}
          textOut={gameTextRef}
          exits={exitTaps}
          aside={book && vellum.margin !== "off" ? (term) => <VellumMargin term={term} figures={vellum.margin === "damage"} /> : undefined}
        />
        </>
  );
  // autoFocus: shown again, the command line takes the keyboard (a switch is the player's own action); not on a phone.
  const commandLine = <CommandInput ref={commandInputRef} onSubmit={playerSend} disabled={!connected || linkHeld || transcriptHold} autoFocus={!phone && active} placeholder={phone ? (phoneBook ? BOOK_COMMAND_HINT : PHONE_COMMAND_HINT) : undefined} who={name ? { name, color } : undefined} actionMode={actionMode} completions={() => completionNames(gameStateRef.current)} written={written} sendButton={phone && book} />;
  return wrap(
    <SkinContext.Provider value={surfaceSkin}>
    <TravelContext.Provider value={travel}>
    <TripContext.Provider value={tripReach}>
    <ActionsEditorContext.Provider value={openActions}>
    <NextCharacterContext.Provider value={onNextCharacter}>
    <StepBackContext.Provider value={stepBackPress}>
    <RecoveryContext.Provider value={recover}>
    <AvatarCosmeticsContext.Provider value={setAvatarPicks}>
    <ScreenSocketContext.Provider value={state.status === "connected" ? state.ws : null}>
    <VerbRingProvider state={gameState} send={playerSend} write={writeLine} phone={phone} on={lazarus}>
    {book && phone ? (
    // SYS-platform-beta/vellum-phone-layout: the book on a phone held upright ("Text first", owner pick 1).
    <VellumPhone
      state={gameState}
      send={playerSend}
      account={username ?? ""}
      roomTracker={roomTracker}
      tap={{ lines: tapLines, clear: clearLines }}
      viewport={viewport}
      terminal={terminalEl}
      overlay={overlay}
      command={commandLine}
      write={writeLine}
      status={runLineQuiet({ travel, automation, autoCombat }) && !doorsStripShows(gameState.exits) ? undefined : runLine}
      badge={hasEvent(gameState.serverOptions) ? <EventBadge options={gameState.serverOptions} /> : undefined}
      actions={phoneBookMenu}
      notices={phoneBookNotices}
      chat={chatShown ? (end) => <ChatDock chat={chat} send={chatSend} canSend={connected && !linkHeld && !transcriptHold} onReport={reportChatLine} ignore={ignore} active={active} end={end} noSend /> : undefined}
      chatLine={chatShown ? (command) => <ChatCommandLine chat={chat} send={chatSend} canSend={connected && !linkHeld && !transcriptHold} otherwise={command} /> : undefined}
      chatUnread={chat.total}
      debug={showDebug}
    />
    ) : book ? (
    // SYS-platform-beta/vellum-shell: Lazarus on a desktop is the open book (interface/vellum); the zones below are Original's.
    <VellumBook
      state={gameState}
      send={playerSend}
      account={username ?? ""}
      roomTracker={roomTracker}
      tap={{ lines: tapLines, clear: clearLines }}
      terminal={terminalEl}
      overlay={overlay}
      command={commandLine}
      write={writeLine}
      // D1 (owner s805; s803 item 2): Auto-Combat shows once, as its button by Travel; the line says only what is happening, and
      // the doors get a row of their own so no button is cut off.
      status={<RunStatusLine travel={travel} automation={automation} autoCombat={autoCombat} onAutopilot={openAutopilot} combatButton />}
      doors={<DoorsStrip exits={gameState.exits} send={playerSend} />}
      charTabs={several ? characterTabs : undefined}
      play={bookPlay}
      badge={hasEvent(gameState.serverOptions) ? <EventBadge options={gameState.serverOptions} /> : undefined}
      actions={topBarActions}
      chat={chatShown ? (end) => <ChatDock chat={chat} send={chatSend} canSend={connected && !linkHeld && !transcriptHold} onReport={reportChatLine} ignore={ignore} active={active} end={end} /> : undefined}
      chatUnread={chat.total}
      debug={showDebug}
    />
    ) : (
      <GameScreen
        layout={savedLayout.layout.zones}
        collapsed={savedLayout.layout.collapsed}
        editing={
          editingLayout
            ? {
                layout: savedLayout.layout,
                onChange: savedLayout.update,
                onReset: savedLayout.reset,
                onLock: () => {
                  setLayoutUnlocked(false);
                  focusInput();
                },
              }
            : undefined
        }
        debug={showDebug}
        state={gameState}
        send={playerSend}
        roomTracker={roomTracker}
        tap={{ lines: tapLines, clear: clearLines }}
        username={username ?? ""}
        slots={phone ? {
          status: runLine,
          statusQuiet: runLineQuiet({ travel, automation, autoCombat }) && !(lazarus && doorsStripShows(gameState.exits)),
        } : {
          status: runLine,
          frameTab: hasEvent(gameState.serverOptions) ? <EventBadge options={gameState.serverOptions} /> : undefined,
          characterTabs,
        }}
        topBarStatus={
          <>
            <EventBadge options={gameState.serverOptions} />
            <NoticesButton />
          </>
        }
        topBarActions={topBarActions}
        terminal={terminalEl}
        overlay={overlay}
        command={commandLine}
        chatButton={chatShown && phone ? <ChatChip total={chat.total} open={chatOpen} onToggle={() => setChatOpen(true)} /> : undefined}
      />
    )}
    </VerbRingProvider>
    </ScreenSocketContext.Provider>
    </AvatarCosmeticsContext.Provider>
    </RecoveryContext.Provider>
    </StepBackContext.Provider>
    </NextCharacterContext.Provider>
    </ActionsEditorContext.Provider>
    </TripContext.Provider>
    </TravelContext.Provider>
    </SkinContext.Provider>,
    false, // the alerts are in the overlay
  );
}
