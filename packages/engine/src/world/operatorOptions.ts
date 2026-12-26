import type { Currency } from "../types/world.js";

/**
 * SYS-platform-beta/test-rate-multipliers: operator knobs for a test server (ADR-0014, DIVERGENCE.md D-010). Vanilla has no
 * such setting (the sysop `configure` command's option list; world/serverSettings.ts), so
 * every knob is a deliberate divergence whose default is vanilla. The harness builds its world with the defaults and never
 * reads the environment, so an oracle diff can't drift (operatorOptions.test.ts pins it).
 */
export interface OperatorOptions {
  /** Scales every kill award (before `_DISTRIBUTE_EXPERIENCE`'s split) and a positive quest `addexp`. */
  expMultiplier: number;
  /** Scales the coins a dying monster drops (each tier, at `_CHECK_KILL_MONSTER`, after the spawn roll). */
  cashMultiplier: number;
  /**
   * SYS-platform-beta/everyday-rates (ADR-0014 §7): the everyday item-drop (D-036), spawn (D-037) and regen (D-038) rates, in
   * (0, MAX_EVERYDAY_RATE]. The live hooks read them times the running events' boosts (world/liveEvents.ts `everydayRate`).
   */
  dropMultiplier: number;
  spawnMultiplier: number;
  regenMultiplier: number;
  /**
   * SYS-platform-beta/event-banner-label: the top bar's banner text (e.g. "Double EXP weekend"), the changed rates follow it in
   * brackets; "" = no banner (SYS-platform-beta/rates-line: the sign-in line shows the rates either way). Client-side only.
   */
  bannerLabel: string;
  /** SYS-platform-beta/server-notice-banner: a standing notice (a beta warning), shown beside any event and never with rates; "" = none. */
  notice: string;
}

export const VANILLA_OPERATOR_OPTIONS: Readonly<OperatorOptions> = Object.freeze({
  expMultiplier: 1,
  cashMultiplier: 1,
  dropMultiplier: 1,
  spawnMultiplier: 1,
  regenMultiplier: 1,
  bannerLabel: "",
  notice: "",
});

/** The two free texts the `rates` verb sets beside the rates; both are cleaned by `cleanBannerLabel`. */
export const TEXT_KEYS = ["bannerLabel", "notice"] as const;
export type TextKey = (typeof TEXT_KEYS)[number];

/** The banner label's longest text; control characters are dropped and blanks collapse. */
export const MAX_BANNER_LABEL = 60;

/** A clean banner label: no control characters, single blanks, trimmed; null when longer than MAX_BANNER_LABEL. */
export function cleanBannerLabel(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > MAX_BANNER_LABEL ? null : t;
}

/** A multiplier must be finite and in (0, 1000]; 0 would switch the award off, which nobody asked for. */
export const MAX_MULTIPLIER = 1000;

/**
 * SYS-platform-beta/everyday-rates: the drop, spawn and regen rates' top (ADR-0014 §7, owner Q2a): past 10 the bars already sit
 * at 100% and the waits at 1 minute. The same cap holds for the rate times a running event's boost (liveEvents.ts MAX_BOOST).
 */
export const MAX_EVERYDAY_RATE = 10;

/** The three everyday rates that share the event boosts' hooks (D-036..D-038). */
export const EVERYDAY_RATE_KEYS = ["dropMultiplier", "spawnMultiplier", "regenMultiplier"] as const;
export type EverydayRateKey = (typeof EVERYDAY_RATE_KEYS)[number];

/** The rates the `rates` admin verb may change while the server runs (SYS-platform-beta/live-knobs, everyday-rates). */
export const RATE_KEYS = ["expMultiplier", "cashMultiplier", ...EVERYDAY_RATE_KEYS] as const;
export type RateKey = (typeof RATE_KEYS)[number];

/** Finite, above 0, at most MAX_MULTIPLIER. */
export function validMultiplier(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n <= MAX_MULTIPLIER;
}

/** A rate key's top: MAX_MULTIPLIER for exp and coins, MAX_EVERYDAY_RATE for drops, spawns and regen. */
export function rateMax(key: RateKey): number {
  return (EVERYDAY_RATE_KEYS as readonly string[]).includes(key) ? MAX_EVERYDAY_RATE : MAX_MULTIPLIER;
}

/** Finite, above 0, at most the key's top (rateMax). */
export function validRate(key: RateKey, n: unknown): n is number {
  return validMultiplier(n) && n <= rateMax(key);
}

/**
 * SYS-platform-beta/live-knobs: the rates saved by the `rates` verb (the `server_settings` table, key = the option name)
 * are read at boot over vanilla, so a restart keeps a live change. A saved value that is not a valid multiplier is
 * skipped (and named in `skipped`) rather than failing the boot: only the validated verb writes the table.
 */
export function withSavedRates(base: OperatorOptions, saved: Record<string, string>): { options: OperatorOptions; skipped: string[] } {
  const options = { ...base };
  const skipped: string[] = [];
  for (const key of RATE_KEYS) {
    const raw = saved[key];
    if (raw === undefined) continue;
    const n = Number(raw);
    if (validRate(key, n)) options[key] = n;
    else skipped.push(key);
  }
  for (const key of TEXT_KEYS) {
    const raw = saved[key];
    if (raw === undefined) continue;
    const t = cleanBannerLabel(raw);
    if (t === null) skipped.push(key);
    else options[key] = t;
  }
  return { options, skipped };
}

export function isVanillaOperatorOptions(o: OperatorOptions): boolean {
  return RATE_KEYS.every((k) => o[k] === 1);
}

/**
 * A boosted exp award: floored, at least 1 for a non-zero award (a 0-exp kill stays 0, so `_DISTRIBUTE_EXPERIENCE` still skips
 * it), and capped at the 32-bit unsigned range the award travels in. Multiplier 1 returns the value unchanged.
 */
export function scaleExp(exp: number, mult: number): number {
  if (mult === 1 || exp <= 0) return exp;
  return Math.min(0xffffffff, Math.max(1, Math.floor(exp * mult)));
}

/** A boosted coin drop: each tier floored on its own. Multiplier 1 returns an equal copy. */
export function scaleCurrency(c: Currency, mult: number): Currency {
  const s = (n: number): number => (mult === 1 ? n : Math.floor(n * mult));
  return { copper: s(c.copper), silver: s(c.silver), gold: s(c.gold), platinum: s(c.platinum), runic: s(c.runic) };
}
