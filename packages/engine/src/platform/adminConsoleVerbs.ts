import { NOTICE_BODY_MAX } from "./emailPack.js";
import { BANNER_MAX_BYTES } from "./banner.js";

/**
 * The CLI verbs the console may run, as `area verb` (or `area` alone). Anything else is refused before it reaches the
 * CLI. `backup verify <file>` stays on the command line (a path); the console's Check latest backup is `backup check`.
 */
export const ALLOWED: ReadonlySet<string> = new Set([
  "invite create", "invite list", "invite revoke", "password reset", "sessions revoke", "kick", "ban", "unban", "mute", "unmute",
  "broadcast", "wipe", "delete-account", "set", "queue list", "queue show", "queue cancel", "bugs list", "bugs show", "bugs forward", "bugs close", "bugs status", "backup now", "backup status", "backup check",
  "restart in", "restart now", "restart cancel", "status", "accounts list", "rates", "options", "world reset-monsters", "world reset", "world status", "world coin-sweep",
  // SYS-platform-beta/player-requests + account-settings (account-settings.md §7)
  "requests list", "requests show", "requests close", "requests reopen", "requests unsent", "deletions list", "deletions cancel", "deletions erase", "lockouts list", "lockouts clear", "webhook",
  // SYS-platform-beta/bots-console-page (Players > Bots)
  "bots list",
  // slice M (owner-questions-2026-11-05 §14): per-character verbs, IP bans, account detail
  "kick-char", "wipe-char", "rename", "ban-ip", "unban-ip", "ipbans list", "mutes list", "accounts show",
  // SYS-platform-beta/sysop-accounts-view (s306): the invite gate's state (re-send a confirmation link went with s409's codes)
  "invite gate",
  // SYS-platform-beta/ban-and-revoke-messaging (audit gap 15): the appeal line every ban text ends with
  "appeal",
  // SYS-platform-beta/email-pack: status, the two switches, the sysop address, a test mail, a notice (body on stdin)
  "mail",
  // SYS-platform-beta/turnstile-option: status, the switch, the level
  "turnstile",
  // SYS-platform-beta/privacy-story: the notice's operator + contact, the idle erase; the off-host backup key's whereabouts
  "privacy", "backup key",
  // SYS-platform-beta/backup-identity-off-engine: move every encrypted backup to a new key (the old key on stdin)
  "backup rekey",
  // s334 SYS-platform-beta/backup-schedule-console: minutes between backups and how many stay
  "backup schedule",
  // SYS-platform-beta/backup-local-encrypt-option: the Backup card's switch for the backups kept on this computer
  "backup encrypt",
  // SYS-platform-beta/console-backup-restore: the Backup list and its Details (names only; the CLI refuses a path)
  "backup list", "backup inspect",
  // s339 console-strings-live-check: the Gangs card's sysop verbs (cli.ts parseGangArgs); missing since the card shipped
  "gang list", "gang disband", "gang hide", "gang show", "gang size",
  // SYS-platform-beta/live-events: the Events card (list, start now or later, end early or cancel)
  "events list", "events start", "events end",
  // SYS-platform-beta/live-events-more-effects (s435): the Events card's presets
  "events preset-save", "events preset-delete",
  // SYS-platform-beta/offline-console: stop a character's offline run
  "offline-stop",
  // SYS-platform-beta/console-test-tools: move a character, give it an item, teach it a spell, set its stats; spawn a monster
  "spawn", "test-tools move", "test-tools give", "test-tools teach", "test-tools set", "test-tools show", "test-tools find",
  // SYS-platform-beta/sysop-system-name: show, set or clear the system name
  "system-name",
  // SYS-platform-beta/console-time-zone: show, set or clear the zone the console's times show in
  "time-zone",
  // SYS-platform-beta/metrics-console: Server › Performance charts and the Overview Game speed tile (read only)
  "metrics chart", "metrics speed",
  // SYS-platform-beta/outage-notices: the Outage emails card's "I set this up" switch
  "outage-alerts",
  // SYS-platform-beta/update-prebuild-map-data: the Updates card's prepare-updates switch (label)
  "prepare-updates",
  // SYS-platform-beta/editor-telemetry-map: Settings › General's Play counts switch
  "play-counts",
  // SYS-platform-beta/maintenance-mode: Close the game (the switch, its text, the accounts that may still enter)
  "maintenance status", "maintenance on", "maintenance off", "maintenance text", "maintenance allow",
  // SYS-platform-beta/sysop-banner: the banner's state, clear, the two switches (the upload itself is POST /api/banner)
  "banner status", "banner image", "banner clear", "banner pixel-art", "banner powered-by",
  // SYS-platform-beta/sysop-banner-animated-console: stop animating, keep the still (set-animated is POST /api/banner)
  "banner animated", "banner effect",
]);
/** SYS-platform-beta/console-live-view: CLI verbs that only read; any other verb may change what the live cards show. */
const READ_VERBS = new Set(["list", "show", "status", "gate", "unsent", "check", "inspect", "chart", "speed"]);
/** Reads whose sub-verb is not a read word (s511 side, R9 audit): always (`backup key`, `banner image`), or bare (the
 *  setting's current value; with a value they write). adminConsoleClasses.test.ts pins every allowed verb's class. */
