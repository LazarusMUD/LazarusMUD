/**
 * The DLL's sysop options that the engine's gameplay reads (`reload__wccmmud`, -751: ynopt/numopt).
 * Owner ruling 2026-10-28: they are set from the admin console (`options` verb), not from WCCMMUD.MSG. Each starts at its
 * default (the value in the original WCCMMUD.MSG); a value the console sets applies at once and is saved in `server_settings` (key `option.<NAME>`), so
 * a restart keeps it. INACTIVE arms its cycle at boot and takes a new value at the next restart.
 *
 * Every numeric option keeps the DLL's `numopt(name, floor, ceiling)` range: vanilla aborts the module load on a value
 * outside it (MBBSEmu `Majorbbs.numopt` throws), so the console refuses it.
 *
 * Options the gameplay does not read are left out: credits (GAMCRD, REALCRD, FREEMIN; D-006), the record caches and save
 * cadence (the *BUF options, SECOTH, SECBUFF, BUFTOSAV, INITRATE, POLLRATE; host work, ADR-0015), DEMOLVL (demo builds),
 * PROFCHEK, DELUSER and LIGHTEVY (BBS and sysop functions, D-016). PUNHUP, MINHUPHP, MAXHUPHP and MAXHUPIT are read by the hang-up routine
 * (`ljngame_huprou`, world/hangup.ts; SYS-quit-reroll-disconnect/punhup-penalty): the shipped WCCMMUD.MSG defaults are
 * PUNHUP NONE and 0 / 0 / 0 (the C globals' 25 / 50 / 100 are only the values before the file is read), so no hang-up is punished by default.
 */

import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";
import { CLEANUP_WINDOW_MINUTES, dailyRestartError, inCleanupWindow } from "../platform/dailyRestart.js";

/** Ticks (1 s each) a dropped link holds its character before the vanilla hang-up runs; the RECONNECT option's default (SYS-quit-reroll-disconnect/reconnect-grace). */
export const RECONNECT_GRACE_TICKS = 30;

