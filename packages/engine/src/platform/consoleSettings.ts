/**
 * SYS-platform-beta/console-settings: the console's Server › Settings page. No person edits a settings file: the installer writes
 * the plumbing (paths, ports, project), and every setting a sysop chooses lives here. Values stay in the files the
 * engine, watchdog and tunnel already read (`engine.env`, `watchdog.env`, `deploy/.env`), written mode 600 by
 * `envFile.ts`, so those processes start as before and the encrypted backups never carry a secret.
 *
 * Secrets are write-only: the page sees "set, ends in a1b2", never the value; Replace or Remove only. Nothing here logs
 * a value. A setting the engine or tunnel reads at start-up needs Apply (the console restarts that process).
 *
 * Key decisions: `mmud/docs/ideas/platform-audit.md` "Console owns every sysop setting".
 */
import { SANDBOX_MAX, SANDBOX_MAX_MOST } from "../content/sandboxHost.js";
import fs from "node:fs";
import { parseEnv, envValueProblem, updateEnvFile } from "./envFile.js";
import { builderHostRefusal } from "./builderDoor.js";

/** Which file holds a setting. */
export type SettingsFile = "engine" | "watchdog" | "dotenv";
/**
 * What must restart for a saved change to take effect (the watchdog re-reads its file on every pass). "console": this
 * console itself (the phone route's settings are read at its start; SYS-platform-beta/console-settings-phone-host-apply).
 */
export type ApplyTarget = "engine" | "tunnel" | "console";

export interface SettingsPaths {
  /** engine.env (LAZARUSMUD_ENV_FILE). */
  engine: string;
  /** watchdog.env (LAZARUSMUD_WATCHDOG_ENV_FILE, else $LAZARUSMUD_DATA/watchdog.env). */
  watchdog: string;
  /** deploy/.env (in LAZARUSMUD_COMPOSE_DIR): the tunnel token compose passes to cloudflared. */
  dotenv: string;
}

export interface SettingDef {
  key: string;
  file: SettingsFile;
  group: SettingsGroupId;
  /** Plain words on the page. */
  label: string;
  secret?: true;
  /** A sample value shown in the empty box. */
  example?: string;
  /** One short line under the box: what blank means, or a rule the example can't show (copy standard §3 rule 6). */
  hint?: string;
  /** Shown as "Optional" beside the label. */
  optional?: true;
  /** A fixed part shown before the box and never typed (copy standard §3 rule 5): the value is stored with it. */
  prefix?: string;
  /** Filled in by the card's Check, never typed: the page shows it read-only (the phone card's Cloudflare values). */
  found?: true;
  /** Tidies a typed value before `check` (a pasted web address down to its host name). */
  normalize?: (v: string) => string;
  /** A plain-words refusal, or null when the value is fine. Blank values are "not set" and skip the check. */
  check?: (v: string) => string | null;
  apply?: ApplyTarget;
  /** Not listed on the Settings page (a switch for work that ships dark, operating-model §6). */
  hidden?: true;
}

export const SETTINGS_GROUPS = [
  { id: "address", title: "Domain & Tunnel" },
  { id: "email", title: "Mail Server" },
  { id: "spam", title: "Security Check" },
  { id: "github", title: "GitHub" },
  { id: "alerts", title: "Uptime Check" },
  { id: "server", title: "Remote Access" },
  { id: "builders", title: "Remote Builders" },
] as const;
export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]["id"];

/** "https://host" or "https://host:port", nothing after it. "Just this computer" is the Who can play switch (gameMode.ts). */
export function httpsOrigin(v: string): string | null {
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== "https:" || u.pathname !== "/" || u.search || u.hash || u.username || u.password) return null;
  if (!u.hostname.includes(".")) return null;
  return u.origin;
}

const httpsCheck = (v: string) => (httpsOrigin(v) ? null : /^http:\/\//i.test(v) ? "The game needs https. Type the domain only, like play.mygame.com."
  : "Type the domain only, with no path, like play.mygame.com.");
const repoCheck = (v: string) => (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(v) ? null : "Type owner/name, like jane/mygame-bugs, or paste the repository's URL.");

/**
 * "play.mygame.com", "https://play.mygame.com/" or "https://https://play.mygame.com" -> "https://play.mygame.com"
 * (copy standard §3 rules 4 and 5: the page shows https:// beside the box, so the sysop types the domain alone). An
 * http:// address keeps its scheme so the check refuses it in words rather than quietly upgrading it.
 */
