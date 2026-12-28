import { SysopBanner } from "../brand/SysopBanner.js";
import { LiveServerRates } from "../components/ServerRates.js";
import { useManual } from "../components/Manual.js";
import { useHelpPlace } from "../help/helpPlace.js";
import { ManualPage } from "./ManualPage.js";
import { useInterface } from "../interface/mode.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SkinContext, useSkin } from "../skins/index.js";
import type { Skin } from "../skins/types.js";
import { bookSkin } from "../skins/vellum/vellumSkin.js";
import type { Pages } from "../interface/vellum/vellum.js";
import { useLobbyBook, useVellumState } from "../interface/vellum/VellumProvider.js";
// The lobby's book look (Lazarus accounts). The book's own sheet (vellum.css, its type) loads in the first load (routes/gameStyles.ts);
// importing it here too would move it ahead of the game page's base sheets.
import "../skins/vellum/lobby.css";
import { Avatar, lookOf } from "../avatar/Avatar.js";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icon.js";
import { HelpPage } from "./HelpPage.js";
import { useDesktopLobby } from "./useDesktopLobby.js";
import { heroStanding, LobbyRealmPane, realmCount, useLobbyRealm } from "./LobbyRealm.js";
import { AccountPanel } from "../components/AccountPanel.js";
import { EmailPrompt } from "../components/EmailPrompt.js";
import { ContactSysop } from "../components/ContactSysop.js";
import { PrivacyCard } from "../components/PrivacyCard.js";
import { RecoveryCodeNotice } from "../components/RecoveryCodeNotice.js";
import { OfflineCardDialog } from "../components/OfflineCard.js";
import { needsCard } from "@lazarus/automation/nav/offlineCard";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { noteOfflineCard } from "../death/recovery.js";
import type { AccountCall } from "../hooks/accountApi.js";
import { fmtDate } from "../hooks/accountFormat.js";
import type { AccountAck, AccountInfo, CharacterList, CharacterSummary, EmailStatus, LobbyReason, PlayerRequestItem, RealmRows, RealmView, RealmViewReply, RequestKind } from "../hooks/useGameConnection.js";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";

interface LobbyScreenProps {
  username: string;
  /** A completed quit brought the player here, rather than signing in. */
  left: boolean;
  /** Why the player is here after the game ("death": the character is gone; "back": left the wizard; "refused": see `notice`). */
  reason?: LobbyReason;
  /** The server's text for a refused entry (e.g. every slot in use). */
  notice?: string;
  /** The slot whose offline card opens at once (the server bounced the entry to show it first). */
  cardSlot?: number | null;
  /** The post-game slot list could not be fetched: shown with Try Again. */
  listError?: string | null;
  onRetry?: () => void;
  /** A realm view already open (the layout fixture); for help, the Help page with this text. */
  preview?: { view: RealmView; text: string; rows?: RealmRows };
  /** Fetch one realm view (the live `menu` request, from the page). */
  fetchView?: (view: RealmView, topic?: string) => Promise<RealmViewReply>;
  /** The account's slots as the server sent them; null while unknown (then a single Enter is offered). */
  characters?: CharacterList | null;
  /** Enter the game; `slot` (1-based) picks a character, or an empty slot to create one there. */
  onEnter: (slot?: number, offlineAck?: boolean) => void;
  /** Slots whose character is in the game in this window (companions.md §5): their button switches to it. */
  playing?: ReadonlySet<number>;
  /** Delete the character in `slot`; resolves to the server's refusal text, or null on success. */
  onDelete?: (slot: number, password?: string) => Promise<string | null>;
  onSignOut: () => void;
  /** The account calls (stored name + token added by the page). Without it there is no Account or Contact button. */
  accountCall?: AccountCall;
  /** The account was scheduled for deletion: sign out locally and show the date. */
  onAccountDeleted?: (deletingAt: string) => void;
  /** Clear the deletion mark and refresh the list; resolves to a failure text, or null. */
  onCancelDeletion?: () => Promise<string | null>;
  /** A recovery code from account creation, shown once before the player goes on. */
  recoveryCode?: string | null;
  onRecoveryAck?: () => void;
  /** Open on a tab with its data already loaded (the layout fixtures). */
  previewTab?: "account" | "contact";
  /** A phone's screen to open on (the layout fixtures and static tests): Characters, The Realm or Menu. */
  previewScreen?: "characters" | "realm" | "menu";
  previewAccount?: AccountInfo;
  previewRequests?: PlayerRequestItem[];
  /** Email pack: the account's `emailStatus` (null/absent = pack off) and the dismissal held until the next sign-in. */
  emailStatus?: EmailStatus | null;
  emailDismissed?: boolean;
  onEmailDismiss?: () => void;
  /** The prompt changed the address: keep the page's stored status in step. */
  onEmailStatus?: (status: EmailStatus) => void;
  /** The player changed their password in Account: re-read the list (clears the sysop-reset notice). */
  onPasswordChanged?: () => void;
  /** SYS-platform-beta/privacy-story: the notice was accepted: re-read the list (drops `privacyRequired`). */
  onPrivacyAccepted?: () => void;
}

