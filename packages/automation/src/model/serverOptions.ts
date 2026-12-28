/**
 * The operator's knobs for this server, from the engine's `serverOptions` message
 * (`SYS-platform-beta/test-rate-multipliers`; client-navigation D11). An engine that never sends
 * one is vanilla: multipliers 1, automation on.
 */
import { MAINTENANCE_HEAD } from "@lazarus/protocol/maintenance";
import { checkEffectName } from "./brand/bannerEffects.js";
import { parseBanner, type BannerFacts } from "./brand/banner.js";
import type { WorldKindNames } from "@lazarus/protocol/messages";
export interface ServerOptions {
  expMultiplier: number;
  cashMultiplier: number;
  /**
   * SYS-platform-beta/everyday-rates (ADR-0014 §7, D-036..D-038): the item-drop, spawn and regen rates players get now (the
   * operator's everyday rate times any running event). Optional: older engines don't send them (1).
   */
  dropMultiplier?: number;
  spawnMultiplier?: number;
  regenMultiplier?: number;
  /** False: the operator switched client automation (paths, travel, loops) off. */
  automation: boolean;
  /** The operator's banner text, "" for none (SYS-platform-beta/event-banner-label). Optional: older engines don't send it. */
  bannerLabel?: string;
  /** The operator's standing notice, "" for none (SYS-platform-beta/server-notice-banner). Optional: older engines don't send it. */
  notice?: string;
  /** What the loop list may say about drops (`SYS-platform-beta/loop-drops-option`): the game's data, only what you looted, or nothing. */
  loopDrops?: LoopDrops;
  /**
   * XTRALVL+1: once a character holds this many untrained levels the game refuses further experience (party-level-trip). The
   * automation never waits at it. Optional: older engines don't send it (vanilla 3).
   */
  levelBank?: number;
  /**
   * Game ticks per real second on a test engine (`TEST_GAME_SPEED`, SYS-platform-beta/test-rig-speed); 1 on every real host,
   * which refuses the setting. Optional: older engines don't send it. The client's game clock (`gameClock.ts`) follows it.
   */
  gameSpeed?: number;
  /** The server has avatars (switch on and a pack installed, s380). Absent (older engine) = off. */
  avatars?: boolean;
  /** OFFPLAY: offline play is on (the manual's Keep playing section; ws-hidden-drop-keep-playing). Absent (older engine) = off. */
  offline?: boolean;
  /** The world's words for stats and magic, armour and weapon kinds (nav/kindNames.ts, SYS-platform-beta/world-kind-names-client). Absent = vanilla's. */
  kindNames?: WorldKindNames;
  /**
   * DEATHHP in force: the hit points a character dies at, 0 or less (SYS-platform-beta/lethal-warning-ignores-death-hp). For
   * Travel's Deadly Rooms and the heals at a knocked-out member (`PartySupport`), never shown. Absent (older engine): 0, the cautious reading.
   */
  deathHp?: number;
  /**
   * INACTIVE in force since the server's boot, in game seconds: a character with no line sent for one to two of these is signed
   * out (SYS-platform-beta/long-wait-hung-up-inactive, `inactiveAlert.ts`). Absent (older engine): not known, so no alert.
   */
  inactiveSeconds?: number;
}

export type LoopDrops = "data" | "seen" | "off";

export const VANILLA_SERVER_OPTIONS: ServerOptions = { expMultiplier: 1, cashMultiplier: 1, dropMultiplier: 1, spawnMultiplier: 1, regenMultiplier: 1, automation: true, bannerLabel: "", notice: "", loopDrops: "seen", levelBank: 3, gameSpeed: 1, avatars: false, offline: false };