const READ_ALWAYS = new Set(["banner image", "test-tools find"]);
const READ_BARE = new Set(["backup schedule", "backup encrypt"]);
/** A write whose sub-verb is a read word: `gang show <name>` shows a hidden gang again. */
const WRITE_ALWAYS = new Set(["gang show"]);
export function cliChangesState(all: string[]): boolean {
  // `--json` only shapes the output: `webhook --json` (Integrations' card) is the bare read, not a setting (s511 audit)
  const args = all.filter((a) => a !== "--json");
  const [area, verb] = args;
  if (area === "status" || area === "currency-name") return false; // currency-name: add-ons' ctx.game read (addonGame.ts)
  const pair = `${area} ${verb}`;
  // backup-identity-off-engine: `backup key` and `backup key test` read; `backup key set` saves the first public half
  if (pair === "backup key") return args[2] === "set";
  if (READ_ALWAYS.has(pair) || (READ_BARE.has(pair) && args.length === 2)) return false;
  if (WRITE_ALWAYS.has(pair)) return true;
  return AREA_ONLY.has(area) ? args.length > 1 : !READ_VERBS.has(verb);
}
/** How often the shared sources are read while a page is connected. */
export const LIVE_EVERY_MS = { status: 5_000, container: 10_000, queue: 10_000, zone: 60_000 } as const;
/** Verbs whose first word after the area is an argument (an account, a text), not a sub-verb. */
const AREA_ONLY = new Set(["kick", "ban", "unban", "mute", "unmute", "broadcast", "wipe", "delete-account", "set", "status", "rates", "options", "webhook",
  "kick-char", "wipe-char", "rename", "ban-ip", "unban-ip", "mail", "appeal", "turnstile", "privacy", "offline-stop", "system-name", "time-zone", "outage-alerts", "prepare-updates", "play-counts", "spawn"]);
/** The notice body the console may pipe to `mail notice` (and its preview and copy). */
export { NOTICE_BODY_MAX };
/** A banner upload's base64 length: 1 MB of bytes (platform/banner.ts BANNER_MAX_BYTES) is 4/3 that in base64. */
export const BANNER_UPLOAD_MAX = Math.ceil(BANNER_MAX_BYTES / 3) * 4;
/** The verbs that read a notice body on stdin. */
export const STDIN_VERBS = new Set(["notice", "notice-preview", "notice-copy"]);
/** A pasted backup key: one AGE-SECRET-KEY line, perhaps inside a key file's comment lines. */
// cap: input backup key length
export const BACKUP_KEY_MAX = 1024;
/**
 * SYS-platform-beta/backup-identity-off-engine: the verbs that take the backup key on stdin. The runner sends them to the
 * CLI in its own process, never the channel (the running engine never holds the key); nothing logs the input.
 */
export function backupKeyInput(args: readonly string[], stdin: unknown): boolean {
  if (typeof stdin !== "string" || stdin.length === 0 || stdin.length > BACKUP_KEY_MAX || args[0] !== "backup") return false;
  if (args[1] === "key") return args[2] === "test";
  return (args[1] === "inspect" || args[1] === "check" || args[1] === "rekey") && args.includes("--key-stdin");
}

export function cliAllowed(args: unknown): args is string[] {
  if (!Array.isArray(args) || args.length === 0 || args.length > 40) return false;
  // 2100: a reply to a player (requests close / bugs close --reply, up to 2000 chars) is one argument.
  if (!args.every((a) => typeof a === "string" && a.length <= 2100 && !a.includes("\0"))) return false;
  const [area, verb] = args as string[];
  return AREA_ONLY.has(area) ? ALLOWED.has(area) : ALLOWED.has(`${area} ${verb}`);
}