/** [floor, ceiling, default] of each numeric option the engine reads. */
const NUMERIC = {
  XTRALVL: [0, 16, 2],        // extra levels before training
  MAXTOP: [10, 3000, 10],     // entries of a class TOPTEN and the non-sysop cap of TOPTEN {n} (:741)
  EVILKEEP: [0, 100, 0],      // % of evil points kept over a final death (:553; SYS-evil-points/evilkeep-carryover)
  GENDERGO: [-1, 32000, 0],   // gold to change gender (:538)
  GANGEXP: [0, 32767, 0],     // gang experience (x10000, shop.ts:495) for a gang house (:526; SYS-gangs/buy-room)
  INACTIVE: [60, 32000, 900], // seconds idle before a kick (:542)
  MAXEPDAY: [4, 100, 12],     // evil points forgiven per day (:543)
  EPCYCLE: [15, 360, 60],     // minutes per evil-point cycle (:544)
  EPAMOUNT: [1, 100, 1],      // evil points forgiven per cycle (:545)
  LVLDIFF: [-1, 100, 9],      // largest level gap for PvP (:525)
  DEATHHP: [-20000, 0, -200], // hit points at which a player dies (:747)
  MINHUPHP: [0, 100, 0],      // least % of max HP a punished hang-up costs (:539)
  MAXHUPHP: [0, 100, 0],      // most % of max HP a punished hang-up costs (:540)
  MAXHUPIT: [0, 100, 0],      // most items a punished hang-up drops (:541)
  // Not a WCCMMUD.MSG option: the game-full cap `maxingame` (D-015), which the sysop sets in the game with `maxusers <n>`
  // (kept at least 1 and at most the licence's users). 256 until SYS-character-creation/realm-full-capacity.
  MAXUSERS: [1, 32767, 256],
  // Not a WCCMMUD.MSG option: MAXIMUM_BANK_BALANCE from WCCMMUD.INI (`atol`, 0 = no limit). A
  // bankbook is capped to it when loaded (get_bankbook_data); commands/bank.ts caps every balance it reads.
  MAXBANKBAL: [0, 2147483647, 0],
  // Not a WCCMMUD.MSG option: the PvP level gap in tournament play. Vanilla meant 100 but never applied it, since
  // reload runs before the INI sets the tournament flag (live s267 refused a 10-level gap). Fixed per
  // vanilla-bug-fixes.md (owner 2026-11-05), with the gap the owner's to set.
  TOURNLVL: [-1, 100, 100],
  // Not a WCCMMUD.MSG option: the reconnect grace (owner 2026-11-05, SYS-quit-reroll-disconnect/reconnect-grace). Ticks a dropped link holds
  // its character in play before the hang-up runs; 0 = the vanilla immediate hang-up.
  RECONNECT: [0, 300, RECONNECT_GRACE_TICKS],
  // Not a WCCMMUD.MSG option: characters per account (ADR-0024 decision 2; host policy). Vanilla is one character per BBS user, which
  // a sysop gets back with 1. Lowering it never deletes a character: a slot past the cap keeps its character, and only creation stops.
  CHARSLOTS: [1, 20, 7],
  // Not a WCCMMUD.MSG option: characters of one account in the game at once (ADR-0024 decision 2; host policy, the gateway enforces it).
  // 1 = vanilla's one connection per user.
  CHARSONLINE: [1, 20, 2],
  // Not a WCCMMUD.MSG option: characters in the game from one internet address, any accounts (owner s390,
  // SYS-platform-beta/chars-per-ip-limit; host policy). 0 = no limit, the default. Apart from the socket cap (rateLimit.ts).
  CHARSPERIP: [0, 100, 0],
  // Not a WCCMMUD.MSG option: offline play's allowance (owner s286, SYS-platform-beta/offline-play; platform/offlineAllowance.ts).
  // Minutes of offline play an account earns per hour it has a character online, and the most it can bank.
  OFFEARN: [0, 60, 30],
  OFFBANK: [0, 10080, 480],
  // Not a WCCMMUD.MSG option (ADR-0031 d1, D-035; SYS-platform-beta/bots-accounts): how many bots exist while BOTS is on,
  // and (bots-limit-caps-playing) the most that play at once.
  // Lowering it never deletes a bot: the roster only stops replacing until it is under the limit again (bots/roster.ts).
  BOTLIMIT: [0, 50, 10],
  // Not a WCCMMUD.MSG option (SYS-platform-beta/beta-daily-restart-tick-alert): the slowest 5-minute p99 tick time (ms) before
  // a `tick_slow` alert. 0 = no alert. Read at each check, so a change applies at once.
  TICKALERT: [0, 60000, 400],
  // Not a WCCMMUD.MSG option (SYS-platform-beta/host-maintenance-restart, owner s823): minutes of in-game warning before a
  // restart for system updates (deploy/host-restart.mjs reads it when the window opens).
  // cap: engineering (main s824: default 10, as the daily restart; at most an hour of a closing game)
  HOSTRESTARTWARN: [1, 60, 10],
} as const;

/**
 * Each choice option: its tokens in `tokopt` order and the default's index. The value is the index `tokopt` returns, 1 for the
 * first token (MBBSEmu `Majorbbs.tokopt`: `i + 1`, 0 = no match), so the console shows a token and the engine reads a number.
 */
const CHOICE = {
  // The utility's coin sweep (coin_sweep, :2036): a level above 1 clears the floor and hidden coins of each kind
  // up to it (2 copper, 3 silver, 4 gold, 5 platinum; 6 = the floor runic and, sic, the hidden copper).
  COINSWP: { tokens: ["NONE", "COPPER", "SILVER", "GOLD", "PLATINUM", "USER_DEFINED"], default: 4 },
  // Which hang-ups cost HP and items (world/hangup.ts): every one, only in autocombat or under attack, only in player-versus-player
  // combat, or none. The shipped value is NONE (owner 2026-10-28: an admin-console option, NONE default).
  PUNHUP: { tokens: ["HIGH", "MEDIUM", "LOW", "NONE"], default: 4 },
  // Not a WCCMMUD.MSG option: what the client's loop list says about drops (owner s286, SYS-platform-beta/loop-drops-option). DATA = the
  // loop's monsters' drops with their chance (monsters.json, as world/spawn.ts rolls them), SEEN = only items this character has
  // looted on that loop, OFF = nothing. Default SEEN: it reveals nothing the player has not seen (ADR-0021).
  LOOPDROPS: { tokens: ["DATA", "SEEN", "OFF"], default: 2 },
} as const;

