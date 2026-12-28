import type { GearLook } from "./gearLook.js";
import type { SettingsClientMessage, SettingsServerMessage } from "./clientSettings.js";

/** One command code and the words a world's parser takes for it (engine shared/commandTable.ts `CommandWords`). */
export interface OriginalsCommandWords {
  code: number;
  spellings: string[];
  prefixForms?: string[];
  anyAfter?: { stem: string; count: number }[];
}

export interface StatRange {
  current: number;
  /** Floor the editor may not go below (= the racial base in creation; the CURRENT
   *  natural stat in train mode, since banked CP is spent up, never refunded down). */
  min: number;
  /** Racial base — the anchor the CP-cost tiers are measured from (every 10 points
   *  above base is the next, pricier tier). In creation this equals `min`; in train
   *  mode `min` has moved up to `current` but tiers still count from `base`. */
  base: number;
  max: number;
}

export interface StatEditorMessage {
  type: "statEditor";
  mode: "creation" | "train";
  givenName: string;
  familyName: string;
  gender: number;
  race: string;
  class: string;
  cpLeft: number;
  /**
   * Train mode: the last name stays editable (SYS-character-creation/train-stats-last-name); the field's refusals need
   * BLANK_LASTNAME_ALLOWED and the D-009 floor. Absent in creation mode.
   */
  familyRules?: { blankAllowed: boolean; minLength: number };
  stats: {
    str: StatRange;
    int: StatRange;
    wil: StatRange;
    agi: StatRange;
    hea: StatRange;
    chr: StatRange;
  };
  appearance: {
    hairLength: string[];
    hairColor: string[];
    eyeColor: string[];
    /**
     * The character's saved looks, the form's starting answers (`edit_character_stats`, fills HAIR_LEN/HAIR_COL
     * EYE_COL from the record; SYS-character-creation/train-stats-looks). Absent in creation mode.
     */
    current?: { hairLength: string; hairColor: string; eyeColor: string };
  };
}

