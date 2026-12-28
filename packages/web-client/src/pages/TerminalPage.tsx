import { useState, useCallback, useRef, useEffect, type ReactElement } from "react";
import { EMBEDDED } from "../embedded/embedded.js";
import { EmbeddedLobby } from "../embedded/EmbeddedScreens.js";
import { useNavigate } from "react-router-dom";
import { accountExchange, type AccountCall } from "../hooks/accountApi.js";
import { useAuth } from "../auth/AuthContext.js";
import { isExpiredText } from "../hooks/expiredReplies.js";
import { SESSION_EXPIRED_TEXT, realmView, useGameConnection, type AccountReply, type CharacterList, type LobbyReason, type RealmView, type RealmViewReply } from "../hooks/useGameConnection.js";
import { withCurrentToken } from "../auth/currentToken.js";
import { LobbyScreen } from "./LobbyScreen.js";
import { fmtDate } from "../hooks/accountApi.js";
import { CharacterView } from "./CharacterView.js";
import { Icon } from "../components/Icon.js";
import { CharactersPanel } from "../components/CharactersPanel.js";
import { CompanionAlerts, type ShownAlert } from "../components/CompanionAlerts.js";
import { useKeepAwake, useSleepNotice } from "../hooks/keepAwake.js";
import { graceEndedText } from "../announcements/graceNotice.js";
import { LeaveAsk, LeaveProgress, type LeaveAsk as LeaveQuestion } from "../components/LeaveDialog.js";
import { alertsBetween, joinedBetween, joinState, leaveRows, rankCommand, refreshAlerts, sameStatus, viewFor, type CharacterHandle, type CharacterStatus, type Rank, type ViewEntry } from "../companions/companions.js";
import { useRanks } from "../companions/useRanks.js";
import { dropPlaying, mayReturn, pageLoadType, reloadedPlaying, returnOpen, saveMounted, takeMounted } from "../companions/remount.js";
import { givenName } from "@lazarus/automation/model/party";
import { CharacterChips } from "../components/CharacterChips.js";
import { SkinContext } from "../skins/index.js";
import { useBookSurfaceSkin } from "../interface/vellum/surfaceSkin.js";
import { requestVersionCheck } from "../update/version.js";
import { nextKey as nextCharacter, switchTarget } from "../companions/quickSwitch.js";

/** How long Join group waits for the invite to show and the alt to follow before it says so (ms). */
// cap: engineering join timeout
const JOIN_TIMEOUT_MS = 15000;
/**
 * Dev-only status log for the alert strip (`SYS-platform-beta/companions-lowhp-alert-missed`): set `window.__alertLog = []`
 * in the console (or from Playwright) and each status pass appends what every hidden character went from and to, and
 * the alerts it raised. Off unless the array is there; never in a build.
 */
function logAlertPass(prev: Readonly<Record<number, CharacterStatus>>, next: Readonly<Record<number, CharacterStatus>>, activeKey: number | null, fresh: readonly { key: number; kind: string }[]): void {
  if (!import.meta.env.DEV) return;
  const log = (window as { __alertLog?: unknown[] }).__alertLog;
  if (!Array.isArray(log)) return;
  const brief = (s: CharacterStatus | undefined) => (s ? `${s.hp}/${s.maxHp} dead=${s.dead} connected=${s.connected}` : "-");
  const rows = Object.entries(next).filter(([k, s]) => brief(prev[Number(k)]) !== brief(s)).map(([k, s]) => `${s.name}[${k}] ${brief(prev[Number(k)])} -> ${brief(s)}`);
  if (rows.length || fresh.length) log.push({ t: Date.now(), active: activeKey, rows, fresh: fresh.map((f) => `${f.key}:${f.kind}`) });
}

/** At most this many alerts stand at once; the oldest goes first. */
// cap: budget 5 alerts at once, the screen space above the terminal
const ALERTS_MAX = 5;
/** A reload's way back waits this long for the character list after the sign-in, then shows the list page (an older server sends none). */
// cap: engineering the list comes in the same answer as the sign-in
const RETURN_LIST_WAIT_MS = 3_000;

