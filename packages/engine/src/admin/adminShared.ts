// Helpers runAdmin and its area files share (adminCommands.ts split by area, SYS-platform-beta/file-splits).
import { REQUEST_KIND_LABEL } from "../net/accountSettings.js";
import { randomBytes, randomInt } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PlayerDatabase, type AccountRow, type PlayerRow } from "../data/database.js";
import { givenName } from "../player/names.js";
import { contentDbPath } from "../content/serverLoad.js";
import { worldRecords, worldSource } from "../content/worldSource.js";
import { takeOrigin } from "./adminArgs.js";
import { chartReport, isRange, lagView, openMetricsFor, RANGES, type RangeKey, speedSummary } from "../platform/metricsReport.js";

/** Crockford base32 without the look-alikes: easy to read aloud and type. */
export const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

export function newInviteCode(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8).join("")}`;
}

/** What the console's runner logs with `queue log` (audit gap 43). */
export const ENGINE_ACTIONS: ReadonlySet<string> = new Set(["engine-stop", "engine-start"]);
// cap: input the logged Settings names (every label joined is well under this)
export const SETTINGS_LOG_MAX = 1000;

/** A request's kind in the player's words ("report a player"), as the console shows it (audit gap 23). */
export function kindLabel(kind: string): string {
  return (REQUEST_KIND_LABEL as Record<string, string>)[kind] ?? kind;
}

export function tempPassword(): string {
  return randomBytes(12).toString("base64url");
}

export function requireAccount(db: PlayerDatabase, name: string): AccountRow {
  const account = db.findAccount(name);
  if (!account) throw new Error(`No account is named ${name}.`);
  return account;
}

/** The saved character whose full name, else given name, is `name` (as net/server.ts characterRowNamed resolves it). */
export function characterNamed(db: PlayerDatabase, name: string): PlayerRow | undefined {
  const want = givenName({ name: name.trim() }).toLowerCase();
  const exact = db.loadByName(name.trim());
  if (exact) return exact;
  const rows = db.loadAllRows().filter((r) => givenName(r).toLowerCase() === want);
  if (rows.length > 1) throw new Error(`${rows.length} characters are named ${name}. Type the full name, first and last.`);
  return rows[0];
}

/**
 * Class and race names for `accounts list`, from the game data if it can be read (ids otherwise): the server's published
 * world when it runs from content.db (SYS-platform-beta/editor-json-readers-from-store), else the JSON folder.
 */
export function templateNames(): { classes: Map<number, string>; races: Map<number, string> } {
  const dir = process.env.GAME_DATA_DIR ? resolve(process.env.GAME_DATA_DIR) : resolve(dirname(fileURLToPath(import.meta.url)), "../../data");
  const src = worldSource({ dataDir: dir, contentDb: contentDbPath(process.env, resolve(dirname(fileURLToPath(import.meta.url)), "../../data/players.db")) });
  const names = (kind: "classes" | "races") => {
    try {
      return new Map(worldRecords(src, kind).map((t) => [t.id as number, t.name as string]));
    } catch {
      return new Map<number, string>();
    }
  };
  return { classes: names("classes"), races: names("races") };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * SYS-platform-beta/console-instant-reads: where a command's output goes. The shell entry (cli.ts) prints to the console;
 * the engine's console channel runs the same code on its own DB handle and collects the lines, so both say the same bytes.
 */
export interface AdminIo {
  log(line: string): void;
  error(line: string): void;
  /** The exit status a shell would see (1 = a check failed, 3 = a queued row got no answer). */
  exit(code: number): void;
  /** The text a verb reads on stdin (banner set, mail notice). */
  stdin(): string;
  /** An open game database to use (and leave open); absent = open DB_PATH and close it at the end. */
  db?: PlayerDatabase;
  /** How a queued row is reported; absent = the shell's poll (every 500 ms, 30 tries) when waiting. */
  queued?(db: PlayerDatabase, id: number, opts: { wait: boolean; json: boolean }): Promise<void>;
  /** Asks the running game for a lookup's text without a row (the console channel); null = no answer. Absent = a queued row. */
  lookup?(verb: string, arg: string): Promise<string | null>;
}

/** Thrown for a command line no verb takes; the shell entry prints the text and exits 2. */
export class AdminUsage extends Error {}

export function usage(): never {
  throw new AdminUsage(
    "usage: admin invite create [count] [note] | invite list | invite gate | invite revoke <code> | password reset <account>\n" +
    "       admin profile cpu [seconds]   (a CPU profile of every engine thread, 1-300 s, default 60, into <data>/profiles)\n" +
      "       | sessions revoke <account> | kick <account> | ban <account> [--days N] [--show-reason] [reason] | unban <account> | mute <account> [--days N] [--show-reason] [reason] | unmute <account> | mutes list | appeal [<text>|clear]\n" +
      "       | ban-ip <character> | ban-ip --login <id> | ban-ip --ip <address>  [--days N] [--show-reason] [reason] | unban-ip <id> | ipbans list\n" +
      "       | accounts list [query] | accounts show <account>\n" +
      "       | broadcast <text> | wipe <account> | wipe --all --yes | world reset-monsters [cancel] | world reset in <minutes> --yes | world reset now --yes | world reset cancel | world coin-sweep | world switch-reset --yes | world make-live <id> --yes | delete-account <account> --yes | queue list [count] [--before <id>] | queue cancel <id> | queue log engine-stop|engine-start | bugs list [--open|--undealt] | bugs show <id> | bugs status | bugs forward | bugs close <id> [--reply <text>]\n" +
      "       | set <account|character> exp <n> | set <account> level <n> | set <account> lives <n> (1-9) | set <account> hp <n>|full | set <account> coins <denomination> <n> | set <account> topten hide|show\n" +
      "       | backup now [dir] | backup status | backup schedule [interval|keep|daily|weekly <n>|default] | backup encrypt on|off | backup check | backup list | backup inspect <name> | backup stage <name> [text] [--world keep|backup] | backup verify <file> [key] | backup key [set <age1…> | test] | backup rekey <age1…> | backup decrypt <file.db.age> <out.db> [key]   (--key-stdin: the backup key on stdin) | restart in <minutes> [--stop] | restart now | restart cancel | status | content publish <d>[,<d>] --author <name> | content live-use <[{kind,id}] json>\n" +
      "       | rates [exp|coins|drops|spawns|regen <n|default>]... [label <text|default>] | options [<NAME> <value|default>]...\n" +
      "       | events list | events start <name> <minutes> [exp <n>] [coins <n>] [drops <n>] [spawns <n>] [regen <n>] [at <ISO time>] | events end <id>\n" +
      "       | events preset-save <name> <minutes> [exp|coins|drops|spawns|regen <n>]... [days <days> time <HH:MM>] | events preset-delete <id>\n" +
      "       | events series-start <name> <minutes> days <sat,sun|daily> time <HH:MM> [rates...] | events series-edit <id> <name> ... | events series-stop <id> [end|finish]\n" +
      "       | requests list [--open] | requests show <id> | requests close <id> [--reply <text>] [--note <text>] | requests reopen <id> | requests unsent | deletions list | deletions cancel <account> | deletions erase <account> --yes\n" +
      "       | lockouts list | lockouts clear <id> | offline-stop <character> | spawn <monster id> <map> <room> (a test aid)\n" +
      "       | test-tools move <character> <map> <room> | test-tools give <character> <item id> [count] | test-tools teach <character> <spell id>\n" +
      "       | test-tools set <character> <strength|intellect|willpower|agility|health|charm|mana|evil> <number> ...\n" +
      "       | test-tools show <character> | test-tools find <character> item|spell|room|monster <text>\n" +
      "       | turnstile [on|off | when signups|signin|every-visit]\n" +
      "       | privacy [operator <text>|clear | contact <text>|clear | idle-years <0-20>]\n" +
      "       | maintenance [status | on | off | text <text>|clear | allow <accounts>|clear]\n" +
      "       | time-zone [<zone>|clear] | host-restart | currency-name\n" +
      "       | system-name [<text>|clear] | banner [status | set (base64 image on stdin) | set-ansi | preview-ansi (base64 .ANS on stdin) | set-animated <settings> (base64 still on stdin) | animated off | effect <name>|none | clear | pixel-art on|off | powered-by on|off]\n" +
      "       | mail [mode off|optional|required | one-per-address on|off | contact on|off | sysop <addr>|clear | remove <account> | test <addr> | notice <subject> (body on stdin)]\n" +
      "       | webhook [<https-url>|clear|test] | queue show <id>     (--json: machine-readable; --wait: wait for a queued verb's result)",
  );
}

/**
 * SYS-platform-beta/metrics-console: `metrics chart <1h|24h|7d|30d|all>` (every Performance chart, at most 600 points each)
 * and `metrics speed` (the Overview Game speed and Connection lag tiles). Reads metrics.db beside the game database only, so it runs before the live DB is
 * opened. True when it handled `argv`.
 */
/** SYS-platform-beta/outage-notices: when the sysop said they set up Cloudflare's tunnel alert (ISO), absent if not. */
export const OUTAGE_ALERTS_KEY = "console.outageAlertsAt";
/** SYS-platform-beta/update-prebuild-map-data: "off" when the sysop turned off preparing updates in the background (absent = on). */
export const PREPARE_UPDATES_KEY = "console.prepareUpdates";

export function metricsVerb(argv: string[], dbPath: string, io: AdminIo): boolean {
  const [area, verb, range] = argv.filter((a) => a !== "--json");
  if (area !== "metrics" || (verb !== "chart" && verb !== "speed")) return false;
  if (verb === "chart" && !isRange(range)) throw new Error(`metrics chart takes one of: ${Object.keys(RANGES).join(", ")}`);
  const store = openMetricsFor(resolve(dirname(dbPath), "metrics.db"));
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const out = verb === "speed"
      ? (store ? { ...speedSummary(store, nowSec), lag: lagView(store, nowSec) } : { tickP99: null, tickMax: null, state: "no-data", lag: null })
      : store ? chartReport(store, range as RangeKey, nowSec) : null;
    io.log(JSON.stringify(out ?? { range, off: true }));
  } finally {
    store?.close();
  }
  return true;
}
/** What one area's verbs read from runAdmin (the split of its verb chain by area, file-splits row). */
export interface AdminCtx {
  argv: string[];
  origin: ReturnType<typeof takeOrigin>["origin"];
  dbPath: string;
  db: PlayerDatabase;
  io: AdminIo;
  json: boolean;
  wait: boolean;
  area: string;
  verb: string;
  rest: string[];
  /** Report a queued row: its id, or with --wait the server's result once it has run. */
  queued: (id: number, alwaysWait?: boolean) => Promise<void>;
  /** Run a verb that may be a lookup (`isAdminLookup`) and report its result. Every verb with a lookup form goes through here,
   *  so that over the console channel a lookup writes nothing to players.db (SYS-platform-beta/admin-lookup-no-db). */
  ask: (verb: string, arg?: string) => Promise<void>;
}
