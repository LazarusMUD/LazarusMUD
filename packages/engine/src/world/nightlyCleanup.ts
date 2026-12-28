/**
 * NIGHTLY CLEANUP — the host's nightly call of the module cleanup routine `_LJNGAME_MCUROU`
 * SYS-action-delay/nightly-cleanup. Full decode with citations
 * mmud/docs/systems/nightly-cleanup.md (M0-M14).
 *
 * WHAT IS MODELLED: the per-player pass (M11) over every saved record, which is the part with an
 * engine counterpart:
 *   1. minutes: m = halfMinutes/2; halfMinutes = 0; lifetimeMinutes += m
 *   2. evil-point forgiveness (F-119's producer), then the "gained since last cleanup" bit is cleared
 *      ({@link forgiveEvilPoints})
 *   3. per carried item (100 carry slots, then the key ring; the engine keeps worn items outside
 *      the carry slots): ability 121 Recharge resets charges, 149 Remove@Maint deletes the item, 183
 *      GHouseItem deletes it when its gang house is closed, and again when the holder is not in the house's gang
 *   4. PF_SOLDDEED cleared; 5. a record standing in a closed gang house moves to map 1
 * The whole body runs only for a record with halfMinutes > 0 (signed): a player who did not play since
 * the last cleanup is not touched at all.
 *
 * GANG HOUSES (SYS-gangs/ganghouse-cleanup). The house table (world/gangHouses.ts: deed holders, bank-8 tax) says which
 * houses are open. For a carried item whose 183 value g is 1-10: a CLOSED house g removes it, sets PF_HOUSECLOSED 0x0800
 * when the record is the house's holder and PF_HOUSEITEMS 0x1000 when the record's gang SAMEAS the house's gang (an
 * unregistered house has gang "", so a gangless holder gets it); then, open or closed, a record not in the house's gang
 * loses a copy (again: the DLL removes by item number, the first slot holding it). Both flags print at the next login
 * (load_player). A record standing in a gang-house room (RF_GANGHOUSE, number != 0) whose house is closed
 * is moved to map 1: room 142 with 40 or more evil points (after the forgiveness above), else 2189. The house number is not
 * range checked there in the DLL: no-finding: no shipped room has a gang-house number above 10 (driven room list, s254).
 * Driven: configs/ganghouse_cleanup.json, 11 cases (ganghouseCleanup.drivenTrace.test.ts).
 *
 * The room sweep (M5 floors, M6-M9) is world/nightlySweep.ts (SYS-inventory/nightly-sweep). M11.4 (+0x7c6 zeroed, +0x7b7
 * 0x4000 cleared): no-finding: no engine analogue of either field. Logs (`wccmmud.log`, audit trail):
 * console only. The items this pass deletes were counted against their game limits (the DLL's `_REMOVE_ITEM_FROM_INVENTORY`
 * gives the count back); the engine restarts right after the pass and recomputes the counts from the saved players at
 * boot (world/itemLimits.ts, SYS-inventory/limited-items), so nothing is released here.
 */
import { wallClock, wallMinuteOfDay } from "../platform/serverZone.js";
import { sysopOptions } from "../data/sysopOptions.js";
import type { Player, ItemInstance } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { dllInventorySlots, removeItemById } from "../commands/items.js";
import { rowToPlayer, type PlayerDatabase } from "../data/database.js";
import type { Subsystem } from "../loop.js";
import type { Clock } from "../util/rng.js";
import type { RoomCoords } from "../types/common.js";
import { sameGang } from "./gangs.js";
import { GH_WHITE, houseClosed, type GangHouseTable } from "./gangHouses.js";
import { ABL_GANGITEM } from "@lazarus/game-model";
import { s16 } from "../util/int16.js";

/** The three EP-forgiveness options (WCCMMUD.MCV, read by `_RELOAD__WCCMMUD`). */
export interface ForgivenessOptions {
  /** opt 0x44 the daily EP forgiveness cap, NUMOPT(4..100),. */
  maxPerDay: number;
  /** opt 0x45, the minutes in one evil point cycle: NUMOPT(15..360),. */
  minutesPerCycle: number;
  /** opt 0x46 the per-cycle EP forgiveness amount, NUMOPT(1..100),. */
  epsPerCycle: number;
}

/** The options in force (WCCMMUD.MSG MAXEPDAY / EPCYCLE / EPAMOUNT, shipped 12 / 60 / 1; data/sysopOptions.ts). */
export const forgivenessOptions = (): ForgivenessOptions => ({
  maxPerDay: sysopOptions.MAXEPDAY,
  minutesPerCycle: sysopOptions.EPCYCLE,
  epsPerCycle: sysopOptions.EPAMOUNT,
});


