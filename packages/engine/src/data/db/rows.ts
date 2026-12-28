/**
 * players.db row shapes and the constants that go with them. Moved verbatim from data/database.ts
 * (SYS-platform-beta/split-server-and-database-files); database.ts re-exports every public name, so its importers change nothing.
 * The names database.ts does not re-export are PlayerDatabase's own (internal to data/).
 */

export interface PlayerRow {
  id: number;
  name: string;
  race_id: number;
  class_id: number;
  gender: number;
  level: number;
  xp: number;
  xp_split?: number | null;
  xp_overflow: number;
  str: number;
  int: number;
  wil: number;
  hea: number;
  agi: number;
  chr: number;
  /** The current stats (natural plus what spells changed). NULL = saved before the columns: filled at boot (player/currentStats.ts). */
  cur_str?: number | null;
  cur_int?: number | null;
  cur_wil?: number | null;
  cur_hea?: number | null;
  cur_agi?: number | null;
  cur_chr?: number | null;
  hp: number;
  ma: number;
  sp: number;
  alignment: number;
  evil_points: number;
  evil_warnings: number;
  chat_prefs?: number;
  /** SET preferences (player/prefs.ts): packed flags + the numeric bytes. Absent on rows from older schemas. */
  pref_bits?: number;
  max_pages?: number;
  max_gossip?: number;
  max_auction?: number;
  messages_level?: number;
  palette?: number;
  broadcast_channel?: number;
  statline_mode?: number;
  lawful: number;
  hung_up?: number;
  drag_slot_stale?: number;
  half_minutes?: number;
  lifetime_minutes?: number;
  evil_gained?: number;
  gang_items_gone?: number;
  gang?: string;
  gang_bits?: number;
  lives: number;
  initial_hp_modifier: number;
  stat_points_remaining: number;
  /** Maxima at save time (DLL record +0xae / +0x5f5): `_LOAD_PLAYER` caps hp/sp against them before recomputing. NULL on older rows. */
  max_hp?: number | null;
  max_sp?: number | null;
  room_map: number;
  room_x: number;
  room_y: number;
  room_z: number;
  copper: number;
  silver: number;
  gold: number;
  platinum: number;
  runic: number;
  inventory: string;
  key_ring?: string;
  equipment: string;
  weapon: string;
  spellbook: string;
  attack_type: number;
  light_slot?: number | null;
  light_value?: number;
  no_topten?: number;
  hidden?: number;
  immortal?: number;
  suicide_password: string;
  custom_statline: string;
  ability_grants?: string;
  room_history?: string;
  active_spells?: string;
  poison?: number;
  arena_hp?: number;
  content_revision?: number | null;
  hair_length: string;
  hair_color: string;
  eye_color: string;
  /** The avatar's cosmetic picks (player/avatarCosmetics.ts); absent on rows from older schemas. */
  avatar?: string;
  created_at: string;
  account_id: number | null;
  /** The character slot (`char_slots.id`): the vanilla user-id. NULL only for a record from before slots. */
  user_id: number | null;
  updated_at: string;
}

export interface AccountRow {
  id: number;
  account_name: string;
  password: string;
  created_at: string;
  banned_at?: string | null;
  ban_reason?: string;
  /** s306 (audit gap 6): a timed ban's end (ISO); null = until lifted. Read through `liftExpiredBans`. */
  ban_until?: string | null;
  /** Audit gap 15: 1 = the player's ban text shows `ban_reason` (the sysop chose so for this ban). */
  ban_show_reason?: number;
  recovery_hash?: string | null;
  deleting_at?: string | null;
  last_sign_in_at?: string | null;
  /** s302: set while the password is a sysop's temporary one (ISO expiry); any new password clears it. */
  temp_password_until?: string | null;
  /** SYS-platform-beta/email-pack: the account's own address (lower-cased), set only while the pack is on. */
  email?: string | null;
  email_verified_at?: string | null;
  email_notices?: number;
  /** SYS-platform-beta/privacy-story: the privacy notice version the account accepted (null = none yet), and when. */
  privacy_version?: number | null;
  privacy_accepted_at?: string | null;
  /** privacy-story idle erase: the erase time the first warning promised (null = not warned), and warnings sent (0-3). */
  idle_erase_at?: string | null;
  idle_warned?: number;
  /** SYS-platform-beta/bots-accounts (ADR-0031 d5): 1 = the server made it for a bot; it can never be signed into. */
  is_bot?: number;
}