/** Default of each yes/no option the engine reads. */
const YESNO = {
  ENABLAWF: true, // players may choose Lawful (:524)
  EXPINTEN: true, // experience column in TOPTEN (:522)
  // Not a WCCMMUD.MSG option: EXP_IN_TOPGANG from WCCMMUD.INI (`exptopgang`, default 0): the gang experience
  // column of TOPTEN GANGS (:391; SYS-topten/gangs).
  EXPTOPGANG: false,
  KEEPEXP: false, // whether a final death leaves any experience (:751)
  GCOINSW: false, // the coin sweep takes gang houses too (coin_sweep)
  // Not a WCCMMUD.MSG option: the sysop ran the utility by hand between sessions, so the nightly cleanup runs the coin sweep
  // only when this is on (owner 2026-10-28; the console's "Run now" runs it at once).
  NIGHTSWP: false,
  // Not a WCCMMUD.MSG option: `arenasafe` (boots 1), which the sysop switched in the game with SYSOP ARENA
  // NORMAL | COMBAT. Owner 2026-10-31: an admin-console option (SYS-room-types/sysop-arena-toggle).
  // Yes = a type-5 room is death-free; no = the arena counts deaths and its entry shows the light-red NOTE.
  ARENASAFE: true,
  // Not a WCCMMUD.MSG option: TOURNAMENT_PLAY from WCCMMUD.INI ("on" = TOURN_ON, read once at load; it also needs
  // the "A Call to Arms" add-on, which D-007 unlocks). SYS-death-respawn/tournament-mode. A console change applies at once.
  TOURNAMENT: false,
  // Not a WCCMMUD.MSG option: KID_GLOVES from WCCMMUD.INI (`kidgloves`, an int global that starts at 0 and is set only
  // by the key; WCCMMSYS.REL item 6: the REL note: no entry means the old behaviour). On, a quest script line that
  // fails gives back the items its earlier `takeitem`s took, with 0 uses (:1147; items only, though the REL
  // says "items/coin"). The INI is not shipped (WCCMMUD.RLN) and the oracle's has no entry, so vanilla runs it off
  // (SYS-data-extraction/byo-ini-defaults).
  KIDGLOVES: false,
  // Not a WCCMMUD.MSG option: BLANK_LASTNAME_ALLOWED from WCCMMUD.INI (`blanklast`, default 0): a new character may
  // leave the family name blank (net/creation.ts validateName). Read at each name check, so a change applies at once.
  BLANKLAST: false,
  // Not a WCCMMUD.MSG option: offline play (owner 2026-10-25 / s286, SYS-platform-beta/offline-play). OFFPLAY no = nobody may hand a
  // character to the server; OFFUNLIM yes = offline play without the allowance. Off until the offline runner ships.
  OFFPLAY: false,
  OFFUNLIM: false,
  // Not a WCCMMUD.MSG option (ADR-0026, D-030): yes = the vanilla nightly cleanup (warnings, every session hung up, the module
  // restarted); no = the same end state with everyone kept online (net/server.ts runNightlyCleanupLive). Read when it runs.
  CLEANKICK: false,
  // Not a WCCMMUD.MSG option (ADR-0026): with CLEANKICK off, one line (CLEANTXT) to every player as the cleanup runs. Off = silent.
  CLEANMSG: false,
  // Not a WCCMMUD.MSG option (owner s380, SYS-platform-beta/invite-gate-live): a new account needs an invite code. Read at each
  // sign-up, so a change applies at once. INVITE_GATE in engine.env is only the first boot's value (index.ts seeds and saves it).
  INVITEGATE: true,
  // Not a WCCMMUD.MSG option (owner s380, SYS-platform-beta/avatars-server-toggle): the game shows avatars. They show only once
  // the avatar files are installed too (platform/avatarsFolder.ts); off, the server sends no looks. A client cosmetic (ADR-0021).
  AVATARS: false,
  // Not a WCCMMUD.MSG option (SYS-platform-beta/console-settings, was engine.env's CLIENT_AUTOMATION): the web client's
  // path planner and auto-walk (client-navigation.md D11). Off tells the client to switch them off. Client-side only.
  AUTOMATION: true,
  // Not a WCCMMUD.MSG option (ADR-0031 d1, D-035; SYS-platform-beta/bots-accounts): the server keeps a roster of bots. Off (the
  // default) is the vanilla game: no bot is made or plays. Read at each roster pass, so a change applies within a minute.
  BOTS: false,
} as const;