/**
 * Evil-point forgiveness, byte-transcribed from (16-bit signed arithmetic, the
 * `ep - f` difference wraps like the DLL's int). `forgiven` is the audit-trail counter only.
 */
export function forgiveEvilPoints(
  ep: number,
  level: number,
  minutes: number,
  gained: boolean,
  opts: ForgivenessOptions = forgivenessOptions(),
): { ep: number; forgiven: number } {
  let f: number;
  if (!gained) {
    const cycles = Math.floor((minutes >>> 0) / (opts.minutesPerCycle >>> 0)); // _LUDIV_, unsigned
    f = s16(cycles * opts.epsPerCycle + 3);
  } else {
    f = 2;
  }
  if (opts.maxPerDay < f) f = opts.maxPerDay;
  let forgiven = 0;
  if ((level < 4 && ep > 0) || level > 3) {
    if (s16(ep - f) < -200) {
      if (-200 < ep) {
        forgiven += ep + 200;
        ep = -200;
      }
    } else {
      const d = s16(ep - f);
      ep = d;
      forgiven += f;
      if (d < 0) {
        if (level < 4) {
          ep = 0;
        } else {
          ep = s16(d + 2);
          forgiven -= 2;
          if (0 < s16(d + 2)) ep = 0;
          if (ep < -0xdc) ep = -0xdc;
        }
      }
    }
  }
  return { ep, forgiven };
}

function abilityValue(gameData: GameData, templateId: number, id: number): number | undefined {
  return gameData.items.get(templateId)?.abilities.find((a) => a.id === id)?.value;
}

/**
 * `_REMOVE_ITEM_FROM_INVENTORY(0xffff, id, record)`: clears the FIRST carry slot holding
 * that id (no compaction); a worn / wielded copy is unequipped, ability 88 / 160 undone, only when no
 * copy is left (`removeItemById`). `slots` is the pass's snapshot.
 */
function removeById(player: Player, slots: (ItemInstance | null)[], id: number, gameData: GameData): void {
  const k = slots.findIndex((s) => s !== null && s.templateId === id);
  if (k === -1) return;
  removeItemById(player, id, gameData);
  slots[k] = null;
}

export interface CleanupPlayerResult {
  processed: boolean;
  minutes: number;
  forgiven: number;
}

/** What the per-player pass needs of the house table and the world (none = every house closed, no eviction). */
export interface PlayerPassHouses {
  table: GangHouseTable | null;
  /** The saved position's room (RF_GANGHOUSE in `attributes`, its house number). */
  roomAt?(coords: RoomCoords): { attributes: number; gangHouse?: number } | undefined;
  /** Map 1's reincarnation room for this many evil points (`reincroom` 2189 / `evilreincroom` 142 at >= 40). */
  reincarnation?(evil: number): RoomCoords | undefined;
}

const RF_GANGHOUSE = 0x40;

/** The M11 body for one saved record. Mutates `player`; returns whether it ran. */
export function cleanupPlayerRecord(
  player: Player,
  gameData: GameData,
  opts: ForgivenessOptions = forgivenessOptions(),
  houses: PlayerPassHouses = { table: null },
): CleanupPlayerResult {
  const closed = (g: number): boolean => !houses.table || houseClosed(houses.table, g);
  const half = s16(player.halfMinutes ?? 0);
  if (!(0 < half)) return { processed: false, minutes: 0, forgiven: 0 };

  // 1. Minutes.
  const m = Math.trunc(half / 2);
  player.halfMinutes = 0;
  player.lifetimeMinutes = ((player.lifetimeMinutes ?? 0) + m) >>> 0;

  // 2. Forgiveness, then the gained bit is cleared.
  const r = forgiveEvilPoints(player.evilPoints, player.level, m, player.evilGained ?? false, opts);
  player.evilPoints = r.ep;
  player.evilGained = false;

  // 3. Items, in DLL carry-slot order, then the key ring (SYS-inventory/key-ring).
  const slots = dllInventorySlots(player);
  const ring = player.keyRing ?? [];
  // `_REMOVE_ITEM_FROM_INVENTORY`: the first carry slot holding the id, else the first ring slot
  const remove = (id: number): void => {
    if (slots.some((s) => s?.templateId === id)) return removeById(player, slots, id, gameData);
    const k = ring.findIndex((s) => s?.templateId === id);
    if (k !== -1) ring[k] = null;
  };
  for (const list of [slots, ring]) {
    for (let i = 0; i < list.length; i++) {
      const inst = list[i];
      if (!inst) continue;
      const id = inst.templateId;
      if (inst.charges > -1) {
        const v = abilityValue(gameData, id, 121) ?? 0;
        if (v !== 0) inst.charges = v;
      }
      if (abilityValue(gameData, id, 149) !== undefined) remove(id);
      const g = abilityValue(gameData, id, ABL_GANGITEM) ?? 0;
      if (g === 0 || g > GH_WHITE) continue;
      const h = houses.table?.[g];
      if (closed(g)) {
        remove(id);
        if (h?.leader != null && h.leader === player.id) player.houseClosed = true;
        if (sameGang(h?.gang ?? "", player.gang ?? "")) player.gangItemsGone = true;
      }
      if (!sameGang(player.gang ?? "", h?.gang ?? "")) remove(id);
    }
  }
  // 4. PF_SOLDDEED is cleared, so the character may buy from the deed shop again (after the item loops
  // SYS-gangs/deed-shop-leader). The `lastmon` reset beside it is
  // `Player.noAttackItem`, transient in the engine (never saved), so an offline record has nothing to clear.
  player.soldDeed = false;
  // 5. The eviction move.
  const at = houses.roomAt?.(player.room);
  const gh = at?.gangHouse ?? 0;
  if (at && at.attributes & RF_GANGHOUSE && closed(gh) && gh !== 0) {
    const to = houses.reincarnation?.(player.evilPoints);
    if (to) player.room = { ...to };
  }
  return { processed: true, minutes: m, forgiven: r.forgiven };
}

