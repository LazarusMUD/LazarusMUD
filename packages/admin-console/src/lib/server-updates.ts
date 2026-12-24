// SYS-platform-beta/update-command: the shape of the console's `update` topic (engine admin/console.ts updateView) and the
// two readings of it the console makes: the Updates card and the top bar's Update chip (SYS-platform-beta/console-update-chip,
// s454: the chip read an `available` field the server never sent, so it never showed).
import { isStep, stepPercent, type Step } from "./server-backups";
import { plural } from "./format";
import { arrOf, either, isBool, isStr, lit, nul, opt, optNul, shape, type Guard } from "./reply";

/** `edgeMoves` (SYS-platform-beta/edge-pin-compose-drift): installing it also recreates the connection server (deploy/update.mjs). */
export interface Latest { tag: string; ready?: boolean; kind?: string; notes?: string; missing: string[]; edgeMoves?: boolean }
const isLatest: Guard<Latest> = shape({ tag: isStr, ready: opt(isBool), kind: opt(isStr), notes: opt(isStr), missing: arrOf(isStr), edgeMoves: opt(isBool) });
/** The Updates card's restart words for a ready release: client-only, the game server, and the connection server when it moves. */
export function restartNote(l: Latest): string {
  if (l.kind === "client") return "It changes only the web page, with no restart.";
  return l.edgeMoves
    ? "It needs a restart of the game server, and it restarts the connection server once: players reconnect on their own."
    : "It needs a restart of the game server.";
}
/** deploy/update.mjs newState (update.json / prepare.json): a prepare has no `from` (null); startedAt and endedAt are null until set. */
export interface UpdateRun { status: string; interrupted?: boolean; kind?: string; from: string | null; tag: string | null; message: string; steps: Step[]; startedAt?: string | null; endedAt?: string | null }
const isUpdateRun: Guard<UpdateRun> = shape({ status: isStr, interrupted: opt(isBool), kind: opt(isStr), from: nul(isStr), tag: nul(isStr), message: isStr, steps: arrOf(isStep), startedAt: optNul(isStr), endedAt: optNul(isStr) });
/**
 * `rollbackInfo` in deploy/update.mjs: can the last update be undone, and how ("code" keeps the players' progress; "restore"
 * loses play since the update; "world" keeps the players' progress and loses world edits since the update,
 * SYS-platform-beta/editor-content-undo-schema).
 */
export type RollbackMode = "code" | "restore" | "world";
export type Rollback = { available: false; reason?: string } | { available: true; from: string; tag: string; kind: string; mode: RollbackMode; at?: string | null };
/** SYS-platform-beta/update-prebuild-map-data: prepare.json (deploy/update.mjs `prepare`), the same shape as the run. */
export type PrepareRun = UpdateRun
const isRollback: Guard<Rollback> = either(
  shape({ available: lit(false), reason: opt(isStr) }),
  shape({ available: lit(true), from: isStr, tag: isStr, kind: isStr, mode: lit("code", "restore", "world"), at: optNul(isStr) }),
);
const isPrepareRun: Guard<PrepareRun> = shape({
  status: isStr, interrupted: opt(isBool), kind: opt(isStr), from: nul(isStr), tag: nul(isStr), message: isStr, steps: arrOf(isStep),
  startedAt: optNul(isStr), endedAt: optNul(isStr),
});
export interface UpdateView {
  configured?: boolean;
  run?: UpdateRun | null;
  prepare?: PrepareRun | null;
  /**
   * SYS-platform-beta/host-maintenance-restart: deploy/host-restart.mjs's record, null when not set up here. Checked on its
   * own by the card (server-hostrestart.ts isHostRestartView), so a record from another version never blanks the Updates card.
   */
  hostRestart?: unknown;
  check?: { ok: boolean; current?: string | null; latest?: Latest | null; problems?: string[]; rollback?: Rollback } | null;
}
export const isUpdateView: Guard<UpdateView> = shape({
  configured: opt(isBool), run: optNul(isUpdateRun), prepare: optNul(isPrepareRun), hostRestart: (_v): _v is unknown => true,
  check: optNul(shape({ ok: isBool, current: optNul(isStr), latest: optNul(isLatest), problems: opt(arrOf(isStr)), rollback: opt(isRollback) })),
});

