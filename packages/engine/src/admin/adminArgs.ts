/**
 * The admin CLI's argument parsers (split from admin/adminCommands.ts, SYS-platform-beta/file-splits, review R2): pure
 * word-list to value functions with no database or I/O. runAdmin calls them; admin/cli.ts re-exports the public ones.
 */

import { isActionOrigin } from "../platform/actionOrigin.js";
import { parseSysopOption, SYSOP_OPTION_NAMES, sysopOptionName } from "../data/sysopOptions.js";
import { MAX_BANNER_LABEL, MAX_MULTIPLIER, cleanBannerLabel, rateMax, validMultiplier, validRate, type RateKey } from "../world/operatorOptions.js";
import { MAX_BOOST, validBoost } from "../world/liveEvents.js";

/**
 * `rates exp 2 coins 1.5` -> `{"expMultiplier":2,"cashMultiplier":1.5}`; `default` -> null (back to the environment's
 * value). No pairs = report only. The bound is the environment's (world/operatorOptions.ts).
 */
export function parseRatesArgs(args: string[]): Record<string, number | string | null> | string {
  if (args.length % 2) return "Give each rate a name and a value, like: rates exp 2 coins 1.5. The names are exp, coins, drops, spawns, regen, label (the banner text) and notice (the server notice). A value of default goes back to normal: ×1, and no banner.";
  const out: Record<string, number | string | null> = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = RATE_ARG_KEYS[args[i].toLowerCase()];
    if (!key) return `${args[i]} is not a rate. The rates are exp (experience), coins, drops (item drops), spawns (monster spawns), regen (health and mana regeneration), label (the banner text) and notice (the server notice).`;
    const raw = args[i + 1];
    if (raw.toLowerCase() === "default") { out[key] = null; continue; }
    if (key === "bannerLabel" || key === "notice") {
      // SYS-platform-beta/event-banner-label: the banner's free text (quote it in a shell); "" clears it.
      const t = cleanBannerLabel(raw);
      if (t === null) return `The ${key === "notice" ? "server notice" : "banner text"} can be at most ${MAX_BANNER_LABEL} characters. Use the word default for none.`;
      out[key] = t;
      continue;
    }
    const n = Number(raw);
    if (!/^\d+(\.\d+)?$/.test(raw) || !validRate(key, n)) return `The ${RATE_WORDS[key]} rate must be a number above 0 and at most ${rateMax(key)}, or the word default.`;
    out[key] = n;
  }
  return out;
}

/** The `rates` verb's names (SYS-platform-beta/live-knobs, everyday-rates: drops, spawns, regen; ADR-0014 §7). */
const RATE_ARG_KEYS: Record<string, RateKey | "bannerLabel" | "notice"> = {
  exp: "expMultiplier", coins: "cashMultiplier", cash: "cashMultiplier", label: "bannerLabel", notice: "notice",
  drops: "dropMultiplier", spawns: "spawnMultiplier", regen: "regenMultiplier",
};
const RATE_WORDS: Record<RateKey, string> = {
  expMultiplier: "experience", cashMultiplier: "coin", dropMultiplier: "item-drop", spawnMultiplier: "spawn", regenMultiplier: "regeneration",
};

/**
 * SYS-platform-beta/live-events: `events start <name> <minutes> [exp N] [coins N] [at <time>]` -> `{"start": {...}}`
 * (`at` is an ISO time with its zone, e.g. 2026-11-14T18:00-05:00; none = now); `events end <id>` -> `{"end": id}`;
 * `events list` -> `{}`. The server checks the event again (world/liveEvents.ts checkEventSpec).
 * SYS-platform-beta/live-events-more-effects (s435): `[drops N] [spawns N] [regen N]` boosts (1 to 10) on a start or a
 * preset; `events preset-save <name> <minutes> [rates...]` -> `{"presetSave": {...}}` (no `at`: a preset has no time);
 * `events preset-delete <id>` -> `{"presetDelete": id}`.
 */
