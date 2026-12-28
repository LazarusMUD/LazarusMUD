/**
 * SYS-platform-beta/console-settings step 5: the Test buttons on Server › Settings. Each one tries a group's outside service
 * with the values the sysop is looking at (saved, with any unsaved change over them) and answers in plain words. A
 * message never carries a value: `adminConsole.ts` also cuts every secret out of it before the page sees it.
 *
 * Key decisions: `mmud/docs/ideas/platform-audit.md` "Console owns every sysop setting" → "Build status" step 5.
 */
import { mailerFromEnv, type Mailer } from "./mailer.js";
import { TURNSTILE_VERIFY_URL } from "./turnstile.js";
import { PWA_PUBLIC, readAccessRedirect } from "./accessJwt.js";
import { NOT_FINE_GRAINED, SETTINGS, type SettingsGroupId } from "./consoleSettings.js";

export type TestFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: "manual" }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text?(): Promise<string>; headers?: { get(name: string): string | null } }>;

export interface SettingsTestDeps {
  fetch?: TestFetch;
  /** The mailer for a set of values (tests inject a fake). */
  mailer?: (values: Record<string, string>) => Mailer;
  /** The tunnel container: running, and whether its log shows a registered connection. */
  tunnel?: () => Promise<{ running: boolean; registered: boolean }>;
  timeoutMs?: number;
  /** Mac and Windows hosts: the console's link to the `doors` container for that door (doorsClient.ts DoorState), or
   *  "unavailable" (this install has none). Undefined: Linux, or the door is not in use yet. */
  doors?: (door: "console" | "builders") => "connecting" | "connected" | "down" | "refused" | "unavailable" | undefined;
  /** The builders' door as this console runs it (editor-remote-builders part 2b): the address it started with ("" = shut),
   *  and the mounts of the add-ons with their own sign-in that it opens. */
  door?: () => { running: string; mounts: string[] };
}

/** `save`: values the test found and the console stores (the phone card's Cloudflare team domain and AUD tag). */
export interface TestResult { ok: boolean; message: string; save?: Record<string, string> }

const label = (key: string) => SETTINGS.find((s) => s.key === key)?.label ?? key;
const missing = (values: Record<string, string>, keys: string[]) => keys.filter((k) => !values[k]).map(label);
const needs = (what: string, keys: string[]): TestResult => ({ ok: false, message: `${what} is not set up yet. Fill in: ${keys.join(", ")}.` });

async function timed<T>(ms: number, f: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await f(ctl.signal); } finally { clearTimeout(timer); }
}

