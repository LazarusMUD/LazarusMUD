// Players › Accounts: the shapes `accounts list` / `accounts show` return and the pure rules the page applies (grouping
// the list's one-row-per-character into one row per account, the Status tags, the detail's summary lines). Ported from
// console.js loadAccounts / statusTags / paintDetail.
import { plural } from "./format";
import { arrOf, either, isBool, isNum, isStr, nul, opt, optNul, shape, type Guard } from "./reply";

/** One row of `accounts list`: an account, with one of its characters (or none: then the character fields are null).
 *  engine adminCommands.ts `accounts list` (accounts.ts listAccounts, rows.ts AccountListRow + race_name/class_name). */
export interface AccountRow {
  account_name: string;
  player_name?: string | null;
  level?: number | null;
  race_id?: number | null;
  race_name?: string | null;
  class_id?: number | null;
  class_name?: string | null;
  email_masked?: string | null;
  email_verified?: boolean | number;
  created_at: string;
  banned_at?: string | null;
  ban_until?: string | null;
  ban_reason?: string | null;
  /** The sysop's chat mute while it holds (SYS-platform-beta/chat-mute-account). */
  mute?: Mute | null;
  deleting_at?: string | null;
  xp?: number | null;
  last_saved?: string | null;
  no_topten?: boolean | number | null;
  immortal?: boolean | number | null;
}
const isFlag = either(isBool, isNum);
export interface Mute { at: string; until: string | null; reason: string; reasonShown: boolean }
const isMute: Guard<Mute> = shape({ at: isStr, until: nul(isStr), reason: isStr, reasonShown: isBool });
export interface MuteRow extends Mute { account: string }
export const isMuteRows: Guard<MuteRow[]> = arrOf(shape({ account: isStr, at: isStr, until: nul(isStr), reason: isStr, reasonShown: isBool }));
export const isAccountRow: Guard<AccountRow> = shape({
  account_name: isStr, player_name: optNul(isStr), level: optNul(isNum), race_id: optNul(isNum), race_name: optNul(isStr), class_id: optNul(isNum),
  class_name: optNul(isStr), email_masked: optNul(isStr), email_verified: opt(isFlag), created_at: isStr, banned_at: optNul(isStr),
  ban_until: optNul(isStr), ban_reason: optNul(isStr), mute: optNul(isMute), deleting_at: optNul(isStr), xp: optNul(isNum), last_saved: optNul(isStr),
  no_topten: optNul(isFlag), immortal: optNul(isFlag),
});
export const isAccountRows: Guard<AccountRow[]> = arrOf(isAccountRow);
export interface Account extends AccountRow {
  chars: string[];
  /** The list row of each character (the TOPTEN and edited marks belong to a character, not the account). */
  byChar: Record<string, AccountRow>;
}

/** engine adminCommands.ts `accounts show` characters (database.ts listSlots, rows.ts CharSlotRow; race and class are names or null). */
export interface CharDetail { name: string; slot: number; level: number | null; race?: string | null; class?: string | null; lives: number | null }
/** One sign-in. `device` is its short device name ("Safari on iOS"); null or absent on sign-ins before it was kept. */
export interface LoginRow { id?: number; at: string; ip?: string; device?: string | null; sharedWith?: string[] }
/** `accounts show`. engine adminCommands.ts `accounts show` (a bot answers with only account, is_bot and character). */
export interface AccountDetail {
  account: string;
  /** Set (and nothing else) when the account is a bot: bots have their own page. */
  is_bot?: boolean;
  /** With is_bot: the bot's character, when the name asked for was the character's, not the account's. */
  character?: string;
  characters?: CharDetail[];
  logins?: LoginRow[];
  email?: string | null;
  email_verified?: boolean | number;
  ban_reason_shown?: boolean | number;
  deleting_at?: string | null;
  last_sign_in_at?: string | null;
  has_recovery_code?: boolean | number;
  devices?: number;
  open_requests?: number;
  offline_bank_sec?: number;
  temp_password_until?: string | null;
  device_list?: { label: string; created_at: string; last_used_at: string }[];
}
const isCharDetail: Guard<CharDetail> = shape({ name: isStr, slot: isNum, level: nul(isNum), race: optNul(isStr), class: optNul(isStr), lives: nul(isNum) });
const isLoginRow: Guard<LoginRow> = shape({ id: opt(isNum), at: isStr, ip: opt(isStr), device: optNul(isStr), sharedWith: opt(arrOf(isStr)) });
export const isAccountDetail: Guard<AccountDetail> = shape({
  account: isStr, is_bot: opt(isBool), character: opt(isStr), characters: opt(arrOf(isCharDetail)), logins: opt(arrOf(isLoginRow)),
  email: optNul(isStr), email_verified: opt(isFlag), ban_reason_shown: opt(isFlag), deleting_at: optNul(isStr), last_sign_in_at: optNul(isStr),
  has_recovery_code: opt(isFlag), devices: opt(isNum), open_requests: opt(isNum), offline_bank_sec: opt(isNum), temp_password_until: optNul(isStr),
  device_list: opt(arrOf(shape({ label: isStr, created_at: isStr, last_used_at: isStr }))),
});