/** ADR-0031 d10: what a bot does when a human attacks it, drawn once when it is made. */
export type BotAttackedResponse = "fight" | "leave" | "hangup" | "death";

/** A bot's own row (`botRecord`); `retired_at` null = active. */
export interface BotRecord {
  home_tz: string;
  attacked: BotAttackedResponse;
  created_at: string;
  retired_at: string | null;
  /** The governor's stored level cap (SYS-platform-beta/bots-governor); null until it is first worked out. */
  cap: number | null;
}

/** An active bot (`listActiveBots`); the character fields are null while it has none. */
export interface ActiveBotRow {
  account_id: number;
  account_name: string;
  home_tz: string;
  attacked: BotAttackedResponse;
  created_at: string;
  player_id: number | null;
  name: string | null;
  race_id: number | null;
  class_id: number | null;
  /** The saved level (the console's bots page; a bot in the game shows its live one). */
  level: number | null;
  /** The governor's stored cap (SYS-platform-beta/bots-governor, ADR-0031 d4); null until it is first worked out. */
  cap: number | null;
  /** When it last left the game (epoch ms); null when it never has. It rests BOT_REST_MS from then. */
  left_at: number | null;
}

/** A retired bot (`listRetiredBots`, the console's bots page): its character is gone or kept as the death left it. */
export interface RetiredBotRow {
  account_id: number;
  account_name: string;
  name: string | null;
  level: number | null;
  created_at: string;
  retired_at: string;
}

/** SYS-platform-beta/email-pack: a verify or reset link's stored form (only the sha256 of the token is kept). */
export interface EmailTokenRow {
  token_hash: string;
  account_id: number;
  purpose: "verify" | "reset";
  email: string;
  expires_at: number;
  used_at: number | null;
}

/** SYS-platform-beta/email-code-signup: a pending code (migration 139). `email` null = a sign-in with no address yet. */
export interface EmailCodeRow {
  id: number;
  purpose: "signup" | "signin" | "change";
  ticket_hash: string;
  account_id: number | null;
  email: string | null;
  code_hash: string | null;
  code_salt: string | null;
  attempts: number;
  created_at: number;
  code_expires_at: number;
  /** The ticket's end (Send a new code works until then); `code_expires_at` is the code's. */
  expires_at: number;
  name: string | null;
  password: string | null;
  invite: string | null;
  privacy_version: number | null;
  notices: number;
  ip: string | null;
}

/** A session token's device (SYS-platform-beta/account-settings): carried from token to token as the chain rotates. */
export interface TokenDevice {
  id: string;
  label: string;
  createdAt: string;
}

export interface SessionTokenRow {
  token_hash: string;
  account_id: number;
  expires_at: number;
  created_at: string;
  device_id: string | null;
  device_label: string;
  device_created_at: string | null;
  last_used_at: string | null;
}

/** A kept sign-in's device token (SYS-platform-beta/account-stay-signed-in). */
export interface DeviceLoginRow {
  token_hash: string;
  chain_id: string;
  account_id: number;
  device_id: string;
  device_label: string;
  device_created_at: string;
  idle_until: number;
  cap_at: number;
  last_used_at: string;
}

export interface PlayerRequestRow {
  id: number;
  account_id: number | null;
  account_name: string;
  kind: string;
  text: string;
  contact: string;
  created_at: string;
  status: "open" | "closed";
  note: string;
  closed_at: string | null;
  forwarded_url: string | null;
  /** s298: the sysop's answer, shown to the player (note stays sysop-private). */
  reply: string;
  /** null = the player has not seen the latest close. */
  reply_seen_at: string | null;
  /** '' = the GitHub issue is in sync; 'closed' / 'open' = the state still owed because the last attempt failed. */
  issue_sync: string;
}