/**
 * Each text option: its default and its check. Not WCCMMUD.MSG lines but host settings the console carries (owner 2026-10-25,
 * admin doc §8.2): CLEANUP is the host's nightly `Cleanup.Time` ("HH:MM", local time; MBBSEmu appsettings, world/nightlyCleanup.ts),
 * read each tick, so a new time applies at once.
 */
const TEXT = {
  CLEANUP: { default: "03:00", check: (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v), rule: "a time HH:MM (00:00 to 23:59)" },
  // WCCMMUD.MSG `USRCURNM` (S 28): the fifth currency's name. Reload copies it over the one buffer both name tables
  // point at, so singular and plural are one string; read at each use, so a new name
  // applies at once (commands/currency.ts runicName). The console asks for 1-28 printable characters (the CNF editor's limit).
  // ADR-0026: the line CLEANMSG sends (1-160 printable characters; colour is the engine's).
  CLEANTXT: { default: "The gods walk the realm, restoring order.", check: (v: string) => /^[\x20-\x7e]{1,160}$/.test(v), rule: "1 to 160 printable characters" },
  // Not a WCCMMUD.MSG option (SYS-platform-beta/beta-daily-restart-tick-alert): "off" or a local time HH:MM (server zone). The
  // check cross-reads CLEANUP in parseRaw; the schedule re-checks it when the day comes (platform/dailyRestart.ts).
  DAILYRESTART: { default: "off", check: (v: string) => /^(off|([01]\d|2[0-3]):[0-5]\d)$/i.test(v), rule: "off or a time HH:MM (00:00 to 23:59)" },
  // Not a WCCMMUD.MSG option (SYS-platform-beta/host-maintenance-restart, owner s823): "off" or "<day> HH:MM" (server zone),
  // the weekly time the host may restart for system updates, only when the system says one is needed (deploy/host-restart.mjs).
  // cap: owner s823 (default early Wednesday morning, before the 05:00 off-host copy)
  HOSTRESTART: { default: "Wed 04:00", check: (v: string) => /^(off|(mon|tue|wed|thu|fri|sat|sun) ([01]\d|2[0-3]):[0-5]\d)$/i.test(v), rule: "off or a day and a time, like Wed 04:00" },
  USRCURNM: { default: "runic coins", check: (v: string) => /^[\x20-\x7e]{1,28}$/.test(v), rule: "1 to 28 printable characters" },
} as const;