export function parseEventsArgs(verb: string | undefined, rest: string[], series = false): Record<string, unknown> | string {
  if (verb === undefined || verb === "list") return {};
  if (verb === "series-stop") {
    // SYS-platform-beta/console-events-recurring: `events series-stop <id> [end|finish]` (a running run ends now, or runs on).
    const id = Number(rest[0]);
    const how = rest[1]?.toLowerCase() ?? "finish";
    if (rest.length < 1 || rest.length > 2 || !Number.isInteger(id) || id < 1 || (how !== "end" && how !== "finish")) {
      return "Use: events series-stop <id> [end|finish]. End also ends a run that is on now; finish lets it run to its end. Use events list to see the numbers.";
    }
    return { seriesStop: { id, endRunning: how === "end" } };
  }
  if (verb === "series-start" || verb === "series-edit") {
    // `events series-start <name> <minutes> days <sun,sat|daily> time <HH:MM> [rates...]`; series-edit takes the id first.
    const edit = verb === "series-edit";
    const id = edit ? Number(rest[0]) : 0;
    if (edit && (!Number.isInteger(id) || id < 1)) return "Give the number of the repeating event to change first, like: events series-edit 2 ...";
    const parsed = parseEventsArgs("start", edit ? rest.slice(1) : rest, true);
    if (typeof parsed === "string") return parsed.replace("events start", `events ${verb}${edit ? " <id>" : ""}`).replace(" [at <time>]", " days <days> time <HH:MM>");
    const spec = parsed.start as Record<string, unknown>;
    if (spec.startAt !== undefined) return "A repeating event takes days and a time, not at.";
    if (spec.days === undefined || spec.startMinute === undefined) return "A repeating event needs its days and start time, like: days sat,sun time 18:00.";
    return edit ? { seriesEdit: { id, ...spec } } : { seriesStart: spec };
  }
  if (verb === "end" || verb === "preset-delete") {
    const id = Number(rest[0]);
    if (rest.length !== 1 || !Number.isInteger(id) || id < 1) {
      return verb === "end"
        ? "Give the number of the event to end, like: events end 3. Use events list to see the numbers."
        : "Give the number of the preset to delete, like: events preset-delete 2. Use events list to see the numbers.";
    }
    return verb === "end" ? { end: id } : { presetDelete: id };
  }
  if (verb !== "start" && verb !== "preset-save") return "Use events list, events start, events end, events series-start, events series-edit, events series-stop, events preset-save or events preset-delete.";
  const preset = verb === "preset-save";
  const usage = preset
    ? "Use: events preset-save <name> <minutes> [exp N] [coins N] [drops N] [spawns N] [regen N] [days <days> time <HH:MM>]. Quote a name with spaces."
    : "Use: events start <name> <minutes> [exp N] [coins N] [drops N] [spawns N] [regen N] [at <time>]. Quote a name with spaces.";
  const [name, mins, ...pairs] = rest;
  const minutes = Number(mins);
  if (name === undefined || !/^\d+$/.test(mins ?? "") || pairs.length % 2) return usage;
  const start: Record<string, unknown> = { name, minutes };
  for (let i = 0; i < pairs.length; i += 2) {
    const key = pairs[i].toLowerCase();
    const raw = pairs[i + 1];
    const boost = ({ drops: "dropMultiplier", spawns: "spawnMultiplier", regen: "regenMultiplier" } as Record<string, string>)[key];
    if (boost) {
      const n = Number(raw);
      if (!/^\d+(\.\d+)?$/.test(raw) || !validBoost(n)) return `The ${key} boost must be a number from 1 to ${MAX_BOOST}.`;
      start[boost] = n;
      continue;
    }
    if (key === "days") {
      const days = parseDays(raw);
      if (!days) return "Give the days as names joined by commas, like sat,sun, or daily.";
      start.days = days;
      continue;
    }
    if (key === "time") {
      const m = /^(\d{1,2}):(\d\d)$/.exec(raw);
      if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return "Give the start time as HH:MM, like 18:00.";
      start.startMinute = Number(m[1]) * 60 + Number(m[2]);
      continue;
    }
    if (key === "at" && !preset) {
      const t = Date.parse(raw);
      if (!/(Z|[+-]\d\d:?\d\d)$/i.test(raw) || Number.isNaN(t)) return "The start time needs a date, a time and a zone, like 2026-11-14T18:00-05:00.";
      start.startAt = t;
      continue;
    }
    const field = ({ exp: "expMultiplier", coins: "cashMultiplier", cash: "cashMultiplier" } as Record<string, string>)[key];
    if (!field) return usage;
    const n = Number(raw);
    if (!/^\d+(\.\d+)?$/.test(raw) || !validMultiplier(n)) return `The ${field === "expMultiplier" ? "experience" : "coin"} rate must be a number above 0 and at most ${MAX_MULTIPLIER}.`;
    start[field] = n;
  }
  if (!preset && !series && (start.days !== undefined || start.startMinute !== undefined)) return "A one-off event takes at, not days or time. Use events series-start for one that repeats.";
  if (preset && (start.days === undefined) !== (start.startMinute === undefined)) return "A preset that repeats needs both its days and its start time.";
  return preset ? { presetSave: start } : { start };
}