export interface StatEditorSubmission {
  type: "statEditorSubmit";
  givenName: string;
  familyName: string;
  gender: number;
  stats: { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
  hairLength: string;
  hairColor: string;
  eyeColor: string;
}

export interface CreationRaceOption {
  id: number;
  name: string;
  description: string;
  baseStats: { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
  maxStats: { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
  statPointPool: number;
  hpPerLevel: number;
  expModifier: number;
  /** SYS-platform-beta/creation-race-abilities: the race help page's Abilities column, word for word ("Night Vision", "MagicRes+10", "None."). Absent when the data has no page. */
  abilities?: string[];
  /** The footnote an asterisked ability points to, as the page prints it ("*read text"). */
  abilitiesNote?: string;
  /** The race help page's lore, word for word; paragraphs split by a blank line. */
  lore?: string;
}

export interface CreationClassOption {
  id: number;
  name: string;
  description: string;
  hpPerLevel: number;
  /** The extra random HP a level can add on top of `hpPerLevel` (the game's help shows "HP/Level: 6-10"). */
  maxHpPerLevel: number;
  combatMultiplier: number;
  expModifier: number;
  castingType: number;
  spellMultiplier: number;
  weaponType: number;
  armourType: number;
  // F-114: whether this class is creatable in the current playable slice. The server
  // sends ALL classes; the client greys out (`available === false`) the withheld ones.
  available?: boolean;
  /** The class help page's `Abilities:` items, word for word ("Stealth", "Lockpicking."). Absent when the data has no page. */
  abilities?: string[];
  /** The class help page's lore, word for word. */
  lore?: string;
}

/**
 * The character is gone (a final death, REROLL, a deleting SUICIDE): vanilla puts the channel back at its main menu (`prf_menu`,
 * ), which is the web picker (D-021, ADR-0024). The socket stays open for the round's tail; the client
 * shows its death sheet and returns to the picker when the player leaves it.
 */
export interface CharacterLostMessage {
  type: "characterLost";
}

/** The picker's realm views: the vanilla main menu's T, G and W/S entries and H with its topic line, as the DLL prints them. */
export type MenuView = "topten" | "gangs" | "who" | "help" | "helpindex";

/** The answer to a `menu` request: the text the main-menu entry prints, ANSI colours included. */
export interface MenuTextMessage {
  type: "menuText";
  view: MenuView;
  text: string;
  /**
   * The same list as data (SYS-platform-beta/picker-native-views, ADR-0021: the client draws it as a page, never more than the
   * text says). Absent for help, and for gangs when no gang is listed (the text then says so).
   */
  rows?: MenuRows;
}

/** One `display_only_topten` row: rank kept when a class-0 entry is skipped; gang "None" when the character has none. */
export interface ToptenMenuRow {
  rank: number;
  name: string;
  className: string;
  gang: string;
  edited: boolean;
  /** ADR-0031 d3: a bot's row (the client's BOT badge); absent for a player. */
  bot?: true;
}

/** One `display_a_top_gang` row; `exp` / `overflows` / `overexp` only when the experience column shows (EXPTOPGANG). */
export interface GangMenuRow {
  rank: number;
  name: string;
  leader: string;
  members: number;
  /** `ncedat`: DD/MM/YY. */
  created: string;
  exp?: string;
  /** The "(N times)" overflow count line (N already +1), when the record has one. */
  times?: number;
  /** The "+N" overflow experience line. */
  overexp?: string;
}

/** One fantasy-style `who` row: `level` picks the reputation word's colour (legalcolors[]). */
export interface WhoMenuRow {
  word: string;
  level: number;
  name: string;
  title: string;
  gossipOff: boolean;
  gang: string;
  edited: boolean;
  /** ADR-0031 d3: a bot's row (the client shows a BOT badge); absent for a player. */
  bot?: true;
}

export type MenuRows =
  | { view: "topten"; rows: ToptenMenuRow[] }
  | { view: "gangs"; showExp: boolean; rows: GangMenuRow[] }
  | { view: "who"; rows: WhoMenuRow[] }
  /**
   * `classes`: the world's classes (id + the name the game prints), so the Help page's class advice keys on the class id and
   * names it in the world's word (SYS-platform-beta/client-class-gates-by-id). Absent from an older server.
   */
  | { view: "helpindex"; topics: HelpIndexRow[]; classes?: { id: number; name: string }[]; kindNames?: WorldKindNames };

/**
 * SYS-platform-beta/client-help-unified: one game help topic for the client's Help search. `query` is what the help prompt takes to
 * show this topic first (`ljnsame` order); `text` is what that prints with no character loaded, word for word. `keywords` is the
 * topic string, used only to rank a search (vanilla matches typed text against it too); the client never shows it.
 */
export interface HelpIndexRow {
  query: string;
  keywords: string;
  text: string;
}

export interface CreationStartMessage {
  type: "creationStart";
  accountName: string;
  /** The server shows avatars (SYS-platform-beta/avatars-wizard-flag): a creation socket gets no `characters` or `serverOptions`. */
  avatars?: boolean;
  races: CreationRaceOption[];
  classes: CreationClassOption[];
  appearance: {
    hairLength: string[];
    hairColor: string[];
    eyeColor: string[];
  };
  /** The form's starting answers: the slot's permanent record, else the user-id and the first look words (world/retainedExp.ts `creationDefaults`). */
  defaults: { givenName: string; familyName: string; hairLength: string; hairColor: string; eyeColor: string };
  /**
   * SYS-platform-beta/world-magic-armour-kinds: the world's word for every magic kind (a class's `castingType`) and armour kind (its
   * `armourType`), the vanilla word where the world renames none. Absent from an older server: the client's own words.
   */
  kindNames?: WorldKindNames;
}

/** A world's words for the game's fixed sets, slot by slot (engine originals/worldNames.ts). */
export interface WorldKindNames {
  magic: { value: number; name: string }[];
  armour: { value: number; name: string }[];
  /** SYS-platform-beta/world-enum-names: the class weapon kinds (weaponclasses[], WCLS_ 0-9), the wizard's Weapons word. Absent from an older server. */
  weapons?: { value: number; name: string }[];
  /**
   * SYS-platform-beta/world-stat-names: the six stats by their statnames slot (game-model STAT_SLOT_KEY: 1 str, 2 agi, 3 hea,
   * 4 int, 5 wil, 6 chr), each with its long word and its short one for narrow cells. Absent from an older server.
   */
  stats?: { value: number; name: string; short: string }[];
}

export interface CreationSubmitMessage {
  type: "creationSubmit";
  raceId: number;
  classId: number;
  lawful: boolean;
  givenName: string;
  familyName: string;
  gender: number;
  stats: { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
  hairLength: string;
  hairColor: string;
  eyeColor: string;
  /** The avatar's cosmetic pick, stored with the character (avatar-cosmetics-format): a facial-hair style
   *  (player/avatarCosmetics.ts `BEARDS`, absent = the race default). */
  beard?: string;
}

/**
 * Client-UI capability flags (client-ui-spec §6); derived in `net/capabilities.ts`. The client
 * keeps the same list in `web-client/src/actions/catalog.ts` (`capabilities.test.ts` checks).
 */
export const CAPABILITIES = ["stealth", "spells", "picklock", "meditate", "martial"] as const;
export type Capability = (typeof CAPABILITIES)[number];

/**
 * Who the player can see in their room (client-ui-spec §6.4), from the same source as the
 * "Also here:" line (`commands/look.ts` `roomOccupants`, `net/occupants.ts`). Names are the ones
 * the line prints and the target matcher accepts, in line order, duplicates kept. Client UI only:
 * excluded from transcripts.
 */
export interface OccupantsMessage {
  type: "occupants";
  players: string[];
  monsters: string[];
  /** Index into `monsters` of the one the player is attacking (`combatTarget`), when it is listed. */
  fighting?: number;
  /** Indexes into `monsters` of those that may attack the player (`mayAttack`): the rest never start a fight with them. */
  hostile: number[];
  /**
   * One per `players` entry, in order (SYS-platform-beta/avatar-others-look): what `look <player>` would show of them
   * (net/selfView.ts `othersLook`), null for a shadowy figure or a text-block description (drawn as a silhouette). Absent
   * while avatars are off (platform/avatarsFolder.ts `avatarsOn`, SYS-platform-beta/avatars-server-toggle).
   */
  looks?: (AvatarLook | null)[];
}

/**
 * SYS-platform-beta/avatar-others-look: the player just looked at a player (`look <player>` printed their description). The
 * client shows that avatar beside the terminal. `look` is `othersLook` (null = a silhouette). Client UI only.
 */
export interface LookAtMessage {
  type: "lookAt";
  /** The full name the description's header prints (`[ Given Family ]`), shown with a silhouette too. */
  name: string;
  look: AvatarLook | null;
}

/**
 * SYS-platform-beta/session-token: the reconnect credential. Sent after every successful `auth` (login, or the
 * account step of `create`) and every `resume`; a `resume` rotates it, so the client keeps only the newest one.
 * The client stores this, never the password. `expiresAt` is epoch milliseconds.
 */
/**
 * SYS-platform-beta/account-characters-model (ADR-0024): the account's character slots, sent to the lobby (the picker) before its
 * socket closes. `slots` is the CHARSLOTS cap. Only slots that hold a character or a record for the next one are listed; a slot
 * with `retained` and no name is empty but keeps what a final death left (kept exp, evil points, settings) for its next character.
 */
export interface CharactersMessage {
  type: "characters";
  slots: number;
  /** The CHARSONLINE cap: how many of the account's characters may be in the game at once (ADR-0024). */
  onlineCap: number;
  characters: CharacterSummary[];
  /** SYS-platform-beta/avatars-server-toggle: avatars are on (the switch and an installed pack); off, no `look` is sent. */
  avatars: boolean;
  /**
   * OFFPLAY: offline play (Autopilot) is on, so the client's sleep notice and manual can name it
   * (SYS-platform-beta/offline-intentional-only). Whether this account may use it now is the `offline` `status` reply.
   */
  offline: boolean;
  /** The account is in its deletion grace until then (ISO); entering a character is refused. */
  deletingAt?: string;
  /** s298: closed requests whose reply the player has not viewed (present only when > 0); the picker's badge on "Contact the sysop". */
  unreadReplies?: number;
  /** s302 (audit gap 3): the password is a sysop's temporary one; entering is refused until the player chooses a new one. */
  mustChangePassword?: boolean;
  /**
   * SYS-platform-beta/privacy-story: the account has not accepted this version of the privacy notice; entering is refused until
   * it sends `account` `acceptPrivacy` with this version (asked once, again only when the notice changes).
   */
  privacyRequired?: number;
}

export interface CharacterSummary {
  slot: number;
  name?: string;
  race?: string;
  className?: string;
  level?: number;
  /** The room it last left the game in. */
  room?: string;
  retained: boolean;
  /** In the game now (its link up, or held by the reconnect grace). */
  online?: boolean;
  /** What the picker's avatar is drawn from (SYS-platform-beta/avatar-compositor). */
  look?: AvatarLook;
  /**
   * The character's last offline run (ADR-0027 amended s353), going or ended: the card the picker shows before entering
   * when it is going or not yet seen, and on asking any time after.
   */
  offline?: import("./offlineCard.js").OfflineCard;
}

/**
 * The character's own appearance for the client's avatar (SYS-platform-beta/avatar-compositor): the creation words the
 * player chose (the same ones `look` at them prints) and the facial-hair pick, a client cosmetic. The player's own data: chrome.
 */
export interface AvatarLook {
  race: string;
  className: string;
  hairLength: string;
  hairColor: string;
  eyeColor: string;
  /** The creation gender (avatar-gender-build: a slightly different build). */
  gender: "male" | "female";
  /** A `BEARDS` word (player/avatarCosmetics.ts), absent = the race default. */
  beard?: string;
  /** What the character wears and wields, as the avatar draws it (player/avatarGear.ts; avatar-gear-live). Absent = nothing. */
  gear?: GearLook[];
  /** Another player's full name, the sprite's seed (avatar-others-look); the client's own look uses the `self` name. */
  name?: string;
}

/**
 * SYS-platform-beta/account-settings + player-requests (mmud/docs/ideas/account-settings.md §7). From the picker it carries the
 * stored `name` + `token` (checked, not rotated; the socket closes after the reply). In the game only `request` / `requests` / `requestsSeen` work,
 * on the signed-in socket without name/token.
 */
export interface AccountMessage {
  type: "account";
  name?: string;
  token?: string;
  action: "info" | "changePassword" | "signOutOthers" | "revokeDevice" | "newRecoveryCode" | "deleteAccount" | "cancelDelete" | "requests" | "requestsSeen" | "request"
    | "setEmail" | "confirmEmail" | "resendEmailCode" | "cancelEmailChange" | "setNotices" | "removeEmail" | "acceptPrivacy" | "exportData";
  /** `confirmEmail` (SYS-platform-beta/email-code-signup): the 6-digit code mailed to the new address. */
  code?: string;
  /** `acceptPrivacy` (SYS-platform-beta/privacy-story): the notice version the player ticked. */
  version?: number;
  password?: string;
  /** `setEmail` (SYS-platform-beta/email-pack): the new address; `password`: the password in use now. */
  email?: string;
  /** `setNotices`: opt in or out of notices (needs a verified address). */
  on?: boolean;
  newPassword?: string;
  device?: string;
  confirmName?: string;
  kind?: "account" | "password" | "player" | "other";
  text?: string;
  contact?: string;
  /** `requestsSeen` (in the game only): the `mark` of every answer the player cleared from Notices. */
  marks?: string[];
}

export interface AccountAckMessage {
  type: "accountAck";
  action: string;
  ok: boolean;
  text: string;
  id?: number;
  deletingAt?: string;
  /** account-stay-signed-in: sign out others / a password change ended this device's kept sign-in; bind this for a fresh one. */
  keepGrant?: string;
}

export interface AccountInfoMessage {
  type: "accountInfo";
  name: string;
  createdAt: string;
  lastSignInAt: string | null;
  slots: number;
  characters: { slot: number; name: string; level: number; minutes: number }[];
  hasRecoveryCode: boolean;
  deletingAt: string | null;
  devices: { id: string; label: string; createdAt: string; lastUsedAt: string; current: boolean; keptUntil: number | null }[];
  /** SYS-platform-beta/email-pack: null = the pack is off. */
  /** `required` (email-mode-choice): change only, no remove. */
  email: { packOn: boolean; address: string | null; verified: boolean; notices: boolean; required?: boolean; pending?: PendingEmailChange | null } | null;
  /** s298: closed requests whose reply the player has not viewed yet. */
  unreadReplies: number;
}

/** SYS-platform-beta/email-pack: after `session` while the pack is on. Only ever sent to the account's own socket. */
export interface EmailStatusMessage {
  type: "emailStatus";
  address: string | null;
  verified: boolean;
  notices: boolean;
  /** SYS-platform-beta/email-mode-choice: the server needs an address on every account (change only, no remove). */
  required?: boolean;
  /** SYS-platform-beta/email-code-signup: an address change waiting on its code; the current address stays until then. */
  pending?: PendingEmailChange | null;
}

/** SYS-platform-beta/email-code-signup: the new address and when its current code dies (ms). */
export interface PendingEmailChange {
  address: string;
  expiresAt: number;
}

/**
 * SYS-platform-beta/email-code-signup (mmud/docs/ideas/platform-audit.md "Protocol (s409, as built)"): the code step opened,
 * or a new code went out; then the socket closes. `email` null (sign-in only) = no address on file: ask for one.
 */
export interface CodeSentMessage {
  type: "codeSent";
  purpose: "signup" | "signin";
  ticket: string;
  email: string | null;
  expiresAt: number | null;
}

/** The code step's refusal (or a `cancel`'s ok); then the socket closes. `dead` = the ticket is gone: back to the form. */
export interface CodeAckMessage {
  type: "codeAck";
  ok: boolean;
  text: string;
  dead?: true;
}

/** Shown once: after sign-up (before `session`), on "new code", and after a recovery. */
export interface RecoveryCodeMessage {
  type: "recoveryCode";
  code: string;
}

export interface PlayerRequestsMessage {
  type: "playerRequests";
  items: { id: number; kind: string; text: string; createdAt: string; status: "open" | "closed"; closedAt: string | null; reply: string }[];
}

/**
 * SYS-platform-beta/player-request-replies (s298): the sysop closed one of this account's requests. Sent to each live game
 * session when it happens, and on game entry one for each reply still unseen, oldest first. `unread` = closed requests not yet viewed.
 */
export interface RequestAnsweredMessage {
  type: "requestAnswered";
  id: number;
  unread: number;
  /** bug-report-lifecycle: "bug" when it is a bug report that was dealt with (else a request). */
  kind?: "bug";
  /**
   * wording-polish (audit gap 21): what happened, so the notice says it. "answered" = closed with a reply, "closed" = closed
   * without one (a bug report: dealt with), "reopened" = the sysop opened a closed request again.
   */
  outcome: "answered" | "closed" | "reopened";
  /** Names this one answer (a later close of the same request has another). The client sends it back in `requestsSeen`. */
  mark?: string;
}

/**
 * SYS-platform-beta/request-notices-clear-everywhere: the account has seen these answers, on whichever character. Sent to each
 * of its live game sessions, which drop those notices. No `marks` = every answer sent so far (My Requests was opened).
 */
export interface RequestsSeenMessage {
  type: "requestsSeen";
  marks?: string[];
  /** Closed requests still not viewed: an answer that crossed the clear is counted here. */
  unread: number;
}

export interface SessionMessage {
  type: "session";
  token: string;
  expiresAt: number;
  /** SYS-platform-beta/auth-account-lockout-dos: this device's key for the account (platform/deviceKey.ts); sent on a password `auth`. */
  deviceKey?: string;
  /**
   * SYS-platform-beta/account-stay-signed-in: the sign-in asked to be kept on this device. One use within a minute: the page
   * posts it to /auth/device, which sets the device cookie.
   */
  keepGrant?: string;
}

/** SYS-platform-beta/tester-intake: the answer to a `bugReport`. `id` is the stored report's number when `ok`. */
export interface BugReportAckMessage {
  type: "bugReportAck";
  ok: boolean;
  id?: number;
  text: string;
  /** Echo of the `bugReport` ref, so a client with two reports in flight can tell the answers apart. */
  ref?: string;
}

/**
 * SYS-platform-beta/tester-intake: a tester's bug report. Platform chrome, not a game command (the typed line
 * `/name text` is vanilla telepathy, so no in-game verb can carry it). The server attaches its own snapshot
 * (character state, recent output and input); `client` is what only the browser knows.
 */
export interface BugReportMessage {
  type: "bugReport";
  text: string;
  /** Client-chosen tag echoed in the ack (SYS-platform-beta/bug-outbox-ack-race). */
  ref?: string;
  client?: {
    skin?: string;
    viewport?: string;
    userAgent?: string;
    build?: string;
    /** The last lines the terminal showed, as the tester saw them (plain text). */
    recentLines?: string[];
    /**
     * SYS-platform-beta/bug-report-automation-state: what the page's drivers were doing (web-client
     * components/bugReportAutomation.ts); the server keeps only its known keys (platform/bugReports.ts `automationPart`).
     */
    automation?: unknown;
    /** Set together: the report was written while the game was unreachable and sent on reconnect (ISO, the player's clock). */
    queued?: boolean;
    writtenAt?: string;
  };
}

/**
 * SYS-character-creation/name-guidance: the wizard asks for the server's name verdict while the player types
 * (D-002 presentation; the verdict is the same `validateName` + uniqueness check the submit runs).
 */
export interface NameCheckMessage {
  type: "nameCheck";
  givenName: string;
  familyName: string;
}

/** The answer to a `nameCheck`. It echoes the names so the client can drop a stale answer. */
export interface NameCheckResultMessage {
  type: "nameCheckResult";
  givenName: string;
  familyName: string;
  ok: boolean;
  /** Each name's refusal: the vanilla text verbatim, and ours (D-002) in plain words where it doesn't say why. */
  given?: { error: string; hint?: string };
  family?: { error: string; hint?: string };
  /** The stored form ("Kicx cik") when `ok`. */
  fullName?: string;
}

/**
 * SYS-platform-beta/who-autorefresh: everyone in the game, as `who` lists them (`whoEntries`), for the
 * Adventurers panel. Platform chrome, like `occupants`: pushed on change, so no `who` command (which would
 * drop the player out of hiding, F-112) is ever sent for it.
 */
export interface OnlineMessage {
  type: "online";
  /** `bot` (ADR-0031 d3, SYS-platform-beta/bots-label): a bot's entry, for the client's BOT badge; absent for a player. */
  players: { word: string; name: string; title: string; bot?: true }[];
}

/**
 * SYS-platform-beta/client-group-panel: what PARTY would print (`_DISPLAY_PARTY`, commands/party.ts `partyView`), for the
 * client's group panel. Platform chrome, like `online`: pushed when it changes, so no PARTY is ever sent for it. Each row is
 * a member's name, class, H% and M%/K% (null when 0), P, R/M and rank, or an invitee's name and class.
 */
export interface PartyMessage {
  type: "party";
  /** The given name of the player this one follows (from PARTY's own line about it). */
  following: string | null;
  members: (
    | {
        name: string;
        className: string;
        invited: false;
        mana: { kind: "M" | "K"; pct: number } | null;
        hpPct: number;
        poisoned: boolean;
        state: "R" | "M" | null;
        /** 0 mid, 1 front, 2 back. */
        rank: 0 | 1 | 2;
        /** ADR-0031 d3: a bot (the client's BOT badge); absent for a player. */
        bot?: true;
      }
    | { name: string; className: string; invited: true; bot?: true }
  )[];
  /** v15-party-verbs: my own rank (0 mid, 1 front, 2 back), the rank PARTY prints on my own row. Absent from older servers. */
  rank?: 0 | 1 | 2;
  /** party-own-card-poison-mark: my own poison flag (player+0xbe), the P PARTY prints on my own row. Absent from older servers. */
  poisoned?: boolean;
}

/**
 * The room the player is in, by its DAT map and room number: the client's map places the player from this rather than
 * guessing from the room name. Platform chrome, pushed before a prompt when it changes.
 */
export interface RoomMessage {
  type: "room";
  map: number;
  room: number;
}

/**
 * The rooms the character has been in (SYS-platform-beta/visited-rooms-tracking), for the client's map labels. Platform
 * chrome, excluded from transcripts. The first one on a socket is `full`: `maps` is `{ map: base64 }`, bit `r` of a map's
 * bytes (byte `r >> 3`, bit `r & 7`) is room `r`. After that, `add` lists `[map, room]` pairs first entered since, before a
 * prompt.
 */
export type VisitedMessage =
  | { type: "visited"; full: true; maps: Record<string, string> }
  | { type: "visited"; full: false; add: [number, number][] };

/**
 * The coins the player carries, by type: the client's Pack wealth stays right after a deposit, withdrawal, pickup or
 * purchase without an `i`. Platform chrome, pushed before a prompt when it changes.
 */
export interface PurseMessage {
  type: "purse";
  copper: number;
  silver: number;
  gold: number;
  platinum: number;
  runic: number;
}

/**
 * The experience bar: the numbers `exp` prints (commands/exp.ts `expProgress`). Platform chrome, like `online`:
 * pushed before a prompt when they change, so the bar is right from sign-in without an `exp` in the terminal.
 */
export interface ExpMessage {
  type: "exp";
  xp: number;
  level: number;
  needed: number;
  total: number;
  percent: number;
  /** Untrained levels the experience covers (`commands/exp.ts` levelsBanked; SYS-platform-beta/party-level-trip). Platform chrome. */
  banked: number;
}

/**
 * The player's own state the travel runner needs (`selfView`, SYS-platform-beta/nav-engine-push): the spellbook
 * (short name, mana cost, `heals` = `heal` isn't null: a HEAL spell that `c <spell>` alone casts on the caster, how much it
 * heals at the caster's level, whether it starts a fight) and the carried weight. Platform chrome, pushed before a prompt when
 * it changes. SNEAK's flag is not sent: a failed roll looks like success to a vanilla player (`commands/sneak.ts`),
 * so the client reads sneak from the terminal like one (bug 8).
 */
/**
 * What a CAST of the spell does about a fight (SYS-platform-beta/client-attack-spells), from the spell data alone: `monster` = cast
 * at a monster it starts autocombat on the spell (`castMonsterTarget` 9c9c, an instant spell of type 0-2 whose target type takes a
 * monster); `room` = cast with no target it attacks the room the same way (`castNoTarget` mode 0, an instant spell of type 0-2 on
 * an area kind). The combat tick then recasts it each round. Null = neither.
 */
export type SpellAttack = "monster" | "room" | null;

/**
 * How much a HEAL spell restores at the caster's level now (SYS-platform-beta/client-heal-selection), so the client can pick by
 * how hurt the player is: the ability's own value when it has one, else the roll's bounds (`spellMagnitudeBounds`, the level
 * capped by the spell's `levelCap`; `castNoTarget` 1623). Null = not a heal.
 */
export type SpellHeal = { min: number; max: number } | null;

/**
 * SYS-platform-beta/v15-pack-item-numbers-frame (ADR-0021 amendment "item numbers in the Pack"): one item in the player's own pack,
 * what they could measure by experiment with it there. The server works it out; the client never holds item tables.
 */
export interface PackItemNumbers {
  /** The item's name, as `i` lists it and as `wear <name>` finds it: the entry is for the item that command would pick. */
  name: string;
  /** One unit's weight, the item's own. */
  weight: number;
  /** The game's refusal, colour stripped ("" = refused without a line). Absent when the item goes on. */
  refused?: string;
  /**
   * Each `st` value wearing / wielding it would change, `[now, after]`; `{}` = `st` reads the same. Absent when refused, and absent
   * when the item goes on but its kind is one the st-delta check has not covered (a stat or non-Martial-Arts skill ability, or a
   * change outside Hits/Mana max, Armour Class, the mana "*" and Martial Arts; engine player/packNumbers.ts): the Pack says nothing then.
   */
  changes?: Record<string, [number, number]>;
}

/** Sent while the client has asked for it (`packNumbers` on) and only when the numbers change; one at once on opt-in. */
export interface PackNumbersMessage {
  type: "packNumbers";
  items: PackItemNumbers[];
}

/**
 * SYS-platform-beta/v15-pack-frame (D1 C, owner s698): what `i` / `eq` print to this player, as data, for the Lazarus Pack screen.
 * Only what the game prints: no weights, no item kinds. Sent while the Pack is open (the `packNumbers` opt-in) and only on change.
 */
/**
 * SYS-platform-beta/v15-statsheet-frame (D1 C, owner s698): what `st` just printed to this player, as data, for the Lazarus Stat
 * Sheet. Sent each time `st` prints, only then. Only what the sheet shows: a stat's natural value is never sent, only whether `st`
 * marked it with the red "*"; the magic figures only when the sheet has a magic line.
 */
export type StatSheetStats = { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
export interface StatSheetMessage {
  type: "statSheet";
  name: string;
  race: string;
  cls: string;
  lives: number;
  /** "CP": unspent character points. */
  cp: number;
  /** "Exp" as printed. */
  exp: string;
  level: number;
  hp: number;
  maxHp: number;
  /** "Armour Class" as printed: `ac`/`dr`. */
  ac: number;
  dr: number;
  /** The magic line: "mana" (Mana + Spellcasting), "kai" (Kai), "none" (no line; sp/maxSp/spellcasting are null). */
  magic: "none" | "mana" | "kai";
  /** The red "*" before the pool (ABL_MANA); false when there is no magic line. */
  manaMarked: boolean;
  sp: number | null;
  maxSp: number | null;
  /** Only on the Mana line. */
  spellcasting: number | null;
  perception: number;
  stealth: number;
  thievery: number;
  traps: number;
  picklocks: number;
  tracking: number;
  martialArts: number;
  magicRes: number;
  stats: StatSheetStats;
  /** The red "*" `st` prints beside a stat (its value differs from the base, which is not sent). */
  marked: { [K in keyof StatSheetStats]: boolean };
  /** The lines under the sheet as printed, colour removed: poisoned, the party rank line, each active spell's line, in order. */
  lines: string[];
}

/**
 * SYS-platform-beta/v15-shop-frame (D1 C, owner s698): what `list` just printed to this player, as data, for the Lazarus Shop screen.
 * Sent each time `list` runs in a shop, only then (a refusal outside a shop sends none). Only what the rows print: `name` is cut at
 * 29 as printed, `quantity` is the printed number, `price`/`currency` are null where the row says "Free", `mark` is the
 * " (You can't use)" / " (Too powerful)" tail. `bank`: `list` printed the bank's services block (no rows). An empty `rows` in a
 * shop = `list` printed nothing (no stock).
 */
export interface ShopRow {
  name: string;
  quantity: number;
  price: number | null;
  currency: string | null;
  mark: "cantUse" | "tooPowerful" | null;
}
export interface ShopMessage {
  type: "shop";
  bank: boolean;
  rows: ShopRow[];
  /** Only on a `query` answer (client-data-silent): this room has no shop (a typed `list` would refuse). */
  none?: true;
}
/**
 * SYS-platform-beta/v15-bank-frame (v1.5.3 A5): the bank book(s) `bankbook` just printed to this player, as data, for the Lazarus
 * Bank screen. Sent each time `bankbook` prints a balance, only then: never on `deposit` / `withdraw` (they print no balance), and
 * not when `bankbook` prints nothing (no saved book, no such bank) or refuses. `books`, in printed order: the bank's name and number
 * as the heading prints them, and the balance in copper as the balance line prints it. `inBank`: printed in a bank (one book, that
 * bank's), not the away-from-a-bank list.
 */
export interface BankBook {
  bank: string;
  id: number;
  copper: number;
  /** The balance line as printed, colour removed (the game's coin words; the screen shows it as is). */
  line: string;
}
export interface BankBookMessage {
  type: "bankBook";
  inBank: boolean;
  books: BankBook[];
}

/** SYS-platform-beta/v15-shop-frame: `appraise` printed a price: the value, its currency and the item. Refusals send none. */
export interface AppraiseMessage {
  type: "appraise";
  item: string;
  value: number;
  currency: string;
}

/**
 * SYS-platform-beta/lazarus-buy-sell-parity (was vellum-shop-last-bought): what `buy`, `sell` or `appraise` just printed to this player
 * in a shop: a sale, a purchase, a price or a refusal. `line` is the game's own text as printed, colour removed, one printed line
 * per "\n". Sent only when the command printed something to the player in a shop room. The Shop shows it under Shopkeeper Said.
 */
export interface ShopSaidMessage {
  type: "shopSaid";
  line: string;
}

/**
 * SYS-platform-beta/v15-spellbook-screen (D1 C, owner s698): what `spells` / `powers` just printed to this player, as data, for the
 * Lazarus Spell Book. Sent each time the list prints, only then (the other class's refusal sends none). Only what the rows print,
 * in their order: `level`, `cost` (the Mana / Kai column), `short` (cut at 4 as printed), `name` (cut at 30 as printed). An empty
 * `rows` = the list printed its "no spells" line. `kind` is the word the header used.
 */
/**
 * SYS-platform-beta/vellum-item-description-popover: the answer to a `query` `itemDesc`, colour stripped. `lines` = what `look`
 * prints for the item, a paragraph each (the description, then its long text when it has one); `refused` = the line `look` prints
 * instead when the player can't see (blind, too dark); `none` = no such item on that list now (it was sold, dropped, sold out).
 */
export interface ItemDescMessage {
  type: "itemDesc";
  from: "pack" | "shop";
  name: string;
  lines?: string[];
  refused?: string;
  none?: true;
}
export interface SpellBookRow {
  level: number;
  cost: number;
  short: string;
  name: string;
}
export interface SpellBookMessage {
  type: "spellBook";
  kind: "spells" | "powers";
  rows: SpellBookRow[];
}

export interface PackMessage {
  type: "pack";
  /** The answer to a `query` with `line`; absent on a frame an open Pack or a plain `query` gets. */
  read?: true;
  /** The coins held, each kind as `i` lists it: the number, then the world's own name for that coin. */
  coins: { count: number; name: string }[];
  /**
   * `i`'s items in its order: `slot` is the bracket tag it prints ("Head", "Finger", "Weapon Hand", "Readied/80"), null when carried.
   * `wornOn` (SYS-platform-beta/world-worn-slot-names) is a worn item's slot number (item wornOn: 2 head .. 16 worn), present when
   * `slot` is the world's word for it: map by the number, since a world may rename the word.
   */
  items: { name: string; slot: string | null; count: number; wornOn?: number }[];
  /** The key ring as `i` lists it (a count above 1 prints "2 silver keys"). */
  keys: { name: string; count: number }[];
  /** "Wealth:": the whole purse in copper. */
  wealth: number;
  /** "Encumbrance:": carried / max as printed, the tier word and the percent. */
  burden: { carried: number; max: number; tier: string; percent: number };
}

/**
 * SYS-platform-beta/automation-look-silent (owner 2026-12-23): the answer to a `query` `room`, what a `look` here would show now.
 * `state`: `seen`; `dark`, `bright` or `blind` = the look would print only that; `elsewhere` = the terminal has not shown the room the
 * character stands in, so nothing is told; `refused` = the character is confused or paralysed. An `occupants` frame, when the list
 * differs from the last one sent, comes just before it. `floor` = the "You notice ... here." line, colour stripped; null = nothing there.
 */
export interface RoomReadMessage {
  type: "roomRead";
  state: "seen" | "dark" | "bright" | "blind" | "elsewhere" | "refused";
  floor: string | null;
}
/** The answer to a `query` `wound`: the health line `look <name>` would print, colour stripped; null when that look would print none. */
export interface WoundReadMessage {
  type: "woundRead";
  name: string;
  line: string | null;
}

/** One active effect `st` prints a line for: that line, the spell's short name (null: an item effect has none) and its full name. */
export interface UpSpell {
  line: string;
  short: string | null;
  name: string;
}

export interface SelfMessage {
  type: "self";
  /**
   * The character's name as `st` prints it ("Name:", trimmed): the client's per-character storage keys on it, so it must
   * not wait for the player to type `st` (`SYS-platform-beta/client-character-name-source`). The player's own name: chrome.
   */
  name: string;
  /**
   * The class name as `st` prints it ("Class:"; "Unknown" for none): the loop runner's class trainers must not wait for the
   * player to type `st` (`SYS-platform-beta/nav-stat-goal-no-trainer-trip`). The player's own class: chrome.
   */
  className: string;
  spells: {
    short: string;
    name: string;
    mana: number;
    heals: boolean;
    attack: SpellAttack;
    heal: SpellHeal;
    /**
     * SYS-platform-beta/client-party-support (selfView.ts `spellReach`): `c <spell> <player>` passes `_CAST_USER_TARGET`'s
     * target-code gate (codes 0, 2, 6, 8); `c <spell>` alone reaches the caster's group (the party kinds 10, 13).
     */
    onUser: boolean;
    onParty: boolean;
    /**
     * SYS-platform-beta/client-actions-editor (selfView.ts `spellAim`): `c <spell>` alone reaches the caster (`SELF_CAST_TARGETS`);
     * `c <spell> <monster>` is a target `_FIND_ACTION_TARGET` takes (`_GET_SPELL_MATCH_TYPE` mask bit 0x01), damage or not.
     */
    selfCast: boolean;
    onMonster: boolean;
    /** It carries CURE POISON (ability 20). */
    cures: boolean;
    /** It lasts (duration > 0): a heal over time, not at once. */
    lasting: boolean;
    /** SYS-platform-beta/automation-buffs-others-only-spells: its effect is negative at the caster's level (a debuff; `spellHarmful`). Absent = no. */
    harmful?: true;
    /** SYS-platform-beta/stat-train-buff-wait: it alters a stat (abilities 0x2c-0x31), which bars `train stats`. Absent = no. */
    altersStats?: true;
    /** automation-cures-beyond-poison-review (b): it ends a hold (ability 81 FREEDOM); it ends blindness (ability 73 against 107). Absent = no. */
    frees?: true;
    clearsSight?: true;
    /** nav-caster-safe-defaults: a lasting spell that lessens the damage you take (`spellDefends`). Absent = no, or an older engine. */
    defends?: true;
    /** nav-caster-safe-defaults: the spells of this spellbook, by short name, that casting it ends (ability 122). Absent = none. */
    ends?: string[];
    /**
     * SYS-platform-beta/client-illumination-buffs: it carries a positive ability 13 or 14 (`commands/light.ts` getLightLevel), so
     * cast in a room the game calls too dark it lets the caster see.
     */
    lights: boolean;
    /** SYS-platform-beta/client-buffs: the line the player reads when it wears off (`world/timedEffects.ts` `wearOffText`); null = silent. */
    wearOff: string | null;
    /** A HEAL spell's amount at the caster's level, whoever it lands on (`heal` is the self-cast one); null otherwise. */
    healAmount: SpellHeal;
    /**
     * SYS-platform-beta/buff-recast-while-active: the line `st` prints while it is up (commands/status.ts `statusSpellLine`,
     * ability 115's third line); null = none. Spells can share it, as they share `wearOff`.
     */
    upLine: string | null;
    /**
     * SYS-platform-beta/automation-caster-attack-ladder: an attack spell's landed line to the caster as a template (`%s`/`%d`
     * as the game fills them): `castMsgB` line 1, or the built-in "You cast {name} on %s." (`displaySpellSuccess`,
     * commands/castNoTarget.ts); null = it prints nothing when it lands. Absent on non-attack spells and from an older engine.
     */
    castLine?: string | null;
  }[];
  /**
   * SYS-platform-beta/buff-recast-while-active: the lines `st` prints for the active spells, slot by slot (`statusSpellLines`):
   * what the player can read by typing `st`, nothing more (ADR-0021). A runner seeds its buffs from it at the start.
   */
  upLines: string[];
  /**
   * SYS-platform-beta/buff-strip-server-names (ADR-0021, amendment 2026-12-15): which spell or item effect prints each of
   * `upLines`, one entry per line in the same order (`statusSpells`). Names only: an effect with no `st` line is never here, and
   * nothing says its time left, strength or caster. Absent from an older engine.
   */
  upSpells?: UpSpell[];
  /** `i`'s "Encumbrance: carried/max" figures (coins included), for the loop runner's pickup limit (nav-loot-pickup). */
  weight: { carried: number; max: number };
  /**
   * SYS-platform-beta/nav-door-odds-from-stats: the Strength and Picklocks `st` prints (ADR-0021: what the player can read),
   * for the route planner's door odds (bash `STR + para2`, pick `Picklocks + para2/para3`, `commands/doors.ts`, `picklock.ts`).
   */
  str: number;
  picklocks: number;
  /** The Traps skill the stat screen shows (search finds a trap at GENRDN(0,100) < traps): travel searches and disarms when above 0 (SYS-platform-beta/nav-trap-self-push-traps). */
  traps: number;
  /**
   * SYS-platform-beta/nav-dark-search-race-sight (owner s596: sent, never shown): the character's lasting sight
   * (`commands/light.ts` `lastingSight`: race, class and gear sight, no lit light or spell). A room is too dark for it when
   * the room's light plus this is under -150. Absent when the server has no race/class tables (tests).
   */
  sight?: number;
  /**
   * SYS-platform-beta/lethal-warning-ignores-death-hp: the armour, damage resistance and magic resistance `st` prints
   * ("58/10", and MagicRes), for Travel's Deadly Rooms warning (ADR-0021's fourth exception). Never shown from here.
   */
  ac?: number;
  dr?: number;
  magicRes?: number;
  /** Ability 51, the class's or an item's: magic resistance cuts a spell's damage by up to 75%, not 50% (engine combat/monsterHitSpell.ts). Absent = no. */
  antiMagic?: true;
  /**
   * SYS-platform-beta/chat-fixed-channel-tabs: the character's gang as `who` prints it on the player's own row (" of <gang>",
   * commands/who.ts; Player.gang). Absent = in no gang. The chat pane shows its Gang tab only while this is set.
   */
  gang?: string;
  /** The character panel's avatar (SYS-platform-beta/avatar-compositor); absent while avatars are off (avatars-server-toggle). */
  look?: AvatarLook;
}

/**
 * How many of this connection's `command` lines have finished running (SYS-platform-beta/nav-runner-sync): a line
 * still in the delay queue, held behind a password check, or a move waiting on its delay is not done. Sent after the
 * line's output when the count changes, so the client knows when a command's answer is complete. Platform chrome.
 */
/** The answer to `signupInfo`: whether creating an account needs an invite code (SYS-platform-beta/signup-invite-field-gate). */
/** SYS-platform-beta/turnstile-option: on a covered message, the widget's token, or the client's note that the widget could not load. */
export interface TurnstileFields {
  turnstileToken?: string;
  turnstileUnavailable?: boolean;
}

/**
 * SYS-platform-beta/rates-line: the facts players compare servers on, for the sign-in, sign-up and character-list line. Public:
 * the operator's rates and banner text and the game's PvP gate, nothing about any player. `pvpRange` is the largest level gap
 * (LVLDIFF, or TOURNLVL in tournament play; -1 = no PvP) and `pvpMinLevel` the lowest level that may fight players
 * (MINPVPLEVEL, a constant). Answered on a fresh socket, which then closes.
 */
export interface ServerFactsMessage {
  type: "serverFacts";
  expMultiplier: number;
  cashMultiplier: number;
  /** SYS-platform-beta/everyday-rates (ADR-0014 §7, D-036..D-038): the everyday rate times any running event, 1 = vanilla. */
  dropMultiplier: number;
  spawnMultiplier: number;
  regenMultiplier: number;
  bannerLabel: string;
  /** SYS-platform-beta/server-notice-banner: the sysop's standing notice, shown without rates; "" = none. */
  notice: string;
  pvpRange: number;
  pvpMinLevel: number;
  /** SYS-platform-beta/sysop-system-name: the sysop's name for the system; "" = not set (the client shows the product name). */
  systemName: string;
  /** SYS-platform-beta/sysop-banner: the sysop's banner image (path on this server, pixel size); null = the product wordmark. */
  banner: { path: string; width: number; height: number; pixelArt: boolean } | null;
  /** The powered-by line under the banner (the sysop may hide it). */
  bannerPoweredBy: boolean;
  /** SYS-platform-beta/sysop-banner-animated-effects: the effect over the animated banner (bannerAnimated.ts); "none" = plain. */
  bannerEffect: string;
  /** SYS-platform-beta/maintenance-mode: the game is closed ("The game is down for maintenance." + the sysop's text); null = open. */
  maintenance: { text: string } | null;
  /** SYS-platform-beta/maintenance-countdown: a timed close is pending, `inSeconds` from now, with the sysop's text; null = none. */
  maintenanceClosing: { text: string; inSeconds: number } | null;
}

export interface SignupInfoMessage {
  type: "signupInfo";
  inviteRequired: boolean;
  /** SYS-platform-beta/email-pack: sign-up needs an email address. */
  emailRequired: boolean;
  /** SYS-platform-beta/email-mode-choice: email is on (optional or required): sign-up shows the address field. */
  emailOffered?: boolean;
  /** SYS-platform-beta/turnstile-option: present only while the option is live. `siteKey` is the public key. */
  turnstile?: { siteKey: string; when: "signups" | "signin" | "every-visit" };
  /** SYS-platform-beta/privacy-story: what the privacy notice page and the sign-up checkbox show. */
  privacy: PrivacyInfo;
}

/**
 * SYS-platform-beta/privacy-story: the facts the privacy notice states, from the server's settings. `operator` / `contact` are
 * empty until the sysop sets them; `idleEraseYears` 0 = idle accounts are never erased.
 */
export interface PrivacyInfo {
  version: number;
  operator: string;
  contact: string;
  /** SYS-platform-beta/privacy-wording-wider-circle: the sysop's test-server note, shown first; empty = none. */
  testNote: string;
  emailPack: boolean;
  idleEraseYears: number;
  backupKeep: number;
  backupIntervalMin: number;
  /** s334 backup-schedule-console: also keep the newest backup of each of the last this-many days / weeks (0 = off). */
  backupDaily: number;
  backupWeekly: number;
  /** What the off-host copy job last did (`deploy/backup-offhost.sh`); none = no copy off the computer yet. */
  offhost: "encrypted" | "plain" | "none";
  turnstile: boolean;
  bugForwarding: boolean;
  /** SYS-platform-beta/load-telemetry-privacy-line: telemetry.db's hourly play totals are on (TELEMETRY_DB not off). */
  telemetry: boolean;
  /** SYS-platform-beta/client-privacy-play-counts-line: playcounts.db's daily play counts for builders are on (console Play counts). */
  playCounts: boolean;
}

/** SYS-platform-beta/privacy-story: the answer to `account` `exportData`: the account's data, minus secrets and the privacy-export-scope fields. */
export interface AccountExportMessage {
  type: "accountExport";
  data: Record<string, unknown>;
}

export interface DoneMessage {
  type: "done";
  lines: number;
}

/** SYS-platform-beta/client-chat-pane: the chat channel a narrative line belongs to (same text; nothing new revealed). */
export interface ChatTag {
  ch: "room" | "gossip" | "auction" | "broadcast" | "gang" | "telepath" | "sysop";
  /** The other person the line is about, when the line itself names them: telepath = the sender (received) or the target (your Sent / Not Sent line); other channels = the speaker. Absent when the line hides the name (the neighbour yell line). */
  who?: string;
  /** Your own line: your echo of a say, or the confirmation of your send (the telepath-sent line). */
  mine?: true;
  /**
   * Only on your own line when the line itself doesn't show your words: the text you typed (telepath Sent / Not Sent, the directed
   * and not-sent lines, the SET RESPONSES BRIEF echo of a say or yell). You typed it
   * so nothing is revealed.
   */
  said?: string;
  /** Broadcast only: the channel number the line went over. */
  chan?: number;
}

/**
 * SYS-platform-beta/ws-drop-diagnostics: the client's note of how its last game socket died, sent with the resume that follows.
 * `kind`: "silent" = no frame for the liveness window (ws-app-heartbeat), "close" = an unexpected close, "error" = the socket
 * errored. `agoMs`: how long before this resume the drop was seen. `code`: the close code (0 when none). `attempts`: the resume
 * tries before this one. `hidden`: the page was hidden when the drop was seen.
 * SYS-platform-beta/ws-drop-client-timeline (s476), each at the moment the drop was seen, absent from an older client:
 * `frameAgoMs` since the socket's last frame, `viewAgoMs` since the page last went hidden or visible, `timerAgoMs` since the
 * page's own liveness timer last ran. A frozen tab shows a long `timerAgoMs`; a dead network with a live page does not.
 * SYS-platform-beta/reconnect-spinner-stuck-safari (s556): `kind` "stall" = a resume socket the client's deadline ended (it never
 * opened, or its resume had no answer) with no drop before it; `stalls` = tries the deadline ended, `parks` = tries held while
 * the page was hidden (each absent when 0).
 */
export interface ClientDropReport {
  kind: "silent" | "close" | "error" | "stall"; agoMs: number; code: number; attempts: number; hidden: boolean;
  frameAgoMs?: number; viewAgoMs?: number; timerAgoMs?: number; stalls?: number; parks?: number;
}

/**
 * SYS-platform-beta/ws-app-heartbeat: the frame the server sends each signed-in socket every LAG_PING_MS (net/heartbeat.ts),
 * outside every game path. Browsers cannot see WebSocket pings, so this is how the client knows the link still carries data.
 * `ask` (SYS-platform-beta/frozen-tab-locks-character): the server asks the page itself, only at a duplicate sign-in and only
 * of a page whose sign-in said `beats`; the page answers with a `beat` of its own.
 * `re` (SYS-platform-beta/ws-page-answered-beat): the server's answer to a signed-in page's own beat, one for one, so a page
 * that hears none knows the path swallowed it. A server before this never sends it, and a page before this ignores it.
 */
export interface BeatMessage { type: "beat"; ask?: true; re?: true }

/**
 * SYS-platform-beta/edge-restart-without-drop (C3, plan §4): sent by the edge. `up: false`: the engine is
 * restarting; the socket stays open and the client holds input. `dropped: true`: a frame this client sent was not delivered
 * (the edge never queues), so that command was not sent. The engine sends only `{up: false, dropped: true}`, at a restart's
 * stop, for a command it took but had not run yet (edge-restart-queued-command). `up: true`: the engine is back; the client sends its `resume` again
 * on the same socket.
 */
export interface LinkStateMessage { type: "link"; up: boolean; dropped?: true }

/** SYS-platform-beta/ws-resume-replay-gap: a stream id and the last frame number a client saw in it. */
export interface ReplayPoint {
  stream: string;
  seq: number;
}

export type ServerMessage =
  /**
   * `announce`: an operator broadcast's id (SYS-platform-beta/admin-announcements). The text is vanilla's SYSOP SPEAK line,
   * bare and uncoloured (cmd_sysop "speak"); the web client frames it and keeps it in the top bar's notices.
   * `chat`: the line's chat channel (`ChatTag`); metadata only, the text is the line every client gets.
   * `attack`: SYS-platform-beta/v15-attack-cue: the line is an attack aimed at this character (a monster's swing or hit, its
   * attack spell, another player's swing, spell or engage, victim's copy only). Metadata only: the text is unchanged and the
   * Lazarus interface pins this exact line until the next command.
   * `kind: "event"`: SYS-platform-beta/event-shown-once (owner s821): an announcement that is an event notice (its start, its
   * end, or a running one told on entering); the web client shows it once, in the game text, not also in notices and Chat.
   */
  | { type: "narrative"; text: string; partial?: true; announce?: number; chat?: ChatTag; attack?: true; kind?: "event" }
  /**
   * SYS-platform-beta/ws-resume-replay-gap: a character's game text (`narrative`, `error`) goes out numbered in a stream:
   * `{"seq":N,...}` leads each such frame (session.ts `send`), and this frame names a new stream before its first one. A resume
   * that sends back `last` gets every kept frame after it, marked `"replay":true`, before the rejoin's look. `seq`: the last
   * number already given (0 for a new stream; a takeover re-names the stream it carries). A page that holds another id takes
   * this one at `seq`; a page that holds this id keeps its own count, and any replay follows.
   */
  | { type: "stream"; id: string; seq: number }
  | CharactersMessage
  | BeatMessage
  | LinkStateMessage
  | {
      type: "prompt";
      hp: number;
      maxHp: number;
      ma: number;
      maxMa: number;
      resting: boolean;
      text: string;
    }
  /** `kept`: the entry was refused but the credential stands (`Session.sendError`). */
  | { type: "error"; text: string; kept?: true; /** The stored sign-in no longer works (audit gap 8): back to the sign-in form with `text`. */ expired?: true; /** A2: run the Turnstile check, then send again (auth-account-lockout-dos). */ challenge?: true; /** The edge, not the engine, refused: the game server is stopped (packages/edge SERVER_STOPPED_FRAME). */ stopped?: true }
  /**
   * The server is about to hang up this game session (a kick, ban, sign-out or wipe), with the line the terminal just got
   * (SYS-platform-beta/client-ban-reason-under-dialog: the Connection lost card hid it). `expired`: the sign-in was revoked
   * too, so the client goes back to the sign-in form with `text` rather than offering Reconnect.
   */
  | { type: "closing"; text: string; expired?: true }
  | { type: "capabilities"; caps: Capability[] }
  /** SYS-platform-beta/test-rate-multipliers (ADR-0014): the operator's knobs, so the client can mark a boosted server. */
  /** `currencyName`: the sysop's USRCURNM name for the fifth currency ("runic coins" by default), for reading coin text. */
  /** `bannerLabel`: the operator's banner text, "" for none (SYS-platform-beta/event-banner-label). */
  /** `dataTags`: the `/data/*.json` files' ETags by name ({} = none served); a changed tag = fetch that file again (client-map-refetch-after-publish). */
  /** The answer to `dropsQuery` (LOOPDROPS DATA): each named monster's drops, item name and percent chance per kill. */
  /** The answer to `deathsQuery`: the signed-in character's own deaths, newest first. `at` is epoch milliseconds; `roomName` and `cause` are what the terminal showed. */
  /** SYS-platform-beta/chat-ignore-player: the names this player ignores, as picked; never which of them share an account. `error`: an add that was refused. */
  | { type: "ignoreList"; names: string[]; error?: string }
  | { type: "deaths"; deaths: { at: number; roomName: string | null; cause: string; level: number }[] }
  | { type: "drops"; monsters: Record<string, { item: string; chance: number }[]>; ids?: Record<string, { item: string; chance: number }[]> }
  /** `loopDrops`: the LOOPDROPS option, what the loop list may say about drops (SYS-platform-beta/loop-drops-option). */
  /** `gameSpeed`: ticks per real second, 1 on every real host (`TEST_GAME_SPEED`, SYS-platform-beta/test-rig-speed). */
  /** `dropMultiplier` / `spawnMultiplier` / `regenMultiplier`: SYS-platform-beta/everyday-rates (D-036..D-038), with any event's boost. */
  /** `kindNames`: the running world's words for the game's fixed sets, as in `creationStart` (SYS-platform-beta/world-stat-names: the stat sheet and the stat editor). */
  /** `levelBank`: XTRALVL + 1, the untrained levels a character holds before `_ADD_EXPERIENCE` refuses (SYS-platform-beta/party-level-trip). */
  /** `inactiveSeconds`: INACTIVE in force since boot, the game seconds of the inactivity sweep's cycle (SYS-platform-beta/long-wait-hung-up-inactive). */
  | { type: "serverOptions"; expMultiplier: number; cashMultiplier: number; dropMultiplier: number; spawnMultiplier: number; regenMultiplier: number; automation: boolean; currencyName: string; bannerLabel: string; notice: string; loopDrops: "data" | "seen" | "off"; levelBank: number; gameSpeed: number; avatars: boolean; offline: boolean; dataTags: Record<string, string>; kindNames?: WorldKindNames; deathHp?: number; inactiveSeconds?: number }
  /** `set interrupt` (F-267): the host's btucli drops the line the player is typing; the client empties its input. */
  | { type: "clearInput" }
  /**
   * SYS-platform-beta/client-matchers-from-server (ADR-0040 rule 4): the running world's text for originalsClient.ts's ids,
   * sent once per socket in answer to its first `auth`/`resume`, before any game line. `hash` names the set; `strings` is left
   * out when the client's `originalsHash` already names it. An id the world has no text for is absent from `strings`.
   * `commandWords` (O75 G3b) is the world's command surface, its `command_words` fact table (engine shared/commandTable.ts
   * `CommandWords`): sent with `strings`, covered by the same hash. The client parses a typed line's verb with it.
   */
  | { type: "originals"; hash: string; strings?: Record<string, string>; commandWords?: OriginalsCommandWords[] }
  | OccupantsMessage
  | LookAtMessage
  | RoomMessage
  | VisitedMessage
  | PurseMessage
  | StatEditorMessage
  | CreationStartMessage
  | CharacterLostMessage
  | MenuTextMessage
  | SessionMessage
  | AccountAckMessage
  | AccountInfoMessage
  | AccountExportMessage
  | EmailStatusMessage
  | CodeSentMessage
  | CodeAckMessage
  | RecoveryCodeMessage
  | PlayerRequestsMessage
  | RequestAnsweredMessage
  | RequestsSeenMessage
  | BugReportAckMessage
  | NameCheckResultMessage
  | OnlineMessage
  | PartyMessage
  /** ADR-0032 party channel: a party member's signal, forwarded unchanged (`net/partySignal.ts`); `from` is its given name. */
  | { type: "partySignal"; from: string; signal: import("./partySignal.js").PartySignal }
  | ExpMessage
  | SelfMessage
  | PackNumbersMessage
  | PackMessage
  | RoomReadMessage
  | WoundReadMessage
  | StatSheetMessage
  | BankBookMessage
  | ShopMessage
  | ItemDescMessage
  | ShopSaidMessage
  | AppraiseMessage
  | SpellBookMessage
  | SignupInfoMessage
  | ServerFactsMessage
  | SettingsServerMessage
  /**
   * SYS-platform-beta/resume-after-grace-notice: a token resume found no held character (the grace ran out, or the engine
   * restarted) and entered it afresh; the client shows one line of its own. Sent before "Welcome back". The client also drops
   * the fight, party and room contents it kept for the drivers (SYS-platform-beta/resume-fresh-entry-stale-state).
   */
  | { type: "graceEnded" }
  /**
   * SYS-platform-beta/console-test-tools: the character was put in another room from outside the game (the console's move). Sent to
   * that player only, before the new room is shown; the client stops Travel or its loop, which would else plan again and walk on.
   */
  | { type: "moved" }
  /** Offline play's (Autopilot's) allowance (ADR-0027; `allowed` false = the client says why instead of the control). */
  | { type: "offline"; op: "status"; allowed: boolean; unlimited: boolean; bankSec: number; capSec: number; reason?: string; rejoined?: true }
  | { type: "offline"; op: "refused"; reason: string }
  /** The player's `go` was taken: the runner has the character and the server closes this link next (owner s477). */
  | { type: "offline"; op: "started" }
  /**
   * Entering a character whose offline run is going or whose report is unseen, without `offlineAck`: the server answers
   * this, then the lobby's list, and closes (ADR-0027 amended s353). The client shows the card for that slot first.
   */
  | { type: "offline"; op: "card"; slot: number | null }
  /**
   * SYS-platform-beta/offline-push: the game's push key for the browser's subscribe, and whether the device the client asked
   * about takes this account's pushes (`on`). Sent for `push` `get`, `subscribe` and `unsubscribe`.
   */
  | { type: "push"; op: "status"; key: string; on: boolean }
  | DoneMessage;

/** The socket close code after a completed `quit` (a hang-up closes without one): the client returns to its lobby. */
export const CLOSE_QUIT = 4000;
/**
 * A server-side logoff that saved the character with no hang-up, after a `closing` line: the client goes to its character list
 * with that line. "Close the game" (SYS-platform-beta/maintenance-mode) and the train editor's exit into a full realm
 * (SYS-character-creation/train-stats-exit-game-full, vanilla's main menu).
 */
export const CLOSE_TO_LIST = 4001;

/**
 * A server frame as the client receives it: a resume's replayed frames carry `"replay":true`, spliced in by the session
 * (SYS-platform-beta/ws-resume-replay-gap, engine net/session.ts).
 */
export type ReceivedServerMessage = ServerMessage & { replay?: true };

export type ClientMessage =
  /** `invite` is required for `create` while the invite gate is on (SYS-platform-beta/invite-gate). */
  /** `enter: false` signs in without entering the game: the token is issued, then the socket closes (the client's lobby). */
  /** `slot` (1-based) picks the character to enter, or the empty slot to create one in; absent = the first character. */
  | { type: "auth"; name: string; password: string; /** The hash of the `originals` set the client holds (client-matchers-from-server). */ originalsHash?: string; mode: "create" | "login"; invite?: string; enter?: boolean; slot?: number; offlineAck?: boolean; /** This page answers a `beat` that asks. */ beats?: boolean; email?: string; notices?: boolean; privacyVersion?: number; /** email-code-signup: this browser's earlier pending sign-up, dropped first. */ replaces?: string; /** A2: the device key a sign-in earned. */ deviceKey?: string; /** account-stay-signed-in: keep this device signed in. */ keep?: boolean } & TurnstileFields
  /** SYS-platform-beta/email-code-signup: the sign-up / sign-in code step (platform-audit.md "Protocol (s409, as built)"). */
  | { type: "code"; action: "confirm" | "resend" | "address" | "cancel"; ticket: string; code?: string; email?: string; enter?: boolean; slot?: number; offlineAck?: boolean; /** This page answers a `beat` that asks. */ beats?: boolean; /** account-stay-signed-in */ keep?: boolean }
  /** Reconnect with the token from the last `session` message (SYS-platform-beta/session-token). `enter` and `slot` as for `auth`. */
  | ({ type: "resume"; name: string; token: string; /** The hash of the `originals` set the client holds (client-matchers-from-server). */ originalsHash?: string; enter?: boolean; slot?: number; offlineAck?: boolean; /** This page answers a `beat` that asks. */ beats?: boolean; drop?: ClientDropReport; /** ws-resume-replay-gap: the last numbered frame this page showed. */ last?: ReplayPoint } & TurnstileFields)
  /**
   * From the picker: delete the character in `slot`, as a REROLL would (SYS-platform-beta/account-characters-model). `password`
   * is its suicide password when it has one. Success = a fresh `session` + `characters`, then the socket closes; a refusal is an
   * `error` and the token stays valid.
   */
  | { type: "deleteCharacter"; name: string; token: string; slot: number; password?: string }
  /** From the picker: one of the main menu's realm views (D-021). Answered with `menuText`, then the socket closes; the token stays. */
  | { type: "menu"; name: string; token: string; view: MenuView; topic?: string }
  /**
   * Explicit sign-out: revokes the session token before the socket closes. From the lobby there is no signed-in
   * socket, so it carries the stored `name` and `token` instead.
   */
  | { type: "logout"; name?: string; token?: string }
  | { type: "command"; text: string }
  /** In the game: this page's answer to a `beat` with `ask` (SYS-platform-beta/frozen-tab-locks-character). Never sent unasked. */
  | { type: "beat" }
  /** In the game: the account's character list again (the characters panel, companions.md §3), answered with `characters`. */
  | { type: "characters" }
  /**
   * In the game: the drops of these monsters (by name) for the loop list, SYS-platform-beta/loop-drops-option. Answered with
   * `drops` only while the LOOPDROPS option is DATA; otherwise ignored (SEEN/OFF reveal nothing).
   */
  | { type: "dropsQuery"; monsters: string[]; ids?: number[] }
  /** In the game: this character's death history (SYS-platform-beta/death-history), answered with `deaths`. Asked when the Deaths section opens. */
  | { type: "deathsQuery" }
  /** In the game: the account's lasting ignore list (SYS-platform-beta/chat-ignore-player), answered with `ignoreList`. `name`: a given name. */
  | { type: "ignore"; action: "list" | "add" | "remove"; name?: string }
  /** "Forgot password" on the sign-in screen (account-settings.md §7). */
  | ({ type: "recover"; name: string; code: string; newPassword: string } & TurnstileFields)
  /** The sign-up form: is the invite gate on? Answered with `signupInfo`, then the socket closes. Before sign-in only. */
  | { type: "signupInfo" }
  /** The rates line (SYS-platform-beta/rates-line): answered with `serverFacts`, then the socket closes. No sign-in needed. */
  | { type: "serverFacts" }
  /** Before sign-in, pack on only (SYS-platform-beta/email-pack): mail a reset link to a verified address. Always the same ack, then the socket closes. */
  | ({ type: "forgotPassword"; email: string } & TurnstileFields)
  /** Before sign-in: a link from a mail (`#verify=`, `#unsubscribe=`, `#reset=`). Answered with `accountAck` (action `emailLink`), then the socket closes. */
  | { type: "emailLink"; action: "verify" | "unsubscribe" | "reset"; token: string; newPassword?: string }
  /**
   * In the game: set the avatar's facial-hair pick (a `BEARDS` word; absent or empty = the race default). Stored with the
   * character, answered by the next `self`. A client cosmetic (SYS-platform-beta/avatar-compositor).
   */
  | { type: "avatarCosmetics"; beard?: string }
  /** SYS-platform-beta/v15-pack-item-numbers-frame: the Pack is open (`on`) or closed; while on, `packNumbers` and `pack` (v15-pack-frame) frames follow. */
  | { type: "packNumbers"; on: boolean }
  /**
   * SYS-platform-beta/client-data-silent (owner s772: data appears silently, no staleness copy): asks for the frame a typed command
   * would send, without running the command or printing anything. `statSheet` = what `st` would show (a `statSheet` frame);
   * `shop` = what `list` would show here (a `shop` frame; `none` when this room has no shop); `spellBook` = `spells` (a Kai:
   * `powers`); `bankBook` = a bare `bankbook`; `pack` = what `i` would list (one `pack` frame, the Pack open or not). Read only: the same handlers run with their printed lines dropped.
   */
  | { type: "query"; what: "statSheet" | "shop" | "spellBook" | "bankBook" | "pack" }
  /**
   * SYS-platform-beta/automation-inventory-silent (owner 2026-12-23): the pack read in line order. It is numbered as a `command` is and
   * `done` counts it; its one `pack` frame, marked `read`, comes once every line sent before it has finished. It prints nothing.
   */
  | { type: "query"; what: "pack"; line: true }
  /**
   * SYS-platform-beta/automation-look-silent (owner 2026-12-23): automation's own looks, in line order and counted as the pack read is.
   * `room` = this room again, `wound` = how hurt the monster `name` is. One `roomRead` / `woundRead` answers. Nothing is printed and
   * nobody is told; a look the player types stays a `command`.
   */
  | { type: "query"; what: "room"; line: true }
  | { type: "query"; what: "wound"; line: true; name: string }
  /**
   * SYS-platform-beta/vellum-item-description-popover (owner s823): what `look <item>` would print for one item on a list the
   * player has open, asked silently (no command runs, nothing prints): `from` "pack" = an item `i` lists (carried, worn or
   * wielded), a key on the ring or a coin held (key-coin-description-cards), "shop" = an item this room's `list` shows in stock (`look` describes those too, `display_item_in_shop`). `name` is
   * the name as that list's frame gave it. Answered by one `itemDesc` frame.
   */
  | { type: "query"; what: "itemDesc"; from: "pack" | "shop"; name: string }
  /**
   * In the game: a party channel signal (ADR-0032, `net/partySignal.ts`) to the member named `to` (a given name), or to every
   * member PARTY lists when `to` is absent. Never answered; a bad schema, a non-member or a spent rate drops it.
   */
  | { type: "partySignal"; to?: string; signal: unknown }
  /**
   * In the game, SYS-platform-beta/test-telemetry-runner-stops: the tab's Travel runner began a run (`reason` "start") or stopped
   * one (`reason` a `RUNNER_STOP_KEYS` key). Only the key: the server counts it (telemetry on, people only, rate-limited), maps
   * anything it does not know to "other", never answers and never stores free text.
   */
  | { type: "runnerEvent"; reason: string }
  /** In the game: the web client's automation settings (net/clientSettings.ts, automation-settings-server-sync). */
  | SettingsClientMessage
  /**
   * In the game: offline play, shown as Autopilot (ADR-0027 decision 3 amended s477, SYS-platform-beta/offline-intentional-only).
   * `get` asks for the allowance (answered with `status`); `go` hands this run to the server now (answered with `started`, then
   * the link closes, or `refused`). A dropped link never hands over.
   */
  | { type: "offline"; op: "get" }
  | { type: "offline"; op: "go"; spec: unknown }
  /**
   * In the game: the player's own push for offline runs (SYS-platform-beta/offline-push). `get` asks about this device's
   * endpoint; `subscribe` keeps the browser's `PushSubscription.toJSON()` for the account; `unsubscribe` drops it.
   */
  | { type: "push"; op: "get"; endpoint?: string }
  | { type: "push"; op: "subscribe"; sub: unknown }
  | { type: "push"; op: "unsubscribe"; endpoint: string }
  | AccountMessage
  | BugReportMessage
  | StatEditorSubmission
  /** The train editor's QUIT: leave without saving (SYS-character-creation/train-stats-exit-output). */
  | { type: "statEditorQuit" }
  | CreationSubmitMessage
  | NameCheckMessage;
