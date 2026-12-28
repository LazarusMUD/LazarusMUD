/**
 * SYS-platform-beta/turnstile-option: optional Cloudflare Turnstile on the sign-in screens. Host plumbing, not game content
 * (ADR-0021). The two keys come from the environment only (`TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET`): the secret is never
 * stored in the database, logged, sent to the client or shown in the console. Every token is verified by the server; the
 * widget in the browser alone proves nothing.
 *
 * Three levels, each including the one before: `signups` (create account, forgot password), `signin` (+ password sign-in,
 * recovery code), `every-visit` (+ a remembered device's `resume`).
 *
 * Outage rule (owner): closed for sign-ups, open otherwise. If Cloudflare cannot be reached, creating an account and
 * "forgot password" are refused; sign-in, recovery and resume go through (the caller logs and counts it).
 */

export type TurnstileWhen = "signups" | "signin" | "every-visit";
export type TurnstileAction = "create" | "forgot" | "login" | "recover" | "resume";

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_ON_KEY = "turnstile";
export const TURNSTILE_WHEN_KEY = "turnstileWhen";
export const TURNSTILE_FAILED_OPEN_KEY = "turnstileFailedOpen";
export const TURNSTILE_WHENS: readonly TurnstileWhen[] = ["signups", "signin", "every-visit"];
export const DEFAULT_TURNSTILE_WHEN: TurnstileWhen = "signups";
/** Cloudflare's tokens are at most 2048 characters. */
// cap: input Turnstile token length, Cloudflare max 2048
export const TURNSTILE_TOKEN_MAX = 2048;
// cap: engineering Turnstile verify timeout
export const TURNSTILE_TIMEOUT_MS = 5000;
/** A passed check covers that address's remembered-device resumes this long (every-visit level: once per page load, not per socket). */
// cap: abuse Turnstile pass lifetime
export const TURNSTILE_PASS_MS = 2 * 60 * 60 * 1000;

export const CHECK_NEEDED_TEXT = "Please complete the security check and try again.";
export const CHECK_UNAVAILABLE_TEXT = "The security check is unavailable right now; please try again shortly.";

/** The slice of `fetch` the check uses; tests inject a stub so nothing touches the network. */
export type TurnstileFetch = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface TurnstileConfig {
  siteKey: string;
  /** Never leaves this module's caller: not logged, not sent, not shown. */
  secret: string;
  fetch?: TurnstileFetch | null;
  timeoutMs?: number;
  /**
   * auth-review-uncovered (s467): the site's own hostname (from CLIENT_ORIGIN). A pass whose siteverify `hostname` differs was
   * solved on another site that shares the key, and counts as invalid (Cloudflare's server-side validation advice).
   */
  hostname?: string;
}

/** Cloudflare's published test secrets (always pass / always fail / already spent): their replies carry a stand-in hostname. */
const TEST_SECRET = /^[123]x0{31}AA$/;

/** The hostname of an origin like `https://mud.example.com`, or undefined. */
export function originHostname(origin: string | undefined): string | undefined {
  if (!origin) return undefined;
  try {
    return new URL(origin).hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

/** Both keys set (and not blank) = a config; otherwise null (the option cannot be switched on). */
export function turnstileFromEnv(env: NodeJS.ProcessEnv, fetch?: TurnstileFetch | null): TurnstileConfig | null {
  const siteKey = (env.TURNSTILE_SITE_KEY ?? "").trim();
  const secret = (env.TURNSTILE_SECRET ?? "").trim();
  if (!siteKey || !secret) return null;
  const hostname = originHostname(env.CLIENT_ORIGIN?.trim());
  return { siteKey, secret, fetch: fetch ?? null, ...(hostname ? { hostname } : {}) };
}

export function parseTurnstileWhen(raw: unknown): TurnstileWhen | null {
  return typeof raw === "string" && (TURNSTILE_WHENS as readonly string[]).includes(raw) ? (raw as TurnstileWhen) : null;
}

/** Does the chosen level ask for the check on this action? */
export function coveredBy(when: TurnstileWhen, action: TurnstileAction): boolean {
  if (action === "create" || action === "forgot") return true;
  if (action === "login" || action === "recover") return when === "signin" || when === "every-visit";
  return when === "every-visit";
}

/** Sign-in, recovery and resume stay open in an outage; sign-ups stay closed. */
export function failsOpen(action: TurnstileAction): boolean {
  return action === "login" || action === "recover" || action === "resume";
}

export type VerifyResult = "ok" | "invalid" | "unreachable" | "wrongHost";

/** Error codes that mean our side is wrong or Cloudflare is failing, not that the visitor failed the check. */
const OUR_SIDE = new Set(["internal-error", "missing-input-secret", "invalid-input-secret"]);

/** POST the token to siteverify. A thrown error, a timeout, a non-200 reply or a service-side error code is "unreachable". */
export async function verifyTurnstile(cfg: TurnstileConfig, token: string, ip?: string | null): Promise<VerifyResult> {
  if (!token || token.length > TURNSTILE_TOKEN_MAX) return "invalid";
  const doFetch = cfg.fetch ?? (globalThis.fetch as unknown as TurnstileFetch | undefined);
  if (!doFetch) return "unreachable";
  const body = new URLSearchParams({ secret: cfg.secret, response: token });
  if (ip && ip !== "unknown") body.set("remoteip", ip);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs ?? TURNSTILE_TIMEOUT_MS);
  try {
    const res = await doFetch(TURNSTILE_VERIFY_URL, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: body.toString(), signal: ctl.signal,
    });
    if (!res.ok) return "unreachable";
    const out = (await res.json()) as { success?: unknown; "error-codes"?: unknown; hostname?: unknown };
    if (out.success === true) {
      const want = cfg.hostname;
      if (want && typeof out.hostname === "string" && !TEST_SECRET.test(cfg.secret) && out.hostname.toLowerCase() !== want) return "wrongHost";
      return "ok";
    }
    const codes = Array.isArray(out["error-codes"]) ? (out["error-codes"] as unknown[]) : [];
    return codes.some((c) => typeof c === "string" && OUR_SIDE.has(c)) ? "unreachable" : "invalid";
  } catch {
    return "unreachable";
  } finally {
    clearTimeout(timer);
  }
}

