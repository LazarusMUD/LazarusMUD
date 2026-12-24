import type { PendingCredentials } from "../auth/AuthContext.js";
import type { OfflineCard } from "@lazarus/automation/nav/offlineCard";
import type { CharactersMessage, WorldKindNames } from "@lazarus/protocol/messages";

/**
 * What a connection is and what the server's lobby and account answers hold, as the page reads them.
 * Moved whole out of `useGameConnection.ts` (`SYS-platform-beta/hot-file-splits-second-tier`); types only.
 */

export type ConnectionState =
  | { status: "idle" }
  | { status: "authenticating" }
  /**
   * Signed in, not in the game (the lobby). `left`: the player came back from the game, so the slot list is refetched.
   * `reason` says why: "quit" (default when `left`), "death" (the character is gone), "back" (left the creation wizard),
   * "refused" (entering was refused: `notice` has the server's text), "offline" (the character has an offline run going or an
   * unseen report: `offlineSlot` is its slot, null when the server did not say; the picker opens its card).
   */
  | { status: "lobby"; left: boolean; reason?: LobbyReason; notice?: string; offlineSlot?: number | null }
  /** `resumed`: this socket is an automatic resume after a drop (the same character): the view keeps its game state. */
  | { status: "connected"; ws: WebSocket; resumed?: boolean }
  /**
   * SYS-platform-beta/edge-restart-without-drop (C3): the world is restarting behind the edge. The socket stays open; when the
   * engine is back the hook resumes on it and goes `connected` with `resumed`. `notSent`: a command typed meanwhile was not sent.
   */
  | { status: "restarting"; ws: WebSocket; notSent?: boolean }
  | { status: "disconnected" }
  | { status: "error"; message: string; /** The stored token or password is no longer usable: back to the login page. */ signInAgain?: boolean };

/** One slot of the account's picker, as the server sent it (net/protocol.ts `CharacterSummary`). No `name` = an empty slot. */
export interface CharacterSummary {
  slot: number;
  name?: string;
  race?: string;
  className?: string;
  level?: number;
  room?: string;
  retained: boolean;
  /** In the game now (on any device, or held in reconnect grace). */
  online?: boolean;
  /** The avatar's look (net/protocol.ts `AvatarLook`); read through `lookOf`. */
  look?: unknown;
  /** The character's last offline run (ADR-0027 amended s353), going or ended; the picker's card. */
  offline?: OfflineCard;
}

/** The account's slots (net/protocol.ts `CharactersMessage`). */
export interface CharacterList {
  slots: number;
  characters: CharacterSummary[];
  /** How many of the account's characters may be in the game at once (CHARSONLINE); absent from an older server. */
  onlineCap?: number;
  /** ISO time the account's 7-day deletion grace ends; present only while a deletion is scheduled. */
  deletingAt?: string;
  /** Closed requests whose reply has not been viewed (absent when none). */
  unreadReplies?: number;
  /** The sysop reset the password: a new one must be chosen (Account, Change password) before entering. */
  mustChangePassword?: boolean;
  /** SYS-platform-beta/privacy-story: the notice version this account has not accepted yet; the picker asks before entering. */
  privacyRequired?: number;
  /** The server has avatars (s380); absent (an older engine) = off. */
  avatars?: boolean;
  /** Offline play is on (OFFPLAY; ws-hidden-drop-keep-playing): the sleep notice names Keep playing. Absent = off. */
  offline?: boolean;
}

/** `emailStatus` (email pack on): the account's own address, whether it is verified, and the news opt-in. */
export interface EmailStatus {
  address: string | null;
  verified: boolean;
  notices: boolean;
  /** The server needs an address on every account (email-mode-choice); a lobby prompt then never says one is optional. */
  required?: boolean;
  /** An address change waiting for its 6-digit code (SYS-platform-beta/email-code-signup); the old address stays until then. */
  pending?: EmailPending | null;
}

/** The new address a code was mailed to, and when that code stops working (epoch ms). */
export interface EmailPending {
  address: string;
  expiresAt: number;
}