/** The picker rows: every slot 1..slots, filled from what the server listed (unlisted = plain empty). */
export function pickerRows(list: CharacterList): CharacterSummary[] {
  const bySlot = new Map(list.characters.map((c) => [c.slot, c]));
  return Array.from({ length: list.slots }, (_, i) => bySlot.get(i + 1) ?? { slot: i + 1, retained: false });
}

/**
 * Signed in, not in the game: where sign-in lands and a completed quit returns to. Entering is the
 * player's choice, and the only way out of the game from the client is the game's own `quit`, so
 * nobody has to drop the line to leave (a drop is a hang-up, SYS-quit-reroll-disconnect/hangup).
 * With the account's slots known (SYS-platform-beta/account-characters-model) this is the character picker:
 * only what the server sent is shown.
 */


/** The heading line under the title. */
export function lobbyHeading(username: string, left: boolean, reason?: LobbyReason): string {
  if (reason === "death") return "Your character is gone.";
  if (reason === "back" || reason === "refused" || reason === "offline") return `Signed in as ${username}.`;
  return left ? "You left the Realm." : `Signed in as ${username}.`;
}

/**
 * The lobby. An account on Lazarus sees it in the book's look (U s805, owner: "a vellum lobby makes a lot of sense"): `<html
 * data-skin="vellum">` while it is open, and every surface in it reads the book's Skin, as the surfaces opened from the book do
 * (style guide §7.1 rule 6). Only the look changes: the hub, its phone tabs, the Realm lists and the cards are the same on both.
 */
export function LobbyScreen(props: LobbyScreenProps) {
  const skin = useSkin();
  const book = useLobbyBook();
  const vellum = useVellumState();
  const surfaceSkin = useMemo(() => lobbySkin(skin, book, vellum.pages), [book, skin, vellum.pages]);
  return (
    <SkinContext.Provider value={surfaceSkin}>
      <LobbyBody {...props} />
    </SkinContext.Provider>
  );
}

/** The Skin the lobby's surfaces read: the book's on Lazarus (its inks, type and text brand), the account's own on Original. */
export function lobbySkin(skin: Skin, book: boolean, pages: Pages): Skin {
  return book ? bookSkin(skin, pages) : skin;
}