export type TurnstileDecision = { ok: true; failedOpen?: true } | { ok: false; message: string; wrongHost?: true };

/** How long one server-side reachability probe answers for (s322 security review: no client-asserted fail-open). */
// cap: engineering Turnstile probe cache
export const TURNSTILE_PROBE_TTL_MS = 60_000;
const probes = new WeakMap<TurnstileConfig, { at: number; up: boolean }>();

/**
 * Is Cloudflare reachable from this server? A siteverify call with a dummy token: a "bad token" answer means it is up.
 * Cached per config for TURNSTILE_PROBE_TTL_MS, so a flood of "my widget didn't load" claims costs one call a minute.
 */
export async function cloudflareReachable(cfg: TurnstileConfig, now = Date.now()): Promise<boolean> {
  const hit = probes.get(cfg);
  if (hit && now - hit.at < TURNSTILE_PROBE_TTL_MS) return hit.up;
  const up = (await verifyTurnstile(cfg, "reachability-probe")) !== "unreachable";
  probes.set(cfg, { at: now, up });
  return up;
}

/**
 * The whole decision for one covered message. A missing token is a refusal. The one exception: the client says its widget
 * could not load (`unavailable`), the action fails open, AND this server cannot reach Cloudflare either: then it is an
 * outage. The client's word alone never skips the check (a bot could just claim it); a widget blocked on the player's side
 * while Cloudflare is up gets the plain security-check refusal.
 */
export async function checkTurnstile(
  cfg: TurnstileConfig, action: TurnstileAction, input: { token?: unknown; unavailable?: unknown; ip?: string | null; now?: number },
): Promise<TurnstileDecision> {
  const open = failsOpen(action);
  const down: TurnstileDecision = open ? { ok: true, failedOpen: true } : { ok: false, message: CHECK_UNAVAILABLE_TEXT };
  const token = typeof input.token === "string" ? input.token : "";
  if (!token) {
    if (input.unavailable !== true) return { ok: false, message: CHECK_NEEDED_TEXT };
    if (!open) return down;
    return (await cloudflareReachable(cfg, input.now)) ? { ok: false, message: CHECK_NEEDED_TEXT } : down;
  }
  const result = await verifyTurnstile(cfg, token, input.ip);
  if (result === "ok") return { ok: true };
  if (result === "wrongHost") return { ok: false, message: CHECK_NEEDED_TEXT, wrongHost: true };
  return result === "invalid" ? { ok: false, message: CHECK_NEEDED_TEXT } : down;
}

export interface TurnstileStatus {
  /** Both env keys are set (yes/no only: neither key is ever shown). */
  keysSet: boolean;
  /** The console switch, whether or not the keys are set. */
  setting: boolean;
  /** Switch on and keys set: players are being checked. */
  on: boolean;
  when: TurnstileWhen;
  /** Checks let through because Cloudflare could not be reached, since the game server started. */
  failedOpen: number;
}

export function turnstileStatus(settings: Record<string, string | undefined>, cfg: TurnstileConfig | null): TurnstileStatus {
  const setting = settings[TURNSTILE_ON_KEY] === "on";
  return {
    keysSet: !!cfg, setting, on: setting && !!cfg, when: parseTurnstileWhen(settings[TURNSTILE_WHEN_KEY]) ?? DEFAULT_TURNSTILE_WHEN,
    failedOpen: Number(settings[TURNSTILE_FAILED_OPEN_KEY]) || 0,
  };
}

export const TURNSTILE_KEYS_MISSING_TEXT =
  "The security check keys are not set. Fill in the Security Check card in the console under Server › Settings › Security Check, and restart. Then switch this on.";