/**
 * The M11 loop over every saved record (`Get First`/`Get Next` on WCCUSERS): only a
 * processed record is written back (`DUPDBTV`). Totals = the audit-trail line
 */
export function runNightlyPlayerPass(
  db: PlayerDatabase,
  gameData: GameData,
  opts: ForgivenessOptions = forgivenessOptions(),
  houses: PlayerPassHouses = { table: null },
  skip?: (id: number) => boolean,
): { seen: number; processed: number; minutes: number; forgiven: number } {
  const totals = { seen: 0, processed: 0, minutes: 0, forgiven: 0 };
  for (const row of db.loadAllRows()) {
    if (skip?.(row.id)) continue; // ADR-0026: an online character runs the pass on its live record (net/server.ts)
    totals.seen++;
    const player = rowToPlayer(row);
    const r = cleanupPlayerRecord(player, gameData, opts, houses);
    if (!r.processed) continue;
    totals.processed++;
    totals.minutes += r.minutes;
    totals.forgiven += r.forgiven;
    db.saveNightlyCleanupFields(player);
  }
  return totals;
}

// ── Host schedule ─────────────────────────────────────────────────────────────────────────────────
// The DLL has no clock for this: the HOST calls MCUROU nightly. The oracle's host is MBBSEmu
// (`HostProcess/MbbsHost.cs`): `Cleanup.Time` (appsettings, "03:00" here) + a fixed 10-minute grace
// (`CleanupGracePeriodMinutes`), with a warning to every channel once a minute for the 5 minutes before
// (`CleanupWarningInitialMinutes`, `SendCleanupWarning` :1422-1440), then `DoNightlyCleanup` (:1467).

/** The host's `Cleanup.Time` setting (oracle appsettings.json). */
export const CLEANUP_TIME = "03:00";
export const CLEANUP_GRACE_MINUTES = 10;
export const CLEANUP_WARNING_MINUTES = 5;
/** Server setting: when the nightly cleanup last ran (ISO). Host record for the console (console-host-stats); no game effect. */
export const NIGHTLY_CLEANUP_AT_KEY = "nightly_cleanup_at";

/** Server setting: when a store that has never had a cleanup was first served (ISO): a server that is off every night has no last run. */
const NIGHTLY_CLEANUP_SINCE_KEY = "nightly_cleanup_since";

/** The same date in the server's time zone. */
function sameDay(a: number, b: number): boolean {
  if (Number.isNaN(a)) return false;
  const x = wallClock(a), y = wallClock(b);
  return x.year === y.year && x.month === y.month && x.day === y.day;
}

/** The time a missed cleanup is counted from: the last run, else this store's first start (stored now when there is neither). */
export function cleanupCountedFrom(
  settings: { serverSettings(): Record<string, string>; setServerSetting(key: string, value: string): void }, clock: Clock,
): string {
  const saved = settings.serverSettings();
  const now = clock.isoNow();
  const ran = saved[NIGHTLY_CLEANUP_AT_KEY];
  // One run a day: after a run today nothing was missed, also when the cleanup time has since been moved to a later hour.
  if (ran) return sameDay(Date.parse(ran), clock.now()) ? now : ran;
  const since = saved[NIGHTLY_CLEANUP_SINCE_KEY];
  if (since) return since;
  settings.setServerSetting(NIGHTLY_CLEANUP_SINCE_KEY, now);
  return now;
}