/** Contact-the-sysop kinds (net/protocol.ts, account-settings.md §7). */
export type RequestKind = "account" | "password" | "player" | "other";

/** `accountAck` (the answer to an `account`/`recover` request; `text` is ready to show). */
export interface AccountAck {
  action: string;
  ok: boolean;
  text: string;
  id?: number;
  deletingAt?: string;
}

export interface AccountDevice {
  id: string;
  label: string;
  createdAt: string | number;
  lastUsedAt: string | number;
  current: boolean;
  /** When a "Keep me signed in" device's kept sign-in ends (epoch ms); null or absent when it is not kept. */
  keptUntil?: number | null;
}

/** `accountInfo`. Times are ISO strings (epoch ms is also accepted by the formatters). */
export interface AccountInfo {
  name: string;
  createdAt: string | number;
  lastSignInAt: string | number | null;
  slots: number;
  characters: { slot: number; name: string; level: number; minutes: number }[];
  hasRecoveryCode: boolean;
  deletingAt: string | null;
  devices: AccountDevice[];
  /** Email pack: null when the pack is off (the panel hides the section). */
  /** `required` (email-mode-choice): the server needs an address on every account, so there is no Remove. */
  email?: { packOn: boolean; address: string | null; verified: boolean; notices: boolean; required?: boolean; pending?: EmailPending | null } | null;
  /** Closed requests whose reply the player has not viewed yet (absent on an older server). */
  unreadReplies?: number;
}

export interface PlayerRequestItem {
  id: number;
  /** "bug": one of the account's bug reports (bug-report-lifecycle), listed with the requests. */
  kind: RequestKind | "bug";
  text: string;
  createdAt: string | number;
  status: "open" | "closed";
  closedAt: string | number | null;
  /** The sysop's answer; empty while open, or when it was closed without one. */
  reply?: string;
}

/** What one account exchange collected: the refusal, or whichever of ack / info / requests / recovery code came back. */
export interface AccountReply {
  error?: string;
  ack?: AccountAck;
  info?: AccountInfo;
  requests?: PlayerRequestItem[];
  recoveryCode?: string;
  /** SYS-platform-beta/privacy-story: the `accountExport` payload (everything kept about the account). */
  exportData?: Record<string, unknown>;
}

/** The server's refusal for a dead (revoked or expired) token on a lobby request (engine net/server.ts SESSION_EXPIRED). */


export type LobbyReason = "quit" | "death" | "back" | "refused" | "offline";

/** A realm view the main menu offers (net/protocol.ts `MenuView`). */
export type RealmView = "topten" | "gangs" | "who" | "help" | "helpindex";

/** The realm view's list as data (engine net/protocol.ts `MenuRows`, SYS-platform-beta/picker-native-views). */
export interface ToptenRow { rank: number; name: string; className: string; gang: string; edited: boolean; bot?: true }
export interface GangRow { rank: number; name: string; leader: string; members: number; created: string; exp?: string; times?: number; overexp?: string }
export interface WhoRow { word: string; level: number; name: string; title: string; gossipOff: boolean; gang: string; edited: boolean; bot?: true }
export type RealmRows =
  | { view: "topten"; rows: ToptenRow[] }
  | { view: "gangs"; showExp: boolean; rows: GangRow[] }
  | { view: "who"; rows: WhoRow[] }
  /** The Help search's topics (client-help-unified; engine `HelpIndexRow`): not a realm view page. */
  | { view: "helpindex"; topics: { query: string; keywords: string; text: string }[]; classes?: { id: number; name: string }[]; kindNames?: WorldKindNames };

/** The realm views that are page lists (the picker's Top ten, Top gangs, Who). */
export type RealmListRows = Exclude<RealmRows, { view: "helpindex" }>;

export type RealmViewReply = { ok: true; text: string; rows?: RealmRows } | { ok: false; error: string };

export interface ConnectionCredentials {
  getCredentials: () => PendingCredentials | null;
  clearCredentials: () => void;
  /** A new account's recovery code from a sign-up that finished on the login page (email code); shown once. */
  getRecoveryCode?: () => string | null;
  clearRecoveryCode?: () => void;
}
