/**
 * SYS-platform-beta/console-settings: one home per setting. Some game knobs used to live in engine.env *and* in a live
 * console verb (the env value was the base, the verb's saved value an override). The console verb is now the only home.
 * On the first boot after the change, any value engine.env still holds is copied into `server_settings` once, so a
 * sysop who had set it keeps it. A marker records that the copy ran: from then on engine.env is never read for these
 * keys, and `default` in the console means the game's normal value.
 *
 * Keys: EXP_MULTIPLIER, CASH_MULTIPLIER, BANNER_LABEL (`rates`), BACKUP_INTERVAL_MIN, BACKUP_KEEP (`backup schedule`),
 * INACTIVE_SECONDS (option INACTIVE), CLIENT_AUTOMATION (option AUTOMATION). A value the console would refuse is
 * skipped and named, never fatal.
 *
 * SYS-platform-beta/everyday-rates (ADR-0014 §7): DROP_RATE, SPAWN_RATE, REGEN_RATE (`rates drops|spawns|regen`) came later,
 * so they have their own marker: a server that already ran the first copy still takes them once, on the first boot after.
 */
import { optionKey, parseSysopOption } from "../data/sysopOptions.js";
import { cleanBannerLabel, validMultiplier, validRate, type EverydayRateKey } from "../world/operatorOptions.js";
import { BACKUP_SCHEDULE_KEYS, BACKUP_SCHEDULE_LIMITS } from "./backups.js";

/** The `server_settings` key that records the one-time copy. */
export const ENV_SEED_MARKER = "env_seed_v1";
/** The marker of the second copy (the everyday rates, added after the first copy shipped). */
export const ENV_SEED_MARKER_V2 = "env_seed_v2";

type Rule = { env: string; key: string; convert: (raw: string) => string | null; marker?: string };

const everyday = (key: EverydayRateKey) => (raw: string) => (validRate(key, Number(raw)) ? String(Number(raw)) : null);

const wholeIn = (lo: number, hi: number) => (raw: string) => (/^\d+$/.test(raw) && +raw >= lo && +raw <= hi ? raw : null);

const RULES: Rule[] = [
  { env: "EXP_MULTIPLIER", key: "expMultiplier", convert: (r) => (validMultiplier(Number(r)) ? String(Number(r)) : null) },
  { env: "CASH_MULTIPLIER", key: "cashMultiplier", convert: (r) => (validMultiplier(Number(r)) ? String(Number(r)) : null) },
  { env: "BANNER_LABEL", key: "bannerLabel", convert: (r) => cleanBannerLabel(r) },
  { env: "BACKUP_INTERVAL_MIN", key: BACKUP_SCHEDULE_KEYS.intervalMin, convert: wholeIn(...BACKUP_SCHEDULE_LIMITS.intervalMin) },
  { env: "BACKUP_KEEP", key: BACKUP_SCHEDULE_KEYS.keep, convert: wholeIn(...BACKUP_SCHEDULE_LIMITS.keep) },
  { env: "INACTIVE_SECONDS", key: optionKey("INACTIVE"), convert: (r) => option("INACTIVE", r) },
  {
    env: "CLIENT_AUTOMATION", key: optionKey("AUTOMATION"),
    convert: (r) => (/^(on|off)$/i.test(r) ? String(r.toLowerCase() === "on") : null),
  },
  { env: "DROP_RATE", key: "dropMultiplier", convert: everyday("dropMultiplier"), marker: ENV_SEED_MARKER_V2 },
  { env: "SPAWN_RATE", key: "spawnMultiplier", convert: everyday("spawnMultiplier"), marker: ENV_SEED_MARKER_V2 },
  { env: "REGEN_RATE", key: "regenMultiplier", convert: everyday("regenMultiplier"), marker: ENV_SEED_MARKER_V2 },
];

const MARKERS = [ENV_SEED_MARKER, ENV_SEED_MARKER_V2];

function option(name: "INACTIVE", raw: string): string | null {
  const v = parseSysopOption(name, raw);
  return "error" in v ? null : String(v.value);
}

/**
 * The `server_settings` writes for the one-time copies (each marker after its keys), and the env names skipped as invalid.
 * Empty when every marker is already saved. A key the console already saved keeps its value; an unset or blank env value
 * copies nothing.
 */
export function envSeedWrites(saved: Record<string, string>, env: Record<string, string | undefined>): { writes: [string, string][]; skipped: string[] } {
  const writes: [string, string][] = [];
  const skipped: string[] = [];
  for (const marker of MARKERS) {
    if (saved[marker] !== undefined) continue;
    for (const rule of RULES) {
      if ((rule.marker ?? ENV_SEED_MARKER) !== marker) continue;
      const raw = env[rule.env]?.trim();
      if (!raw || saved[rule.key] !== undefined) continue;
      const v = rule.convert(raw);
      if (v === null) skipped.push(rule.env);
      else if (v !== "") writes.push([rule.key, v]);
    }
    writes.push([marker, "1"]);
  }
  return { writes, skipped };
}

/** Env names this module retires: no reader past the one-time copy. */
export const SEEDED_ENV_NAMES: readonly string[] = RULES.map((r) => r.env);