/**
 * The signed-in shell (companions.md §8 step 1): the account's lobby connection and picker, and one mounted
 * `CharacterView` per online character in this window. One view is on screen (the active one); the others stay mounted
 * and hidden, so their scrollback, sockets and runners carry on. With no view active, the picker shows (§5: it is the
 * post-quit menu), listing the mounted characters as online with Switch.
 */
export function TerminalPage() {
  const { username, authMode, logout, getCredentials, clearCredentials, getRecoveryCode, clearRecoveryCode } = useAuth();
  const { state, characters, listError, recoveryCode, ackRecoveryCode, emailStatus, setEmailStatus, refreshList, retryList, backToLobby, deleteCharacter, signOut, reconnect } = useGameConnection(username, authMode, { getCredentials, clearCredentials, getRecoveryCode, clearRecoveryCode });
  const navigate = useNavigate();
  // Email pack: the picker's address prompt stays dismissed until the next sign-in (this page unmounts on sign-out).
  const [emailDismissed, setEmailDismissed] = useState(false);

  const [views, setViews] = useState<ViewEntry[]>([]);
  const [activeKey, setActiveKey] = useState<number | null>(null);
  const [statuses, setStatuses] = useState<Record<number, CharacterStatus>>({});
  const handles = useRef(new Map<number, CharacterHandle>());
  const nextKey = useRef(1);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelList, setPanelList] = useState<CharacterList | null>(null);
  const [panelNotice, setPanelNotice] = useState<string | null>(null);
  const activeRef = useRef(activeKey);
  activeRef.current = activeKey;
  /** Alts under Come to Me (§3.3), by view key. */
  const [comeTo, setComeTo] = useState<ReadonlySet<number>>(new Set());
  /** Join group in progress (§3.4): alt key → its leader's key, when it started and whether JOIN has gone. */
  const [joins, setJoins] = useState<Record<number, { leader: number; at: number; joinSent: boolean }>>({});
  const [ranks, setRank] = useRanks(username);
  const [alerts, setAlerts] = useState<ShownAlert[]>([]);
  // SYS-platform-beta/ws-background-tab-freeze: hold the keep-awake lock while a character is in the game; warn once per device.
  useKeepAwake(views.length > 0);
  const [sleepNotice, sleepNoticeText, dismissSleepNotice] = useSleepNotice(characters?.offline === true);
  // SYS-platform-beta/resume-after-grace-notice: per view, the character whose automatic resume found it logged out.
  const [graceNotices, setGraceNotices] = useState<ReadonlyMap<number, string>>(new Map());
  const onGraceEnded = useCallback((key: number, name: string) => setGraceNotices((cur) => new Map(cur).set(key, name)), []);
  const alertId = useRef(1);
  const prevStatuses = useRef<Record<number, CharacterStatus>>({});

  const onStatus = useCallback((key: number, status: CharacterStatus) => {
    setStatuses((prev) => (sameStatus(prev[key], status) ? prev : { ...prev, [key]: status }));
  }, []);
  const onHandle = useCallback((key: number, handle: CharacterHandle | null) => {
    if (handle) handles.current.set(key, handle);
    else handles.current.delete(key);
  }, []);
  const onCharacters = useCallback((list: CharacterList) => setPanelList(list), []);

  /** A character left the game: unmount its view; the one on screen hands the screen to the picker with the reason. */
  const onExit = useCallback((key: number, reason: LobbyReason, notice?: string, offlineSlot?: number | null) => {
    setViews((prev) => prev.filter((v) => v.key !== key));
    setStatuses((prev) => {
      const { [key]: _gone, ...rest } = prev;
      return rest;
    });
    setComeTo((prev) => (prev.has(key) ? new Set([...prev].filter((k) => k !== key)) : prev));
    setJoins((prev) => {
      const { [key]: _gone, ...rest } = prev;
      return rest;
    });
    setAlerts((prev) => prev.filter((a) => a.key !== key));
    if (activeRef.current === key) {
      setActiveKey(null);
      setPanelOpen(false);
      backToLobby(reason, notice, offlineSlot);
    } else if (reason === "offline") {
      // A character entered from the panel has an offline run or an unseen report: its card shows in the picker.
      setPanelNotice("That character has an autopilot report. Leave the Realm to open it from the character list.");
      setPanelOpen(true);
    } else if (reason === "refused" && notice) {
      // Enter closed the panel (SYS-platform-beta/companions-dialog-after-action): the refusal reopens it to say why.
      setPanelNotice(notice);
      setPanelOpen(true);
    }
  }, [backToLobby]);

  /** Enter `slot`: switch to it when it is already mounted here, else mount its view. From the picker it goes on screen. */
  const enter = useCallback((slot: number | undefined, alt: boolean, offlineAck?: boolean, returning?: boolean) => {
    setPanelNotice(null);
    const name = slot !== undefined ? characters?.characters.find((c) => c.slot === slot)?.name : undefined;
    const existing = slot !== undefined ? viewFor(views, statuses, slot, name) : views.find((v) => v.slot === undefined);
    if (existing) {
      if (!alt) setActiveKey(existing.key);
      return;
    }
    const key = nextKey.current++;
    setViews((prev) => [...prev, { key, ...(slot !== undefined ? { slot } : {}), alt, ...(offlineAck ? { offlineAck: true } : {}), ...(returning ? { returning: true } : {}) }]);
    if (!alt) setActiveKey(key);
  }, [views, statuses, characters]);
  // A reload inside the reconnect grace brings back every character this tab had on, so each re-attaches to its held
  // session with its party (SYS-platform-beta/companions-reentry-party-lost): noted as the page goes, used by the first pick.
  const viewsRef = useRef(views);
  viewsRef.current = views;
  const firstPick = useRef(true);
  useEffect(() => {
    const note = () => {
      const on = viewsRef.current.find((v) => v.key === activeRef.current);
      const playing = on && handles.current.get(on.key)?.playing() ? on.slot : undefined;
      saveMounted(username, viewsRef.current.flatMap((v) => (v.slot !== undefined ? [v.slot] : [])), Date.now(), undefined, playing);
    };
    // brought back whole from the browser's back-forward cache: the page never went, so its note is spent
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) dropPlaying(username);
    };
    window.addEventListener("pagehide", note);
    window.addEventListener("pageshow", back);
    return () => {
      window.removeEventListener("pagehide", note);
      window.removeEventListener("pageshow", back);
    };
  }, [username]);
  const enterFromPicker = useCallback((slot?: number, offlineAck?: boolean, returning?: boolean) => {
    enter(slot, false, offlineAck, returning);
    if (!firstPick.current) return;
    firstPick.current = false;
    for (const other of takeMounted(username, slot, Date.now())) enter(other, true, undefined, returning);
  }, [enter, username]);

  // SYS-platform-beta/client-reload-lands-in-list (owner s833): a reload of a tab that was playing goes straight back into the
  // Realm, to the character that was on screen, with the tab's others beside it as a pick brings them. It goes through the
  // account's sign-in first, so whatever the list would ask for still stops it there (mayReturn), and it is one try: the note is
  // used up as the page loads, and a refused entry is an ordinary refusal, back on the list with its reason. A password just typed
  // is a new sign-in, not a reload. The play page enters on its own (EmbeddedLobby).
  const [returning, setReturning] = useState(() => (EMBEDDED || getCredentials() ? null : reloadedPlaying(username, pageLoadType(), Date.now())));
  useEffect(() => dropPlaying(username), [username]);
  useEffect(() => {
    if (!returning || state.status !== "lobby") return;
    if (characters === null) {
      const id = setTimeout(() => setReturning(null), RETURN_LIST_WAIT_MS);
      return () => clearTimeout(id);
    }
    setReturning(null);
    if (returnOpen(returning.at, Date.now()) && mayReturn(characters, returning.slot)) enterFromPicker(returning.slot, undefined, true);
  }, [returning, state.status, characters, enterFromPicker]);

  // The panel's list comes from the active character's socket: asked on opening, and again as characters come and go.
  const viewCount = views.length;
  useEffect(() => {
    if (!panelOpen || activeKey === null) return;
    handles.current.get(activeKey)?.requestCharacters();
  }, [panelOpen, activeKey, viewCount]);

  // Alerts from characters you aren't watching (§4): each status change of a hidden view, once.
  useEffect(() => {
    const prev = prevStatuses.current;
    prevStatuses.current = statuses;
    const fresh: ShownAlert[] = [];
    for (const [k, next] of Object.entries(statuses)) {
      const key = Number(k);
      if (key === activeKey) continue;
      const slot = views.find((v) => v.key === key)?.slot;
      for (const a of alertsBetween(prev[key], next)) fresh.push({ ...a, id: alertId.current++, key, name: givenName(next.name), ...(slot !== undefined ? { slot } : {}) });
    }
    logAlertPass(prev, statuses, activeKey, fresh);
    setAlerts((cur) => {
      const kept = refreshAlerts(cur, statuses);
      return fresh.length ? [...kept.filter((c) => !fresh.some((f) => f.key === c.key && f.kind === c.kind)), ...fresh].slice(-ALERTS_MAX) : (kept as ShownAlert[]);
    });
  }, [statuses, activeKey, views]);
  // Switching to a character answers its alerts.
  useEffect(() => {
    if (activeKey !== null) setAlerts((cur) => (cur.some((a) => a.key === activeKey) ? cur.filter((a) => a.key !== activeKey) : cur));
  }, [activeKey]);

  // Come to Me follows the character on screen; the one on screen has no such order, and a grouped alt needs none.
  useEffect(() => {
    setComeTo((prev) => {
      const keep = [...prev].filter((k) => k !== activeKey && joinState(activeKey !== null ? statuses[activeKey] : undefined, statuses[k]) !== "grouped");
      return keep.length === prev.size ? prev : new Set(keep);
    });
  }, [activeKey, statuses]);

  // Join group (§3.4): INVITE went from the leader; once the invite shows in the leader's party, JOIN goes from the alt;
  // once it follows, its rank from its own setting. Real commands, each on its own character's socket.
  useEffect(() => {
    const done: number[] = [];
    let changed = false;
    const next = { ...joins };
    for (const [k, j] of Object.entries(joins)) {
      const key = Number(k);
      const lead = statuses[j.leader];
      const alt = statuses[key];
      if (!lead || !alt) { done.push(key); continue; }
      const altName = givenName(alt.name).toLowerCase();
      if (joinState(lead, alt) === "grouped") {
        done.push(key); // its rank goes from the join watch below (party-join-sends-battle-row)
      } else if (!j.joinSent && (lead.invited.includes(altName) || lead.members.includes(altName))) {
        handles.current.get(key)?.send(`join ${givenName(lead.name)}`);
        next[key] = { ...j, joinSent: true };
        changed = true;
      }
    }
    if (done.length || changed) {
      for (const k of done) delete next[k];
      setJoins(next);
    }
  }, [joins, statuses]);
  // Every join sends the character's rank: the game resets it to mid when a group breaks, a death Rejoin included
  // (SYS-platform-beta/party-join-sends-battle-row).
  const prevJoinStatuses = useRef<Record<number, CharacterStatus>>({});
  useEffect(() => {
    const prev = prevJoinStatuses.current;
    prevJoinStatuses.current = statuses;
    for (const [k, next] of Object.entries(statuses)) {
      if (joinedBetween(prev[Number(k)], next)) handles.current.get(Number(k))?.send(rankCommand(ranks[givenName(next.name).toLowerCase()] ?? "mid"));
    }
  }, [statuses, ranks]);
  const joinsRef = useRef(joins);
  joinsRef.current = joins;
  const statusesRef = useRef(statuses);
  statusesRef.current = statuses;
  const joinsPending = Object.keys(joins).length > 0;
  useEffect(() => {
    if (!joinsPending) return;
    const id = setInterval(() => {
      const now = Date.now();
      const late = Object.entries(joinsRef.current).filter(([, j]) => now - j.at > JOIN_TIMEOUT_MS).map(([k]) => Number(k));
      if (!late.length) return;
      const name = givenName(statusesRef.current[late[0]!]?.name ?? "") || "Your character";
      setPanelNotice(`${name} did not join. The reason is in your game text or ${name}'s.`);
      setJoins((prev) => {
        const rest = { ...prev };
        for (const k of late) delete rest[k];
        return rest;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [joinsPending]);

  const startJoin = useCallback((altKey: number) => {
    const leader = activeRef.current;
    const alt = statuses[altKey];
    if (leader === null || !alt?.name) return;
    setPanelNotice(null);
    setComeTo((prev) => new Set([...prev].filter((k) => k !== altKey)));
    handles.current.get(leader)?.send(`invite ${givenName(alt.name)}`);
    setJoins((prev) => ({ ...prev, [altKey]: { leader, at: Date.now(), joinSent: false } }));
  }, [statuses]);
  const toggleComeTo = useCallback((key: number) => {
    setComeTo((prev) => (prev.has(key) ? new Set([...prev].filter((k) => k !== key)) : new Set([...prev, key])));
  }, []);
  const changeRank = useCallback((key: number, rank: Rank) => {
    const s = statuses[key];
    if (!s?.name) return;
    setRank(givenName(s.name).toLowerCase(), rank);
    // Already in the group: the new rank goes now.
    if (activeKey !== null && joinState(statuses[activeKey], s) === "grouped") handles.current.get(key)?.send(rankCommand(rank));
  }, [statuses, activeKey, setRank]);

  const closePanel = useCallback(() => setPanelOpen(false), []);
  const openPanel = useCallback(() => {
    setPanelNotice(null);
    setPanelOpen(true);
  }, []);

  // Arriving at the character list is a (re)connect too (SYS-platform-beta/lobby-version-check-on-connect): an update logs
  // everyone off to it, so ask for a new client build whenever it comes on screen, as `CharacterView` does on entering the game.
  const inLobby = state.status === "lobby" && !returning && !(activeKey !== null && views.some((v) => v.key === activeKey));
  useEffect(() => {
    if (inLobby) requestVersionCheck();
  }, [inLobby]);

  // A dead token (or no token and no password) sends the user back to sign in, with the server's reason.
  const signInAgain = state.status === "error" && state.signInAgain ? state.message : null;
  useEffect(() => {
    if (signInAgain === null) return;
    logout(signInAgain);
  }, [signInAgain, logout]);

  /**
   * A picker request answered "Session expired" means this device's token was revoked (signed out elsewhere, a password
   * change): back to the sign-in form with the reason instead of staying on a picker that can do nothing
   * (SYS-platform-beta/account-ui-residuals). Returns whether it did.
   */
  const expireIf = useCallback((error: string | null | undefined): boolean => {
    if (!isExpiredText(error)) return false;
    setViews([]);
    signOut();
    logout(error ?? SESSION_EXPIRED_TEXT);
    navigate("/login", { replace: true });
    return true;
  }, [signOut, logout, navigate]);

  const fetchRealmView = useCallback(async (view: RealmView, topic?: string): Promise<RealmViewReply> => {
    const none: RealmViewReply = { ok: false, error: "Sign in again." };
    if (!username) return none;
    const r = await withCurrentToken((token) => realmView({ name: username, token, view, ...(topic !== undefined ? { topic } : {}) }), (x) => (x.ok ? null : x.error), none);
    if (!r.ok) expireIf(r.error);
    return r;
  }, [username, expireIf]);

  /** Account requests on a short socket with the stored name + token (the token is not rotated). */
  const accountCall = useCallback<AccountCall>(async (payload) => {
    const none: AccountReply = { error: "Sign in again." };
    if (!username) return none;
    const r = await withCurrentToken((token) => accountExchange({ type: "account", name: username, token, ...payload }), (x) => x.error, none);
    expireIf(r.error);
    return r;
  }, [username, expireIf]);

  const deleteOrExpire = useCallback(async (slot: number, password?: string): Promise<string | null> => {
    const refusal = await deleteCharacter(slot, password);
    expireIf(refusal);
    return refusal;
  }, [deleteCharacter, expireIf]);

  /** Deletion scheduled: every token is gone, so sign out locally and show the date on the sign-in screen. */
  function handleAccountDeleted(deletingAt: string) {
    setViews([]);
    signOut();
    logout(`Your account will be deleted on ${fmtDate(deletingAt)}. To keep it, sign in and press Cancel Deletion.`);
    navigate("/login", { replace: true });
  }

  /** Signing out closes every character's socket (they stand in reconnect grace, then hang up, as any dropped player). */
  const doLogout = useCallback(() => {
    setAsk(null);
    setLeaving(null);
    setViews([]);
    setActiveKey(null);
    signOut();
    logout();
    navigate("/login", { replace: true });
  }, [signOut, logout, navigate]);

  // Leaving with several characters (companions.md §8 "Leaving"): ask first, then each quits as the game's own exit.
  const [ask, setAsk] = useState<LeaveQuestion | null>(null);
  const [leaving, setLeaving] = useState<{ keys: number[]; signOut: boolean } | null>(null);
  const nameOf = useCallback((key: number) => givenName(statuses[key]?.name ?? "") || "Your character", [statuses]);
  /** Sign out with characters online asks "Leave all and sign out" / Cancel (SYS-platform-beta/companions-signout-guard). */
  // Only connected characters can quit; a dropped one is already in reconnect grace, so signing out asks nothing for it.
  const handleLogout = useCallback(() => {
    const live = views.filter((v) => statuses[v.key]?.connected);
    if (live.length === 0) return doLogout();
    setAsk({ kind: "signout", names: live.map((v) => nameOf(v.key)) });
  }, [views, statuses, nameOf, doLogout]);
  /** Leave the Realm with other characters in the window asks this one / all / Cancel (SYS-platform-beta/companions-leave-all). */
  const askLeave = useCallback(() => {
    const cur = activeRef.current;
    if (cur === null) return;
    setAsk({ kind: "leave", current: nameOf(cur), names: views.filter((v) => v.key !== cur).map((v) => nameOf(v.key)) });
  }, [views, nameOf]);
  const leaveAll = useCallback((signOutAfter: boolean) => {
    const keys = views.filter((v) => statuses[v.key]?.connected).map((v) => v.key);
    for (const k of keys) handles.current.get(k)?.leave();
    setAsk(null);
    setPanelOpen(false);
    setLeaving({ keys, signOut: signOutAfter });
  }, [views, statuses]);
  const leaveThis = useCallback(() => {
    setAsk(null);
    const cur = activeRef.current;
    if (cur !== null) handles.current.get(cur)?.leave();
  }, []);
  // Every character asked to leave has left: sign out when that was the point, else the picker already has the screen.
  useEffect(() => {
    if (!leaving || leaving.keys.some((k) => views.some((v) => v.key === k))) return;
    if (leaving.signOut) doLogout();
    else setLeaving(null);
  }, [leaving, views, doLogout]);

  const fetchHelp = useCallback((topic: string) => fetchRealmView("help", topic), [fetchRealmView]);
  const fetchHelpIndex = useCallback(() => fetchRealmView("helpindex"), [fetchRealmView]);

  // client-quick-char-switch: Alt+1..9 / Alt+` put another character on screen; a key bound in Keyboard Shortcuts wins (it runs in
  // the capture phase and stops the event), and an open dialog keeps its keys.
  const viewKeys = views.map((v) => v.key);
  const viewKeysRef = useRef(viewKeys);
  viewKeysRef.current = viewKeys;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest('[aria-modal="true"]')) return;
      const to = switchTarget(e, viewKeysRef.current, activeRef.current);
      if (to === null || activeRef.current === null) return;
      e.preventDefault();
      setActiveKey(to);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cap = panelList?.onlineCap ?? characters?.onlineCap ?? 1;
  // character-chip-keeps-keyboard: the chip of the one on screen changes nothing, but it too ends with the keyboard on the command line.
  const showCharacter = (key: number) => {
    if (key === activeKey) handles.current.get(key)?.focus();
    else setActiveKey(key);
  };
  const chipProps = { keys: viewKeys, statuses, active: activeKey, alerted: new Set(alerts.map((a) => a.key)), onSwitch: showCharacter };
  // P28: the phone keeps the chips beside Characters (N) in its menu; the desktop shows them as tabs on the Character panel.
  const characterTabs = <CharacterChips {...chipProps} tabs />;
  const characterChips = cap > 1 || views.length > 1 ? <CharacterChips {...chipProps} /> : null;
  const charactersButton = cap > 1 || views.length > 1 ? (
    <>
      <button type="button" className="tbtn tb-chars" onClick={openPanel} aria-haspopup="dialog" aria-label={`Characters${views.length > 1 ? ` (${views.length})` : ""}`}>
        <Icon name="people" size={16} className="tb-ico" />
        <span className="tb-word">Characters</span>{views.length > 1 ? ` (${views.length})` : ""}
      </button>
    </>
  ) : null;

  const primary = activeKey !== null ? statuses[activeKey] : undefined;
  const primaryTarget = primary?.name ? { roomId: primary.roomId, name: givenName(primary.name) } : null;
  const companionNames = (key: number) => Object.entries(statuses).filter(([k, s]) => Number(k) !== key && s.name).map(([, s]) => givenName(s.name).toLowerCase());

  const pageNotices = [
    ...(sleepNotice ? [{ key: "sleep", text: sleepNoticeText, onDismiss: dismissSleepNotice }] : []),
    ...[...graceNotices].map(([key, name]) => ({
      key: `grace-${key}`, text: graceEndedText(name),
      onDismiss: () => setGraceNotices((cur) => { const next = new Map(cur); next.delete(key); return next; }),
    })),
  ];
  // Inside the active character's game screen (its overlay), so every dialog opened there covers the alerts: the screen is
  // its own stacking layer, and an alert outside it painted over them (SYS-platform-beta/client-alert-over-automation-dialog).
  const alertStrip = activeKey !== null && (alerts.length > 0 || pageNotices.length > 0) && (
    <CompanionAlerts
      alerts={alerts}
      onSwitch={(key) => setActiveKey(key)}
      onDismiss={(id) => setAlerts((cur) => cur.filter((a) => a.id !== id))}
      notices={pageNotices}
    />
  );

  const mounted = views.map((v) => (
    <CharacterView
      key={v.key}
      entry={v}
      active={v.key === activeKey}
      several={views.length > 1}
      charactersButton={charactersButton}
      characterTabs={characterTabs}
      characterChips={characterChips}
      onExit={onExit}
      onStatus={onStatus}
      onHandle={onHandle}
      onCharacters={onCharacters}
      onSignOut={handleLogout}
      fetchHelp={fetchHelp}
      fetchHelpIndex={fetchHelpIndex}
      comeTo={comeTo.has(v.key) && v.key !== activeKey ? primaryTarget : null}
      companions={companionNames(v.key)}
      onLeaveRealm={views.length > 1 ? askLeave : null}
      onGraceEnded={onGraceEnded}
      alerts={v.key === activeKey ? alertStrip : null}
      onNextCharacter={views.length > 1 ? () => setActiveKey((cur) => nextCharacter(viewKeysRef.current, cur) ?? cur) : null}
      onShow={views.length > 1 ? setActiveKey : null}
    />
  ));

  // vellum-characters-panel (U s809b live pass): Characters and the leave asks sit over every character's book, outside its
  // SkinContext; they read the book's Skin here so they draw on the book's slip, as CharacterView's own dialogs do.
  const { surfaceSkin } = useBookSurfaceSkin();
  const panel = panelOpen && activeKey !== null && (
    <SkinContext.Provider value={surfaceSkin}>
    <CharactersPanel
      list={panelList}
      views={views}
      statuses={statuses}
      activeKey={activeKey}
      notice={panelNotice}
      onSwitch={(key) => {
        setActiveKey(key);
        setPanelOpen(false);
      }}
      onLeave={(key) => handles.current.get(key)?.leave()}
      onEnter={(slot) => {
        // Entered characters arrive on their own (auto-combat on); the panel closes. Come to Me and Join group keep it
        // open: their buttons show the order (SYS-platform-beta/companions-dialog-after-action).
        enter(slot, true);
        setPanelOpen(false);
      }}
      onClose={closePanel}
      comeTo={comeTo}
      joining={joins}
      ranks={ranks}
      onComeTo={toggleComeTo}
      onJoin={startJoin}
      onRank={changeRank}
    />
    </SkinContext.Provider>
  );
  const leaveDialogs = (
    <SkinContext.Provider value={surfaceSkin}>
      {ask && <LeaveAsk ask={ask} onAll={() => leaveAll(ask.kind === "signout")} onThis={leaveThis} onCancel={() => setAsk(null)} />}
      {leaving && (
        <LeaveProgress
          rows={leaveRows(leaving.keys, views, statuses)}
          signOut={leaving.signOut}
          onRetry={(key) => handles.current.get(key)?.leave()}
          onSwitch={(key) => {
            setLeaving(null);
            setActiveKey(key);
          }}
          onSignOutNow={doLogout}
          onClose={() => setLeaving(null)}
        />
      )}
    </SkinContext.Provider>
  );

  if (activeKey !== null && views.some((v) => v.key === activeKey)) {
    return (
      <>
        {mounted}
        {panel}
        {leaveDialogs}
      </>
    );
  }

  let picker: ReactElement;
  if (state.status === "lobby" && returning) {
    // the list never shows on a reload's way back into the game
    picker = (
      <div className="connection-status">
        <div className="spinner" />
        <p>Signing you in…</p>
      </div>
    );
  } else if (state.status === "lobby" && EMBEDDED) {
    // web-client-embedded-play: the sandbox page has one character and no account screens; it enters at once, and after a quit offers the way back in.
    picker = <EmbeddedLobby left={state.left} onEnter={enterFromPicker} />;
  } else if (state.status === "lobby") {
    // The mounted characters show as online with Switch (§5); the list's own `online` flags cover the rest.
    const playing = new Set(views.map((v) => v.slot).filter((s): s is number => s !== undefined));
    picker = (
      <LobbyScreen
        username={username ?? ""}
        left={state.left}
        reason={state.reason}
        notice={state.notice}
        cardSlot={state.reason === "offline" ? state.offlineSlot : undefined}
        characters={characters}
        playing={playing}
        listError={listError}
        onRetry={retryList}
        fetchView={fetchRealmView}
        onEnter={enterFromPicker}
        onDelete={deleteOrExpire}
        onSignOut={handleLogout}
        accountCall={accountCall}
        onAccountDeleted={handleAccountDeleted}
        onCancelDeletion={async () => {
          const r = await accountCall({ action: "cancelDelete" });
          if (r.error || !r.ack?.ok) return r.error ?? r.ack?.text ?? "Could not cancel the deletion. Try again.";
          return refreshList();
        }}
        onPasswordChanged={() => void refreshList()}
        onPrivacyAccepted={() => void refreshList()}
        recoveryCode={recoveryCode}
        onRecoveryAck={ackRecoveryCode}
        emailStatus={emailStatus}
        onEmailStatus={setEmailStatus}
        emailDismissed={emailDismissed}
        onEmailDismiss={() => setEmailDismissed(true)}
      />
    );
  } else if (state.status === "error") {
    picker = (
      <div className="auth-page">
        <div className="auth-card">
          <h2>Game Unreachable</h2>
          <p className="form-error">{state.message}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={reconnect}>
              Reconnect
            </button>
            {!EMBEDDED && (
              <button className="btn btn-secondary" onClick={handleLogout}>
                Sign Out
              </button>
            )}
          </div>
        </div>
      </div>
    );
  } else {
    picker = (
      <div className="connection-status">
        <div className="spinner" />
        <p>{state.status === "authenticating" ? "Signing you in…" : "Connecting to the game server…"}</p>
      </div>
    );
  }
  return (
    <>
      {mounted}
      {picker}
      {leaveDialogs}
    </>
  );
}