/** The console's label for each option (our own words, not the WCCMMUD.MSG prompt). */
export const LABELS: Record<string, string> = {
  XTRALVL: "Levels a character can earn without visiting the trainer. Past that, kills give no more experience until it trains",
  MAXTOP: "Maximum entries in the TOPTEN lists",
  EVILKEEP: "After a final death, the share of evil points that stays, in percent",
  GENDERGO: "Gold to change gender (-1 = not allowed)",
  GANGEXP: "Gang experience (x10000) for a gang house",
  INACTIVE: "Idle time allowed, in seconds",
  MAXEPDAY: "Most evil points forgiven per day",
  EPCYCLE: "Minutes per evil-point cycle",
  EPAMOUNT: "Evil Points Forgiven per Cycle",
  LVLDIFF: "Largest level gap between two players who may fight each other (PvP). -1 turns PvP off",
  DEATHHP: "Hit points at which a player dies",
  MINHUPHP: "Least percentage of max HP lost on a punished hang-up",
  MAXHUPHP: "Most percentage of max HP lost on a punished hang-up",
  MAXHUPIT: "Most items dropped on a punished hang-up",
  PUNHUP: "Which hang-ups (a player dropping the connection in the game) cost HP and items: HIGH all, MEDIUM in combat, LOW in PvP combat, NONE never",
  LOOPDROPS: "What the loop list shows of monster drops: DATA their drops and chances, SEEN only what the character looted there, OFF nothing",
  MAXUSERS: "Most players in the game at once",
  MAXBANKBAL: "Largest bank balance in copper (0 = no limit)",
  TOURNLVL: "Largest level difference for PvP in tournament play (-1 = no PvP)",
  RECONNECT: "Seconds a dropped connection holds its character (0 = hang up at once)",
  CHARSLOTS: "Characters per account (1 = the original game's one per user)",
  CHARSONLINE: "Characters of one account in the game at once (1 = the original game's one connection per user)",
  CHARSPERIP: "Characters in the game from one internet address, any accounts (0 = no limit)",
  COINSWP: "Coin sweep: sweep coins of this kind and the kinds below it. USER_DEFINED takes every kind, including the custom currency",
  GCOINSW: "Coin sweep: also take the coins lying on the floor in gang houses (left alone when no)",
  NIGHTSWP: "Coin sweep: run it in the nightly cleanup",
  ARENASAFE: "Arena rooms are death-free (no = deaths count)",
  TOURNAMENT: "Tournament rules: no Lawful, PvP by the tournament level difference, no training, no evil points given",
  ENABLAWF: "Players may choose Lawful",
  EXPINTEN: "Experience column in TOPTEN",
  EXPTOPGANG: "Experience column in TOPTEN GANGS",
  KEEPEXP: "After a final death, part of the experience stays",
  KIDGLOVES: "When a quest step fails, give back the items it took",
  BLANKLAST: "New characters may leave the last name blank",
  CLEANUP: "Nightly cleanup time (HH:MM, in the time zone set under Server › Settings › General). The cleanup runs 10 minutes after this time.",
  USRCURNM: "Custom currency name",
  CLEANKICK: "Nightly cleanup disconnects everyone and restarts, as the original game did. No = players stay online, and the cleanup does the same work.",
  CLEANMSG: "Tell players staying online when the nightly cleanup runs (the message below). No = it runs silently.",
  CLEANTXT: "The message players see when the nightly cleanup runs, if that is switched on.",
  OFFPLAY: "Players may hand a running trip or loop to the server (Autopilot), which keeps playing it after they leave. No = never.",
  OFFUNLIM: "Autopilot has no time limit. No = players spend the autopilot minutes they have earned.",
  OFFEARN: "Autopilot minutes an account earns for each hour it has a character online.",
  OFFBANK: "The most autopilot minutes an account can save up.",
  INVITEGATE: "A new account needs an invite code. No = anyone can sign up.",
  AVATARS: "Players see character pictures once the avatar files are installed. No = no pictures anywhere.",
  AUTOMATION: "The client can plan paths and walk players somewhere on its own. No = players walk by hand.",
  BOTS: "The server plays characters of its own, shown as \"(bot)\" in who and party lists. They play only while Automation is on.",
  DAILYRESTART: "Restart the server once a day at this time (HH:MM, server time zone), with warnings at 10, 5 and 1 minutes. Off = never.",
  HOSTRESTART: "Each week at this day and time, a Linux host set up for it restarts if system updates require it. Off = never.",
  HOSTRESTARTWARN: "Minutes of countdown players see before a restart for system updates.",
  TICKALERT: "Raise an alert when the slowest 1 in 100 ticks over 5 minutes takes longer than this many milliseconds. 0 = no alert.",
  BOTLIMIT: "How many bots the server keeps, and the most in the game at once. A bot out of lives is replaced; lowering this removes none.",
};

/**
 * The console's Game settings sections (SYS-platform-beta/admin-settings-layout): each option's topic and a short title;
 * the LABELS line is its help text. Presentation only: no option, value or range changes.
 */
