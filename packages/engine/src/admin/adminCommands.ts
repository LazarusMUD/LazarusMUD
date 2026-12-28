/**
 * Operator CLI over the player DB (SYS-platform-beta/admin-tools). Safe while the server runs: SQLite locking +
 * busy_timeout serialise the writes. The live verbs (kick, ban, unban, broadcast, wipe, set) are queued in the
 * `admin_commands` table; the running server polls it every few seconds and executes each row once (`queue list`
 * shows the outcome). A ban is also recorded on the account at once, so it holds even if the server is down.
 *
 *   pnpm --filter @lazarus/engine admin invite create [count] [note...]
 *   pnpm --filter @lazarus/engine admin invite list
 *   pnpm --filter @lazarus/engine admin invite revoke <code>
 *   pnpm --filter @lazarus/engine admin password reset <account>     (prints a one-time temporary password)
 *   pnpm --filter @lazarus/engine admin sessions revoke <account>   (revokes sign-ins, disconnects anyone online)
 *   pnpm --filter @lazarus/engine admin kick <account>
 *   pnpm --filter @lazarus/engine admin ban <account> [--days N] [--show-reason] [reason...]    (revokes sessions, kicks if online)
 *   pnpm --filter @lazarus/engine admin appeal [<text>|clear]        (where a banned player is told to ask; shown in every ban text)
 *   pnpm --filter @lazarus/engine admin unban <account>
 *   pnpm --filter @lazarus/engine admin mute <account> [--days N] [--show-reason] [reason...]   (their chat stops; play goes on) | admin unmute <account>
 *   pnpm --filter @lazarus/engine admin broadcast <text...>          (one line to every in-game session)
 *   pnpm --filter @lazarus/engine admin wipe <account>               (deletes the character; the account and its kept experience stay)
 *   pnpm --filter @lazarus/engine admin wipe --all --yes             (every character: the tester wipe)
 *   pnpm --filter @lazarus/engine admin world reset in 5 --yes        (restart with everything but accounts and the world reset)
 *   pnpm --filter @lazarus/engine admin world reset-monsters [cancel]  (the next restart boots the monsters empty + fill)
 *   pnpm --filter @lazarus/engine admin world coin-sweep               (the utility's coin sweep now, with COINSWP / GCOINSW)
 *   pnpm --filter @lazarus/engine admin delete-account <account> --yes  (tester deletion: account, character, sessions, bug reports)
 *   pnpm --filter @lazarus/engine admin set <account|character> exp <n> | level <n> | lives <n> | coins <denomination> <n> | topten hide|show   (a tester skips ahead; hide = off the TOPTEN board)
 *   pnpm --filter @lazarus/engine admin set <account|character> gang <name>|none   (the sysop's GOD CHANGE GANG: the name only, no counts)
 *   pnpm --filter @lazarus/engine admin gang disband|hide|show|list <name> | gang size <n> <name>   (the SYSOP gang verbs)
 *   pnpm --filter @lazarus/engine admin restart in <minutes> | restart now | restart cancel   (countdown broadcasts, save, exit 75)
 *   pnpm --filter @lazarus/engine admin rates [exp|coins|drops|spawns|regen <n|default>]... [label <text|default>]   (live rates + banner label, kept over restarts)
 *   pnpm --filter @lazarus/engine admin events list | start <name> <minutes> [exp <n>] [coins <n>] [drops <n>] [spawns <n>] [regen <n>] [at <ISO time>] | end <id>
 *     | preset-save <name> <minutes> [rates...] [days <days> time <HH:MM>] | preset-delete <id>   (timed events and presets, ADR-0025)
 *     | series-start <name> <minutes> days <sat,sun|daily> time <HH:MM> [rates...] | series-edit <id> ... | series-stop <id> [end|finish]
 *   pnpm --filter @lazarus/engine admin status                        (online players + a pending restart; waits for the server)
 *   pnpm --filter @lazarus/engine admin content publish <draft id> | content live-use <json>   (the content editor's publish
 *     and its preview's holders of [{kind, id}]; both wait for the server. The console's editor route runs them)
 *   pnpm --filter @lazarus/engine admin accounts list [query]         (accounts with their character)
 *   pnpm --filter @lazarus/engine admin turnstile | turnstile on|off | turnstile when signups|signin|every-visit   (the optional Cloudflare check; its keys are set in the console, Server › Settings › Security Check)
 *   pnpm --filter @lazarus/engine admin system-name | system-name <text>|clear   (the system's name: page title + game top bar)
 *   pnpm --filter @lazarus/engine admin time-zone | time-zone <zone>|clear   (the zone every admin console time shows in; clear = the server's own)
 *   pnpm --filter @lazarus/engine admin maintenance [status | on | off | text <text>|clear | allow <accounts>|clear]   (Close the game)
 *   pnpm --filter @lazarus/engine admin banner [status | set | set-animated <settings> | animated off | effect <name>|none | clear | pixel-art on|off | powered-by on|off]   (the sign-in banner; `set` reads base64 on stdin)
 *   pnpm --filter @lazarus/engine admin privacy | privacy operator|contact <text>|clear | privacy idle-years <0-20>   (the privacy notice; idle erase needs the email pack)
 *   pnpm --filter @lazarus/engine admin mail | mail mode off|optional|required | mail pack on|off | mail contact on|off | mail sysop <addr>|clear | mail remove <account> | mail test <addr> | mail notice|notice-preview <subject> | mail notice-copy <addr> <subject> | mail notices [count] | mail notice-failures|notice-retry|notice-cancel <id> | mail problems | mail retry|dismiss <id>   (the email pack; notice body on stdin)
 *   pnpm --filter @lazarus/engine admin queue list [count] [--before <id>] | queue show <id>
 *   pnpm --filter @lazarus/engine admin bugs list [--open | --undealt]  (--open: not on GitHub yet; --undealt: not dealt with)
 *   pnpm --filter @lazarus/engine admin bugs show <id>
 *   pnpm --filter @lazarus/engine admin bugs status                   (GitHub set up? the last forward pass)
 *   pnpm --filter @lazarus/engine admin bugs forward                  (queued: the server runs the forward pass now)
 *   pnpm --filter @lazarus/engine admin bugs close <id> [--reply <text>]  (dealt with; the reporter is told)
 *   pnpm --filter @lazarus/engine admin backup status | backup check   (last backup, count, failure, off-host copy; verify the newest)
 *   pnpm --filter @lazarus/engine admin backup list | backup inspect <name> | backup stage <name> [text] [--world keep|backup] | backup mark <name> [--content <snapshot>]   (the Backup list, Details, a restore's staged file, its kept copy's build)
 *   pnpm --filter @lazarus/engine admin backup schedule [interval <min>] [keep <n>] [daily <days>] [weekly <weeks>]   (set from the console; default = every 60 min, keep 48)
 *   pnpm --filter @lazarus/engine admin backup encrypt on|off         (encrypt the backups kept on this computer too; off by default)
 *   pnpm --filter @lazarus/engine admin backup key | key set <age1…> | key test | rekey <age1…>   (backup-identity-off-engine:
 *     the public half; save the first one; does the key on stdin open the backups; move them to a new key, old key on stdin
 *     or this host's old key file, which is then deleted). `--key-stdin` on inspect, stage, check, verify, decrypt reads the
 *     backup key on stdin; without it only this host's old key file is used, if it has one.
 *
 * DB_PATH selects the database (default: packages/engine/data/players.db, as the server).
 * `--json` anywhere prints machine-readable output (the admin console, SYS-platform-beta/admin-console); `--wait` after a
 * queued verb waits up to 15 s for the server's result.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PlayerDatabase, isAdminLookup } from "../data/database.js";
import { worldSwitchVerb } from "./adminWorldVerbs.js";
import { backupFolderVerb } from "./adminBackupVerbs.js";
import { takeOrigin } from "./adminArgs.js";
export { KEEP_INTO } from "./adminBackupVerbs.js";
export { parseCloseArgs, parseEventsArgs, parseOptionsArgs, parseRatesArgs, storedText, takeOrigin } from "./adminArgs.js";
import { accessArea } from "./adminAccessArea.js";
import { gameArea } from "./adminGameArea.js";
import { accountsArea } from "./adminAccountsArea.js";
import { hostArea } from "./adminHostArea.js";
import { messagesArea } from "./adminMessagesArea.js";
import { backupArea } from "./adminBackupArea.js";
import { sleep, type AdminIo, usage, metricsVerb, type AdminCtx } from "./adminShared.js";
export { newInviteCode, AdminUsage, type AdminIo } from "./adminShared.js";

/** runAdmin's verbs by area, tried in this order (the order of the one chain they were split from). */
const AREAS = [accessArea, gameArea, accountsArea, hostArea, messagesArea, backupArea];