const multiplier = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/** A malformed message (or a malformed field) is the vanilla value, never a guess. */
export function parseServerOptions(raw: unknown): ServerOptions {
  if (typeof raw !== "object" || raw === null) return VANILLA_SERVER_OPTIONS;
  const m = raw as Record<string, unknown>;
  return {
    expMultiplier: multiplier(m.expMultiplier) ?? 1,
    cashMultiplier: multiplier(m.cashMultiplier) ?? 1,
    dropMultiplier: multiplier(m.dropMultiplier) ?? 1,
    spawnMultiplier: multiplier(m.spawnMultiplier) ?? 1,
    regenMultiplier: multiplier(m.regenMultiplier) ?? 1,
    automation: m.automation !== false,
    bannerLabel: typeof m.bannerLabel === "string" ? m.bannerLabel.trim() : "",
    notice: typeof m.notice === "string" ? m.notice.trim() : "",
    loopDrops: m.loopDrops === "data" || m.loopDrops === "off" ? m.loopDrops : "seen",
    levelBank: typeof m.levelBank === "number" && Number.isInteger(m.levelBank) && m.levelBank >= 1 ? m.levelBank : 3,
    gameSpeed: multiplier(m.gameSpeed) !== null && (m.gameSpeed as number) >= 1 ? (m.gameSpeed as number) : 1,
    avatars: m.avatars === true,
    offline: m.offline === true,
    ...(Number.isInteger(m.deathHp) && (m.deathHp as number) <= 0 ? { deathHp: m.deathHp as number } : {}),
    ...(multiplier(m.inactiveSeconds) ? { inactiveSeconds: m.inactiveSeconds as number } : {}),
    ...withKindNames(parseKindNames(m.kindNames)),
  };
}

/** A malformed or absent `kindNames` is none (vanilla's words), never a guess. */
export function parseKindNames(raw: unknown): WorldKindNames | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const m = raw as Record<string, unknown>;
  const slots = (v: unknown): { value: number; name: string; short?: string }[] | null =>
    Array.isArray(v) && v.every((s) => typeof s === "object" && s !== null && Number.isInteger((s as { value: unknown }).value) && typeof (s as { name: unknown }).name === "string")
      ? (v as { value: number; name: string; short?: string }[])
      : null;
  const magic = slots(m.magic);
  const armour = slots(m.armour);
  if (!magic || !armour) return undefined;
  const weapons = slots(m.weapons);
  const stats = slots(m.stats)?.filter((s) => typeof s.short === "string") as { value: number; name: string; short: string }[] | undefined;
  return { magic, armour, ...(weapons ? { weapons } : {}), ...(stats ? { stats } : {}) };
}

const withKindNames = (k: WorldKindNames | undefined): { kindNames?: WorldKindNames } => (k ? { kindNames: k } : {});

/** A rate as the line prints it: "×2", "×1.5". */
const rate = (n: number): string => `×${n}`;

/** The everyday rates a server may change (SYS-platform-beta/everyday-rates), in the event notices' words (engine liveEvents.ts EFFECT_WORDS). */
type EverydayRates = Partial<Pick<ServerOptions, "dropMultiplier" | "spawnMultiplier" | "regenMultiplier">>;
const EVERYDAY_WORDS = [
  ["dropMultiplier", "item drops"],
  ["spawnMultiplier", "monster spawns"],
  ["regenMultiplier", "health and mana regeneration"],
] as const;

/** The drop, spawn and regen rates that are not ×1, as "item drops ×2" parts (absent = ×1, an older engine). */
function everydayParts(o: EverydayRates): string[] {
  return EVERYDAY_WORDS.filter(([k]) => (o[k] ?? 1) !== 1).map(([k, w]) => `${w} ${rate(o[k] as number)}`);
}

/**
 * The rates that differ from ×1, in the rates line's own words, lower case ("exp ×4, coin drops ×4, item drops ×2"); "" when
 * all are ×1. SYS-platform-beta/rates-line (mmud/docs/ideas/server-rates-line.md, owner s344); everyday-rates adds the three.
 */
