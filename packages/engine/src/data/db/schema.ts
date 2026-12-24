/**
 * players.db's schema: the base tables (SCHEMA), every migration in order (MIGRATIONS; its length is SCHEMA_VERSION).
 * Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files); database.ts re-exports
 * MIGRATIONS and SCHEMA_VERSION, so its importers change nothing.
 */
import { DEFAULT_PREF_BITS } from "../../player/prefs.js";

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  race_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  gender INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  xp_overflow INTEGER NOT NULL DEFAULT 0,
  str INTEGER NOT NULL,
  int INTEGER NOT NULL,
  wil INTEGER NOT NULL,
  hea INTEGER NOT NULL,
  agi INTEGER NOT NULL,
  chr INTEGER NOT NULL,
  hp INTEGER NOT NULL,
  ma INTEGER NOT NULL DEFAULT 0,
  sp INTEGER NOT NULL DEFAULT 0,
  alignment INTEGER NOT NULL DEFAULT 0,
  evil_points INTEGER NOT NULL DEFAULT 0,
  lives INTEGER NOT NULL DEFAULT 9,
  initial_hp_modifier INTEGER NOT NULL DEFAULT 10,
  stat_points_remaining INTEGER NOT NULL DEFAULT 0,
  room_map INTEGER NOT NULL DEFAULT 1,
  room_x INTEGER NOT NULL DEFAULT 1,
  room_y INTEGER NOT NULL DEFAULT 0,
  room_z INTEGER NOT NULL DEFAULT 0,
  suicide_password TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export const MIGRATIONS = [
  `ALTER TABLE players ADD COLUMN suicide_password TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE players ADD COLUMN copper INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN silver INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN gold INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN platinum INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN runic INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN inventory TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE players ADD COLUMN equipment TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE players ADD COLUMN weapon TEXT NOT NULL DEFAULT 'null'`,
  `ALTER TABLE players ADD COLUMN spellbook TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE players ADD COLUMN attack_type INTEGER NOT NULL DEFAULT 5`,
  `ALTER TABLE players ADD COLUMN custom_statline TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE players ADD COLUMN hair_length TEXT NOT NULL DEFAULT 'none'`,
  `ALTER TABLE players ADD COLUMN hair_color TEXT NOT NULL DEFAULT 'black'`,
  `ALTER TABLE players ADD COLUMN eye_color TEXT NOT NULL DEFAULT 'black'`,
  `CREATE TABLE IF NOT EXISTS bank_accounts (
    player_id INTEGER NOT NULL,
    shop_id INTEGER NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (player_id, shop_id)
  )`,
  `ALTER TABLE players ADD COLUMN account_id INTEGER REFERENCES accounts(id)`,
  // F-085: the engine's stand-in for the monster record's DateKilled/TimeKilled stamp
  // (WCCKNMSR @174/@176). Vanilla persists it in the monster DAT, so a template's
  // "first kill" is once per WORLD, forever — which is what re-enables the per-slot
  // drop roll. Kept as world state here (not template data) because that is what it is.
  `CREATE TABLE IF NOT EXISTS monster_templates (
    template_id INTEGER PRIMARY KEY,
    killed INTEGER NOT NULL DEFAULT 0
  )`,
  // F-088 — the stamp itself, widened from the F-085 flag once the respawn timer was
  // captured (the column shape deliberately followed the evidence). Minutes since the
  // epoch, because `_CALC_MINUTES_DIFFERENCE` reduces the DLL's packed DateKilled/
  // TimeKilled to whole minutes and never looks at seconds. NULL on rows written by
  // the flag-only schema: still "killed" for the F-085 drop gate, but with no WHEN,
  // so the F-088 timer skips them exactly as a zero DateKilled does in the DLL.
  `ALTER TABLE monster_templates ADD COLUMN killed_at_minutes INTEGER`,
  // F-100 — the evil-warnings flag (DLL player+0x6ed bit 0x10). Defaults 1 (ON),
  // matching `_CREATE_PLAYER`'s `field_0x6ed |= 0x10`. Toggled by `SET WARNING`.
  `ALTER TABLE players ADD COLUMN evil_warnings INTEGER NOT NULL DEFAULT 1`,
  // SYS-chat/SYS-preferences — saved user-record bits: 1 gossip off (+0x7b7&2, record +0x69), 2 auction
  // off (+0x7b7&4), 4 brief display mode (+0x5e7 == 0, record +0x45). player/chatPrefs.ts.
  `ALTER TABLE players ADD COLUMN chat_prefs INTEGER NOT NULL DEFAULT 0`,
  // SYS-preferences/toggles — the SET preferences (`_CMD_SET`, player/prefs.ts). `pref_bits` packs the on/off flags and
  // the talk speed (+0x5ea); defaults = `_CREATE_PLAYER` (paging Ok, keep exp, talk fast = 1089). The numeric bytes:
  // max pages/gossip/auction (+0x6ec/+0x6ef/+0x6f0, 3), messages level (+0x70b), palette (+0x7b4), broadcast channel
  // (+0x5e8), statline mode (+0x5eb; Full = 2). Before this, talk speed and statline mode reset each login.
  `ALTER TABLE players ADD COLUMN pref_bits INTEGER NOT NULL DEFAULT ${DEFAULT_PREF_BITS}`,
  `ALTER TABLE players ADD COLUMN max_pages INTEGER NOT NULL DEFAULT 3`,
  `ALTER TABLE players ADD COLUMN max_gossip INTEGER NOT NULL DEFAULT 3`,
  `ALTER TABLE players ADD COLUMN max_auction INTEGER NOT NULL DEFAULT 3`,
  `ALTER TABLE players ADD COLUMN messages_level INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN palette INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN broadcast_channel INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN statline_mode INTEGER NOT NULL DEFAULT 2`,
  // SYS-character-creation/lawful-flag — the lawful flag (DLL player+0x53e, 0xf6 = lawful).
  // It lives in the saved user record, so it survives logoff (writers: player/lawful.ts).
  `ALTER TABLE players ADD COLUMN lawful INTEGER NOT NULL DEFAULT 0`,
  // SYS-persistence/load-validation — the saved maxima. `_LOAD_PLAYER` caps current HP/SP against
  // the record's own maxHp/maxSp BEFORE `_CALCULATE_SECONDARY_STATS`, so the stored
  // values are inputs to the load. NULL on rows written before this column (cap after recompute).
  `ALTER TABLE players ADD COLUMN max_hp INTEGER`,
  `ALTER TABLE players ADD COLUMN max_sp INTEGER`,
  // SYS-quit-reroll-disconnect/hangup — the hung-up flag (DLL player+0x6e2 & 0x20), set by
  // `_LJNGAME_HUPROU`, reported and cleared by `_LOAD_PLAYER`.
  `ALTER TABLE players ADD COLUMN hung_up INTEGER NOT NULL DEFAULT 0`,
  // SYS-action-delay/nightly-cleanup — the nightly per-player pass (`_LJNGAME_MCUROU`)
  // reads/writes these record fields: half-minutes played since the last cleanup (player+0x6f3, +1 per SLOW
  // tick), lifetime minutes (+0x7a7/0x7a9) and the evil-points-gained-since-cleanup bit (+0x6ed & 0x40).
  `ALTER TABLE players ADD COLUMN half_minutes INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN lifetime_minutes INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN evil_gained INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN gang_items_gone INTEGER NOT NULL DEFAULT 0`,
  // SYS-quests/script-engine — the player+0x722/+0x75e ability grant table (30 id/value slots) the quest
  // scripts write (`giveability` / `addability` / `removeability`, F-167). A JSON list of [id, value].
  `ALTER TABLE players ADD COLUMN ability_grants TEXT NOT NULL DEFAULT '[]'`,
  // SYS-status-effects/persistence — the active-spell slots (player+0x40/+0x54/+0x68: spell, value, rounds left) and
  // poison (+0xbe) are record fields no quit or hangup path clears. Live 2026-10-15 (multisession/aplus6.json): a
  // poisoned L20 mage quit with poison 2 and slot 0 = 250 (rounds 378 on disk), relogged, and the slow tick went on.
  `ALTER TABLE players ADD COLUMN active_spells TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE players ADD COLUMN poison INTEGER NOT NULL DEFAULT 0`,
  // SYS-room-types/colliseum — +0x6FE `arenahp`, the colliseum death save's HP (set_user_location).
  `ALTER TABLE players ADD COLUMN arena_hp INTEGER NOT NULL DEFAULT 0`,
  // F-086 — live shop stock (`ShopNow`). Vanilla keeps it in the shop record
  // itself (WCCSHOPS): there is no template/instance split, so a shop bought out
  // STAYS bought out until a restock fires. The engine re-seeded every shop from
  // the static DAT at world load, which made a restart a free full restock.
  // Keyed by (shop, slot). Superseded by `shop_stock_lines`, keyed (shop, item id, copy), at the end of this list
  // (ADR-0033 rule 8); rows left here are old ones the first boot converts and clears.
  `CREATE TABLE IF NOT EXISTS shop_stock (
    shop_id INTEGER NOT NULL,
    slot INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    PRIMARY KEY (shop_id, slot)
  )`,
  // F-110 — a REVEALED hidden exit (`search <dir>`). Vanilla persists the reveal
  // in the ROOM record: `_SEARCH_FOR_HIDDEN_EXITS` sets `para1[dir] = 4` and the
  // record's dirty byte at +0x5ed (the same byte F-088's kill stamp uses), so a
  // secret door found once stays open for everyone across a restart. The engine's
  // room state is in-memory, so a restart re-hid every found exit; this table gives
  // the reveal a lifetime. `(map, x, y, z)` is the room's full coords — F-110 names
  // the column `room` (the room number = `x` in the shipped data); the full tuple
  // is stored so the key is unambiguous however `roomKey` keys the room. Only the
  // hidden-exit reveal is persisted (scope note): locked/bolted/trap share the DLL
  // mechanism but were not read in the decompile, so they are deliberately not here.
  `CREATE TABLE IF NOT EXISTS room_exit_state (
    map INTEGER NOT NULL,
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    z INTEGER NOT NULL,
    direction INTEGER NOT NULL,
    revealed INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (map, x, y, z, direction)
  )`,
  // SYS-platform-beta/session-token — reconnect credentials. Only the SHA-256 of a token is stored, so a copy of
  // the DB yields no usable session. One account may hold several (one per browser tab that signed in).
  `CREATE TABLE IF NOT EXISTS session_tokens (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_session_tokens_account ON session_tokens (account_id)`,
  // SYS-platform-beta/invite-gate — single-use closed-beta invite codes (minted by the admin CLI).
  `CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    used_by_account INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    used_at TEXT
  )`,
  // SYS-platform-beta/tester-intake — every tester bug report, stored before any forwarding is attempted.
  `CREATE TABLE IF NOT EXISTS bug_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    account_id INTEGER,
    account_name TEXT,
    player_name TEXT,
    text TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    forwarded_url TEXT,
    forwarded_at TEXT
  )`,
  // SYS-inventory/key-ring: the 50-slot key ring (player+0x32f), apart from the carry slots
  `ALTER TABLE players ADD COLUMN key_ring TEXT NOT NULL DEFAULT '[]'`,
  // SYS-platform-beta/admin-tools — a ban is a flag on the account; the admin CLI sets and clears it.
  `ALTER TABLE accounts ADD COLUMN banned_at TEXT`,
  `ALTER TABLE accounts ADD COLUMN ban_reason TEXT NOT NULL DEFAULT ''`,
  // SYS-platform-beta/admin-tools — the CLI (a separate process) enqueues live-server verbs here; the running
  // server polls, executes each row once and records the outcome in `result`.
  `CREATE TABLE IF NOT EXISTS admin_commands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    verb TEXT NOT NULL,
    arg TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    done_at TEXT,
    result TEXT
  )`,
  // SYS-party/follow-refusals — the drag slot (record +0x6e6) is saved. `_CREATE_PLAYER` leaves it 0 and only the
  // 0xffff writes clear it, so 1 = "not 0xffff" (never written, or a DRAG target at save). F-194.
  `ALTER TABLE players ADD COLUMN drag_slot_stale INTEGER NOT NULL DEFAULT 1`,
  // SYS-death-respawn/death-drop-overflow — the record's 20-room history (+0x547 maps / +0x597 rooms, newest first), read
  // by the death drop's trail step. Saved with the record, so it outlives a logoff.
  `ALTER TABLE players ADD COLUMN room_history TEXT NOT NULL DEFAULT '[]'`,
  // SYS-doors/hidden-rehide — F-110's premise refuted: the DLL's boot pass re-hides every revealed exit (and relocks
  // every door), so no reveal outlives a restart in vanilla. The table it persisted to is dropped.
  `DROP TABLE IF EXISTS room_exit_state`,
  // SYS-preferences/keep-exp-persist — the permanent-info record's experience (+0xaf billions / +0xb3 remainder), keyed on
  // the account like the DLL's genbb record, so a KEEPEXP carry-over outlives a restart. NULL = no record.
  `ALTER TABLE accounts ADD COLUMN kept_exp_billions INTEGER`,
  `ALTER TABLE accounts ADD COLUMN kept_exp_remainder INTEGER`,
  // SYS-inventory/limited-items-shops — the item game-limit counts (the DLL's item record +0x2f0, shop-BUY drift included),
  // one snapshot replaced whole. Row item_id 0 is the "a snapshot was written" marker (item ids start at 1), so an empty
  // snapshot (no limited item in play) differs from a DB that never had one.
  `CREATE TABLE IF NOT EXISTS item_counts (
    item_id INTEGER PRIMARY KEY,
    count INTEGER NOT NULL
  )`,
  // SYS-spawn/active-monster-persistence — the active monsters (the DLL's WCCACMSR records), one snapshot replaced whole and
  // written with item_counts in one transaction. Row instance_id 0 is the "a snapshot was written" marker (ids start at 1).
  `CREATE TABLE IF NOT EXISTS active_monsters (
    instance_id INTEGER PRIMARY KEY,
    slot INTEGER NOT NULL,
    data TEXT NOT NULL
  )`,
  // SYS-platform-beta/live-knobs — operator settings changed while the server runs (the `rates` admin verb), keyed by the
  // option name. They override the environment at boot (world/operatorOptions.ts withSavedRates).
  `CREATE TABLE IF NOT EXISTS server_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  // SYS-inventory/nightly-sweep + SYS-doors/exit-state-persists — the room records' run-time state (floors, hidden slots, coins,
  // exit words) for the rooms that differ from their data seed, replaced whole with the world snapshot (world/roomState.ts).
  // Row (0, 0) is the "a snapshot was written" marker.
  `CREATE TABLE IF NOT EXISTS room_state (
    map INTEGER NOT NULL,
    room INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (map, room)
  )`,
  // SYS-persistence/permanent-info-carryover — the permanent-info record's settings half (: palette, messages
  // the 0x6ed / 0x7b7 words, flood limits, statline, talk and display modes, the custom statline), JSON
  // (world/retainedExp.ts PermanentSettings), keyed on the account beside kept_exp_*. NULL = no record.
  `ALTER TABLE accounts ADD COLUMN permanent_settings TEXT`,
  // SYS-quit-reroll-disconnect/quit-light-live — the lit light is part of the record (+0x6ab readied slot, +0xcc light): a quit or
  // hangup leaves it lit and it is still lit at the next entry (live s122). NULL = nothing readied.
  `ALTER TABLE players ADD COLUMN light_slot INTEGER`,
  `ALTER TABLE players ADD COLUMN light_value INTEGER NOT NULL DEFAULT 0`,
  // SYS-evil-points/evilkeep-carryover — the record (save_evil_points): the evil points a final
  // death keeps for the account's next character. NULL = no record.
  `ALTER TABLE accounts ADD COLUMN kept_evil INTEGER`,
  // SYS-topten/hide-flag — PS_NOTOPTEN (+settings 0x4000): the sysop keeps the character off the TOPTEN board
  // (GOD <user> DISABLE TOPTEN, here the console's `set <account> topten hide`). Per character: a new one starts
  // clear.
  `ALTER TABLE players ADD COLUMN no_topten INTEGER NOT NULL DEFAULT 0`,
  // SYS-persistence/hangup-keeps-hidden — HIDE's +0x5EC byte is part of the record and only cmd_quit (~722)
  // and suicide clear it before the save, so a hangup comes back hidden (live s198, fixtures/live/stealth/s198-stealth-relog.json).
  `ALTER TABLE players ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`,
  // arena_hp again: s180 inserted it mid-list (above), so a DB already past that index (the beta DB at the 2026-11-01
  // deploy, version 64 -> 66) skipped it and the boot failed on the missing column. Append-only from here; this entry
  // adds it where it is missing and is a duplicate-column no-op everywhere else.
  `ALTER TABLE players ADD COLUMN arena_hp INTEGER NOT NULL DEFAULT 0`,
  // SYS-topten/trailing-cell + SYS-room-display/look-player-tags — the record's +0x6EA immortal byte: TOP's
  // EDITED mark (update_edit) and LOOK's. Vanilla's sysop SUMMON/TWEAK set it (
  // 3143+); the console's producer is SYS-topten/edited-mark-producer. A new character starts clear.
  `ALTER TABLE players ADD COLUMN immortal INTEGER NOT NULL DEFAULT 0`,
  // SYS-stealth/convert-abilities-xp-split — the DLL's expbil while exprem >= 1e9 (the quest-131 take-back's borrow; saved as
  // the two words, so it survives a relog until the next gain). NULL = the pair is divmod(xp, 1e9).
  `ALTER TABLE players ADD COLUMN xp_split INTEGER`,
  // SYS-gangs/store-and-flags (world/gangs.ts): the player's gang name (+0x6b9, "" = none) and its +0x7b7 gang bits
  // (PF_LIEUTENANT 0x100, PF_PROMOTED 0x200, PF_DEMOTED 0x400), and the WCCGANGS record store (struct gang)
  // keyed like the DLL's key 0: the name upper-cased, 19 max.
  `ALTER TABLE players ADD COLUMN gang TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE players ADD COLUMN gang_bits INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS gangs (
    gang_key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    exp INTEGER NOT NULL DEFAULT 0,
    leader TEXT NOT NULL,
    created INTEGER NOT NULL DEFAULT 0,
    members INTEGER NOT NULL DEFAULT 0,
    flags INTEGER NOT NULL DEFAULT 0,
    overexp INTEGER NOT NULL DEFAULT 0,
    overflows INTEGER NOT NULL DEFAULT 0
  )`,
  // SYS-gangs/btrieve-dup-update-order: a Btrieve duplicate chain is in insertion order, and an update that changes the key
  // value re-inserts the record at the end of its new chain (Btrieve 5.1/6.x docs: "chronological order ... can change when
  // you update records and change their key values"; a new duplicate is "added to the end of the series"). `exp_seq` is that
  // chain position for the DESCENDING experience keys the game walks with ties: WCCUSERS key 2 (the BROADGANG member list,
  // `xp`) and WCCGANGS key 1 (TOPTEN GANGS, `exp`). The triggers move a row to the end on insert and whenever its experience
  // actually changes, on every write path. Existing rows start in id / rowid (creation) order. MBBSEmu keeps a record's id on
  // update, so the oracle cannot show this (OR-row in mmud/docs/oracle-repairs.md); the engine follows the original.
  `ALTER TABLE players ADD COLUMN exp_seq INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE gangs ADD COLUMN exp_seq INTEGER NOT NULL DEFAULT 0`,
  `UPDATE players SET exp_seq = id;
  UPDATE gangs SET exp_seq = rowid;
  CREATE TRIGGER IF NOT EXISTS players_exp_seq_insert AFTER INSERT ON players BEGIN
    UPDATE players SET exp_seq = (SELECT COALESCE(MAX(exp_seq), 0) + 1 FROM players) WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS players_exp_seq_update AFTER UPDATE OF xp ON players WHEN NEW.xp IS NOT OLD.xp BEGIN
    UPDATE players SET exp_seq = (SELECT COALESCE(MAX(exp_seq), 0) + 1 FROM players) WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS gangs_exp_seq_insert AFTER INSERT ON gangs BEGIN
    UPDATE gangs SET exp_seq = (SELECT COALESCE(MAX(exp_seq), 0) + 1 FROM gangs) WHERE gang_key = NEW.gang_key;
  END;
  CREATE TRIGGER IF NOT EXISTS gangs_exp_seq_update AFTER UPDATE OF exp ON gangs WHEN NEW.exp IS NOT OLD.exp BEGIN
    UPDATE gangs SET exp_seq = (SELECT COALESCE(MAX(exp_seq), 0) + 1 FROM gangs) WHERE gang_key = NEW.gang_key;
  END;`,
  // SYS-gangs/controller-key-stock (world/gangShops.ts): a gang house shop's live record. STOCK / UNSTOCK / MARKUP and the BUY of a
  // last copy edit the shop record itself in the DLL (ten slots of item / quantity / price / currency, the markup, and the stocker's
  // user-id at +0x127). One row per slot, one meta row per shop; `owner_id` (the stocker's player id) is superseded by `owner_account` below.
  `CREATE TABLE IF NOT EXISTS gang_shop_slots (
    shop_id INTEGER NOT NULL,
    slot INTEGER NOT NULL,
    item_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    price INTEGER NOT NULL,
    currency INTEGER NOT NULL,
    PRIMARY KEY (shop_id, slot)
  )`,
  `CREATE TABLE IF NOT EXISTS gang_shops (
    shop_id INTEGER PRIMARY KEY,
    markup INTEGER NOT NULL,
    owner_id INTEGER
  )`,
  // SYS-gangs/shop-stocker-account-key: the DLL keys the stocker (shop +0x127) and every bankbook (WCCBANKS key 0) by the BBS user-id,
  // which outlives a character: a remade character on the same account is paid. The engine's user-id was the account (now the slot,
  // char_slots below), so the stocker
  // is the account, backfilled from the old player-id column.
  `ALTER TABLE gang_shops ADD COLUMN owner_account INTEGER`,
  `UPDATE gang_shops SET owner_account = (SELECT account_id FROM players WHERE players.id = gang_shops.owner_id) WHERE owner_id IS NOT NULL`,
  // A book written for a user-id with no character (deposit_gangleaders_account after a permadeath, before the remake): get_bankbook_data
  // creates it under the user-id and the account's next character reads it. Held per account, moved into bank_accounts at creation.
  `CREATE TABLE IF NOT EXISTS account_bankbooks (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    shop_id INTEGER NOT NULL,
    balance INTEGER NOT NULL,
    PRIMARY KEY (account_id, shop_id)
  )`,
  // SYS-platform-beta/account-characters-model (ADR-0024 §7): each character slot of an account is one vanilla user record (the BBS
  // user-id). The slot carries what outlives its character: the permanent-info record (kept exp, settings), the kept evil points,
  // the bankbooks and a gang shop's stocker. An account's existing record becomes its slot 1.
  `CREATE TABLE IF NOT EXISTS char_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    kept_exp_billions INTEGER,
    kept_exp_remainder INTEGER,
    kept_evil INTEGER,
    permanent_settings TEXT,
    UNIQUE (account_id, slot)
  )`,
  `INSERT INTO char_slots (account_id, slot, kept_exp_billions, kept_exp_remainder, kept_evil, permanent_settings)
    SELECT id, 1, kept_exp_billions, kept_exp_remainder, kept_evil, permanent_settings FROM accounts`,
  `ALTER TABLE players ADD COLUMN user_id INTEGER`,
  `UPDATE players SET user_id = (SELECT c.id FROM char_slots c WHERE c.account_id = players.account_id AND c.slot = 1)
    WHERE account_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS user_bankbooks (
    user_id INTEGER NOT NULL REFERENCES char_slots(id) ON DELETE CASCADE,
    shop_id INTEGER NOT NULL,
    balance INTEGER NOT NULL,
    PRIMARY KEY (user_id, shop_id)
  )`,
  `INSERT INTO user_bankbooks (user_id, shop_id, balance)
    SELECT c.id, b.shop_id, b.balance FROM account_bankbooks b JOIN char_slots c ON c.account_id = b.account_id AND c.slot = 1`,
  `DROP TABLE IF EXISTS account_bankbooks`,
  `ALTER TABLE gang_shops ADD COLUMN owner_user INTEGER`,
  `UPDATE gang_shops SET owner_user = (SELECT c.id FROM char_slots c WHERE c.account_id = gang_shops.owner_account AND c.slot = 1)
    WHERE owner_account IS NOT NULL`,
  // SYS-platform-beta/account-settings (mmud/docs/ideas/account-settings.md §2, §7): the recovery code (hashed like a password),
  // the self-serve delete's grace mark, the last sign-in, and each session token's device (a token chain keeps its device).
  `ALTER TABLE accounts ADD COLUMN recovery_hash TEXT`,
  `ALTER TABLE accounts ADD COLUMN deleting_at TEXT`,
  `ALTER TABLE accounts ADD COLUMN last_sign_in_at TEXT`,
  `ALTER TABLE session_tokens ADD COLUMN device_id TEXT`,
  `ALTER TABLE session_tokens ADD COLUMN device_label TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE session_tokens ADD COLUMN device_created_at TEXT`,
  `ALTER TABLE session_tokens ADD COLUMN last_used_at TEXT`,
  // SYS-platform-beta/player-requests (account-settings.md §3): "Contact the sysop". `contact` never leaves the DB.
  `CREATE TABLE IF NOT EXISTS player_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
    account_name TEXT NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    note TEXT NOT NULL DEFAULT '',
    closed_at TEXT,
    forwarded_url TEXT
  )`,
  // SYS-platform-beta/admin-accounts-tab + admin-connections-tab (owner 2026-11-05): sign-in history with the full address,
  // kept 7 days (LOGIN_HISTORY_DAYS) and shown masked; IP bans keep their address while the ban stands.
  `CREATE TABLE IF NOT EXISTS login_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    ip TEXT NOT NULL,
    at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS login_history_account ON login_history (account_id, at)`,
  `CREATE TABLE IF NOT EXISTS ip_bans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL UNIQUE,
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  // SYS-platform-beta/avatar-compositor + avatar-cosmetics-format: the avatar's cosmetic picks, a client cosmetic (one JSON
  // record, player/avatarCosmetics.ts). Changed from s292's unshipped "primary,secondary" column before its first deploy.
  `ALTER TABLE players ADD COLUMN avatar TEXT NOT NULL DEFAULT ''`,
  // SYS-platform-beta/email-pack (mmud/docs/ideas/email-pack.md §5): the account's address, its verification and its notices opt-in,
  // and the hashed single-use verify/reset links. Account-level, never per character; unused while the pack is off.
  `ALTER TABLE accounts ADD COLUMN email TEXT`,
  `ALTER TABLE accounts ADD COLUMN email_verified_at TEXT`,
  `ALTER TABLE accounts ADD COLUMN email_notices INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS email_tokens (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
    email TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS email_tokens_account ON email_tokens (account_id, purpose)`,
  // SYS-platform-beta/player-request-replies (s298): the sysop's reply to the player, whether they have seen it, and the
  // GitHub issue state still owed after a failed close/reopen.
  `ALTER TABLE player_requests ADD COLUMN reply TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE player_requests ADD COLUMN reply_seen_at TEXT`,
  `ALTER TABLE player_requests ADD COLUMN issue_sync TEXT NOT NULL DEFAULT ''`,
  // s302 (audit gap 3): a sysop's temporary password works until this time, and only to sign in and choose a new one.
  `ALTER TABLE accounts ADD COLUMN temp_password_until TEXT`,
  // SYS-platform-beta/email-outbox (audit gap 3): mail that failed waits here for a retry and shows in the console. A row is
  // deleted once sent; `message` is cleared when the row gives up, and a verify/reset mail (a live link) never stores it.
  `CREATE TABLE IF NOT EXISTS mail_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    to_addr TEXT NOT NULL,
    account_id INTEGER,
    message TEXT,
    state TEXT NOT NULL CHECK (state IN ('sending', 'retry', 'failed')),
    tries INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    last_try_at INTEGER,
    next_at INTEGER,
    expires_at INTEGER
  )`,
  // SYS-platform-beta/email-pack-notice-job (audit gap 10): a notice is a job the running server sends in paced batches, so
  // it survives a closed browser or a restart. The counts live on the job; a recipient's address is cleared once its mail is
  // settled, and the per-address rows go 30 days after the job ends (an erased account's at once).
  `CREATE TABLE IF NOT EXISTS notice_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('sending', 'done', 'cancelled')),
    recipients INTEGER NOT NULL DEFAULT 0,
    sent INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS notice_sends (
    job_id INTEGER NOT NULL REFERENCES notice_jobs(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL,
    email TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending', 'sent', 'failed', 'skipped')),
    error TEXT NOT NULL DEFAULT '',
    tries INTEGER NOT NULL DEFAULT 0,
    at INTEGER,
    PRIMARY KEY (job_id, account_id)
  )`,
  // SYS-platform-beta/sysop-accounts-view (audit gaps 6, 16): timed account and address bans; null = until lifted.
  `ALTER TABLE accounts ADD COLUMN ban_until TEXT`,
  `ALTER TABLE ip_bans ADD COLUMN expires_at TEXT`,
  // SYS-platform-beta/ban-and-revoke-messaging (audit gaps 15, 8): the sysop picks per ban whether its reason is shown to
  // the player (owner s307: default hidden); a revoked sign-in keeps its reason, by token hash, until the token would
  // have expired, so the device that presents it is told why (never an account-name lookup: no enumeration).
  `ALTER TABLE accounts ADD COLUMN ban_show_reason INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE ip_bans ADD COLUMN show_reason INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS session_revocations (
    token_hash TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  // SYS-platform-beta/bug-report-lifecycle (audit gaps 25, 28): a report is dealt with (by the sysop or by its GitHub
  // issue closing) and the reporter told like a request reply; the last failed forward is kept for the console card;
  // `issue_sync` = a close still owed to the GitHub issue (retried by the forward pass).
  `ALTER TABLE bug_reports ADD COLUMN closed_at TEXT`,
  `ALTER TABLE bug_reports ADD COLUMN closed_by TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE bug_reports ADD COLUMN reply TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE bug_reports ADD COLUMN reply_seen_at TEXT`,
  `ALTER TABLE bug_reports ADD COLUMN forward_tried_at TEXT`,
  `ALTER TABLE bug_reports ADD COLUMN forward_error TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE bug_reports ADD COLUMN issue_sync TEXT NOT NULL DEFAULT ''`,
  // SYS-platform-beta/deletion-cleanup (audit gap 18): failed scheduled erases are counted; the pass gives up at
  // ERASE_MAX_TRIES and the console shows the last error.
  `ALTER TABLE accounts ADD COLUMN erase_failures INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE accounts ADD COLUMN erase_error TEXT NOT NULL DEFAULT ''`,
  // (audit gap 19): GitHub issues forwarded from an erased account, still to close and scrub; a row goes once done.
  `CREATE TABLE IF NOT EXISTS erased_issues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  )`,
  // SYS-platform-beta/automation-settings-server-sync (owner s314): the web client's automation settings, kept per
  // character (gone with the character) and per account (gone with the account); client JSON the engine never reads.
  `CREATE TABLE IF NOT EXISTS character_settings (
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    part TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (player_id, part)
  )`,
  `CREATE TABLE IF NOT EXISTS account_settings (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    part TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (account_id, part)
  )`,
  // SYS-platform-beta/privacy-story (owner s322/s323): the accepted privacy notice version, and the idle-erase warnings.
  `ALTER TABLE accounts ADD COLUMN privacy_version INTEGER`,
  `ALTER TABLE accounts ADD COLUMN privacy_accepted_at TEXT`,
  `ALTER TABLE accounts ADD COLUMN idle_erase_at TEXT`,
  `ALTER TABLE accounts ADD COLUMN idle_warned INTEGER NOT NULL DEFAULT 0`,
  // SYS-platform-beta/live-events (ADR-0025): the operator's timed events; times are epoch ms. A row outlives its end so the
  // console can list recent events; the boot prunes old ones.
  `CREATE TABLE IF NOT EXISTS live_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    exp_mult REAL NOT NULL,
    cash_mult REAL NOT NULL,
    created_at TEXT NOT NULL
  )`,
  // SYS-platform-beta/offline-play: the account's banked offline-play allowance, in seconds (platform/offlineAllowance.ts).
  `ALTER TABLE accounts ADD COLUMN offline_bank_sec INTEGER NOT NULL DEFAULT 0`,
  // SYS-platform-beta/offline-push: a player's devices that take a push when an offline run ends (platform/playerPush.ts).
  `CREATE TABLE IF NOT EXISTS player_push (
    endpoint TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_ok_at TEXT,
    last_error TEXT
  )`,
  // SYS-platform-beta/sysop-banner: the sysop's uploaded branding images (platform/banner.ts), kept in the DB so a backup
  // carries them. `sha` names the served file, so a new upload is a new URL.
  `CREATE TABLE IF NOT EXISTS brand_assets (
    name TEXT PRIMARY KEY,
    mime TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    sha TEXT NOT NULL,
    bytes BLOB NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  // SYS-platform-beta/email-code-signup (s409): a 6-digit code confirms an address (at sign-up, at a sign-in that still
  // needs one, on a change). The client holds the ticket; only hashes are kept. A sign-up's account exists only once its
  // code is right, so the pending sign-up (name, password hash, invite, privacy, notices, ip) waits here until then.
  `CREATE TABLE IF NOT EXISTS email_codes (
    id INTEGER PRIMARY KEY,
    purpose TEXT NOT NULL CHECK (purpose IN ('signup', 'signin', 'change')),
    ticket_hash TEXT NOT NULL UNIQUE,
    account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
    email TEXT,
    code_hash TEXT,
    code_salt TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    code_expires_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    name TEXT,
    password TEXT,
    invite TEXT,
    privacy_version INTEGER,
    notices INTEGER NOT NULL DEFAULT 0,
    ip TEXT
  )`,
  // SYS-platform-beta/console-actions-origin — where a sysop action was queued from (computer, phone, tablet, server); null on old rows.
  `ALTER TABLE admin_commands ADD COLUMN origin TEXT`,
  // SYS-platform-beta/console-signin-device: a short device name per sign-in ("Safari on iOS", net/accountSettings.ts
  // deviceLabel), never the raw user agent; kept and purged with the row (LOGIN_HISTORY_DAYS). Null on older rows.
  `ALTER TABLE login_history ADD COLUMN device TEXT`,
  // SYS-platform-beta/live-events-more-effects (s435): an event's drop, spawn and regen boosts (D-031..D-033), and the
  // operator's saved presets.
  `ALTER TABLE live_events ADD COLUMN drop_mult REAL NOT NULL DEFAULT 1`,
  `ALTER TABLE live_events ADD COLUMN spawn_mult REAL NOT NULL DEFAULT 1`,
  `ALTER TABLE live_events ADD COLUMN regen_mult REAL NOT NULL DEFAULT 1`,
  `CREATE TABLE IF NOT EXISTS event_presets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    minutes INTEGER NOT NULL,
    exp_mult REAL NOT NULL,
    cash_mult REAL NOT NULL,
    drop_mult REAL NOT NULL,
    spawn_mult REAL NOT NULL,
    regen_mult REAL NOT NULL,
    created_at TEXT NOT NULL
  )`,
  // SYS-platform-beta/visited-rooms-tracking (owner s471): the rooms a character has been in, for the client's
  // map labels. Appended last: migrations run by count (`user_version`), so one inserted mid-list never runs on an existing DB.
  // Platform state (player/visitedRooms.ts): `{ map: base64 bitset }`, gone with the character, written only when it grows.
  `CREATE TABLE IF NOT EXISTS player_visited (
    player_id INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    rooms TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  // SYS-platform-beta/bots-accounts (ADR-0031 decisions 5, 8, 10): an account the server made for a bot (one character, never
  // signed into), and the bot's own record: its home time zone (IANA), the response it drew for when a human attacks it, and
  // when it was retired (null = active; a retired bot never plays again and a new one takes its slot).
  `ALTER TABLE accounts ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS bots (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    home_tz TEXT NOT NULL,
    attacked TEXT NOT NULL CHECK (attacked IN ('fight', 'leave', 'hangup')),
    created_at TEXT NOT NULL,
    retired_at TEXT
  )`,
  // SYS-platform-beta/bots-governor (ADR-0031 d4): the bot's level cap (null = none worked out yet). Kept per bot, because a
  // bot with no humans to measure against keeps the cap it has (platform/bots/governor.ts).
  `ALTER TABLE bots ADD COLUMN cap INTEGER`,
  // ADR-0031 d10 (owner s494): a fourth response, fight to the death. SQLite can't change a CHECK in place: the table is
  // rebuilt with every row kept (nothing references it).
  `CREATE TABLE bots_d10 (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    home_tz TEXT NOT NULL,
    attacked TEXT NOT NULL CHECK (attacked IN ('fight', 'leave', 'hangup', 'death')),
    created_at TEXT NOT NULL,
    retired_at TEXT,
    cap INTEGER
  );
  INSERT INTO bots_d10 (account_id, home_tz, attacked, created_at, retired_at, cap)
    SELECT account_id, home_tz, attacked, created_at, retired_at, cap FROM bots;
  DROP TABLE bots;
  ALTER TABLE bots_d10 RENAME TO bots;`,
  // SYS-platform-beta/account-stay-signed-in (mmud/docs/ideas/stay-signed-in.md): "Keep me signed in on this device". One row
  // per live device token (only its SHA-256), in an httpOnly cookie; each use rotates it within its chain. `idle_until` slides
  // 30 days from the last use; `cap_at` is the chain's hard 90-day end. A rotated-out hash stays in device_login_spent until
  // the cap: presented again after its grace, it revokes the whole chain (a stolen copy).
  `CREATE TABLE IF NOT EXISTS device_logins (
    token_hash TEXT PRIMARY KEY,
    chain_id TEXT NOT NULL,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    device_label TEXT NOT NULL DEFAULT '',
    device_created_at TEXT NOT NULL,
    idle_until INTEGER NOT NULL,
    cap_at INTEGER NOT NULL,
    last_used_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_device_logins_account ON device_logins (account_id);
  CREATE TABLE IF NOT EXISTS device_login_spent (
    token_hash TEXT PRIMARY KEY,
    chain_id TEXT NOT NULL,
    spent_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );`,
  // SYS-platform-beta/death-history (owner s534): the deaths a character has survived, for the client's Deaths section. Platform
  // state, append-only, written once per death (world/playerDeath.ts), gone with the character (ON DELETE CASCADE). `room_name` and
  // `cause` are only what the terminal showed the player; `at` is epoch milliseconds from the engine clock.
  `CREATE TABLE IF NOT EXISTS player_deaths (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    room_name TEXT,
    cause TEXT NOT NULL,
    level INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_player_deaths_player ON player_deaths (player_id, id);`,
  // SYS-platform-beta/save-writer-resend-idempotence: the last save batch committed, written in that batch's own transaction
  // (saveWrite.ts `writeBatch`). A batch resent after a writer death whose COMMIT had landed is skipped, not written twice (a
  // second write moves a character with two xp images in it to the end of the exp_seq chain again). One row: only the last
  // committed batch can be unacked. `run` is one PlayerDatabase open (seq counts from 1 per open); `failed` its failed rows.
  `CREATE TABLE IF NOT EXISTS save_batch_applied (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    run TEXT NOT NULL,
    seq INTEGER NOT NULL,
    failed TEXT NOT NULL
  );`,
  // SYS-platform-beta/editor-p1-shop-stock-world-state (ADR-0033 rule 8): saved shop stock is keyed (shop, item id, copy), not by
  // the slot index in the compacted `shop.items`, so a shop edit that adds or removes a line no longer shifts later quantities onto
  // the wrong item. `copy` = which line of that item in the shop (0 = first; vanilla shop 150 lists item 1436 twice). The old
  // slot-keyed rows stay in `shop_stock` until the next boot converts them against the loaded shops (world/shopStock.ts `attach`),
  // which needs the shop data a migration does not have. A new table rather than a rename, so the entry is safe to run twice.
  `CREATE TABLE IF NOT EXISTS shop_stock_lines (
    shop_id INTEGER NOT NULL,
    item_id INTEGER NOT NULL,
    copy INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    PRIMARY KEY (shop_id, item_id, copy)
  );`,
  // SYS-platform-beta/editor-p1-save-content-revision (ADR-0033 rule 7): the content revision a save last ran on. NULL = saved
  // before the column (the login reconcile does not need it: player/contentReconcile.ts keys on what history deleted).
  `ALTER TABLE players ADD COLUMN content_revision INTEGER`,
  // SYS-platform-beta/console-events-recurring (owner picks s735): an event that repeats every week on the ticked days
  // (`days` bit 0 = Sunday), starting `start_minute` after midnight in the server's zone. Each run is a live_events row with
  // its series_id (NULL = a one-off event, or a run whose series was stopped).
  `CREATE TABLE IF NOT EXISTS event_series (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    days INTEGER NOT NULL,
    start_minute INTEGER NOT NULL,
    minutes INTEGER NOT NULL,
    exp_mult REAL NOT NULL,
    cash_mult REAL NOT NULL,
    drop_mult REAL NOT NULL DEFAULT 1,
    spawn_mult REAL NOT NULL DEFAULT 1,
    regen_mult REAL NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );`,
  `ALTER TABLE live_events ADD COLUMN series_id INTEGER`,
  // A preset may keep its repeat: the ticked days and start time (NULL = a one-off preset).
  `ALTER TABLE event_presets ADD COLUMN repeat_days INTEGER`,
  `ALTER TABLE event_presets ADD COLUMN start_minute INTEGER`,
  // SYS-persistence/relog-stat-spell-bonus: the record holds the natural stats (`basstr`.., +0x9A) and the current ones (`str`..), and
  // `load_player` keeps both, so a stat spell's bonus survives a sign-out. NULL = saved before the columns; the next boot fills
  // it from the running spells (player/currentStats.ts), which needs the spell table a migration does not have.
  `ALTER TABLE players ADD COLUMN cur_str INTEGER`,
  `ALTER TABLE players ADD COLUMN cur_int INTEGER`,
  `ALTER TABLE players ADD COLUMN cur_wil INTEGER`,
  `ALTER TABLE players ADD COLUMN cur_hea INTEGER`,
  `ALTER TABLE players ADD COLUMN cur_agi INTEGER`,
  `ALTER TABLE players ADD COLUMN cur_chr INTEGER`,
  // SYS-platform-beta/bots-rest-survives-restart (owner s873): when the bot last left the game (epoch ms by the engine's clock,
  // null = never), so its rest runs on through a restart.
  `ALTER TABLE bots ADD COLUMN left_at INTEGER`,
  // SYS-platform-beta/chat-ignore-player + chat-mute-account: a player's lasting ignore list (by account; `name` is the character
  // the player picked, all they are ever shown) and the sysop's chat mutes (`until` null = until lifted).
  `CREATE TABLE IF NOT EXISTS chat_ignores (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    ignored_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (account_id, ignored_account_id, name)
  );
  CREATE TABLE IF NOT EXISTS account_mutes (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    muted_at TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    until TEXT,
    show_reason INTEGER NOT NULL DEFAULT 0
  );`,
];

/** The schema version this code writes and understands. */
export const SCHEMA_VERSION = MIGRATIONS.length;