/** An update is running now (a "running" record whose process ended is not). */
export const updateBusy = (v: UpdateView | null | undefined): boolean => !!(v?.run && v.run.status === "running" && !v.run.interrupted);
/** The last update or go-back did not finish as asked (failed, put the old version back, or its process ended): the card says so in red. */
export const runFailed = (r: UpdateRun | null | undefined): boolean => !!r && (r.interrupted === true || r.status === "failed" || r.status === "rolled-back");

/** The newest release when its files are all here (the check said ready), else null. */
export const readyLatest = (v: UpdateView | null | undefined): Latest | null => (v?.check?.latest?.ready ? v.check.latest : null);

/** The top bar's Update chip: the ready tag, hidden while an update runs. */
export const updateChipTag = (v: UpdateView | null | undefined): string | null => (updateBusy(v) ? null : readyLatest(v)?.tag ?? null);

/** The Go Back button: the version before the last update and which case applies, or null when none is kept (or a job runs). */
export function rollbackOffer(v: UpdateView | null | undefined): { to: string; mode: RollbackMode; engine: boolean } | null {
  const r = v?.check?.rollback;
  if (updateBusy(v) || !r || !r.available) return null;
  return { to: r.from, mode: r.mode, engine: r.kind !== "client" };
}

/** The confirm for Go Back: one idea per sentence, and it says plainly which case applies. */
export function rollbackConfirm(o: { to: string; mode: RollbackMode; engine: boolean }, minutes: number): string {
  if (!o.engine) return `Go Back to ${o.to}?\n\nOnly the web page changes: the game keeps running, and players see the old page when they reload.`;
  const warn = minutes ? `Players are warned, and the game closes in ${plural(minutes, "minute")}.` : "The game closes now, with no warning.";
  const case_ = {
    code: "Players keep their progress.",
    restore: "Players lose everything they did since the update. They are put back as they were before the update, and the newer player data is kept aside.",
    world: "Players keep their progress, but world edits published since the update will be lost. The world is put back as it was before the update, and the newer world data is kept aside.",
  }[o.mode];
  return `Go Back to ${o.to}?\n\n${case_}\n\nThe players are backed up first. ${warn} The game opens again once ${o.to} answers, and the console restarts at the end.`;
}

/** The Updates card's line under a ready release about its background prepare; null for another tag or no record. */
export interface CardNote { text: string; bad: boolean }
/** A line on the Updates card; `bad` lines show as errors (red, role="alert"), never in the muted grey of routine notes. */
export function prepareNote(v: UpdateView | null | undefined): CardNote | null {
  const p = v?.prepare;
  const tag = readyLatest(v)?.tag;
  if (!p || !tag || p.tag !== tag) return null;
  const steps = p.steps || [];
  const ok = (text: string | null | undefined): CardNote | null => (text ? { text, bad: false } : null);
  if (p.status === "running" && !p.interrupted) {
    const cur = steps.find((s) => s.state === "running") || steps.find((s) => s.state === "waiting");
    return ok(`Preparing the update: ${cur ? `${cur.name}${stepPercent(cur)}` : "starting"}…`);
  }
  if (p.status === "done") {
    const last = steps[steps.length - 1];
    if (last?.state === "done") return ok("Prepared: the switch will be quick.");
    if (last?.state === "skipped" && last.detail) return ok(last.detail);
    return ok(p.message);
  }
  if (p.status === "failed") {
    const bad = steps.find((s) => s.state === "failed");
    return { text: `Could not prepare it: ${bad?.detail || p.message || "the update will do it when you press Update."}`, bad: true };
  }
  return null; // an interrupted prepare says nothing: the switch builds the map data as before
}