const DAY_WORDS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** "sat,sun" -> [6, 0]; "daily" -> every day; null when a word is not a day. Full names work too ("saturday"). */
function parseDays(raw: string): number[] | null {
  if (raw.toLowerCase() === "daily") return [0, 1, 2, 3, 4, 5, 6];
  const out: number[] = [];
  for (const w of raw.toLowerCase().split(",")) {
    const d = DAY_WORDS.indexOf(w.slice(0, 3));
    if (d < 0 || (w.length > 3 && !"sunday monday tuesday wednesday thursday friday saturday".split(" ").includes(w))) return null;
    if (!out.includes(d)) out.push(d);
  }
  return out.length ? out : null;
}

/**
 * `options XTRALVL 4 MAXTOP default` -> `{"XTRALVL":"4","MAXTOP":null}`; no pairs = report only. Names and values are checked
 * here and again by the server (data/sysopOptions.ts).
 */
export function parseOptionsArgs(args: string[]): Record<string, string | null> | string {
  if (args.length % 2) return "Give each option a name and a value, like: options XTRALVL 4. A value of default goes back to the option's own default.";
  const out: Record<string, string | null> = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = sysopOptionName(args[i]);
    if (!name) return `${args[i]} is not an option. The options are: ${SYSOP_OPTION_NAMES.join(", ")}.`;
    const raw = args[i + 1];
    if (raw.toLowerCase() === "default") { out[name] = null; continue; }
    const v = parseSysopOption(name, raw);
    if ("error" in v) return v.error;
    out[name] = raw;
  }
  return out;
}

/** Pulls a `--show-reason` flag out of CLI words (audit gap 15). */
export function takeShowReason(words: readonly string[]): { showReason: boolean; rest: string[] } {
  const rest = words.filter((w) => w !== "--show-reason");
  return { showReason: rest.length !== words.length, rest };
}

/** `requests close` arguments: `--reply <words>` and `--note <words>` (each runs to the next flag); no flags = all words are the note. */
export function parseCloseArgs(args: string[]): { reply: string; note: string } {
  if (!args.some((a) => a === "--reply" || a === "--note")) return { reply: "", note: args.join(" ") };
  const out = { reply: "", note: "" };
  let key: "reply" | "note" | null = null;
  for (const a of args) {
    if (a === "--reply") key = "reply";
    else if (a === "--note") key = "note";
    else if (key) out[key] = out[key] ? `${out[key]} ${a}` : a;
  }
  return out;
}

/**
 * The words of a stored sysop text (system name, maintenance text, privacy operator/contact) as one line. A word like
 * `--from=x` is an option, never text (a bare `--` is kept). SYS-platform-beta/system-name-argv-leak (Mac beta, 2026-11-15):
 * the console began adding `--from=computer` to every command line before the engine it drove knew the flag, so its plain
 * read `system-name` stored "--from=computer" as the name (four admin_commands rows, origin empty). Now refused.
 */
export function storedText(words: readonly string[], what: string): string {
  const flag = words.find((w) => /^--[a-z]/i.test(w));
  if (flag !== undefined) throw new Error(`${flag} is not an option of ${what}, and an option is never part of its text.`);
  return words.join(" ");
}

/** SYS-platform-beta/console-actions-origin: the console adds `--from=<computer|phone|tablet>`; a bare command line is "server". */
export function takeOrigin(argv: string[]): { argv: string[]; origin: string } {
  const flag = argv.find((a) => a.startsWith("--from="));
  const word = flag?.slice("--from=".length);
  return { argv: argv.filter((a) => !a.startsWith("--from=")), origin: isActionOrigin(word) ? word : "server" };
}