function LobbyBody({
  username, left, reason, notice, cardSlot, listError, onRetry, fetchView, preview, characters, onEnter, playing, onDelete, onSignOut,
  accountCall, onAccountDeleted, onCancelDeletion, recoveryCode, onRecoveryAck, previewTab, previewScreen, previewAccount, previewRequests,
  emailStatus, emailDismissed, onEmailDismiss, onEmailStatus, onPasswordChanged, onPrivacyAccepted,
}: LobbyScreenProps) {
  // The slot whose offline card is open (ADR-0027 amended s353).
  const [cardOpen, setCardOpen] = useState<number | null>(cardSlot ?? null);
  useEffect(() => {
    if (typeof cardSlot === "number") setCardOpen(cardSlot);
  }, [cardSlot]);
  // Enter, or show the card first when the character's run is going or its report is unseen.
  function pick(c: CharacterSummary) {
    if (needsCard(c.offline)) setCardOpen(c.slot);
    else onEnter(c.slot);
  }
  const desk = useDesktopLobby();
  // SYS-platform-beta/lobby-hub-phone (owner pick s801, "B"): on a phone, tablet or narrow window the hub is three screens chosen
  // from a bar at the bottom: Characters, The Realm (its count on the bar) and Menu (Help, Account, Message Sysop…).
  const listPreview = preview && preview.view !== "help" && preview.view !== "helpindex" ? preview.view : undefined;
  const [phoneTab, setPhoneTab] = useState<"characters" | "realm" | "menu">(previewScreen ?? (previewTab ? "menu" : listPreview ? "realm" : "characters"));
  const [tab, setTab] = useState<"characters" | "account" | "contact">(previewTab ?? "characters");
  const [requests, setRequests] = useState<PlayerRequestItem[] | null>(previewRequests ?? null);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const deletingAt = characters?.deletingAt;
  // SYS-platform-beta/player-request-replies: closed requests the player has not viewed (`characters.unreadReplies`).
  const [unreadReplies, setUnreadReplies] = useState(previewAccount?.unreadReplies ?? characters?.unreadReplies ?? 0);
  useEffect(() => {
    if (characters) setUnreadReplies(characters.unreadReplies ?? 0);
  }, [characters]);

  const loadRequests = useCallback(async () => {
    if (!accountCall) return;
    const r = await accountCall({ action: "requests" });
    if (r.requests) {
      setRequests(r.requests);
      setRequestsError(null);
      setUnreadReplies(0); // the server marks them seen when it sends the list
    } else setRequestsError(r.error ?? r.ack?.text ?? "Could not load your requests. Try again.");
  }, [accountCall]);

  useEffect(() => {
    if (tab === "contact" && !previewRequests) void loadRequests();
  }, [tab, loadRequests, previewRequests]);

  async function sendRequest(kind: RequestKind, text: string, contact: string): Promise<AccountAck> {
    if (!accountCall) return { action: "request", ok: false, text: "Not available here." };
    const r = await accountCall({ action: "request", kind, text, ...(contact ? { contact } : {}) });
    if (r.ack) {
      if (r.ack.ok) void loadRequests();
      return r.ack;
    }
    return { action: "request", ok: false, text: r.error ?? "The server didn't respond. Try again." };
  }

  async function cancelDeletion() {
    if (!onCancelDeletion) return;
    setCancelBusy(true);
    setCancelError(await onCancelDeletion());
    setCancelBusy(false);
  }

  // SYS-platform-beta/picker-native-views: Help is its own page, `?help=<topic>` ("" = the overview), so back walks topics
  const help = useHelpPlace("account", "help");
  const helpTopic = preview?.view === "help" ? "" : help.at;
  const { open: openHelp, close: closeHelp } = help;
  const manual = useManual("account");
  const lazarusManual = useInterface() === "lazarus";
  const fetchHelp = useCallback(
    (topic: string): Promise<RealmViewReply> => (fetchView ? fetchView("help", topic) : Promise.resolve({ ok: false, error: "Not available here." })),
    [fetchView],
  );
  const fetchHelpIndex = useCallback(
    (): Promise<RealmViewReply> => (fetchView ? fetchView("helpindex") : Promise.resolve({ ok: false, error: "Not available here." })),
    [fetchView],
  );
  // SYS-platform-beta/lobby-hub: the Realm lists, open beside the characters on a computer, a tab away on a phone (and the Heroes
  // standing on each row, the count on the phone's bar).
  const realm = useLobbyRealm(
    fetchView,
    listPreview && preview ? { view: listPreview, reply: { ok: true, text: preview.text, ...(preview.rows ? { rows: preview.rows } : {}) } } : undefined,
  );
  const [deleting, setDeleting] = useState<number | null>(null);
  const [typedName, setTypedName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function startDelete(slot: number) {
    setDeleting(slot);
    setTypedName("");
    setPassword("");
    setError(null);
  }

  async function confirmDelete(slot: number) {
    if (!onDelete) return;
    setBusy(true);
    setError(null);
    const refusal = await onDelete(slot, password || undefined);
    setBusy(false);
    if (refusal) setError(refusal);
    else setDeleting(null);
  }

  function deleteForm(slot: number, name: string, nameOk: boolean) {
    return (
      <form
        className="lobby-delete"
        onSubmit={(e) => {
          e.preventDefault();
          if (nameOk && !busy) void confirmDelete(slot);
        }}
      >
        <p>Deleting {name} cannot be undone. Type the character&apos;s name to confirm.</p>
        <label htmlFor={`del-name-${slot}`}>Character Name</label>
        <input id={`del-name-${slot}`} value={typedName} onChange={(e) => setTypedName(e.target.value)} autoComplete="off" autoFocus />
        <label htmlFor={`del-pass-${slot}`}>Suicide Password</label>
        <p className="lobby-slot-note">Only if you set one with <code>set suicide</code>. Not your account password.</p>
        <input id={`del-pass-${slot}`} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
        {error && <p className="lobby-delete-error" role="alert">{error}</p>}
        <div className="lobby-slot-actions">
          <button type="submit" className="btn" disabled={!nameOk || busy}>
            Delete Character
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setDeleting(null)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  const retainedNote = <span className="lobby-slot-note">A new character here starts with what your last one left, such as its settings.</span>;

  // The character row (owner pick s786; a phone stacks it, owner pick s801): line 1 the name with its Heroes standing, line 2 "Race Class, level N · Place" (never
  // cut), Enter where it was, and a quiet Delete… at the row's far end (the same typed-name confirm).
  function renderRow(c: CharacterSummary) {
    if (c.name === undefined) {
      return (
        <li key={c.slot} className="lobby-slot lobby-hub-row lobby-slot-empty">
          <div className="lobby-hub-info">
            <p className="lobby-hub-l1"><strong>Slot {c.slot}</strong></p>
            <p className="lobby-hub-l2">Empty</p>
            {c.retained && retainedNote}
          </div>
          <button type="button" className="btn lobby-hub-enter" disabled={!!deletingAt} onClick={() => onEnter(c.slot)} aria-label={`Create Character in Slot ${c.slot}`}>
            Create Character
          </button>
          <span className="lobby-hub-end" />
        </li>
      );
    }
    const look = AVATARS_AVAILABLE && characters?.avatars === true ? lookOf(c.look) : null;
    const here = !!playing?.has(c.slot);
    const inRealm = here || !!c.online;
    const nameOk = typedName.trim().toLowerCase() === c.name.toLowerCase();
    const who = [c.race, c.className].filter(Boolean).join(" ");
    const detail = c.level !== undefined ? (who ? `${who}, level ${c.level}` : `level ${c.level}`) : who;
    const place = inRealm ? "In the Realm" : c.room;
    const standing = heroStanding(realm, c.name);
    return (
      <li key={c.slot} className={`lobby-slot lobby-hub-row${inRealm ? " in" : ""}`}>
        <div className="lobby-hub-info">
          {look && <Avatar look={look} name={c.name.trim()} size="base" scale={1} className="lobby-avatar" />}
          <div>
            <p className="lobby-hub-l1"><strong>{c.name}</strong>{standing && <span className="lobby-hub-standing">{standing}</span>}</p>
            <p className="lobby-hub-l2">
              {detail}
              {detail && place && " · "}
              {place && <span className={inRealm ? "lobby-hub-in" : undefined}>{place}</span>}
            </p>
          </div>
        </div>
        {here ? (
          <button type="button" className="btn btn-secondary lobby-hub-enter" onClick={() => onEnter(c.slot)} aria-label={`Switch to ${c.name}`}>
            Switch Character
          </button>
        ) : (
          <button type="button" className={`btn lobby-hub-enter${inRealm ? " btn-secondary" : ""}`} disabled={!!deletingAt} onClick={() => pick(c)} aria-label={`Enter as ${c.name}`}>
            Enter the Realm
          </button>
        )}
        <span className="lobby-hub-end">
          {onDelete && !inRealm && (
            <button type="button" className="link-btn lobby-hub-del" onClick={() => startDelete(c.slot)} aria-label={`Delete ${c.name}`}>
              Delete…
            </button>
          )}
        </span>
        {c.offline && (
          <button type="button" className="link-btn lobby-offline-link" onClick={() => setCardOpen(c.slot)}>
            Last Autopilot Run{c.offline.running ? " (still playing)" : ""}
          </button>
        )}
        {deleting === c.slot && deleteForm(c.slot, c.name, nameOk)}
      </li>
    );
  }

  if (manual.at !== null && !preview)
    return (
      <div className="auth-page help-page-wrap">
        <ManualPage section={manual.at} ctx={{ server: null, lazarus: lazarusManual }} onSection={manual.open} onBack={manual.back} onClose={manual.close} />
      </div>
    );

  if (helpTopic !== null && !desk)
    return (
      <div className="auth-page help-page-wrap">
        <HelpPage topic={helpTopic} fetchHelp={fetchHelp} fetchIndex={fetchHelpIndex} onTopic={openHelp} onBack={help.back} onClose={closeHelp} onManual={(id) => manual.open(id ?? "")} {...(preview?.view === "help" ? { preview: preview.text } : {})} />
      </div>
    );

  const cardChar = cardOpen !== null ? characters?.characters.find((c) => c.slot === cardOpen) : undefined;
  const offlineDialog = cardChar?.offline && cardChar.name !== undefined && (
    <OfflineCardDialog
      name={cardChar.name}
      card={cardChar.offline}
      onEnter={() => {
        setCardOpen(null);
        // runner-hangup-gear-recovery: the run's end (hung up where, or quit) reaches the entry's hang-up check.
        const o = cardChar.offline!;
        noteOfflineCard(cardChar.name!, { running: o.running, quit: o.quit, ...(o.leftIn ? { leftIn: o.leftIn } : {}) }, gameNow());
        onEnter(cardChar.slot, true);
      }}
      onBack={() => setCardOpen(null)}
    />
  );
  // Account or Contact; on a computer it also closes a Realm list or Help, which share the right pane.
  function openTab(t: "account" | "contact") {
    if (desk) {
      if (helpTopic !== null) closeHelp();
    } else setPhoneTab("menu");
    setTab(t);
  }
  const heading = (
    <>
      <p className="lobby-who">{lobbyHeading(username, left, reason)}</p>
      <LiveServerRates />
    </>
  );
  const notices = (
    <>
      {notice && <p className="lobby-notice" role="alert">{notice}</p>}
      {listError && (
        <div className="lobby-notice" role="alert">
          <p>Could not load your characters. {listError}</p>
          {onRetry && <button type="button" className="btn btn-secondary" onClick={onRetry}>Try Again</button>}
        </div>
      )}
      {recoveryCode && onRecoveryAck && <RecoveryCodeNotice code={recoveryCode} onAck={onRecoveryAck} />}
      {characters?.mustChangePassword && accountCall && tab !== "account" && (
        <div className="lobby-notice" role="alert">
          <p>The sysop reset your password: choose a new one before you play.</p>
          <div className="lobby-slot-actions">
            <button type="button" className="btn" onClick={() => openTab("account")}>Change Password…</button>
          </div>
        </div>
      )}
      {deletingAt && (
        <div className="lobby-notice lobby-deleting" role="alert">
          <p>Your account will be deleted on {fmtDate(deletingAt)}.</p>
          {cancelError && <p>{cancelError}</p>}
          <div className="lobby-slot-actions">
            {onCancelDeletion && (
              <button type="button" className="btn" disabled={cancelBusy} onClick={() => void cancelDeletion()}>
                Cancel Deletion
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={onSignOut}>
              Sign Out
            </button>
          </div>
        </div>
      )}
    </>
  );
  // Account and Message Sysop… close back to the characters (on a phone, the Characters screen: their button says so).
  const closePane = () => {
    setTab("characters");
    if (!desk) setPhoneTab("characters");
  };
  const accountPane = accountCall && (
    <AccountPanel call={accountCall} preview={previewAccount} onEmailInfo={onEmailStatus} onPasswordChanged={onPasswordChanged} onClose={closePane} onSignOut={onSignOut} onDeleted={(d) => onAccountDeleted?.(d)} />
  );
  const contactPane = accountCall && (
    <ContactSysop variant="picker" onSubmit={sendRequest} requests={requests} requestsError={requestsError} onClose={closePane} />
  );
  const characterList = (
    <>
      {emailStatus && accountCall && !emailDismissed && onEmailDismiss && (
        <EmailPrompt status={emailStatus} call={accountCall} onDismiss={onEmailDismiss} onStatus={onEmailStatus} />
      )}
      {characters?.privacyRequired !== undefined && accountCall ? (
        <PrivacyCard version={characters.privacyRequired} call={accountCall} onAccepted={() => onPrivacyAccepted?.()} />
      ) : (
        <button type="button" className="btn" onClick={() => onEnter()} autoFocus>
          Enter the Realm
        </button>
      )}
    </>
  );
  const contactLabel = (
    <>
      Message Sysop…{unreadReplies > 0 && <span className="notices-count" aria-label={`${unreadReplies} unread repl${unreadReplies === 1 ? "y" : "ies"}`}>{unreadReplies}</span>}
    </>
  );
  // With an account API, Sign Out lives in the Account pane (style guide §6); without one it stays here.
  const signOut = !accountCall && (
    <button type="button" className="btn btn-secondary" onClick={onSignOut}>
      Sign Out
    </button>
  );
  const footnote = (
    <p className="auth-footnote">
      <Link to="/privacy">Privacy Notice</Link>
      {" · "}
      <Link to="/about">About</Link>
    </p>
  );

  const rows = characters ? pickerRows(characters) : [];
  const charsSection = (
    <section className="lobby-hub-chars" aria-label="Your Characters">
      <h2 className="lobby-pane-title lobby-hub-title">
        Your Characters{characters && <span>{rows.filter((c) => c.name !== undefined).length} of {rows.length}</span>}
      </h2>
      {characters && !(characters.privacyRequired !== undefined && accountCall) ? (
        <>
          {emailStatus && accountCall && !emailDismissed && onEmailDismiss && (
            <EmailPrompt status={emailStatus} call={accountCall} onDismiss={onEmailDismiss} onStatus={onEmailStatus} />
          )}
          <ul className="lobby-slots lobby-hub-rows" aria-label="Characters">
            {rows.map(renderRow)}
          </ul>
        </>
      ) : (
        <div className="lobby-hub-solo">{characterList}</div>
      )}
    </section>
  );

  // On a computer (owner pick s786, "A, revised" with the gold; SYS-platform-beta/lobby-hub): the banner on its own row, then one
  // card: the menu bar (who is signed in; Help, Account, Message Sysop…), your characters on the left and the Realm open on the
  // right. Help, Account and Message Sysop… take the whole card; pressing one again (or Back to Characters) comes back.
  if (desk) {
    const pane = helpTopic !== null ? "help" : tab !== "characters" && accountCall ? tab : "characters";
    const backToCharacters = () => {
      setTab("characters");
      if (helpTopic !== null) closeHelp();
    };
    const toggleHelp = () => {
      if (pane === "help") return backToCharacters();
      setTab("characters");
      openHelp("");
    };
    const toggleTab = (t: "account" | "contact") => (pane === t ? backToCharacters() : openTab(t));
    return (
      <div className="auth-page lobby-desk">
        {offlineDialog}
        <header className="lobby-desk-banner">
          <SysopBanner wordmarkWidth={600} />
        </header>
        <div className="auth-card lobby lobby-desk-card">
          <nav className="lobby-menu" aria-label="Menu">
            <div className="lobby-menu-who">{heading}</div>
            <button type="button" className="btn btn-secondary" aria-pressed={pane === "help"} onClick={toggleHelp}>
              Help
            </button>
            {accountCall && (
              <>
                <button type="button" className="btn btn-secondary" aria-pressed={pane === "account"} onClick={() => toggleTab("account")}>Account</button>
                <button type="button" className="btn btn-secondary" aria-pressed={pane === "contact"} onClick={() => toggleTab("contact")}>
                  {contactLabel}
                </button>
              </>
            )}
            {signOut}
          </nav>
          <div className="lobby-desk-notices">{notices}</div>
          {pane === "characters" ? (
            <div className="lobby-hub">
              {charsSection}
              <LobbyRealmPane lists={realm} initial={listPreview} together />
            </div>
          ) : (
            <section className="lobby-main">
              {pane === "help" ? (
                <HelpPage topic={helpTopic ?? ""} fetchHelp={fetchHelp} fetchIndex={fetchHelpIndex} onTopic={openHelp} onBack={help.back} onClose={backToCharacters} onManual={(id) => manual.open(id ?? "")} {...(preview?.view === "help" ? { preview: preview.text } : {})} />
              ) : pane === "account" ? (
                accountPane
              ) : (
                contactPane
              )}
            </section>
          )}
        </div>
        {footnote}
      </div>
    );
  }

  // A phone, tablet or narrow window (owner pick s801, "B"): one screen at a time, chosen from the bar at the bottom. Help is its own
  // page (back comes here); Account and Message Sysop… open inside Menu, and their Close comes back to it.
  const count = realmCount(realm);
  const goTo = (t: "characters" | "realm" | "menu") => {
    setPhoneTab(t);
    setTab("characters");
  };
  const bar: { id: "characters" | "realm" | "menu"; label: string; icon: "person" | "people" | "menu" }[] = [
    { id: "characters", label: "Characters", icon: "person" },
    { id: "realm", label: "The Realm", icon: "people" },
    { id: "menu", label: "Menu", icon: "menu" },
  ];
  return (
    <div className="auth-page lobby-desk lobby-phone">
      {offlineDialog}
      {phoneTab === "characters" && (
        <header className="lobby-desk-banner">
          <SysopBanner />
        </header>
      )}
      <div className="auth-card lobby lobby-desk-card">
        {phoneTab === "characters" && (
          <>
            <div className="lobby-phone-who">{heading}</div>
            <div className="lobby-desk-notices">{notices}</div>
            {charsSection}
          </>
        )}
        {phoneTab === "realm" && <LobbyRealmPane lists={realm} initial={listPreview} />}
        {phoneTab === "menu" &&
          (tab === "account" && accountCall ? (
            <section className="lobby-main">{accountPane}</section>
          ) : tab === "contact" && accountCall ? (
            <section className="lobby-main">{contactPane}</section>
          ) : (
            <nav className="lobby-phone-menu" aria-label="Menu">
              <div className="lobby-menu-who">{heading}</div>
              <button type="button" className="btn btn-secondary" onClick={() => openHelp("")}>
                Help
              </button>
              {accountCall && (
                <>
                  <button type="button" className="btn btn-secondary" onClick={() => openTab("account")}>Account</button>
                  <button type="button" className="btn btn-secondary" onClick={() => openTab("contact")}>
                    {contactLabel}
                  </button>
                </>
              )}
              {signOut}
            </nav>
          ))}
      </div>
      {footnote}
      <nav className="lobby-bar" aria-label="Lobby">
        {bar.map((b) => (
          <button key={b.id} type="button" aria-pressed={phoneTab === b.id} onClick={() => goTo(b.id)}>
            <Icon name={b.icon} size={24} />
            <span>{b.label}</span>
            {b.id === "realm" && count !== null && <b className="lobby-bar-count" aria-label={`${count} in the Realm`}>{count}</b>}
            {b.id === "menu" && unreadReplies > 0 && <b className="lobby-bar-count" aria-label={`${unreadReplies} unread repl${unreadReplies === 1 ? "y" : "ies"}`}>{unreadReplies}</b>}
          </button>
        ))}
      </nav>
    </div>
  );
}