export interface AccountListRow {
  id: number;
  account_name: string;
  created_at: string;
  banned_at: string | null;
  ban_reason: string | null;
  ban_until: string | null;
  deleting_at: string | null;
  player_name: string | null;
  level: number | null;
  class_id: number | null;
  race_id: number | null;
  xp: number | null;
  no_topten: number | null;
  /** The immortal byte (+0x6EA): a console `set` marks it (SYS-topten/edited-mark-producer). */
  immortal: number | null;
  last_saved: string | null;
  email: string | null;
  email_verified_at: string | null;
}

/** An admin row's result when the sysop withdrew it before the server ran it. */
export const ADMIN_CANCELLED = "cancelled by the sysop";

/**
 * SYS-platform-beta/console-command-queue: a read that changes nothing (the console's own `status` poll, `rates` / `options`
 * with no changes, `gang list`, the Bots page's `bots`: finding 74, `SYS-platform-beta/console-bots-read-rows-kept`). It rides the queue only to reach the running server: it is never listed as a sysop action,
 * its reader deletes it, and the server purges strays.
 */
export function isAdminLookup(verb: string, arg: string): boolean {
  return verb === "status" || verb === "lockouts" || verb === "bots" || verb === "content-live-use" || ((verb === "rates" || verb === "options" || verb === "events") && (arg === "" || arg === "{}"))
    || (verb === "gang" && arg.startsWith('{"verb":"list"')) || (verb === "test-tools" && /^\{"op":"(show|find)"/.test(arg));
}
export const ADMIN_LOOKUP_SQL = `verb IN ('status', 'lockouts', 'bots', 'content-live-use') OR (verb IN ('rates', 'options', 'events') AND arg IN ('', '{}')) OR (verb = 'gang' AND arg LIKE '{"verb":"list"%') OR (verb = 'test-tools' AND (arg LIKE '{"op":"show"%' OR arg LIKE '{"op":"find"%'))`;

/** One `mail_outbox` row (SYS-platform-beta/email-outbox). Times are epoch ms. */
export interface OutboxRow {
  id: number;
  kind: string;
  to_addr: string;
  account_id: number | null;
  message: string | null;
  state: "sending" | "retry" | "failed";
  tries: number;
  error: string;
  created_at: number;
  last_try_at: number | null;
  next_at: number | null;
  expires_at: number | null;
}

/** One `notice_jobs` row (SYS-platform-beta/email-pack-notice-job). Times are epoch ms. */
export interface NoticeJobRow {
  id: number;
  subject: string;
  body: string;
  state: "sending" | "done" | "cancelled";
  recipients: number;
  sent: number;
  failed: number;
  skipped: number;
  created_at: number;
  finished_at: number | null;
}

/** One `notice_sends` row: one recipient of one notice. `email` is null once the mail is settled (sent or skipped). */
export interface NoticeSendRow {
  job_id: number;
  account_id: number;
  email: string | null;
  state: "pending" | "sent" | "failed" | "skipped";
  error: string;
  tries: number;
  at: number | null;
}

/** An account in its deletion grace (`pendingDeletions`). */
export interface PendingDeletion {
  id: number;
  account_name: string;
  deleting_at: string;
  erase_failures: number;
  erase_error: string;
}

/** deletion-cleanup (audit gap 18): the scheduled erase stops retrying an account after this many failures. */
export const ERASE_MAX_TRIES = 3;

/** server_settings key: the content revision the world snapshot was written on (`saveWorldSnapshot`). */
export const WORLD_SNAPSHOT_REVISION_KEY = "world.snapshotContentRevision";

export interface AdminCommandRow {
  id: number;
  verb: string;
  arg: string;
  created_at: string;
  done_at: string | null;
  result: string | null;
  /** Where it was queued from (`ActionOrigin`); null on rows from before the column. */
  origin: string | null;
}

export interface LeaderboardRow {
  id: number;
  account_name: string;
  name: string;
  xp: number;
  xp_split?: number | null;
  class_id: number;
  level: number;
  gender: number;
  no_topten: number;
  immortal: number;
  /** player+0x6b9 gang ("" = none): the TOPTEN Gang/Guild column. */
  gang?: string;
  /** accounts.is_bot (ADR-0031 d3): the board labels a bot's name (SYS-platform-beta/bots-label). */
  is_bot?: number;
}


/** SQL expression for a stored name's given part (first word), lower-cased (ASCII letters only). */
export const GIVEN_NAME_EXPR = "lower(substr(name, 1, instr(name || ' ', ' ') - 1))";

/** A live account or address ban, as the player's ban text needs it (platform/bans.ts banText). */
export interface BanFacts {
  reason: string;
  /** ISO end of a timed ban; null = until lifted. */
  until: string | null;
  showReason: boolean;
}

/** Owner 2026-11-05: full sign-in addresses are kept this many days, then purged. */
export const LOGIN_HISTORY_DAYS = 7;

/**
 * SYS-platform-beta/privacy-export-field-names (owner s431, option A): the first entry of "Download my data". The file keeps
 * the database's own names, so it is complete and never drifts from what is stored; this note says so in plain words.
 */
export const EXPORT_ABOUT = [
  "This file is the server's own record of your account.",
  "The field names are the names the server's database uses.",
  "Times are in UTC. A time written as a plain number counts milliseconds from 1 January 1970.",
  "Secrets are left out: your password, recovery code, suicide passwords, sign-in keys and email codes.",
  `Sign-in addresses cover the last ${LOGIN_HISTORY_DAYS} days, as the server keeps them.`,
];
/** The console's Sign-ins tab lists the whole window, one account's sign-ins up to this many
 * (loginHistory's default is 20, too few for a week of daily play). */
export const CONSOLE_LOGIN_ROWS = 500;

/** One slot of an account (`listSlots`): the user record, and its character when it has one. */
export interface CharSlotRow {
  user_id: number;
  slot: number;
  /** The slot holds a record a final death left (kept exp, evil points or permanent settings) for its next character. */
  retained: number;
  player_id: number | null;
  name: string | null;
  race_id: number | null;
  class_id: number | null;
  level: number | null;
  lives: number | null;
  room_map: number | null;
  room_x: number | null;
  last_saved: string | null;
  hair_length: string | null;
  hair_color: string | null;
  eye_color: string | null;
  gender: number | null;
  avatar: string | null;
  /** The saved worn items and weapon, for the picker's avatar (SYS-platform-beta/avatar-gear-live). */
  equipment: string | null;
  weapon: string | null;
}

export interface InviteRow {
  code: string;
  note: string;
  created_at: string;
  used_by_account: number | null;
  used_at: string | null;
  /** s306 (audit gap 14): the account that used it; null when unused or the account was erased (ON DELETE SET NULL). */
  used_by_name?: string | null;
}

export interface BugReportRow {
  id: number;
  created_at: string;
  account_id: number | null;
  account_name: string | null;
  player_name: string | null;
  text: string;
  snapshot: string;
  forwarded_url: string | null;
  forwarded_at: string | null;
  /** Dealt with (bug-report-lifecycle); null while open. */
  closed_at: string | null;
  /** "console" or "github" once closed. */
  closed_by: string;
  /** What the reporter is told; may be empty. */
  reply: string;
  reply_seen_at: string | null;
  /** The last forward attempt that failed, and GitHub's answer in plain words (cleared on success). */
  forward_tried_at: string | null;
  forward_error: string;
  /** "closed" while the GitHub issue still owes the close; "" otherwise. */
  issue_sync: string;
}


/** The character_settings part that holds offline play's armed run (`offlineRun`); no client part has this name. */
export const OFFLINE_RUN_PART = "offline-run";
/** The part that holds the character's last offline run report (`offlineReport`, ADR-0027 decision 5). */
export const OFFLINE_REPORT_PART = "offline-report";
/** The server's own parts: never sent to the client as settings, never counted in the account's settings quota. */
export const SERVER_PARTS_SQL = `('${OFFLINE_RUN_PART}', '${OFFLINE_REPORT_PART}')`;

/** One `active_monsters` row as last written (SYS-platform-beta/world-snapshot-tick-hitch). */
export interface WrittenMonster {
  slot: number;
  data: string;
}
