/**
 * SYS-platform-beta/turnstile-option: the optional Cloudflare Turnstile check. The script is loaded only when the server's
 * `signupInfo` says the option is on, so a server without it contacts no third party. The server verifies every token itself.
 */

export type TurnstileWhen = "signups" | "signin" | "every-visit";
export type TurnstileAction = "create" | "forgot" | "login" | "recover" | "resume";

export interface TurnstileInfo {
  siteKey: string;
  when: TurnstileWhen;
}

/** A token from the widget, or the note that the widget could not load (the server decides what that means per action). */
export type TurnstileResult = { token: string } | { unavailable: true };

/** Mirror of the server's `coveredBy` (engine platform/turnstile.ts). */
export function turnstileCovers(when: TurnstileWhen, action: TurnstileAction): boolean {
  if (action === "create" || action === "forgot") return true;
  if (action === "login" || action === "recover") return when === "signin" || when === "every-visit";
  return when === "every-visit";
}

/** Sign-in, recover and resume carry on without a token when the widget cannot load; sign-up and forgot do not. */
export function turnstileFailsOpen(action: TurnstileAction): boolean {
  return action === "login" || action === "recover" || action === "resume";
}

/** The fields a covered message carries. */
export function turnstileFields(r: TurnstileResult | null | undefined): { turnstileToken?: string; turnstileUnavailable?: true } {
  if (!r) return {};
  return "token" in r ? { turnstileToken: r.token } : { turnstileUnavailable: true };
}

export function parseTurnstileInfo(raw: unknown): TurnstileInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const { siteKey, when } = raw as { siteKey?: unknown; when?: unknown };
  if (typeof siteKey !== "string" || !siteKey) return null;
  if (when !== "signups" && when !== "signin" && when !== "every-visit") return null;
  return { siteKey, when };
}

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
// cap: engineering script load timeout
const LOAD_TIMEOUT_MS = 10_000;
let scriptLoad: Promise<boolean> | null = null;

/** Loads Cloudflare's script once. Resolves false if it cannot load (blocked, offline, slow); a later call tries again. */
export function loadTurnstileScript(): Promise<boolean> {
  if (window.turnstile) return Promise.resolve(true);
  if (scriptLoad) return scriptLoad;
  scriptLoad = new Promise<boolean>((resolve) => {
    const tag = document.createElement("script");
    tag.src = TURNSTILE_SCRIPT;
    tag.async = true;
    const done = (ok: boolean) => {
      clearTimeout(timer);
      if (!ok) {
        tag.remove();
        scriptLoad = null;
      }
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), LOAD_TIMEOUT_MS);
    tag.onload = () => done(!!window.turnstile);
    tag.onerror = () => done(false);
    document.head.appendChild(tag);
  });
  return scriptLoad;
}

export interface WidgetHandle {
  reset(): void;
  remove(): void;
}

/** Renders the widget into `el` (theme follows the page). `onResult(null)` = the token expired or was reset. */
export function renderTurnstile(el: HTMLElement, siteKey: string, onResult: (r: TurnstileResult | null) => void): WidgetHandle | null {
  const api = window.turnstile;
  if (!api) return null;
  let id: string;
  try {
    id = api.render(el, {
      sitekey: siteKey,
      theme: "auto",
      callback: (token: string) => onResult({ token }),
      "expired-callback": () => onResult(null),
      "timeout-callback": () => onResult(null),
      "error-callback": () => onResult({ unavailable: true }),
    });
  } catch {
    return null;
  }
  return { reset: () => { try { api.reset(id); } catch { /* gone */ } }, remove: () => { try { api.remove(id); } catch { /* gone */ } } };
}

// ---- what the server said about it, and the remembered-device (resume) path ------------------------------------------

const INFO_KEY = "turnstileInfo";
let visitPassed = false;
let taken = false;
/** When the resume check's token came back (ms): Turnstile tokens last 300 s, so an old one is never handed out again. */
let checkedAt = 0;
let resumeCheck: Promise<{ turnstileToken?: string; turnstileUnavailable?: true }> | null = null;

