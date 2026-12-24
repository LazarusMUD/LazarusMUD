// Server > Settings, pure parts (ported from the old console.js SU_* code): what a card's Save sends, what is saved but
// not in use yet, and the words around it. The cards are generic over the server's /api/settings groups.
import { plural } from "./format";
import { arrOf, isBool, isNum, isStr, lit, opt, shape, type Guard } from "./reply";

export type ApplyTarget = "engine" | "tunnel" | "console";
export interface SettingField {
  key: string;
  label: string;
  secret: boolean;
  apply?: ApplyTarget;
  example?: string;
  /** What blank means, or a rule the example can't show. */
  hint?: string;
  optional?: true;
  /** A fixed part shown before the box ("https://"): the saved value carries it, the box does not. */
  prefix?: string;
  /** Filled in by the card's Check, never typed. */
  found?: true;
  value?: string;
  set?: boolean;
  tail?: string;
}
export interface SettingsGroupData { id: string; title: string; fields: SettingField[] }
/** engine platform/adminConsole.ts GET /api/settings ({configured: true, groups, pending, unused}); the Save reply (POST /api/settings) has no `configured`. */
export interface SettingsData { configured?: boolean; groups: SettingsGroupData[]; unused?: string[]; apply?: string[]; gameMode?: GameMode }
/** engine platform/gameMode.ts modeView: who can play (SYS-platform-beta/console-mode-switch). `domain`: the remembered one while local. */
export interface GameMode { mode: "local" | "internet"; port?: number; domain: string; tokenSaved: boolean; restartOwed?: boolean }
const isGameMode: Guard<GameMode> = shape({ mode: lit("local", "internet"), port: opt(isNum), domain: isStr, tokenSaved: isBool, restartOwed: opt(isBool) });
const isSettingField: Guard<SettingField> = shape({
  key: isStr, label: isStr, secret: isBool, apply: opt(lit("engine", "tunnel", "console")), example: opt(isStr), hint: opt(isStr), optional: opt(lit(true)),
  prefix: opt(isStr), found: opt(lit(true)), value: opt(isStr), set: opt(isBool), tail: opt(isStr),
});
const isSettingsGroupData: Guard<SettingsGroupData> = shape({ id: isStr, title: isStr, fields: arrOf(isSettingField) });
export const isSettingsData: Guard<SettingsData> = shape({
  configured: opt(isBool), groups: arrOf(isSettingsGroupData), unused: opt(arrOf(isStr)), apply: opt(arrOf(isStr)), gameMode: opt(isGameMode),
});
/** `/api/settings/test`: the verdict, and the saved settings when the card's Check found values. */
/** engine platform/adminConsole.ts POST /api/settings/test. */
export type SettingsTestReply = { ok: boolean; message: string } & Partial<SettingsData>;
export const isSettingsTestReply: Guard<SettingsTestReply> = shape({
  ok: isBool, message: isStr, configured: opt(isBool), groups: opt(arrOf(isSettingsGroupData)), unused: opt(arrOf(isStr)), apply: opt(arrOf(isStr)),
});

/** Which restart puts each card's settings in use (a card with none needs no restart). */
export const SU_APPLY: Record<string, ApplyTarget[]> = { address: ["engine", "tunnel"], email: ["engine"], spam: ["engine"], github: ["engine"], server: ["console"], builders: ["console"] };
/** The card a setting lives on, as the restart bar names it. */
/** A card's other name, the product a host may search for (label map R2-1: the card takes its page's name). */
export const SU_CARD_ALSO: Record<string, string> = { email: "SMTP", spam: "Cloudflare Turnstile Keys" };
export const SU_CARD_NAME: Record<string, string> = { address: "Domain & Tunnel", email: "Mail Server", spam: "Security Check", github: "GitHub", server: "Remote Access", builders: "Remote Builders" };
/** The page a group's card is on, for the restart bar's Review and the search. The builders' settings sit with the editor on
 *  Server › Add-ons (SYS-platform-beta/editor-settings-with-addon). */
export const SU_ROUTE: Record<string, string> = {
  address: "/server/settings/domain", email: "/server/settings/mail-server", spam: "/server/settings/security-check",
  github: "/server/settings/integrations", server: "/server/settings/remote-access", builders: "/server/addons",
};

/**
 * A sample value for each setting's empty box, in the exact format. A secret's random part is x's (SYS-platform-beta/fake-secrets-look-real,
 * audit SP-12): a realistic fake key trips secret scanners and reads like a leak.
 */
