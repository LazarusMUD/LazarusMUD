/**
 * The offline run report (ADR-0027 decision 5, amended s353): what a run gained, its deaths and why it stopped, kept per
 * character (character_settings part `offline-report`) and shown as a card before the player is back in the game. The
 * tallies come from the headless client's own session counts (web-client `headless/HeadlessClient.ts` `RunTally`): only what
 * the character saw in the game's output. The engine adds the times, the levels, the lives left and why it stopped.
 */
import type { OfflineReport, RunDeath, RunTally } from "@lazarus/protocol/offlineCard";

export const EMPTY_TALLY: RunTally = { xp: 0, kills: 0, copper: 0, items: {}, deaths: [] };

/**
 * Offline play never starts on a character's last life (owner s353 note, ADR-0027 decision 4's lives floor): a death there
 * deletes the character, and no one is watching.
 */
export const OFFLINE_LIVES_FLOOR = 1;
export const LAST_LIFE_REFUSAL = "Autopilot needs more than one life left.";
/** The `go` refusal and status reason when the sysop has OFFPLAY off (the player-facing name is Autopilot, owner s477). */
export const AUTOPILOT_OFF = "Autopilot is off on this server.";

/** Seconds a stop may take to walk out and `quit` before the server hangs the character up (decision 4). */
export const WIND_DOWN_TICKS = 60;

/** Why a run ended when the server never wrote one: the process stopped with the run going. */
/** The card's reason when the sysop stops a run from the console (SYS-platform-beta/offline-console). */
export const OFFLINE_SYSOP_STOP = "The sysop stopped the run.";
export const LOST_RUN_WHY = "The server stopped while the run was going.";

export function newReport(target: string, at: string, level: number, lives: number): OfflineReport {
  return { ...EMPTY_TALLY, items: {}, deaths: [], target, startedAt: at, endedAt: null, why: "", quit: false, levelFrom: level, levelTo: level, livesLeft: lives, seen: false };
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** A tally from the worker, checked field by field (a malformed one counts nothing). */
export function readTally(raw: unknown): RunTally {
  const r = (raw ?? {}) as Partial<Record<keyof RunTally, unknown>>;
  const items: Record<string, number> = {};
  if (r.items && typeof r.items === "object") for (const [k, v] of Object.entries(r.items)) if (num(v) > 0) items[k] = num(v);
  const deaths = Array.isArray(r.deaths)
    ? r.deaths.slice(0, 20).map((d) => {
        const x = (d ?? {}) as Partial<Record<keyof RunDeath, unknown>>;
        return {
          room: String(x.room ?? ""), roomName: String(x.roomName ?? ""), fighting: String(x.fighting ?? ""), killedBy: String(x.killedBy ?? ""),
          gear: Array.isArray(x.gear) ? x.gear.slice(0, 40).map(String) : [], at: num(x.at),
        };
      })
    : [];
  return { xp: num(r.xp), kills: num(r.kills), copper: num(r.copper), items, deaths };
}

/** A stored report, or null when there is none or it can't be read. One left open by a stopped process reads as ended. */
export function parseReport(text: string | null): OfflineReport | null {
  if (text === null) return null;
  try {
    const r = JSON.parse(text) as Partial<OfflineReport>;
    if (typeof r.startedAt !== "string") return null;
    return {
      ...readTally(r), target: String(r.target ?? ""), startedAt: r.startedAt,
      endedAt: typeof r.endedAt === "string" ? r.endedAt : r.startedAt, why: typeof r.endedAt === "string" ? String(r.why ?? "") : LOST_RUN_WHY,
      quit: r.quit === true, levelFrom: num(r.levelFrom), levelTo: num(r.levelTo), livesLeft: num(r.livesLeft), seen: r.seen === true,
      ...(r.leftIn && typeof r.leftIn === "object"
        ? { leftIn: { ...(typeof r.leftIn.room === "string" ? { room: r.leftIn.room } : {}), roomName: String(r.leftIn.roomName ?? ""), hp: num(r.leftIn.hp), maxHp: num(r.leftIn.maxHp) } }
        : {}),
    };
  } catch {
    return null;
  }
}