/**
 * The sign-in screen learned the server's level from `signupInfo`: keep it for this tab, so a reload that resumes from the
 * stored token knows whether to run the check without asking the server again (no extra socket on that path).
 */
export function rememberTurnstileInfo(info: TurnstileInfo | null): void {
  try {
    if (info) sessionStorage.setItem(INFO_KEY, JSON.stringify(info));
    else sessionStorage.removeItem(INFO_KEY);
  } catch { /* storage blocked: the check is simply not run on a resume */ }
}

function rememberedInfo(): TurnstileInfo | null {
  try {
    const raw = sessionStorage.getItem(INFO_KEY);
    return raw ? parseTurnstileInfo(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** This page load has been through the check (a sign-in with a token): later resumes need none. */
export function markVisitChecked(): void {
  visitPassed = true;
}

/** Test hook. */
export function resetTurnstileState(): void {
  visitPassed = false;
  taken = false;
  checkedAt = 0;
  resumeCheck = null;
  scriptLoad = null;
}

/** The "Running the Security check…" interstitial: the widget in a small dialog (managed mode is usually invisible). */
/**
 * SYS-platform-beta/reconnect-spinner-stuck-safari (s556): the longest a resume waits on the every-visit check. A callback that
 * never comes stalled every resume and Reconnect with no socket; past this the resume goes without a token, as it does when
 * the widget cannot load (`turnstileFailsOpen`). Long enough for a person to answer an interactive check.
 */
// cap: owner s556 reconnect-spinner-stuck-safari
export const INTERSTITIAL_TIMEOUT_MS = 60_000;

function interstitialCheck(siteKey: string): Promise<TurnstileResult> {
  return new Promise<TurnstileResult>((resolve) => {
    const box = document.createElement("div");
    box.className = "turnstile-interstitial";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", "Security check");
    const text = document.createElement("p");
    text.textContent = "Running the Security check…";
    const slot = document.createElement("div");
    box.append(text, slot);
    document.body.appendChild(box);
    let handle: WidgetHandle | null = null;
    let done = false;
    const timer = setTimeout(() => finish({ unavailable: true }), INTERSTITIAL_TIMEOUT_MS);
    const finish = (r: TurnstileResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      handle?.remove();
      box.remove();
      resolve(r);
    };
    void loadTurnstileScript().then((ok) => {
      if (done) return;
      if (!ok) return finish({ unavailable: true });
      handle = renderTurnstile(slot, siteKey, (r) => { if (r) finish(r); });
      if (!handle) finish({ unavailable: true });
    });
  });
}

/**
 * The fields to add to a `resume`. Only the `every-visit` level asks for a check on a remembered device, once per page load
 * (the server remembers a passed check for the address for a while, so reconnects and the picker's resumes need none).
 */
export function turnstileForResume(): Promise<{ turnstileToken?: string; turnstileUnavailable?: true }> {
  if (visitPassed && (!resumeCheck || taken)) return Promise.resolve({});
  if (!resumeCheck) {
    resumeCheck = Promise.resolve(rememberedInfo())
      .then(async (info) => {
        if (!info || info.when !== "every-visit") return {};
        const r = await interstitialCheck(info.siteKey);
        return turnstileFields(r);
      })
      .catch(() => ({}))
      .then((fields) => {
        visitPassed = true;
        checkedAt = Date.now();
        return fields;
      });
  }
  const mine = resumeCheck;
  // Only the first caller carries the token (it is single use); the rest go without it.
  return mine.then((fields) => (taken ? {} : ((taken = true), fields)));
}

/** A token was taken but never sent (`SYS-platform-beta/turnstile-resume-token-hold`): the next resume carries it instead. */
export function returnResumeToken(now = Date.now()): void {
  if (resumeCheck && taken && now - checkedAt < TOKEN_REUSE_MS) taken = false;
}
// cap: external Turnstile token validity is 300 s (Cloudflare docs)
const TOKEN_REUSE_MS = 240_000;