export const EXAMPLES: Record<string, string> = {
  CLIENT_ORIGIN: "play.mygame.com",
  TUNNEL_TOKEN: "eyJhIjoixxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  SMTP_HOST: "smtp.example.com",
  SMTP_PORT: "587",
  SMTP_USER: "apikey",
  SMTP_PASS: "SG.xxxxxxxxxxxxxxxxxxxxxx.xxxxxxxxxxxxxxxxxxxxxxxx",
  MAIL_FROM: "My Game <noreply@mygame.com>",
  MAIL_LINK_BASE: "play.mygame.com",
  TURNSTILE_SITE_KEY: "0x4AAAAAAAxxxxxxxxxxxxxx",
  TURNSTILE_SECRET: "0x4AAAAAAAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  GITHUB_REPO: "jane/mygame-bugs",
  GITHUB_TOKEN: "github_pat_xxxxxxxxxxxxxxxxxxxxxx_xxxxxxxxxx",
  HEALTHCHECK_PING_URL: "https://hc-ping.com/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  ADMIN_CONSOLE_PHONE_HOST: "console.mygame.com",
  ADMIN_CONSOLE_ACCESS_EMAILS: "you@example.com, friend@example.com",
  EDITOR_BUILDER_HOST: "build.mygame.com",
};
export const exampleFor = (f: SettingField): string => f.example ?? EXAMPLES[f.key] ?? "";

/** The part of a saved value the box shows: without its fixed prefix. */
export const shownValue = (f: SettingField, v: string): string => (f.prefix && v.toLowerCase().startsWith(f.prefix) ? v.slice(f.prefix.length) : v);
/** What the box's text saves as: the prefix put back on anything typed (the server tidies a doubled one). */
export const savedValue = (f: SettingField, typed: string): string => (f.prefix && typed.trim() ? `${f.prefix}${shownValue(f, typed.trim())}` : typed);

/** What Save sends: a plain field that differs from what was loaded (blank = remove), a typed secret, a removed secret. */
export function settingsChanges(fields: SettingField[], plain: Record<string, string>, typed: Record<string, string>, removed: ReadonlySet<string>): Record<string, string | null> {
  const changes: Record<string, string | null> = {};
  for (const f of fields) {
    if (f.found) continue;
    if (!f.secret) {
      const v = plain[f.key];
      if (v !== undefined && v !== (f.value ?? "")) changes[f.key] = v.trim() === "" ? null : v.trim();
    } else if (typed[f.key]) changes[f.key] = typed[f.key]!;
  }
  for (const k of removed) changes[k] = null;
  return changes;
}

/** A secret's state line before it is edited. */
export const secretState = (f: SettingField): string => (f.set ? (f.tail ? `Set, ends ${f.tail}` : "Set") : "Not set");
/** A found value's line: Cloudflare's, as it is, or its ending. */
export const foundText = (f: SettingField): string => (!f.value ? "Not found yet." : f.value.includes(".") ? f.value : `Found, ends ${f.value.slice(-6)}`);

/** The labels of the settings in `group` saved but not in use yet. */
export function waitingNames(data: SettingsData | null, group: string): string[] {
  const unused = new Set(data?.unused ?? []);
  return (data?.groups?.find((g) => g.id === group)?.fields ?? []).filter((f) => f.apply && unused.has(f.key)).map((f) => f.label);
}

export function groupWarning(names: string[]): string {
  return names.length ? `Waiting for a restart: ${names.join(", ")}. Restart from the restart bar at the bottom of the page.` : "";
}

export interface Pending { count: number; what: string; names: string; first?: string; targets: ApplyTarget[] }
/** The bar's summary: the waiting settings by card, and what the restart restarts (tunnel, game server, console, in that order). */
export function pendingSummary(data: SettingsData | null): Pending {
  const parts: string[] = [];
  const targets = new Set<ApplyTarget>();
  let count = 0;
  let first: string | undefined;
  for (const g of Object.keys(SU_APPLY)) {
    const unused = new Set(data?.unused ?? []);
    const waiting = (data?.groups?.find((x) => x.id === g)?.fields ?? []).filter((f) => f.apply && unused.has(f.key));
    for (const f of waiting) targets.add(f.apply!);
    count += waiting.length;
    const names = waiting.map((f) => f.label).join(", ");
    if (names) parts.push(`${names} (${SU_CARD_NAME[g]})`);
    if (names && !first) first = g;
  }
  return {
    count,
    first,
    names: parts.join("; "),
    what: count ? `${plural(count, "saved change")} ${count === 1 ? "needs" : "need"} a restart: ${parts.join("; ")}.` : "",
    targets: (["tunnel", "engine", "console"] as const).filter((t) => targets.has(t)),
  };
}