/** One GitHub repository check: the token can see the repository and it takes issues. */
async function githubRepo(doFetch: TestFetch, ms: number, what: string, repo: string, token: string): Promise<TestResult> {
  let res: Awaited<ReturnType<TestFetch>>;
  try {
    res = await timed(ms, (signal) => doFetch(`https://api.github.com/repos/${repo}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "lazarusmud-console" }, signal,
    }));
  } catch {
    return { ok: false, message: `${what}: GitHub did not answer. Check that this computer has internet.` };
  }
  if (res.status === 401) return { ok: false, message: `${what}: GitHub refused the token. It is wrong or has run out. Create a new one and replace it here.` };
  if (res.status === 403) return { ok: false, message: `${what}: GitHub refused the token for this repository. Give the token access to it.` };
  if (res.status === 404) return { ok: false, message: `${what}: GitHub cannot find ${repo}. Check the name, and that the token has access to it.` };
  if (!res.ok) return { ok: false, message: `${what}: GitHub answered with an error (HTTP ${res.status}). Try again later.` };
  const body = (await res.json().catch(() => ({}))) as { has_issues?: unknown; private?: unknown };
  if (body.has_issues === false) return { ok: false, message: `${what}: ${repo} has Issues turned off. Turn them on in the repository's settings.` };
  // SYS-platform-beta/bug-report-repo-must-be-private (review): a report holds the player's name and recent typed lines.
  if (body.private !== true) return { ok: false, message: publicRepoMessage(what, repo) };
  const access = await issuesAccess(doFetch, ms, what, repo, token);
  return access.ok ? (await githubScope(doFetch, ms, what, repo, token, body.private === true)) ?? access : access;
}

/** The refusal for a public bug-report repository (the console's Test and the forwarder say the same). */
export const publicRepoMessage = (what: string, repo: string): string =>
  `${what}: ${repo} is public. Bug reports hold players' names and what they typed, so they only go to a private repository. Make it private in its settings, or pick a private one.`;

/**
 * SYS-platform-beta/github-token-scope (audit s503): the token must reach this one repository's issues and nothing more.
 * Two read-only asks. On a private repository, its files: a token without Contents is refused (on a public one anybody may
 * read them, so nothing is learned). Then the repositories the token can list: any other one means the token was made for
 * more than this repository. A public one doesn't count: GitHub lists the owner's to every fine-grained token, however narrow
 * (owner 2026-12-23: a correct token failed over two of them). An error on either ask proves nothing, so it passes (the issue checks already passed).
 * Returns the refusal, or null.
 */
async function githubScope(doFetch: TestFetch, ms: number, what: string, repo: string, token: string, isPrivate: boolean): Promise<TestResult | null> {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "lazarusmud-console" };
  const remake = "Create a new fine-grained token with Repository access: Only select repositories, this one, and only Issues: Read and write. Then replace it here.";
  try {
    if (isPrivate) {
      const c = await timed(ms, (signal) => doFetch(`https://api.github.com/repos/${repo}/contents/`, { headers, signal }));
      if (c.ok) return { ok: false, message: `${what}: the token can read the files in ${repo}, not just its issues. ${remake}` };
    }
    const r = await timed(ms, (signal) => doFetch("https://api.github.com/user/repos?per_page=100", { headers, signal }));
    if (!r.ok) return null;
    const list = (await r.json().catch(() => [])) as { full_name?: unknown; private?: unknown }[];
    const others = Array.isArray(list) ? list.filter((x) => typeof x?.full_name === "string" && x.private !== false && x.full_name.toLowerCase() !== repo.toLowerCase()) : [];
    if (others.length) return { ok: false, message: `${what}: the token also reaches other repositories (${others.length >= 100 ? "100 or more" : others.length}). ${remake}` };
  } catch {
    return null;
  }
  return null;
}

/**
 * SYS-platform-beta/console-github-one-repo (owner s416: Test checks Issues read and write). Read: list one issue. Write,
 * without changing anything: ask GitHub to make a label with no name. A token that may write issues gets past the
 * permission check and is refused for the missing name (422); one that may not is refused first (403).
 */
async function issuesAccess(doFetch: TestFetch, ms: number, what: string, repo: string, token: string): Promise<TestResult> {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "lazarusmud-console" };
  const readOnly = `${what}: the token can see ${repo} but cannot read its issues. Give it Issues: Read and write.`;
  const noWrite = `${what}: the token can read the issues of ${repo} but cannot write them. Give it Issues: Read and write.`;
  try {
    const r = await timed(ms, (signal) => doFetch(`https://api.github.com/repos/${repo}/issues?per_page=1`, { headers, signal }));
    if (r.status === 403 || r.status === 404) return { ok: false, message: readOnly };
    if (!r.ok) return { ok: false, message: `${what}: GitHub answered with an error (HTTP ${r.status}). Try again later.` };
    const w = await timed(ms, (signal) => doFetch(`https://api.github.com/repos/${repo}/labels`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}", signal }));
    if (w.status === 403 || w.status === 404) return { ok: false, message: noWrite };
    if (w.status !== 422 && !w.ok) return { ok: false, message: `${what}: GitHub answered with an error (HTTP ${w.status}). Try again later.` };
  } catch {
    return { ok: false, message: `${what}: GitHub did not answer. Check that this computer has internet.` };
  }
  return { ok: true, message: `${what}: the token can read and write the issues of ${repo}.` };
}

/**
 * SYS-platform-beta/guide-always-https: a public https address should send plain http:// on to https://. Cloudflare does
 * that once Always Use HTTPS is on. Returns the problem in plain words, or null (redirected, refused, or not checkable).
 */
async function plainHttp(doFetch: TestFetch, ms: number, origin: string): Promise<string | null> {
  const u = new URL(origin);
  if (u.protocol !== "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1") return null;
  try {
    const r = await timed(ms, (signal) => doFetch(`http://${u.host}/healthz`, { signal, redirect: "manual" }));
    if (r.status >= 300 && r.status < 400 && /^https:/i.test(r.headers?.get("location") ?? "")) return null;
    if (!r.ok) return null;
  } catch {
    return null; // plain http does not answer at all: nothing to send on
  }
  return `Plain http://${u.host} works too, without encryption. In Cloudflare, turn on Always Use HTTPS (SSL/TLS, then Edge Certificates).`;
}

/**
 * SYS-platform-beta/console-tunnel-socket-docker-desktop: on a Mac or Windows computer the tunnel reaches this console
 * through the doors container. Null when that link works or there is none; else the one thing to do.
 */
export function doorsProblem(state: ReturnType<NonNullable<SettingsTestDeps["doors"]>>): TestResult | null {
  const installer = "Run the installer again: it keeps your settings.";
  switch (state) {
    case undefined: case "connected": return null;
    case "connecting": return { ok: false, message: "This console is still connecting to its doors container. Press Check again in a few seconds." };
    case "unavailable": return { ok: false, message: `This install has no doors container, the part that connects Cloudflare to this console. ${installer}` };
    case "refused": return { ok: false, message: `The doors container is running, but this console could not connect to it. Their shared secret does not match, or another program uses port 3411. ${installer}` };
    case "down": return { ok: false, message: `The doors container is not running. It connects Cloudflare to this console and starts with the tunnel. Check that Docker is running and that the tunnel token is saved on Domain & Tunnel. If both are fine, another program may be using port 3411: close it, then run the installer again. It keeps your settings.` };
  }
}

/**
 * SYS-platform-beta/console-on-phone (owner s411): the phone card's Check. Visits the phone address the way a phone would,
 * reads the team domain and AUD tag from Cloudflare Access's sign-in redirect (`readAccessRedirect`), and checks the team
 * hands out its signing keys. Each refusal names the one thing to do next and the guide step that does it.
 */
async function phoneRoute(doFetch: TestFetch, ms: number, values: Record<string, string>, doors: TestResult | null): Promise<TestResult> {
  const host = values.ADMIN_CONSOLE_PHONE_HOST;
  if (!host) return { ok: false, message: "Type the console address first, like console.mygame.com. Then press Check." };
  if (doors) return doors;
  const steps = "the remote access steps in the sysop guide";
  let r: Awaited<ReturnType<TestFetch>>;
  try {
    r = await timed(ms, (signal) => doFetch(`https://${host}/`, { signal, redirect: "manual" }));
  } catch {
    return { ok: false, message: `https://${host} does not answer. In Cloudflare, open the tunnel's Routes tab and add a Published application for ${host}, with the Service URL unix:/run/lazarusmud-console/console.sock (step 2 of ${steps}). A new route can take a minute to work, so press Check again after that.` };
  }
  const found = readAccessRedirect(host, r.status, r.headers?.get("location"));
  if (!found) {
    return { ok: false, message: `https://${host} answers, but Cloudflare Access does not ask for a sign-in there. In Cloudflare, add an Access application for ${host} (step 1 of ${steps}).` };
  }
  try {
    const certs = await timed(ms, (signal) => doFetch(`https://${found.team}/cdn-cgi/access/certs`, { signal }));
    const body = (await certs.json().catch(() => ({}))) as { keys?: unknown };
    if (!certs.ok || !Array.isArray(body.keys) || !body.keys.length) throw new Error("no keys");
  } catch {
    return { ok: false, message: `Cloudflare Access guards https://${host}, but ${found.team} did not hand out its sign-in keys. Check that this computer has internet, and press Check again.` };
  }
  const save = { ADMIN_CONSOLE_ACCESS_TEAM: found.team, ADMIN_CONSOLE_ACCESS_AUD: found.aud };
  const what = `Cloudflare Access guards https://${host} (team ${found.team}). Saved what the console needs from Cloudflare.`;
  // owner s411: the Home Screen icon loads without the sign-in, so its folder needs an Access Bypass (PWA_PUBLIC).
  let iconBlocked = false;
  try {
    const icon = await timed(ms, (signal) => doFetch(`https://${host}${PWA_PUBLIC}apple-touch-icon.png`, { signal, redirect: "manual" }));
    iconBlocked = readAccessRedirect(host, icon.status, icon.headers?.get("location")) !== null;
  } catch { /* no answer: the route check above already passed, so say nothing */ }
  if (iconBlocked) {
    return { ok: false, save, message: `${what} One step is left: the phone's Home Screen icon cannot load, because Cloudflare asks for a sign-in there too. In Cloudflare, add the second Access application for the pwa folder, with a Bypass policy (step 1 of ${steps}).` };
  }
  return { ok: true, save, message: what };
}

/** Where the tunnel reaches the builders' door: the socket's folder as compose.yaml mounts it into the tunnel container. */
export const BUILDERS_SERVICE_URL = "unix:/run/lazarusmud-console/builders.sock";

/** Any Cloudflare Access sign-in redirect (team domain or this host's own /cdn-cgi/access/), whatever its tag. */
function accessInFront(status: number, location: string | null | undefined): boolean {
  if (status < 300 || status > 399 || !location) return false;
  try {
    const u = new URL(location, "https://relative.invalid");
    return /\.cloudflareaccess\.com$/i.test(u.hostname) || u.pathname.startsWith("/cdn-cgi/access/");
  } catch {
    return false;
  }
}

/**
 * SYS-platform-beta/editor-remote-builders part 2b: the Remote builders card's Check. Opens the editor at the builders'
 * address the way a builder's browser would, and says the one thing to do next. The door's own answers carry the console's
 * CSP (`frame-ancestors 'none'`, threat T4), which is how a reply from this console's door is told from Cloudflare's.
 */
async function buildersRoute(doFetch: TestFetch, ms: number, values: Record<string, string>, door: { running: string; mounts: string[] } | undefined, doors: TestResult | null): Promise<TestResult> {
  const host = values.EDITOR_BUILDER_HOST;
  if (!host) return { ok: false, message: "Type the builders' address first, like build.mygame.com. Then press Check." };
  const steps = "the Remote Builders steps in the sysop guide";
  const unixType = `If Cloudflare asks for a type instead, pick UNIX and type ${BUILDERS_SERVICE_URL.slice("unix:".length)}.`;
  const mount = door?.mounts[0];
  if (!mount) {
    return { ok: false, message: "The Content editor is off, so builders would have nothing to open. Turn it on at Server › Add-ons, then restart this console (step 1 of the Remote Builders steps in the sysop guide)." };
  }
  if (doors) return doors;
  const notInUse = (door?.running ?? "") !== host;
  const restart = "Press Save, then Restart console, and press Check again.";
  const url = `https://${host}${mount}/`;
  let r: Awaited<ReturnType<TestFetch>>;
  try {
    r = await timed(ms, (signal) => doFetch(url, { signal, redirect: "manual" }));
  } catch {
    return { ok: false, message: `https://${host} does not answer. In Cloudflare, open the tunnel's Routes tab and add a Published application for ${host}, with the Service URL ${BUILDERS_SERVICE_URL} (step 2 of ${steps}). ${unixType}` };
  }
  if (accessInFront(r.status, r.headers?.get("location"))) {
    return { ok: false, message: `Cloudflare Access asks for a sign-in at https://${host}. Builders cannot pass it: they sign in to the editor itself. In Cloudflare, delete the Access application for ${host}, or take ${host} out of it (step 3 of ${steps}).` };
  }
  const fromDoor = /frame-ancestors 'none'/.test(r.headers?.get("content-security-policy") ?? "");
  if (!fromDoor || r.status === 421) {
    if (notInUse) return { ok: false, message: `This console is not using ${host} yet. ${restart}` };
    return { ok: false, message: `https://${host} answers (HTTP ${r.status}), but not from this console. In Cloudflare, check that the route for ${host} has the Service URL ${BUILDERS_SERVICE_URL} (step 2 of ${steps}).` };
  }
  if (r.status === 404) {
    return { ok: false, message: `https://${host} reaches this console, but the Content editor is not answering. Turn it on at Server › Add-ons, then restart this console.` };
  }
  if (r.status >= 500) return { ok: false, message: `The editor answered with an error (HTTP ${r.status}). Read the logs on Server › Activity & logs, then press Check again.` };
  return { ok: true, message: `Builders can open the editor at ${url}. Invite links in the editor's emails use this address.` };
}

/** Run one group's Test with these values. `to`: the address Email's test goes to. */
export async function runSettingsTest(group: SettingsGroupId, values: Record<string, string>, to: string | undefined, deps: SettingsTestDeps = {}): Promise<TestResult> {
  const doFetch = deps.fetch ?? (globalThis.fetch as unknown as TestFetch);
  const ms = deps.timeoutMs ?? 15_000;
  switch (group) {
    case "address": {
      const lines: string[] = [];
      let ok = true;
      if (values.TUNNEL_TOKEN && deps.tunnel) {
        const t = await deps.tunnel();
        if (!t.running) { ok = false; lines.push("The tunnel is not running. Press the restart button on the restart bar at the bottom of the page to start it."); }
        else if (!t.registered) { ok = false; lines.push("The tunnel is running but has not reached Cloudflare. Check the token."); }
        else lines.push("The tunnel is connected to Cloudflare.");
      } else if (!values.TUNNEL_TOKEN) lines.push("No tunnel token is set.");
      const origin = values.CLIENT_ORIGIN;
      if (!origin) return { ok: false, message: [...lines, "The game domain is not set."].join(" ") };
      try {
        const r = await timed(ms, (signal) => doFetch(`${origin}/healthz`, { signal }));
        if (r.ok) {
          lines.push(`The game answers at ${origin}.`);
          const plain = await plainHttp(doFetch, ms, origin);
          if (plain) { ok = false; lines.push(plain); }
        } else { ok = false; lines.push(`${origin} answered with an error (HTTP ${r.status}). The game may be stopped.`); }
      } catch (err) {
        ok = false;
        const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
        if (code === "ENOTFOUND" && values.TUNNEL_TOKEN) {
          lines.push(`${new URL(origin).host} does not lead anywhere yet. In Cloudflare, open the tunnel's Routes tab and add a`
            + " Published application for this address, with the Service URL http://proxy:80.");
        } else lines.push(`The game does not answer at ${origin}. Check the game domain, the tunnel, and the domain in Cloudflare.`);
      }
      return { ok, message: lines.join(" ") };
    }
    case "email": {
      const lack = missing(values, ["SMTP_HOST", "MAIL_FROM"]);
      if (lack.length) return needs("Mail Server", lack);
      if (!to) return { ok: false, message: "Type the address to send the test mail to." };
      const mailer = (deps.mailer ?? ((v) => mailerFromEnv(v)))(values);
      try {
        await timed(ms * 4, () => mailer.send({ to, subject: "Test mail from your game's console", text: "This is a test from the console. Email works." }));
        return { ok: true, message: `A test mail went to ${to}. Check that inbox, and its spam folder.` };
      } catch (err) {
        return { ok: false, message: `The test mail was not sent. The error: ${String(err instanceof Error ? err.message : err).slice(0, 300)}` };
      }
    }
    case "spam": {
      const lack = missing(values, ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET"]);
      if (lack.length) return needs("Security Check", lack);
      // A made-up response: Cloudflare checks the secret first, so "bad response" means the secret is fine.
      let codes: string[];
      try {
        const r = await timed(ms, (signal) => doFetch(TURNSTILE_VERIFY_URL, {
          method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ secret: values.TURNSTILE_SECRET, response: "console-settings-test" }).toString(), signal,
        }));
        if (!r.ok) return { ok: false, message: `Cloudflare answered with an error (HTTP ${r.status}). Try again later.` };
        const out = (await r.json()) as { "error-codes"?: unknown };
        codes = Array.isArray(out["error-codes"]) ? out["error-codes"].filter((c): c is string => typeof c === "string") : [];
      } catch {
        return { ok: false, message: "Cloudflare did not answer. Check that this computer has internet." };
      }
      if (codes.includes("invalid-input-secret") || codes.includes("missing-input-secret")) {
        return { ok: false, message: "Cloudflare does not know this secret key. Copy it again from the Turnstile page." };
      }
      return { ok: true, message: "The secret key works. Once the security check is on, a player who opens the sign-up page sees the check, which uses the site key." };
    }
    case "github": {
      const lack = missing(values, ["GITHUB_REPO", "GITHUB_TOKEN"]);
      if (lack.length) return needs("GitHub", lack);
      if (!values.GITHUB_TOKEN.startsWith("github_pat_")) return { ok: false, message: `GitHub: ${NOT_FINE_GRAINED}` };
      return githubRepo(doFetch, ms, "GitHub", values.GITHUB_REPO, values.GITHUB_TOKEN);
    }
    case "alerts": {
      if (!values.HEALTHCHECK_PING_URL) return { ok: false, message: "Nothing is set on this card yet." };
      try {
        const r = await timed(ms, (signal) => doFetch(values.HEALTHCHECK_PING_URL, { signal }));
        return r.ok ? { ok: true, message: "The ping URL works." } : { ok: false, message: `The ping URL answered with an error (HTTP ${r.status}). Copy it again from healthchecks.io.` };
      } catch {
        return { ok: false, message: "The ping URL did not answer. Check the URL, and that this computer has internet." };
      }
    }
    case "server":
      return phoneRoute(doFetch, ms, values, doorsProblem(deps.doors?.("console")));
    case "builders":
      return buildersRoute(doFetch, ms, values, deps.door?.(), doorsProblem(deps.doors?.("builders")));
  }
}