export function changedRates(o: Pick<ServerOptions, "expMultiplier" | "cashMultiplier"> & EverydayRates): string {
  const parts: string[] = [];
  if (o.expMultiplier !== 1) parts.push(`exp ${rate(o.expMultiplier)}`);
  if (o.cashMultiplier !== 1) parts.push(`coin drops ${rate(o.cashMultiplier)}`);
  parts.push(...everydayParts(o));
  return parts.join(", ");
}

/**
 * The event text: the operator's banner label with the changed rates in parentheses ("Double weekend (exp ×4, coin drops ×4)");
 * the label alone at ×1 for both; null without a label (changed rates alone show only on the rates line).
 */
export function boostLabel(o: Pick<ServerOptions, "expMultiplier" | "cashMultiplier" | "bannerLabel"> & EverydayRates): string | null {
  if (!o.bannerLabel) return null;
  const rates = changedRates(o);
  return rates ? `${o.bannerLabel} (${rates})` : o.bannerLabel;
}

/** The public facts behind the rates line (the engine's `serverFacts`, net/protocol.ts `ServerFactsMessage`). */
export interface ServerFacts {
  expMultiplier: number;
  cashMultiplier: number;
  /** SYS-platform-beta/everyday-rates: drops, spawns, regen now (1 = original game, or an older server). */
  dropMultiplier: number;
  spawnMultiplier: number;
  regenMultiplier: number;
  bannerLabel: string;
  /** The standing notice, no rates added ("" = none, or an older server). */
  notice: string;
  /** The largest level gap for PvP (LVLDIFF, or TOURNLVL in tournament play); -1 = no PvP. */
  pvpRange: number;
  /** The lowest level that may fight players (MINPVPLEVEL). */
  pvpMinLevel: number;
  /** SYS-platform-beta/sysop-system-name: the sysop's name for the system; "" = not set (or an older server). */
  systemName: string;
  /** SYS-platform-beta/sysop-banner: the sysop's banner; null = none (the wordmark shows), or an older server. */
  banner: BannerFacts | null;
  /** The powered-by line under the banner (an older server: shown). */
  bannerPoweredBy: boolean;
  /** SYS-platform-beta/sysop-banner-animated-effects: the effect over the animated banner ("none" = plain; an older server: none). */
  bannerEffect: string;
  /** SYS-platform-beta/maintenance-mode: the game is closed, with the sysop's text ("" = none); null = open (or an older server). */
  maintenance: { text: string } | null;
  /** SYS-platform-beta/maintenance-countdown: a timed close is pending; `inSeconds` counts from when the server answered. null = none (or an older server). */
  maintenanceClosing: { text: string; inSeconds: number } | null;
}

/** The maintenance notice's first sentence (the engine's platform/maintenance.ts MAINTENANCE_HEAD). */
export { MAINTENANCE_HEAD };

function parseMaintenance(raw: unknown): { text: string } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const t = (raw as Record<string, unknown>).text;
  return { text: typeof t === "string" ? t.trim() : "" };
}

function parseMaintenanceClosing(raw: unknown): { text: string; inSeconds: number } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const s = r.inSeconds;
  if (typeof s !== "number" || !Number.isInteger(s) || s < 0) return null;
  return { text: typeof r.text === "string" ? r.text.trim() : "", inSeconds: s };
}

/** What the maintenance strip says: `lead` is the bold part, `text` the sysop's words ("" = none). Closed wins over closing. */
export interface MaintenanceStrip {
  kind: "closing" | "closed";
  lead: string;
  /** The part of `lead` shown bold (the whole lead when closed or closing now; the time while counting down). */
  bold: string;
  text: string;
}

/** "5 minutes", "1 minute", "30 seconds", "1 second": whole minutes (rounded up) from a minute out, else seconds. */
export function closeInText(secondsLeft: number): string {
  const s = Math.max(0, Math.floor(secondsLeft));
  if (s >= 60) { const n = Math.ceil(s / 60); return `${n} minute${n === 1 ? "" : "s"}`; }
  return `${s} second${s === 1 ? "" : "s"}`;
}

