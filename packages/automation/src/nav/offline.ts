import type { NavCatalog } from "./catalog.js";
import type { Destination } from "./destinations.js";
import { openSideOf } from "./families.js";
import type { LoopEntry } from "./loops.js";
import type { OneWayChoice } from "./routeJumps.js";
import type { LootTrade, MonsterRule, TravelSettings } from "./travel.js";

/**
 * Autopilot (offline play, ADR-0027 decision 3 amended s477, `SYS-platform-beta/offline-intentional-only`): the run the tab
 * is playing, in the form the server's own runner takes, and the `go` that hands it over.
 */
export interface OfflineRunSpec {
  pick:
    | { kind: "destination"; id: string }
    | { kind: "place"; entry: Destination }
    | { kind: "loop"; id: string; side?: LoopSide }
    | { kind: "saved-loop"; id: string; side?: LoopSide };
  settings: TravelSettings;
  monsters: Record<string, MonsterRule>;
  loot: string[];
  lootLimits: Record<string, number>;
  /** The Loot rows' Sell Over / Restock To / Restock At (automation-item-economy); absent = none. */
  lootTrade?: Record<string, LootTrade>;
  /** The one-way choice the player made on the confirmation (`nav/route.ts` withOneWay); absent = none asked. */
  oneWay?: OneWayChoice;
  /** The player's yes to a way through deadly rooms, given at the run's start (`TravelRunner.deadlyOk`, way-round-every-trip); absent = not given. */
  deadlyOk?: true;
  /**
   * The rooms Skip the Boss left off this loop's lap (`nav/skipBoss.ts` bossLap; skip-boss-own-room): the pick names the whole
   * loop, so the server's runner leaves the same rooms out. Absent = the whole lap.
   */
  skipRooms?: string[];
  /**
   * The lap the tab's run is on when it is handed over (`TravelStatus.lap`), so the server's runner goes on counting toward
   * a laps limit instead of starting it over (SYS-platform-beta/away-handover-laps-limit-overrun). Absent (a spec stored
   * before the field) = lap 1: `startLap`.
   */
  lap?: number;
  /** The last light the character carried in this run (`TravelStatus.light`), so the server's runner buys a lost one back; absent = never had one. */
  light?: string;
}

/** The light a saved or handed-over run had; anything but a name reads as never had one (an old record). */
export function runLight(spec: { light?: unknown }): string | undefined {
  return typeof spec.light === "string" && spec.light ? spec.light : undefined;
}

/** The lap a handed-over run starts on: the spec's lap when it is a whole number from 1, else 1 (an old spec has none). */
export function startLap(spec: { lap?: unknown }): number {
  const lap = spec.lap;
  return typeof lap === "number" && Number.isInteger(lap) && lap > 0 ? lap : 1;
}

/** The server's word on the allowance (`op: "status"`). */
export interface OfflineStatus {
  allowed: boolean;
  unlimited: boolean;
  bankSec: number;
  capSec: number;
  /** Why autopilot is not available, when the server says (`allowed` false). */
  reason?: string;
  /** This socket took back its own held character (a reload inside the reconnect grace): `nav/reloadResume.ts`. */
  rejoined?: boolean;
}

/**
 * Which side of a loop through a gate the run walks (SYS-platform-beta/nav-loop-open-side-offline): `open` = the loop's open
 * side, which the page planned because the character can't meet the gate (owner s761 "Fall back to open loop"; families.ts
 * `withOpenSide`). Absent = the whole loop, as planned.
 */
export type LoopSide = "open";

