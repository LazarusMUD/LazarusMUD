// Server > Activity & logs: every log event name the game server, the watchdog and the console write, in plain words
// (SYS-platform-beta/console-coldread-s421-fixes: the s421 cold read could not read `mail_failed` or `engine_started`).
// The Logs card shows these words; the raw name stays in the line's tooltip, and the filter matches either.
// The words are kept beside the log writer (protocol logEvents.ts); log-events.test.ts scans the source for names without words.
import { LOG_EVENT_WORDS as WORDS } from "@lazarus/protocol/logEvents";

/** Event name -> what happened, as a short sentence-case phrase. */
export const LOG_EVENT_WORDS: Readonly<Record<string, string>> = WORDS;

/** Event names made at run time: `offline_${step}` trace lines (OFFLINE_TRACE=1) read as "Offline play: step". */
export function eventWords(event: string): string {
  const known = LOG_EVENT_WORDS[event];
  if (known) return known;
  const words = event.replace(/^offline_/, "").replace(/_/g, " ").trim();
  if (!words) return event;
  const said = words[0]!.toUpperCase() + words.slice(1);
  return event.startsWith("offline_") ? `Autopilot: ${words}` : said;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const unit = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** A length of time read the way a person says it: 45 seconds, 5 minutes, 3 hours (minutes rounded under 2 hours). */
export function duration(secs: number): string {
  if (secs < 120) return unit(Math.round(secs), "second");
  if (secs < 7200 || secs % 3600) return unit(Math.round(secs / 60), "minute");
  return unit(secs / 3600, "hour");
}
/** The outbox's mail kinds (engine platform/outbox.ts OUTBOX_KINDS, kept in step by log-events.test.ts). */
export const MAIL_KINDS: Record<string, string> = {
  verify: "confirm-address mail", code: "email code mail", reset: "password reset mail",
  "password-changed": "password changed notice", "recovery-used": "recovery code used notice",
  deletion: "account deletion notice", "address-changed": "address changed notice",
  contact: "new player request mail", reply: "reply to a player request", reopened: "request reopened notice",
};
/** What a mail server's error code means, for the codes a sysop meets when setting up mail. */
const SMTP_WORDS: Record<string, string> = {
  "421": "the mail server is busy or closing", "450": "the mailbox is busy", "451": "the mail server had an error",
  "452": "the mail server is out of space", "530": "the mail server wants a sign-in", "535": "the mail server refused the user name or password",
  "550": "the address was refused", "553": "the address is not allowed", "554": "the mail server refused the message",
};
const errorWords = (v: unknown): string => {
  const code = /^([45]\d\d)\b/.exec(String(v))?.[1];
  return code && SMTP_WORDS[code] ? `error: ${SMTP_WORDS[code]} (${v})` : `error: ${v}`;
};
/** Fields the Details line leaves out: file paths and internal ids (the raw line, under Details, still has them). */
const HIDDEN_FIELDS = new Set(["id", "stack", "path", "dir", "tokenFile", "socket", "target", "time", "level", "event"]);
/** Each known field as words; a field not listed reads as `name value`. Null and empty values never show. */
const FIELD_WORDS: Record<string, (v: unknown) => string | undefined> = {
  ip: (v) => `IP address ${v}`,
  account: (v) => `account ${v}`,
  player: (v) => `character ${v}`,
  reason: (v) => `reason: ${v}`,
  why: (v) => `reason: ${v}`,
  error: errorWords,
  kind: (v) => MAIL_KINDS[String(v)] ?? `type ${v}`,
  tries: (v) => (num(v) === undefined ? undefined : unit(num(v)!, "try", "tries")),
  to: (v) => `to ${v}`,
  seconds: (v) => (num(v) === undefined ? undefined : duration(num(v)!)),
  minutes: (v) => (num(v) === undefined ? undefined : duration(num(v)! * 60)),
  afterMs: (v) => (num(v) === undefined ? undefined : `after ${duration(Math.round(num(v)! / 1000))}`),
  players: (v) => (num(v) === undefined ? undefined : unit(num(v)!, "player")),
  sessions: (v) => (num(v) === undefined ? undefined : `${unit(num(v)!, "connection")} closed`),
  open: (v) => (num(v) === undefined ? undefined : `${unit(num(v)!, "connection")} open`),
  pendingForIp: (v) => (num(v) === undefined ? undefined : `${num(v)!.toLocaleString()} waiting from this IP address`),
  queued: (v) => (num(v) === undefined ? undefined : `${num(v)!.toLocaleString()} in the queue`),
  loggedOff: (v) => (num(v) === undefined ? undefined : `${unit(num(v)!, "player")} signed out`),
  kept: (v) => (num(v) === undefined ? undefined : `${num(v)!.toLocaleString()} kept`),
  mailed: (v) => (v === true ? "code mailed" : "code not mailed"),
  nightly: (v) => (v === true ? "nightly run" : "run from the console"),
  until: (v) => `until ${v}`,
  tag: (v) => `version ${v}`,
  name: (v) => `backup ${v}`,
  invite: (v) => `invite ${v}`,
  email: (v) => `email ${v}`,
  host: (v) => `address ${v}`,
  team: (v) => `team ${v}`,
  container: (v) => `game server ${v}`,
};

/** A JSON log line's other fields as words, for the Logs card's detail column: no null or empty fields, no file paths,
 *  known fields in plain words (`5 tries`, `IP address 1.2.3.4`), the rest as `name value`. */
export function detailWords(rec: Record<string, unknown>): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(rec)) {
    if (HIDDEN_FIELDS.has(k) || v === null || v === undefined || v === "" || v === false) continue;
    if (typeof v === "object" && v !== null && Object.keys(v).length === 0) continue;
    const word = FIELD_WORDS[k]?.(typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : JSON.stringify(v));
    if (word) { out.push(word); continue; }
    if (FIELD_WORDS[k]) continue;
    out.push(`${k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase()} ${typeof v === "string" ? v : JSON.stringify(v)}`);
  }
  return out.join(" · ");
}

/** The detail words of a raw JSON log line, or undefined when it is not JSON or has no fields worth showing. */
export function detailOfLine(line: string | undefined): string | undefined {
  if (!line) return undefined;
  try {
    const rec = JSON.parse(line) as unknown;
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) return undefined;
    return detailWords(rec as Record<string, unknown>) || undefined;
  } catch { return undefined; }
}