/** The local "HH:MM" the cleanup itself runs: the `Cleanup.Time` setting plus the warning grace (see the subsystem below). */
export function cleanupRunTime(cleanupTime: string | undefined): string {
  const [hh, mm] = (cleanupTime ?? CLEANUP_TIME).split(":").map(Number);
  const m = (hh * 60 + mm + CLEANUP_GRACE_MINUTES) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** MBBSEmu `SendCleanupWarning` (bold magenta). */
export function cleanupWarningLine(minutesLeft: number): string {
  const unit = minutesLeft > 1 ? "minutes" : "minute";
  return `\x1b[0m\r\n\x1b[1;35mSorry to interrupt here, but the server will be shutting down in ${minutesLeft} ${unit} for the nightly "auto-cleanup" process. Please finish up and log off... thank you!\x1b[0m`;
}

/** ADR-0026 (D-030): the operator's optional line as the stay-online cleanup runs (CLEANMSG / CLEANTXT); bold white. */
export function cleanupNoticeLine(text: string): string {
  return `\x1b[0m\r\n\x1b[1;37m${text}\x1b[0m`;
}

/** MBBSEmu `DoNightlyCleanup` (bold red), sent to every channel before the sessions are removed. */
export const CLEANUP_RUNNING_LINE = "\x1b[0m\r\n\x1b[1;31mNightly Cleanup Running -- Please log back on shortly\x1b[0m";

/**
 * D-030 amendment (owner s350, `SYS-platform-beta/live-nightly-eviction-wording`): the one line a live character sees when the
 * stay-online cleanup moves it out of a closed gang house. Not vanilla text: vanilla hung the player up and the next login
 * simply started in the new room. CLEANKICK yes (vanilla) never sends it.
 */
export const NIGHTLY_EVICTION_LINE = "The gang house has temporarily closed and will re-open momentarily.";

export interface NightlyScheduleDeps {
  clock: Clock;
  /** "HH:MM" in the server's time zone (platform/serverZone.ts); a function is read each tick (the console's CLEANUP option applies at once). */
  cleanupTime?: string | (() => string);
  warn(minutesLeft: number): void;
  run(): void;
  /** When a missed run is counted from (`cleanupCountedFrom`, ISO), read once on the first tick. */
  countedFrom?: () => string;
  /** SYS-action-delay/nightly-cleanup-missed: the run a stopped server missed. No warning, notice or hang-up goes with it. */
  catchUp?(): void;
}

/** Whether a cleanup minute passed after `sinceMs`, up to and including the minute of `nowMs`. */
function cleanupMinutePassed(sinceMs: number, nowMs: number, fireMinute: number): boolean {
  const now = Math.floor(nowMs / 60000);
  // 25 h: the longest local day (the clocks go back) holds every minute of the day at least once
  for (let m = Math.max(Math.floor(sinceMs / 60000) + 1, now - 1500); m <= now; m++) {
    if (wallMinuteOfDay(m * 60000) === fireMinute) return true;
  }
  return false;
}

/**
 * Fires `warn(5..1)` at Cleanup.Time+5..+9 min and `run()` at Cleanup.Time+10 min (local time), once each
 * per day. Checked every tick; a minute boundary the loop slept through is still delivered (bounded to a day).
 * A cleanup minute that passed while the server was down is caught up once, on the first tick, however many nights were missed.
 */
export function createNightlyCleanupSubsystem(deps: NightlyScheduleDeps): Subsystem {
  const fireMinuteOf = (): number => {
    const t = typeof deps.cleanupTime === "function" ? deps.cleanupTime() : deps.cleanupTime;
    const [hh, mm] = (t ?? CLEANUP_TIME).split(":").map(Number);
    return (hh * 60 + mm + CLEANUP_GRACE_MINUTES) % 1440;
  };
  const bootMs = deps.clock.now();
  let last = Math.floor(bootMs / 60000);
  let booted = false;
  return {
    name: "nightly-cleanup",
    cadence: 1,
    update: () => {
      if (!booted) {
        booted = true;
        const ranAt = Date.parse(deps.countedFrom?.() ?? "");
        if (!Number.isNaN(ranAt) && cleanupMinutePassed(ranAt, bootMs, fireMinuteOf())) deps.catchUp?.();
      }
      const now = Math.floor(deps.clock.now() / 60000);
      const fireMinute = fireMinuteOf();
      for (let m = Math.max(last + 1, now - 1440); m <= now; m++) {
        const left = (fireMinute - wallMinuteOfDay(m * 60000) + 1440) % 1440;
        if (left === 0) deps.run();
        else if (left <= CLEANUP_WARNING_MINUTES) deps.warn(left);
      }
      last = Math.max(last, now);
    },
  };
}
