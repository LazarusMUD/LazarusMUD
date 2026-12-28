import { runLight, type OfflineRunSpec } from "@lazarus/automation/nav/offline";
import { ONE_WAY_CHOICES, type OneWayChoice } from "@lazarus/automation/nav/routeJumps";

/**
 * A travel run that survives a page reload (`SYS-platform-beta/travel-run-reload-resume`, owner s482: yes, with every
 * guard). iOS reloads a backgrounded tab, and a reload used to end the in-tab run although the character was still held.
 *
 * - **Only that tab.** The record lives in `sessionStorage`, per account and character: another tab or device never
 *   inherits it.
 * - **Only a running run.** It is written while the run goes and cleared when it stops, ends or fails.
 * - **Only inside the grace.** It is used only when the server says this socket took back its own held character
 *   (`rejoined` on the `offline` status), never after a hang-up and a fresh entry, and never on an autopilot return.
 * - **From where the character is.** The run restarts from the current room with the settings as they are now (the
 *   runner checks HP and rest before its first step), keeping the lap count. A half-done trip is not replayed.
 * - **Once.** A second reload soon after a pick-up stops the run: a reload is also how a player stops a run that misbehaves.
 */
export interface ReloadRun {
  pick: OfflineRunSpec["pick"];
  lap: number;
  /** When a reload last picked this run up (ms), for the once rule. */
  resumedAt?: number;
  /** The run's one-way choice (`OfflineRunSpec.oneWay`): a reload keeps a confirmed drop, gear or light buy, or jump. */
  oneWay?: OneWayChoice;
  /** The run's yes to deadly rooms (`OfflineRunSpec.deadlyOk`): a reload neither loses it nor asks again. */
  deadlyOk?: true;
  /** The last light carried (`OfflineRunSpec.light`): a light lost before the reload is still bought back. */
  light?: string;
}

/** A reload this soon after a pick-up stops the run instead. */
// cap: safety spacing between reload resumes
export const RELOAD_AGAIN_MS = 60_000;
export const RELOAD_RESUMED_NOTICE = "Resumed after the page reloaded.";
export const RELOAD_AGAIN_NOTE = "Stopped: the page reloaded again.";

const KEY = "travel.reloadRun.";

export function reloadRunKey(account: string | null, character: string): string {
  return `${KEY}${(account ?? "").toLowerCase()}.${character.trim().toLowerCase()}`;
}

export function loadReloadRun(key: string, storage: () => Storage = () => sessionStorage): ReloadRun | null {
  try {
    const raw = storage().getItem(key);
    if (!raw) return null;
    const r = JSON.parse(raw) as Partial<ReloadRun>;
    const pick = r?.pick as ReloadRun["pick"] | undefined;
    if (!pick || typeof pick !== "object" || typeof pick.kind !== "string") return null;
    if (pick.kind === "place" ? !pick.entry : typeof (pick as { id?: unknown }).id !== "string") return null;
    const lap = Number.isInteger(r.lap) && (r.lap as number) > 0 ? (r.lap as number) : 1;
    const oneWay = ONE_WAY_CHOICES.includes(r.oneWay as OneWayChoice) ? { oneWay: r.oneWay as OneWayChoice } : {};
    const light = runLight(r);
    return { pick, lap, ...(light ? { light } : {}), ...(typeof r.resumedAt === "number" ? { resumedAt: r.resumedAt } : {}), ...oneWay, ...(r.deadlyOk === true ? { deadlyOk: true as const } : {}) };
  } catch {
    return null;
  }
}

export function saveReloadRun(key: string, run: ReloadRun, storage: () => Storage = () => sessionStorage): void {
  try {
    storage().setItem(key, JSON.stringify(run));
  } catch {
    // Storage blocked (a private window): the run simply ends on a reload, as before.
  }
}

export function clearReloadRun(key: string, storage: () => Storage = () => sessionStorage): void {
  try {
    storage().removeItem(key);
  } catch {
    // As above.
  }
}

/**
 * What a fresh page does with the record on the server's first status: `resume` it, `stop` it with a word (the once rule),
 * or `drop` it silently (no rejoin: the character was entered afresh, or there was no run).
 */
export function reloadDecision(run: ReloadRun | null, rejoined: boolean, now: number):
  { kind: "resume"; run: ReloadRun } | { kind: "stop"; note: string } | { kind: "drop" } {
  if (!run || !rejoined) return { kind: "drop" };
  if (run.resumedAt !== undefined && now - run.resumedAt >= 0 && now - run.resumedAt < RELOAD_AGAIN_MS) return { kind: "stop", note: RELOAD_AGAIN_NOTE };
  return { kind: "resume", run };
}

/** How long a page reload's pick-up waits for its quiet `st` reply before it starts anyway (nav-jump-loop-real-loops). */
// cap: safety wait for the agility answer
export const RELOAD_AGILITY_WAIT_MS = 5_000;