/**
 * SYS-platform-beta/maintenance-notice-other-pages + maintenance-countdown: the strip's words, or null for no strip.
 * `elapsedSeconds` is the time since the facts answered, so a countdown runs between answers; at 0 it reads "now".
 */
export function maintenanceStrip(f: Pick<ServerFacts, "maintenance" | "maintenanceClosing"> | null, elapsedSeconds: number): MaintenanceStrip | null {
  if (!f) return null;
  if (f.maintenance) return { kind: "closed", lead: MAINTENANCE_HEAD, bold: MAINTENANCE_HEAD, text: f.maintenance.text };
  const c = f.maintenanceClosing;
  if (!c) return null;
  const left = Math.max(0, c.inSeconds - Math.max(0, Math.floor(elapsedSeconds)));
  if (left === 0) return { kind: "closing", lead: "The game closes for maintenance now.", bold: "The game closes for maintenance now.", text: c.text };
  const time = closeInText(left);
  return { kind: "closing", lead: `The game closes for maintenance in ${time}.`, bold: time, text: c.text };
}

/** Null for anything that is not a well-formed `serverFacts` (the line then stays hidden, never guessed). */
export function parseServerFacts(raw: unknown): ServerFacts | null {
  if (typeof raw !== "object" || raw === null) return null;
  const m = raw as Record<string, unknown>;
  const exp = multiplier(m.expMultiplier);
  const cash = multiplier(m.cashMultiplier);
  const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);
  const range = int(m.pvpRange);
  const minLevel = int(m.pvpMinLevel);
  if (m.type !== "serverFacts" || exp === null || cash === null || range === null || minLevel === null) return null;
  return { expMultiplier: exp, cashMultiplier: cash,
    dropMultiplier: multiplier(m.dropMultiplier) ?? 1, spawnMultiplier: multiplier(m.spawnMultiplier) ?? 1, regenMultiplier: multiplier(m.regenMultiplier) ?? 1,
    bannerLabel: typeof m.bannerLabel === "string" ? m.bannerLabel.trim() : "", notice: typeof m.notice === "string" ? m.notice.trim() : "", pvpRange: range, pvpMinLevel: minLevel,
    systemName: typeof m.systemName === "string" ? m.systemName.trim() : "",
    banner: parseBanner(m.banner), bannerPoweredBy: m.bannerPoweredBy !== false, bannerEffect: checkEffectName(m.bannerEffect),
    maintenance: parseMaintenance(m.maintenance), maintenanceClosing: parseMaintenanceClosing(m.maintenanceClosing),
  };
}

/** The PvP part, from the game's gate (pvp_level_range_ok): off at -1, else the level floor and the gap. */
export function pvpText(f: Pick<ServerFacts, "pvpRange" | "pvpMinLevel">): string {
  if (f.pvpRange < 0) return "PvP: off";
  const gap = f.pvpRange === 0 ? "same level only" : `within ${f.pvpRange} level${f.pvpRange === 1 ? "" : "s"}`;
  return `PvP: level ${f.pvpMinLevel}+, ${gap}`;
}

/**
 * The rates line: "Exp ×2 · Coin drops ×1.5 · PvP: level 4+, within 9 levels" (×1 shows too: players compare servers on it).
 * SYS-platform-beta/everyday-rates: item drops, monster spawns and regeneration join it only when not ×1 ("Item drops ×2").
 */
export function ratesLine(f: ServerFacts): string {
  const extra = everydayParts(f).map((p) => p.charAt(0).toUpperCase() + p.slice(1));
  return [`Exp ${rate(f.expMultiplier)}`, `Coin drops ${rate(f.cashMultiplier)}`, ...extra, pvpText(f)].join(" · ");
}

export const AUTOMATION_OFF = "Automation is turned off on this server.";

/** Why a run, walk or recording can't start, or null when automation is on. */
export function automationBlock(o: ServerOptions): string | null {
  return o.automation ? null : AUTOMATION_OFF;
}