/** One row per account, its characters collected (old loadAccounts). */
export function groupAccounts(rows: AccountRow[]): Account[] {
  const by = new Map<string, Account>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const prev = by.get(row.account_name);
    if (!prev) by.set(row.account_name, { ...row, chars: row.player_name ? [row.player_name] : [], byChar: row.player_name ? { [row.player_name]: row } : {} });
    else if (row.player_name) { prev.chars.push(row.player_name); prev.byChar[row.player_name] = row; }
  }
  return [...by.values()];
}

export interface StatusTag { text: string; title: string }
/** The Status column in words: banned (until when) and a pending deletion (s306 audit gaps 6, 20). */
export function statusTags(a: Pick<AccountRow, "banned_at" | "ban_until" | "ban_reason" | "mute" | "deleting_at">, when: (iso: string) => string): StatusTag[] {
  const tags: StatusTag[] = [];
  if (a.banned_at) tags.push({ text: a.ban_until ? `Banned until ${when(a.ban_until)}` : "Banned", title: a.ban_reason ?? "" });
  if (a.mute) tags.push({ text: a.mute.until ? `Muted until ${when(a.mute.until)}` : "Muted", title: a.mute.reason });
  if (a.deleting_at) tags.push({ text: `Deletes ${when(a.deleting_at)}`, title: "the player asked to delete the account" });
  return tags;
}

/** The account's facts as label and value pairs, for the Overview tab (ban and pending deletion included). */
export function accountFacts(a: Account, d: AccountDetail | null, when: (iso: string) => string): [string, string][] {
  const f: [string, string][] = [["Created", when(a.created_at)]];
  if (d) {
    const device = latestDevice(d.logins);
    f.push(["Last sign-in", d.last_sign_in_at ? `${when(d.last_sign_in_at)}${device ? ` · ${device}` : ""}` : "Never"]);
    f.push(["Email", d.email ? `${d.email} · ${d.email_verified ? "confirmed" : "not confirmed"}` : "None"]);
    f.push(["Recovery code", d.has_recovery_code ? "Set" : "Not set"]);
    f.push(["Remembered devices", String(d.devices ?? 0)]);
    f.push(["Open player requests", String(d.open_requests ?? 0)]);
    if (d.offline_bank_sec !== undefined) f.push(["Autopilot time saved", plural(Math.floor(d.offline_bank_sec / 60), "minute")]);
    if (d.temp_password_until) f.push(["Temporary password", `until ${when(d.temp_password_until)} · they must choose a new one`]);
  }
  if (a.banned_at) {
    f.push(["Banned", `${when(a.banned_at)}${a.ban_until ? ` until ${when(a.ban_until)}` : " until lifted"}${a.ban_reason ? ` · reason: ${a.ban_reason}` : ""}${a.ban_reason && d?.ban_reason_shown ? " · the player sees the reason" : ""}`]);
  }
  if (a.mute) {
    f.push(["Muted", `${when(a.mute.at)}${a.mute.until ? ` until ${when(a.mute.until)}` : " until lifted"}${a.mute.reason ? ` · reason: ${a.mute.reason}` : ""}${a.mute.reason && a.mute.reasonShown ? " · the player sees the reason" : ""}`]);
  }
  if (d?.deleting_at) f.push(["Deletion", `pending, erases ${when(d.deleting_at)}`]);
  return f;
}

/** A character's line: "Level 12 Human Warrior · 3 lives". */
export const charLine = (c: CharDetail): string => `Level ${c.level} ${c.race ?? ""} ${c.class ?? ""} · ${plural(c.lives ?? 0, "life", "lives")}`.replace(/ {2,}/g, " ");