/** The confirm the restart asks before it runs. */
export function applyAsks(targets: ApplyTarget[], minutes: number): string {
  const asks: string[] = [];
  if (targets.includes("tunnel")) asks.push("Restart the tunnel now? The game is unreachable for a few seconds.");
  if (targets.includes("engine")) asks.push(`Restart the game server ${minutes ? `in ${plural(minutes, "minute")}` : "now"} with the new settings? Players see a short reconnect.`);
  if (targets.includes("console")) asks.push("Restart this console now? Players are not affected, and this page reloads by itself.");
  return asks.join("\n\n");
}

export function applyDone(target: ApplyTarget, minutes: number): string {
  return target === "tunnel" ? "The tunnel restarted."
    : target === "console" ? "The console is restarting, and this page reloads in a few seconds."
      : minutes ? `The game server restarts in ${plural(minutes, "minute")} with the new settings.` : "The game server restarted with the new settings.";
}

/** The restart button's words: what it does, and when. */
export const restartLabel = (minutes: number | null): string => (minutes ? `Restart in ${plural(minutes, "Minute")}` : "Restart Now");

/** The restart card's line: what restarts, in the order it happens. */
export function restartsWhat(targets: ApplyTarget[]): string {
  const name: Record<ApplyTarget, string> = { tunnel: "the tunnel", engine: "the game server", console: "this console" };
  const list = targets.map((t) => name[t]);
  const words = list.length < 3 ? list.join(" and ") : `${list.slice(0, -1).join(", ")}, and ${list[list.length - 1]}`;
  return `Restarts ${words} so that your saved changes take effect.`;
}

/** Whole minutes 0 to 1440, or null. */
export const parseMinutes = (raw: string): number | null => {
  const t = raw.trim() || "0";
  return /^\d+$/.test(t) && Number(t) <= 1440 ? Number(t) : null;
};

/** The Who can play card's words (SYS-platform-beta/console-mode-switch): where the game is now, and what a switch does. */
export function modeState(m: GameMode): string {
  return m.mode === "local"
    ? `Only this computer can open the game, at http://localhost:${m.port}.`
    : `Players open the game at ${m.domain}, through your Cloudflare tunnel.`;
}
/** Why the switch to the internet cannot run yet, or null (the server refuses the same cases). */
export function internetBlocker(m: GameMode, domain: string): string | null {
  if (!domain.trim() && !m.domain) return "Type the game domain first.";
  if (!m.tokenSaved) return "Save the tunnel token on the Domain & Tunnel card first, because without it nobody can reach the game.";
  return null;
}
/** The button that runs a switch's restart again (SYS-platform-beta/console-mode-switch-failed-restart-recovery). */
export const MODE_RESTART_AGAIN = "Restart Again";
/** The card's line while the last switch's restart is owed. */
export const MODE_RESTART_OWED = `The last switch was saved, but its restart did not finish, so the game may not open at this address yet. Press ${MODE_RESTART_AGAIN}.`;
/** The toast after a restart that failed: the error, the step that recovers, and where the details are. */
export function modeRestartFailedWords(stderr: string | undefined, again = false): string {
  const error = stderr?.trim().replace(/[.\s]+$/, "") || "no details";
  return `${again ? "The restart failed again" : "Switched, but the restart failed"}: ${error}. Press ${MODE_RESTART_AGAIN} on the Who Can Play card. Check Logs.`;
}
/** What a switch changes, the restart it needs, and the way back: the confirm box's words. */
export function modeSwitchWords(to: "local" | "internet", target: string): string {
  return to === "local"
    ? `The game is taken off the internet, so players can no longer reach it at your domain. You open it at http://localhost:${target} on this computer. `
      + "The game server and the web proxy restart now and the tunnel stops, so anyone playing is cut off. "
      + "Your domain and tunnel token stay saved, so you can switch back on this card."
    : `Players open the game at ${target}, through your Cloudflare tunnel, and the game is no longer open at localhost on this computer. `
      + "The game server, the web proxy and the tunnel restart now, so anyone playing is cut off. "
      + "Anyone with the domain can reach the game, so check Sign-Up before you share it. You can switch back on this card.";
}