export async function runAdmin(args: string[], io: AdminIo): Promise<void> {
  const { argv, origin } = takeOrigin(args);
  const dbPath = process.env.DB_PATH
    ? resolve(process.env.DB_PATH)
    : resolve(dirname(fileURLToPath(import.meta.url)), "../../data/players.db");
  // SYS-platform-beta/console-backup-restore: these read only the backup folder (and the live file read-only), so they run
  // before the live DB is opened: a damaged or too-new players.db does not stop the Backup list or a restore's staging.
  if (await backupFolderVerb(argv, dbPath, io)) return;
  if (metricsVerb(argv, dbPath, io)) return;
  if (await worldSwitchVerb(argv, dbPath, io)) return;
  const db = io.db ?? new PlayerDatabase(dbPath);
  db.adminCommands.adminOrigin = origin;
  const json = argv.includes("--json");
  const wait = argv.includes("--wait");
  const [area, verb, ...rest] = argv.filter((a) => a !== "--json" && a !== "--wait" && a !== "--stop" && a !== "--as-restart" && a !== "--key-stdin");
  /** Report a queued row: its id, or with --wait the server's result once it has run. */
  const queued = async (id: number, alwaysWait = false): Promise<void> => {
    if (io.queued) return io.queued(db, id, { wait: wait || alwaysWait, json });
    const first = db.adminCommands.getAdminCommand(id);
    // A lookup is cleared once read, answered or not: nobody else wants it (SYS-platform-beta/console-command-queue).
    const lookup = first !== undefined && isAdminLookup(first.verb, first.arg);
    if (wait || alwaysWait) {
      for (let i = 0; i < 30; i++) {
        const row = db.adminCommands.getAdminCommand(id);
        if (row?.done_at) {
          if (lookup) db.adminCommands.deleteAdminCommand(id);
          io.log(json ? JSON.stringify({ id, result: row.result }) : `#${id} -> ${row.result}`);
          return;
        }
        await sleep(500);
      }
      if (lookup) db.adminCommands.deleteAdminCommand(id);
      io.log(json ? JSON.stringify({ id, result: null }) : `#${id} still pending (is the server running?)`);
      io.exit(3);
      return;
    }
    io.log(json ? JSON.stringify({ id }) : `queued #${id}`);
  };
  /** This command was a lookup and nothing else (a verb that asks does only that). */
  let onlyLookup = false;
  const ask = async (name: string, arg = ""): Promise<void> => {
    onlyLookup = isAdminLookup(name, arg);
    if (!io.lookup || !onlyLookup) return queued(db.adminCommands.enqueueAdminCommand(name, arg), true);
    const result = await io.lookup(name, arg);
    // id 0: no row; the console's reply shape wants a number (admin-console lib/reply.ts isQueued)
    io.log(json ? JSON.stringify({ id: 0, result }) : result ?? "The game server did not answer (is it running?)");
    if (result === null) io.exit(3);
  };
  const c: AdminCtx = { argv, origin, dbPath, db, io, json, wait, area, verb, rest, queued, ask };
  try {
    for (const run of AREAS) if (await run(c)) return;
    usage();
  } finally {
    db.adminCommands.adminOrigin = null;
    if (!io.db) db.close({ checkpoint: !onlyLookup });
  }
}