/** A catalogue entry is sent by id; a loop the player saved or a room tapped on the map is not in the catalogue. */
export function buildRunSpec(
  p: { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry; openSide?: string },
  catalog: Pick<NavCatalog, "destinations" | "loops"> | null,
  mine: { settings: TravelSettings; monsters: Record<string, MonsterRule>; loot: string[]; lootLimits: Record<string, number>; lootTrade?: Record<string, LootTrade> },
  oneWay?: OneWayChoice,
  skipRooms: readonly string[] = [],
  deadlyOk = false,
): OfflineRunSpec {
  let pick: OfflineRunSpec["pick"];
  if (p.kind === "loop") {
    // A plan that fell back to the open side carries the gate's reason (`withOpenSide`), and a run rebuilt from a pick that
    // named it carries the side's entry (a catalogue loop that has an open side, run without one): either way the run names
    // that side, so Autopilot, a reload and the headless runner walk the same rooms the player confirmed.
    const listed = catalog?.loops.find((l) => l.id === p.entry.id);
    const open = p.openSide !== undefined || (!!listed?.why?.family?.openSide && !p.entry.why?.family?.openSide);
    pick = { kind: listed ? "loop" : "saved-loop", id: p.entry.id, ...(open ? { side: "open" as const } : {}) };
  } else {
    pick = catalog?.destinations.some((d) => d.id === p.entry.id) ? { kind: "destination", id: p.entry.id } : { kind: "place", entry: p.entry };
  }
  return { pick, settings: mine.settings, monsters: mine.monsters, loot: mine.loot, lootLimits: mine.lootLimits, ...(mine.lootTrade && Object.keys(mine.lootTrade).length ? { lootTrade: mine.lootTrade } : {}), ...(oneWay ? { oneWay } : {}), ...(deadlyOk ? { deadlyOk: true as const } : {}), ...(skipRooms.length ? { skipRooms: [...skipRooms] } : {}) };
}

/** A run's pick as the server holds it; the headless runner may also carry a saved loop whole. */
export type RunPick = OfflineRunSpec["pick"] | { kind: "saved-loop"; entry: LoopEntry; side?: LoopSide };

/**
 * The plan a pick names (the headless runner and a page reloaded inside the grace both rebuild a run from it): a catalogue
 * entry by id, a tapped place whole, a saved loop by id from `saved` (or whole). A loop picked on its open side (`LoopSide`)
 * comes back as that side (`openSideOf`), never as the whole loop through the gate. Why, when it is gone.
 */
export function planOfPick(
  pick: RunPick,
  catalog: Pick<NavCatalog, "destinations" | "loops"> | null,
  saved: readonly LoopEntry[],
): { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry } | { why: string } {
  if (pick.kind === "place") return { kind: "destination", entry: pick.entry };
  const entry = pick.kind === "saved-loop"
    ? ("entry" in pick ? pick.entry : saved.find((l) => l.id === pick.id))
    : pick.kind === "loop"
      ? catalog?.loops.find((l) => l.id === pick.id)
      : catalog?.destinations.find((d) => d.id === pick.id);
  if (!entry) return { why: pick.kind === "saved-loop" ? "That saved loop is gone." : `No ${pick.kind} "${"id" in pick ? pick.id : ""}" in the catalogue.` };
  if (pick.kind === "destination") return { kind: "destination", entry: entry as Destination };
  if (pick.side !== "open") return { kind: "loop", entry: entry as LoopEntry };
  // A catalogue rebuilt since the run started may have dropped the open side: stop with why rather than walk to the gate.
  const open = openSideOf(entry as LoopEntry);
  return open ? { kind: "loop", entry: open } : { why: "That loop no longer has a way that skips its gate." };
}

/** Reads a server frame; null unless it is an `offline` status, refusal or `started`. */
export function parseOfflineMessage(data: unknown): { op: "status"; status: OfflineStatus } | { op: "refused"; reason: string } | { op: "started" } | null {
  if (typeof data !== "string" || !data.includes('"offline"')) return null;
  try {
    const m = JSON.parse(data);
    if (m?.type !== "offline") return null;
    if (m.op === "status") {
      return {
        op: "status",
        status: { allowed: !!m.allowed, unlimited: !!m.unlimited, bankSec: Number(m.bankSec) || 0, capSec: Number(m.capSec) || 0, ...(typeof m.reason === "string" && m.reason ? { reason: m.reason } : {}), ...(m.rejoined === true ? { rejoined: true } : {}) },
      };
    }
    if (m.op === "refused") return { op: "refused", reason: typeof m.reason === "string" ? m.reason : "Autopilot could not start." };
    if (m.op === "started") return { op: "started" };
  } catch {
    // Not ours.
  }
  return null;
}