export const OPTION_GROUPS: readonly { group: string; options: readonly [name: string, title: string][] }[] = [
  { group: "Players and Connections", options: [["MAXUSERS", "Most Players Online"], ["BLANKLAST", "Allow Blank Last Names"], ["CHARSLOTS", "Characters per Account"], ["CHARSONLINE", "Characters Online per Account"], ["CHARSPERIP", "Characters Online per Address"], ["INACTIVE", "Inactivity Limit"], ["RECONNECT", "Reconnect Grace"]] },
  { group: "Hang-Ups", options: [["PUNHUP", "Punish Hang-Ups"], ["MINHUPHP", "Least HP Lost (%)"], ["MAXHUPHP", "Most HP Lost (%)"], ["MAXHUPIT", "Most Items Dropped"]] },
  { group: "Death and Experience", options: [["DEATHHP", "HP at Death"], ["XTRALVL", "Extra Levels Before Training"], ["KEEPEXP", "Keep Experience After Final Death"], ["EVILKEEP", "Evil Points Kept After Final Death"]] },
  { group: "Alignment and PvP", options: [["ENABLAWF", "Lawful Allowed"], ["LVLDIFF", "PvP Level Difference"], ["MAXEPDAY", "Evil Points Forgiven per Day"], ["EPCYCLE", "Evil-Point Cycle"], ["EPAMOUNT", "Evil Points Forgiven per Cycle"], ["ARENASAFE", "Death-Free Arenas"]] },
  { group: "Tournament", options: [["TOURNAMENT", "Tournament Play"], ["TOURNLVL", "Tournament PvP Level Difference"]] },
  { group: "Rankings", options: [["MAXTOP", "TOPTEN Length"], ["EXPINTEN", "Experience in TOPTEN"], ["EXPTOPGANG", "Experience in TOPTEN GANGS"]] },
  { group: "Economy and Gangs", options: [["MAXBANKBAL", "Bank Balance Limit"], ["USRCURNM", "Custom Currency Name"], ["GENDERGO", "Gender Change Price"], ["GANGEXP", "Gang House Experience"], ["KIDGLOVES", "Return Quest Items on Failure"]] },
  { group: "Cleanup and Coin Sweep", options: [["CLEANUP", "Nightly Cleanup Time"], ["CLEANKICK", "Disconnect Players at Cleanup"], ["CLEANMSG", "Announce the Cleanup"], ["CLEANTXT", "Cleanup Message"], ["NIGHTSWP", "Sweep in Nightly Cleanup"], ["COINSWP", "Sweep Coins Up to"], ["GCOINSW", "Sweep Gang Houses"]] },
  { group: "Autopilot", options: [["OFFPLAY", "Autopilot"], ["OFFUNLIM", "Unlimited Autopilot"], ["OFFEARN", "Autopilot Minutes Earned per Hour"], ["OFFBANK", "Most Autopilot Minutes Saved"]] },
  { group: "Daily Restart", options: [["DAILYRESTART", "Daily Restart Time"]] },
  { group: "Slow-Tick Alert", options: [["TICKALERT", "Slow-Tick Alert (ms)"]] },
  { group: "Restarts for System Updates", options: [["HOSTRESTART", "Weekly Restart Time"], ["HOSTRESTARTWARN", "Countdown (minutes)"]] },
  { group: "Sign-Up", options: [["INVITEGATE", "Sign-Up Needs an Invite"]] },
  { group: "Bots", options: [["BOTS", "Bots"], ["BOTLIMIT", "Number of Bots"]] },
  { group: "Web Client", options: [["LOOPDROPS", "Drops on the Loop List"], ...(AVATARS_AVAILABLE ? [["AVATARS", "Avatars"] as [string, string]] : []), ["AUTOMATION", "Automation"]] },
];
const GROUP_OF: Record<string, { group: string; title: string }> = Object.fromEntries(
  OPTION_GROUPS.flatMap((g) => g.options.map(([name, title]) => [name, { group: g.group, title }])),
);

/** Options the console carries that are not WCCMMUD.MSG lines (no MSG default to check them against). */
export const NOT_IN_MSG: readonly string[] = ["HOSTRESTART", "HOSTRESTARTWARN", "MAXUSERS", "NIGHTSWP", "ARENASAFE", "TOURNAMENT", "TOURNLVL", "MAXBANKBAL", "EXPTOPGANG", "CLEANUP", "RECONNECT", "CHARSLOTS", "CHARSONLINE", "CHARSPERIP", "LOOPDROPS", "KIDGLOVES", "BLANKLAST", "CLEANKICK", "CLEANMSG", "CLEANTXT", "OFFPLAY", "OFFUNLIM", "OFFEARN", "OFFBANK", "INVITEGATE", "AVATARS", "AUTOMATION", "BOTS", "BOTLIMIT", "DAILYRESTART", "TICKALERT"];

export type NumericOption = keyof typeof NUMERIC;
export type ChoiceOption = keyof typeof CHOICE;
export type YesNoOption = keyof typeof YESNO;
export type TextOption = keyof typeof TEXT;
export type SysopOptionName = NumericOption | ChoiceOption | YesNoOption | TextOption;
export type SysopOptions = { -readonly [K in NumericOption | ChoiceOption]: number } & { -readonly [K in YesNoOption]: boolean } &
  { -readonly [K in TextOption]: string };
/** A value an option takes. */
export type SysopOptionValue = number | boolean | string;

/** The `server_settings` key of an option. */
export const optionKey = (name: SysopOptionName): string => `option.${name}`;

export const SYSOP_OPTION_NAMES = [...Object.keys(NUMERIC), ...Object.keys(CHOICE), ...Object.keys(YESNO), ...Object.keys(TEXT)] as SysopOptionName[];