export function originOf(v: string): string {
  let t = v.trim().replace(/\/+$/, "");
  while (/^https:\/\/https?:\/\//i.test(t)) t = t.replace(/^https:\/\//i, "");
  return /^[a-z]+:\/\//i.test(t) || t === "" ? t : `https://${t}`;
}

/**
 * "https://github.com/Jane/MyGame.git", "github.com/jane/mygame/issues" or " jane/mygame " -> "Jane/MyGame": the
 * owner/name GitHub's API takes (SYS-platform-beta/console-github-one-repo, owner s416: take a URL).
 */
export function repoOf(v: string): string {
  const t = v.trim().replace(/^[a-z]+:\/\//i, "").replace(/^(www\.)?github\.com\//i, "").replace(/[?#].*$/, "");
  const [owner, name] = t.split("/");
  return owner && name ? `${owner}/${name.replace(/\.git$/i, "")}` : t;
}

/**
 * SYS-platform-beta/console-github-one-repo (owner s416): one repository and one token for bug reports, watchdog alerts and
 * the tester issue list. The keys before it, honoured when set by hand, never offered: a console save of the new key
 * removes them, and an install that still has them shows their value in the new box. Engine, watchdog, console order.
 */
export const LEGACY_GITHUB: Record<"GITHUB_REPO" | "GITHUB_TOKEN", { file: SettingsFile; key: string }[]> = {
  GITHUB_REPO: [{ file: "engine", key: "BUG_GITHUB_REPO" }, { file: "watchdog", key: "ALERT_GITHUB_REPO" }, { file: "watchdog", key: "ISSUES_GITHUB_REPO" }],
  GITHUB_TOKEN: [{ file: "engine", key: "BUG_GITHUB_TOKEN" }, { file: "watchdog", key: "ALERT_GITHUB_TOKEN" }, { file: "watchdog", key: "ISSUES_GITHUB_TOKEN" }],
};
const noSpaces = (v: string) => (/\s/.test(v) ? "It has a space in it. Paste it again without spaces." : null);
/**
 * SYS-platform-beta/github-token-scope (audit s503): the engine and watchdog hold this token, so only a fine-grained one is
 * taken (GitHub starts those with github_pat_). A classic token reaches every repository its owner can; a leak of this one
 * reaches one repository's issues. Test connection checks the rest (settingsTests.ts, githubScope).
 */
export const NOT_FINE_GRAINED = "This is not a fine-grained token. Those start with github_pat_. Create one for this repository only, with Issues: Read and write. The ? has the steps.";
const fineGrained = (v: string) => noSpaces(v) ?? (v.startsWith("github_pat_") ? null : NOT_FINE_GRAINED);

export const SETTINGS: readonly SettingDef[] = [
  { key: "CLIENT_ORIGIN", file: "engine", group: "address", label: "Game Domain", prefix: "https://", normalize: originOf, check: httpsCheck, apply: "engine" },
  { key: "TUNNEL_TOKEN", file: "dotenv", group: "address", label: "Tunnel Token", secret: true, hint: "The long string after --token in the command Cloudflare shows for a Docker tunnel. The ? has the steps.", check: noSpaces, apply: "tunnel" },
  { key: "SMTP_HOST", file: "engine", group: "email", label: "SMTP Host", check: noSpaces, apply: "engine" },
  { key: "SMTP_PORT", file: "engine", group: "email", label: "SMTP Port", hint: "Most services use 587.", check: (v) => (/^\d+$/.test(v) && +v >= 1 && +v <= 65535 ? null : "Type a number from 1 to 65535. Most services use 587."), apply: "engine" },
  { key: "SMTP_USER", file: "engine", group: "email", label: "SMTP Username", hint: "Some services want the word apikey here.", apply: "engine" },
  { key: "SMTP_PASS", file: "engine", group: "email", label: "SMTP Password", secret: true, apply: "engine" },
  { key: "MAIL_FROM", file: "engine", group: "email", label: "From Address", check: (v) => (/@/.test(v) ? null : "Type an email address, like My Game <noreply@mygame.com>."), apply: "engine" },
  { key: "MAIL_LINK_BASE", file: "engine", group: "email", label: "Email Link Domain", optional: true, prefix: "https://", hint: "The domain that links in the game's emails open. Blank uses the game domain.", normalize: originOf, check: httpsCheck, apply: "engine" },
  { key: "TURNSTILE_SITE_KEY", file: "engine", group: "spam", label: "Site Key", check: noSpaces, apply: "engine" },
  { key: "TURNSTILE_SECRET", file: "engine", group: "spam", label: "Secret Key", secret: true, check: noSpaces, apply: "engine" },
  { key: "GITHUB_REPO", file: "engine", group: "github", label: "Repository", normalize: repoOf, check: repoCheck, apply: "engine" },
  { key: "GITHUB_TOKEN", file: "engine", group: "github", label: "Fine-Grained Token", secret: true, check: fineGrained, apply: "engine" },
  { key: "HEALTHCHECK_PING_URL", file: "watchdog", group: "alerts", label: "Ping URL", secret: true, hint: "Create a check on healthchecks.io with Period 1 minute and Grace Time 10 minutes, then copy its ping URL.", check: (v) => (/^https:\/\/\S+$/.test(v) ? null : "Paste the whole ping URL. It starts with https://."), },
  // SYS-platform-beta/console-on-phone (owner s410, s411 wording): the console's address, Cloudflare Access in front of it
  // (platform/accessJwt.ts). The team domain and the AUD tag are found by the card's Check (findAccessApp), read from the
  // sign-in redirect Cloudflare sends for that address, so the sysop never looks them up.
  { key: "ADMIN_CONSOLE_PHONE_HOST", file: "watchdog", group: "server", label: "Console Address", example: "console.mygame.com", apply: "console",
    normalize: phoneHostOf,
    check: (v) => (/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(v) ? null : "Type a domain, like console.mygame.com.") },
  { key: "ADMIN_CONSOLE_ACCESS_EMAILS", file: "watchdog", group: "server", label: "Allowed Emails", optional: true, example: "you@example.com, friend@example.com", hint: "Blank lets in whoever your Access policy allows.", apply: "console",
    check: (v) => (v.split(/[\s,]+/).filter(Boolean).every((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) ? null : "Type email addresses with a comma between them, like you@example.com, friend@example.com.") },
  { key: "ADMIN_CONSOLE_ACCESS_TEAM", file: "watchdog", group: "server", label: "Team Domain", found: true, apply: "console",
    hint: "Your Cloudflare sign-in address. The console uses it to check that a visitor signed in through Cloudflare.",
    check: (v) => (/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(v) ? null : "Press Check to find it.") },
  { key: "ADMIN_CONSOLE_ACCESS_AUD", file: "watchdog", group: "server", label: "Application Audience (AUD) Tag", found: true, apply: "console",
    hint: "The code Cloudflare puts on each sign-in, which shows the sign-in was made for this console and no other.",
    check: (v) => (/^[A-Za-z0-9]{16,128}$/.test(v) ? null : "Press Check to find it.") },
  // SYS-platform-beta/editor-remote-builders part 2b (ADR-0039 Amendment 2): the builders' door's address. Blank = the door
  // stays shut (the editor opens only on this computer and behind Remote access). The console reads it at start (console.ts
  // BUILDER_HOST), so Apply restarts the console. Save also refuses the console's address and the game domain (`crossProblem`).
  { key: "EDITOR_BUILDER_HOST", file: "watchdog", group: "builders", label: "Builders' Address", example: "build.mygame.com", apply: "console",
    hint: "Blank keeps the editor on this computer only, or behind Remote Access if you set that up.",
    normalize: phoneHostOf, check: (v) => builderHostRefusal(v, {}) },
  // SYS-platform-beta/editor-sandbox-play (§17.4 T6): how many sandboxes (Play This Draft) may run at once. The console reads it
  // at start (console.ts, content/sandboxHost.ts sandboxesMax), so Apply restarts the console. Blank = SANDBOX_MAX.
  { key: "EDITOR_SANDBOXES_MAX", file: "watchdog", group: "builders", label: "Draft Playtests at Once", optional: true, example: String(SANDBOX_MAX), apply: "console",
    hint: `Each one can use about 400 MB of memory. Blank allows ${SANDBOX_MAX}.`,
    check: (v) => (/^\d+$/.test(v) && +v >= 1 && +v <= SANDBOX_MAX_MOST ? null : `Type a number from 1 to ${SANDBOX_MAX_MOST}.`) },
];

/** "https://Console.MyGame.com/pair" (or "console.mygame.com") -> "console.mygame.com": the host name alone. */
export function phoneHostOf(v: string): string {
  return v.trim().replace(/^[a-z]+:\/\//i, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "").replace(/\.$/, "").toLowerCase();
}

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

/** What the page may see of a value. A secret shows only that it is set, and its last 4 characters when long enough. */
export interface SettingView {
  key: string;
  label: string;
  secret: boolean;
  /** The Apply that puts it in use, when one does. */
  apply?: ApplyTarget;
  example?: string;
  hint?: string;
  optional?: true;
  prefix?: string;
  /** Read-only on the page: the card's Check fills it in. */
  found?: true;
  /** Plain settings only. */
  value?: string;
  /** Secrets only. */
  set?: boolean;
  tail?: string;
}

/** A secret's shown ending: the last 4 characters of a value at least 12 long, else nothing. */
export function secretTail(v: string): string | undefined {
  return v.length >= 12 ? v.slice(-4) : undefined;
}

function readFile(file: string): Record<string, string> {
  try { return parseEnv(fs.readFileSync(file, "utf8")); } catch { return {}; }
}

/** Every setting's current value from the files (server side only: never send this to the browser). */
export function settingsValues(paths: SettingsPaths): Record<string, string> {
  const files: Record<SettingsFile, Record<string, string>> = { engine: readFile(paths.engine), watchdog: readFile(paths.watchdog), dotenv: readFile(paths.dotenv) };
  const out: Record<string, string> = {};
  for (const s of SETTINGS) {
    const legacy = (LEGACY_GITHUB as Record<string, { file: SettingsFile; key: string }[]>)[s.key] ?? [];
    const v = [{ file: s.file, key: s.key }, ...legacy].map((k) => files[k.file][k.key]).find((x) => x !== undefined && x !== "");
    if (v !== undefined) out[s.key] = v;
  }
  return out;
}

/** The page's view: groups in order, secrets masked. */
export function readSettings(paths: SettingsPaths): { groups: { id: SettingsGroupId; title: string; fields: SettingView[] }[] } {
  const values = settingsValues(paths);
  return {
    groups: SETTINGS_GROUPS.map((g) => ({
      id: g.id, title: g.title,
      fields: SETTINGS.filter((s) => s.group === g.id && !s.hidden).map((s): SettingView => {
        const v = values[s.key];
        const base = { key: s.key, label: s.label, ...(s.apply ? { apply: s.apply } : {}), ...(s.example ? { example: s.example } : {}),
          ...(s.hint ? { hint: s.hint } : {}), ...(s.optional ? { optional: true as const } : {}), ...(s.prefix ? { prefix: s.prefix } : {}), ...(s.found ? { found: true as const } : {}) };
        if (!s.secret) return { ...base, secret: false, value: v ?? "" };
        const tail = v === undefined ? undefined : secretTail(v);
        return { ...base, secret: true, set: v !== undefined, ...(tail ? { tail } : {}) };
      }),
    })),
  };
}

/**
 * Check a change set: { KEY: value } sets, { KEY: null } or "" removes. A secret's absent key means "unchanged" (the page
 * never has its value to send back). Returns the per-file writes and what needs Apply, or the first plain-words refusal.
 */
export function planSettingsChange(changes: Record<string, unknown>): { error: string } | { writes: Record<SettingsFile, Record<string, string | null>>; apply: ApplyTarget[] } {
  const writes: Record<SettingsFile, Record<string, string | null>> = { engine: {}, watchdog: {}, dotenv: {} };
  const apply = new Set<ApplyTarget>();
  for (const [key, raw] of Object.entries(changes)) {
    const def = BY_KEY.get(key);
    if (!def) return { error: `There is no setting called ${key}.` };
    if (raw !== null && typeof raw !== "string") return { error: `${def.label}: send text.` };
    let value = raw === null ? null : def.normalize ? def.normalize(raw) : raw.trim();
    if (value === "") value = null;
    if (value !== null) {
      const problem = envValueProblem(value) ?? def.check?.(value) ?? null;
      if (problem) return { error: `${def.label}: ${problem}` };
      if (def.key === "CLIENT_ORIGIN" || def.key === "MAIL_LINK_BASE") value = httpsOrigin(value)!;
    } else if (def.key === "CLIENT_ORIGIN") {
      return { error: "The game needs its web address; it can be changed but not removed." };
    }
    writes[def.file][key] = value;
    // The watchdog's public check follows the game's address (the installer's rule, install.mjs step 9).
    if (def.key === "CLIENT_ORIGIN") writes.watchdog.PUBLIC_HEALTH_URL = `${value}/healthz`;
    // The watchdog reads only its own file: it gets the same repository and token. The old split keys go (LEGACY_GITHUB).
    if (def.key === "GITHUB_REPO" || def.key === "GITHUB_TOKEN") {
      writes.watchdog[def.key] = value;
      for (const old of LEGACY_GITHUB[def.key]) writes[old.file][old.key] = null;
    }
    if (def.apply) apply.add(def.apply);
  }
  return { writes, apply: [...apply] };
}

/** The settings `crossProblem` compares: a change to any of them re-checks the builders' address against the others. */
const CROSS_KEYS = ["EDITOR_BUILDER_HOST", "ADMIN_CONSOLE_PHONE_HOST", "CLIENT_ORIGIN"];

/**
 * A refusal that needs two settings at once, or null: the builders' address must not be the console's address or the game
 * domain, nor a domain above either (editor-remote-builders T9; console.ts keeps the door shut on the same rule). Asked only
 * when the change touches one of the three, so an install saved before this rule can still save its other cards.
 */
export function crossProblem(values: Record<string, string>, changed: readonly string[]): string | null {
  const host = values.EDITOR_BUILDER_HOST;
  if (!host || !changed.some((k) => CROSS_KEYS.includes(k))) return null;
  const why = builderHostRefusal(host, { phoneHost: values.ADMIN_CONSOLE_PHONE_HOST, gameOrigin: values.CLIENT_ORIGIN });
  return why ? `${BY_KEY.get("EDITOR_BUILDER_HOST")!.label} (${host}): ${why}` : null;
}

/** The labels the Settings page shows for these keys (an unknown key stays as it is), for the Sysop actions list. */
export function settingLabels(keys: string[]): string[] {
  return keys.map((k) => BY_KEY.get(k)?.label ?? k);
}

/** Save a change set (all or nothing on a refusal). Returns what needs Apply. */
export function saveSettings(paths: SettingsPaths, changes: Record<string, unknown>): { error: string } | { saved: string[]; apply: ApplyTarget[] } {
  const merged = valuesWithChanges(paths, changes);
  if ("error" in merged) return merged;
  const plan = planSettingsChange(changes);
  if ("error" in plan) return plan;
  for (const file of ["engine", "watchdog", "dotenv"] as const) {
    if (Object.keys(plan.writes[file]).length) updateEnvFile(paths[file], plan.writes[file]);
  }
  return { saved: Object.keys(changes), apply: plan.apply };
}

/** The settings each Apply target starts with, from the files: the applier compares them with what is running. */
export function applyKeys(target: ApplyTarget): string[] {
  return SETTINGS.filter((s) => s.apply === target).map((s) => s.key);
}

/**
 * Whether a target needs Apply: a setting it starts with differs between the files and the running container's env
 * (`docker inspect` Config.Env). Read from the container itself, so it survives a console restart. `running` null = the
 * container is not there, so there is nothing to apply (its next start reads the files).
 */
export function applyPending(paths: SettingsPaths, target: ApplyTarget, running: Record<string, string> | null): boolean {
  return unusedKeys(paths, target, running).length > 0;
}

/**
 * The settings behind a lit Apply: saved, but not what the target is running with. SYS-platform-beta/settings-apply-shown-unsaved:
 * the page lights Apply only on the cards holding one, and names them, so an unexpected Apply says what differs.
 */
export function unusedKeys(paths: SettingsPaths, target: ApplyTarget, running: Record<string, string> | null): string[] {
  const files = settingsValues(paths);
  // No tunnel container yet (a fresh install): a saved token is pending, since Apply is what starts the tunnel. A stopped
  // engine is the Start button's job, not Apply's.
  if (!running) return target === "tunnel" ? applyKeys(target).filter((k) => (files[k] ?? "") !== "") : [];
  // A container started before console-github-one-repo runs with BUG_GITHUB_*, which it still reads (same value, nothing to apply).
  const runningValue = (k: string) => running[k] ?? (k in LEGACY_GITHUB ? running[`BUG_${k}`] : undefined) ?? "";
  return applyKeys(target).filter((k) => (files[k] ?? "") !== runningValue(k));
}

/** The saved values with an unsaved change set laid over them (for Test before Save), or a plain-words refusal. */
export function valuesWithChanges(paths: SettingsPaths, changes: Record<string, unknown>): { error: string } | { values: Record<string, string> } {
  const plan = planSettingsChange(changes);
  if ("error" in plan) return plan;
  const values = settingsValues(paths);
  for (const file of ["engine", "watchdog", "dotenv"] as const) {
    for (const [k, v] of Object.entries(plan.writes[file])) {
      if (!BY_KEY.has(k)) continue;
      if (v === null) delete values[k];
      else values[k] = v;
    }
  }
  const cross = crossProblem(values, Object.keys(changes));
  return cross ? { error: cross } : { values };
}

/** Text bound for the page with every secret value (saved or typed) cut out: a service may echo what it was sent. */
export function scrubSecrets(text: string, values: Record<string, string>): string {
  let out = text;
  for (const s of SETTINGS) {
    const v = values[s.key];
    if (s.secret && v && v.length >= 4) out = out.split(v).join("(hidden)");
  }
  return out;
}