/** "2 h 10 min of Autopilot time" / "Autopilot time: no limit": the allowance in plain words (§6 glossary, owner pick A2 s707). */
export function allowanceText(s: Pick<OfflineStatus, "unlimited" | "bankSec">): string {
  if (s.unlimited) return "Autopilot time: no limit";
  const min = Math.floor(Math.max(0, s.bankSec) / 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  const t = h > 0 ? (m > 0 ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
  return `${t} of Autopilot time`;
}

/**
 * The plain line for a control that cannot be shown (`SYS-platform-beta/offline-checkbox-missing`): the control is never
 * hidden without a word. Null when autopilot is available.
 */
export function unavailableText(status: Pick<OfflineStatus, "allowed" | "reason"> | null): string | null {
  if (!status) return "Checking if Autopilot is available.";
  if (status.allowed) return null;
  return status.reason || "Autopilot is not available.";
}

/**
 * Autopilot (owner s477; named owner s699): the player hands the running trip or loop to the server, which takes it over at once
 * (`go`; answered with `started`, then the link closes, or `refused`). Nothing is armed ahead and a dropped link never hands
 * over. `send` is one JSON frame on the character's socket.
 */
export class OfflineSession {
  /**
   * What the run does when a player attacks (SYS-platform-beta/offline-pvp-response, owner s354): "run" walks back the way
   * it came (or to a calm room next door) and quits; "fight" fights back at that player only. Set in the autopilot sheet;
   * each sheet opens on "run".
   */
  onAttack: "run" | "fight" = "run";
  status: OfflineStatus | null = null;
  note: string | null = null;
  /** `go` is sent and unanswered (the sheet's button waits). */
  going = false;
  private spec: OfflineRunSpec | null = null;
  private running = false;
  /** The lap the run is on (`setLap`), sent with `go` past lap 1 (absent reads as 1). */
  private lap = 1;
  private light: string | undefined;

  constructor(private readonly send: (frame: object) => void, private readonly changed: () => void = () => {}) {}

  ask(): void {
    this.send({ type: "offline", op: "get" });
  }

  /** Asks the server for the allowance again (a run starts, the page comes back to the front, the sheet opens). */
  refresh(): void {
    this.send({ type: "offline", op: "get" });
  }

  /** Autopilot can take this run now: a run is going, the server allows it and time is banked (or there is no limit). */
  get canGo(): boolean {
    const st = this.status;
    return this.running && this.spec !== null && !!st?.allowed && (st.unlimited || st.bankSec > 0);
  }

  /** A run starts, or a stopped one resumes: the run autopilot would take. */
  /**
   * The run's settings, rules and item list edited while it goes on (SYS-platform-beta/run-settings-live): Start autopilot
   * hands over these, not the ones the run started with.
   */
  retune(change: Omit<OfflineRunSpec, "pick">): void {
    if (this.spec) this.spec = { ...this.spec, ...change };
  }

  begin(spec: OfflineRunSpec): void {
    this.spec = spec;
    this.running = true;
    this.note = null;
    this.changed();
  }

  /** The runner's running flag changed. */
  setRunning(running: boolean): void {
    if (this.running === running) return;
    this.running = running;
    this.changed();
  }

  /** The runner's lap changed (`TravelStatus.lap`): Start autopilot hands over this lap, not lap 1. */
  setLap(lap: number | undefined): void {
    this.lap = startLap({ lap });
  }

  /** The last light carried (`TravelStatus.light`), handed over with the lap. */
  setLight(light: string | undefined): void {
    this.light = light;
  }

  setOnAttack(choice: "run" | "fight"): void {
    if (this.onAttack === choice) return;
    this.onAttack = choice;
    this.changed();
  }

  /** The sheet opened: a fresh answer to an attack, no old refusal. */
  openSheet(): void {
    this.onAttack = "run";
    this.note = null;
    this.refresh();
    this.changed();
  }

  /** Start autopilot: hands this run over. False when there is no run to hand over or a `go` is already waiting. */
  go(): boolean {
    if (!this.spec || !this.running || this.going) return false;
    this.send({ type: "offline", op: "go", spec: { ...this.spec, settings: { ...this.spec.settings, playerAttacked: this.onAttack === "fight" ? "fight" : "stop" }, ...(this.lap > 1 ? { lap: this.lap } : {}), ...(this.light ? { light: this.light } : {}) } });
    this.going = true;
    this.note = null;
    this.changed();
    return true;
  }

  onServer(msg: NonNullable<ReturnType<typeof parseOfflineMessage>>): void {
    if (msg.op === "status") this.status = msg.status;
    else if (msg.op === "refused") {
      this.going = false;
      this.note = msg.reason;
    } else this.going = false; // `started`: the connection goes back to the picker (useGameConnection)
    this.changed();
  }
}