export const defaultSysopOptions = (): SysopOptions =>
  ({
    ...Object.fromEntries(Object.entries(NUMERIC).map(([k, [, , v]]) => [k, v])),
    ...Object.fromEntries(Object.entries(CHOICE).map(([k, c]) => [k, c.default])),
    ...YESNO,
    ...Object.fromEntries(Object.entries(TEXT).map(([k, t]) => [k, t.default])),
  }) as SysopOptions;

/** The options in force. Tests and in-process callers see the defaults. */
export const sysopOptions: SysopOptions = defaultSysopOptions();

/** `tournament == TOURN_ON` (== 2): tournament play is on. */
export const tournamentOn = (): boolean => sysopOptions.TOURNAMENT;
/**
 * LVLDIFF as the game reads it: TOURNLVL in tournament play. Vanilla's reload meant 100 there but runs
 * before the tournament flag is read, so it never did; fixed per vanilla-bug-fixes.md (owner 2026-11-05).
 */
export const effectiveLvlDiff = (): number => (sysopOptions.TOURNAMENT ? sysopOptions.TOURNLVL : sysopOptions.LVLDIFF);
/** ENABLAWF as the game reads it: off in tournament play (the same vanilla-bug fix). */
export const effectiveEnablawf = (): boolean => !sysopOptions.TOURNAMENT && sysopOptions.ENABLAWF;

const isNumeric = (name: string): name is NumericOption => name in NUMERIC;
const isChoice = (name: string): name is ChoiceOption => name in CHOICE;
const isText = (name: string): name is TextOption => name in TEXT;

/** The option a console name means (case-insensitive), or undefined. */
export function sysopOptionName(raw: string): SysopOptionName | undefined {
  const up = raw.toUpperCase();
  return SYSOP_OPTION_NAMES.find((n) => n === up);
}

/** A console value for `name`: the value it sets, or an error line. A choice takes its token or its index. */
export function parseSysopOption(name: SysopOptionName, raw: string): { value: SysopOptionValue } | { error: string } {
  const v = parseRaw(name, raw);
  return typeof v === "object" ? v : { value: v };
}
function parseRaw(name: SysopOptionName, raw: string): number | boolean | { value: string } | { error: string } {
  if (isText(name)) {
    const t = raw.trim();
    if (name === "DAILYRESTART") {
      if (t === "") return { value: "off" };
      const err = dailyRestartError(t, sysopOptions.CLEANUP);
      return err ? { error: err } : { value: /^off$/i.test(t) ? "off" : t };
    }
    if (name === "HOSTRESTART") {
      if (t === "" || /^off$/i.test(t)) return { value: "off" };
      if (!TEXT.HOSTRESTART.check(t)) return { error: `HOSTRESTART must be ${TEXT.HOSTRESTART.rule}` };
      const [day, time] = t.split(" ");
      if (inCleanupWindow(time, sysopOptions.CLEANUP)) return { error: `HOSTRESTART ${time} falls in the nightly cleanup window (${sysopOptions.CLEANUP} to ${CLEANUP_WINDOW_MINUTES} minutes after it). Pick a time outside it` };
      return { value: `${day[0].toUpperCase()}${day.slice(1, 3).toLowerCase()} ${time}` };
    }
    return TEXT[name].check(t) ? { value: t } : { error: `${name} must be ${TEXT[name].rule}` };
  }
  if (isChoice(name)) {
    const tokens: readonly string[] = CHOICE[name].tokens;
    const t = raw.trim().toUpperCase();
    const i = /^\d+$/.test(t) ? Number(t) : tokens.indexOf(t) + 1;
    return i >= 1 && i <= tokens.length ? i : { error: `${name} must be one of ${tokens.join(", ")}` };
  }
  if (isNumeric(name)) {
    const [floor, ceiling] = NUMERIC[name];
    const n = /^-?\d+$/.test(raw.trim()) ? Number(raw) : NaN;
    return Number.isInteger(n) && n >= floor && n <= ceiling ? n : { error: `${name} must be a whole number from ${floor} to ${ceiling}` };
  }
  if (/^(y|yes|on|true|1)$/i.test(raw.trim())) return true;
  if (/^(n|no|off|false|0)$/i.test(raw.trim())) return false;
  return { error: `${name} must be yes or no` };
}