/** A character's saved-record line: slot 1 · 48,200 exp · saved Nov 14, 09:01 AM (the list row holds both). */
export function charSaveLine(c: CharDetail, row: AccountRow | undefined, when: (iso: string) => string): string {
  const parts = [`slot ${c.slot}`];
  if (row?.xp != null) parts.push(`${row.xp.toLocaleString("en-US")} experience`);
  if (row?.last_saved) parts.push(`saved ${when(row.last_saved)}`);
  return parts.join(" · ");
}

/**
 * The character the open account's header names: the one online, else the one saved last, else the first slot.
 * Null when the account has no character.
 */
export function headlineChar(a: Account, d: AccountDetail | null, online: (name: string) => boolean): CharDetail | null {
  const chars = d?.characters ?? [];
  if (!chars.length) return null;
  const on = chars.find((c) => online(c.name));
  if (on) return on;
  const saved = (c: CharDetail) => a.byChar[c.name]?.last_saved ?? "";
  return [...chars].sort((x, y) => (saved(y) > saved(x) ? 1 : saved(y) < saved(x) ? -1 : x.slot - y.slot))[0]!;
}

/** The selected character's live HP (online only), as the Change the character row shows it. */
export function hpWords(on: { hp?: number; maxHp?: number } | undefined): { text: string; downed: boolean } {
  if (!on || on.hp === undefined) return { text: "Hit points: shown while online", downed: false };
  return { text: `Hit points ${on.hp}/${on.maxHp}${on.hp < 1 ? " · downed" : ""}`, downed: on.hp < 1 };
}

/** The one line a list row shows under the account name: 3 characters, 1 online. */
export function accountSummary(characters: number, online: number): string {
  return `${characters ? plural(characters, "character") : "No characters"}${online ? ` · ${online} online` : ""}`;
}

/** The device name of the newest sign-in, or "" when it has none (older rows, or no sign-ins in the window). */
export function latestDevice(logins: LoginRow[] | undefined): string {
  let best: LoginRow | undefined;
  for (const l of logins ?? []) if (!best || l.at > best.at) best = l;
  return best?.device ?? "";
}

/**
 * The sign-ins of one IP address: how many, when (newest first), the first and latest, the sign-in the ban acts on, and the
 * device names seen on it (newest first; sign-ins without one add nothing).
 */
export interface IpGroup { ip: string; count: number; first: string; last: string; times: string[]; lastId?: number; sharedWith: string[]; devices: string[] }

/** Recent sign-ins grouped by address, the most recent address first (the Sign-ins tab). */
export function groupLogins(logins: LoginRow[] | undefined): IpGroup[] {
  const by = new Map<string, IpGroup>();
  for (const l of logins ?? []) {
    const ip = l.ip || "?";
    const g = by.get(ip) ?? { ip, count: 0, first: l.at, last: "", times: [], lastId: undefined, sharedWith: [], devices: [] };
    g.count++;
    g.times.push(l.at);
    if (l.at > g.last) { g.last = l.at; g.lastId = l.id; }
    if (l.at < g.first) g.first = l.at;
    for (const n of l.sharedWith ?? []) if (!g.sharedWith.includes(n)) g.sharedWith.push(n);
    by.set(ip, g);
  }
  for (const g of by.values()) g.times.sort((x, y) => (x < y ? 1 : x > y ? -1 : 0));
  const newest = [...(logins ?? [])].sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
  for (const l of newest) {
    const g = by.get(l.ip || "?")!;
    if (l.device && !g.devices.includes(l.device)) g.devices.push(l.device);
  }
  return [...by.values()].sort((x, y) => (x.last < y.last ? 1 : x.last > y.last ? -1 : 0));
}

/** Times (newest first) grouped by day, in the order given: [["Nov 14", ["09:01 AM", ...]], ...]. The caller words day and time. */
export function timesByDay(times: string[], day: (iso: string) => string, time: (iso: string) => string): [string, string[]][] {
  const out: [string, string[]][] = [];
  for (const t of times) {
    const k = day(t);
    const last = out[out.length - 1];
    if (last && last[0] === k) last[1].push(time(t));
    else out.push([k, [time(t)]]);
  }
  return out;
}

/** The route's account name (percent-encoded in the hash) or null. */
export function routeAccount(sub: string | undefined): string | null {
  if (!sub) return null;
  try { return decodeURIComponent(sub) || null; } catch { return sub; }
}

/** What the Accounts page says when the name belongs to a bot, not a person. */
export const botNote = (name: string): string => `${name} is a bot. Bots are on the Bots tab.`;