/** Set one option; null puts back the default. */
export function setSysopOption(name: SysopOptionName, value: SysopOptionValue | null): void {
  const defaults = defaultSysopOptions();
  (sysopOptions as Record<string, SysopOptionValue>)[name] = value ?? defaults[name];
}

/** Options the boot reads once (index.ts): a console change to them applies at the next restart. */
export const RESTART_ONLY_OPTIONS: readonly SysopOptionName[] = ["DEATHHP", "INACTIVE"];
/** The restart-only options' values at boot, so the console can mark a change still waiting for a restart (audit gap 38). */
const bootValues: Partial<Record<SysopOptionName, SysopOptionValue>> = {};

/**
 * DEATHHP as the running game read it at boot (`_CHECK_KILL_USER`'s :004e, read once at module load): every kill
 * test uses it, so a console change waits for the restart (SYS-status-displays/deathhp-everywhere). Before the boot read
 * (unit rigs) it is the current value.
 */
export function deathHpInForce(): number {
  return (bootValues.DEATHHP ?? sysopOptions.DEATHHP) as number;
}

/** INACTIVE as the inactivity cycle was armed with at boot, so a console change waits for the restart here too. */
export function inactiveInForce(): number {
  return (bootValues.INACTIVE ?? sysopOptions.INACTIVE) as number;
}

/** Boot: the defaults, then the ones the console saved. A saved value no longer valid is skipped and named. */
export function applySavedSysopOptions(saved: Record<string, string>): { skipped: string[] } {
  Object.assign(sysopOptions, defaultSysopOptions());
  const skipped: string[] = [];
  for (const name of SYSOP_OPTION_NAMES) {
    const raw = saved[optionKey(name)];
    if (raw === undefined) continue;
    const v = parseSysopOption(name, raw);
    if ("error" in v) skipped.push(name);
    else setSysopOption(name, v.value);
  }
  for (const name of RESTART_ONLY_OPTIONS) bootValues[name] = sysopOptions[name];
  return { skipped };
}

/**
 * Options a first boot takes from the environment and saves (SYS-platform-beta/invite-gate-live): INVITEGATE from engine.env's
 * INVITE_GATE ("off" = no invite; anything else or unset = invites). Once saved, the console's value wins and the env is unread.
 */
export function firstBootOptions(saved: Record<string, string>, env: NodeJS.ProcessEnv): [SysopOptionName, SysopOptionValue][] {
  return saved[optionKey("INVITEGATE")] === undefined ? [["INVITEGATE", env.INVITE_GATE !== "off"]] : [];
}

/**
 * The console's report: every option's value, default and range. A restart-only option says so (`restartOnly`), and when
 * its saved value differs from the one the running game booted with, `inForce` is that boot value (audit gap 38).
 */
export function describeSysopOptions(): { name: SysopOptionName; label: string; group: string; title: string; value: SysopOptionValue; default: SysopOptionValue; range?: [number, number]; choices?: string[]; restartOnly?: true; inForce?: SysopOptionValue }[] {
  const defaults = defaultSysopOptions();
  // In the console's section order (OPTION_GROUPS), any ungrouped option last.
  const order = OPTION_GROUPS.flatMap((g) => g.options.map(([n]) => n));
  const rank = (n: string) => (order.indexOf(n) + order.length + 1) % (order.length + 1);
  // Parked (owner s869, mmud/docs/ideas/avatars-parked-s869.md): the Avatars switch is not shown while avatars are unavailable.
  return [...SYSOP_OPTION_NAMES].filter((n) => AVATARS_AVAILABLE || n !== "AVATARS").sort((a, b) => rank(a) - rank(b)).map((name) => ({
    name,
    label: LABELS[name] ?? name,
    group: GROUP_OF[name]?.group ?? "Other",
    title: GROUP_OF[name]?.title ?? name,
    value: sysopOptions[name],
    default: defaults[name],
    ...(isNumeric(name) ? { range: [NUMERIC[name][0], NUMERIC[name][1]] as [number, number] } : {}),
    ...(isChoice(name) ? { choices: [...CHOICE[name].tokens] } : {}),
    ...(RESTART_ONLY_OPTIONS.includes(name) ? { restartOnly: true as const } : {}),
    ...(name in bootValues && bootValues[name] !== sysopOptions[name] ? { inForce: bootValues[name] } : {}),
  }));
}
