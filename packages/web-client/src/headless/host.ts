import type { RoomHurtsFile } from "@lazarus/automation/nav/roomHurts";
import { HeadlessClient, type RunTally } from "./HeadlessClient.js";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import type { TravelStatus } from "@lazarus/automation/nav/travel";
import type { PlanAnswer, PlanAsk } from "./planner.js";
import { type PeopleHunting, personHunts, sharing } from "./spread.js";
import { readRunSpec } from "./runSpec.js";

/**
 * The engine-to-runner protocol (ADR-0027 decision 2): every offline character's loopback session is multiplexed over one
 * channel (a `worker_threads` MessagePort in production) by its session id. Frames are the engine's JSON protocol as-is.
 */
export type ToRunner =
  /** `account`: the character's account, for the settings sync (`HeadlessClient` `account`). */
  | { op: "open"; id: number; account?: string | null }
  | { op: "frame"; id: number; data: string }
  /** `spec` as the server stored it: read whole (`readRunSpec`) before it is played. */
  | { op: "start"; id: number; spec: unknown }
  | { op: "stop"; id: number; why: string }
  /** A bot without a plan waits where it is until its next `start`: it rests and fights back (`HeadlessClient.assist`). */
  | { op: "hold"; id: number; settings: Record<string, unknown> }
  /** The run ends: walk out of a room with monsters, then `quit` (ADR-0027 decision 4). */
  | { op: "wind"; id: number; why: string }
  | { op: "close"; id: number }
  /**
   * A loop plan from the planner worker (ADR-0029 decision 3). `id` numbers the ask, not a session. The bots ask through
   * it; the frame-lag bench (SYS-platform-beta/bots-planner-frame-lag-bench) drives it to load the planner beside runners.
   */
  | { op: "plan"; id: number; ask: PlanAsk }
  /** Where people hunt, once a minute (SYS-platform-beta/bots-yield-to-players); it replaces the last one. */
  | ({ op: "people" } & PeopleHunting)
  /**
   * SYS-platform-beta/offline-runner-map-after-publish: the page's map text again, after a publish changed the map. The
   * worker entry (`worker.ts`) parses it and calls `setMap`; characters opened after it, and their plans, use the new map.
   */
  | { op: "map"; navJson: { layout: string; nav: string; hurts?: string } };

export type FromRunner =
  | { op: "ready"; rooms: number; loops: number; destinations: number; startRooms: number | null }
  | { op: "send"; id: number; data: string }
  | { op: "status"; id: number; status: TravelStatus }
  | { op: "started"; id: number; refused: string | null }
  /** A person hunts the lap this session runs (after each `people`). */
  | { op: "taken"; id: number }
  /** What the run gained so far, sent when it changes (ADR-0027 decision 5: the engine keeps it for the return card). */
  | { op: "report"; id: number; report: RunTally }
  /** A debug line (`HeadlessClient` `trace`), sent only when the host was made with `trace` on. */
  | { op: "trace"; id: number; event: string; fields: Record<string, unknown> }
  | { op: "error"; id: number | null; message: string }
  /** Every 10 s from the worker entry: its loop delay and the 500 ms passes' cost (SYS-platform-beta/bots-perf-bench). */
  | { op: "lag"; runners: number; loopP99Ms: number; loopMaxMs: number; passAvgMs: number; passMaxMs: number }
  /** The answer to a `plan` ask: the planner's (with its time and whether the cache had it), or why it failed. */
  | { op: "planned"; id: number; answer: PlanAnswer | null; error?: string }
  /** The answer to a `map`: the new map's size (as `ready`), or why it was not taken (the old map stays). */
  | { op: "mapped"; size: { rooms: number; loops: number; destinations: number; startRooms: number | null } | null; error?: string };

type PlannerLike = { plan(ask: PlanAsk): Promise<PlanAnswer> };

/**
 * Hosts every offline character's `HeadlessClient` (one per session id). Transport-free: `post` is the channel back to the
 * engine; the worker entry (`worker.ts`) or a test feeds `receive` and calls `tick` every 500 ms.
 */
export class HeadlessHost {
  private readonly clients = new Map<number, HeadlessClient>();
  /** The last report sent per character, so only a change is posted. */
  private readonly reported = new Map<number, string>();
  /** The planner each character was opened with: it keeps the map it walks, so its plans come from that map too. */
  private readonly plannerOf = new Map<number, PlannerLike | null>();
  /** The server's last word on where people hunt. */
  private people: PeopleHunting = { need: 1, people: [] };

  constructor(
    private readonly post: (msg: FromRunner) => void,
    private graph: RoomGraph,
    private catalog: NavCatalog | null,
    private readonly now: () => number = Date.now,
    /** Post each character's debug lines (`op: "trace"`); off by default. */
    private readonly trace = false,
    /** The planner worker's client (`plannerClient.ts`); without one a `plan` ask is answered with an error. */
    private planner: PlannerLike | null = null,
    /** The rooms that hurt, for the bots' runs (`nav/roomHurts.ts`). */
    private hurts: RoomHurtsFile | null = null,
  ) {}

  /**
   * SYS-platform-beta/offline-runner-map-after-publish: a new map (and the planner built on it) for characters opened from
   * now on. A character already open keeps the map and planner it started with until its session closes (a run ends with a
   * quit, and the next run opens a new session), so no walk in progress changes maps under it.
   */
  setMap(graph: RoomGraph, catalog: NavCatalog | null, planner: PlannerLike | null, hurts: RoomHurtsFile | null = null): void {
    this.hurts = hurts;
    this.graph = graph;
    this.catalog = catalog;
    this.planner = planner;
  }

  /** The planners an open character still uses (the worker entry closes a replaced one only when none does). */
  plannersInUse(): Set<PlannerLike> {
    const used = new Set<PlannerLike>();
    for (const p of this.plannerOf.values()) if (p) used.add(p);
    return used;
  }

  get size(): number {
    return this.clients.size;
  }

  receive(msg: ToRunner): void {
    try {
      switch (msg.op) {
        case "open": {
          this.clients.get(msg.id)?.close();
          const id = msg.id;
          const planner = this.planner;
          this.plannerOf.set(id, planner);
          this.clients.set(id, new HeadlessClient({
            send: (data) => this.post({ op: "send", id, data }),
            graph: this.graph, catalog: this.catalog, hurts: this.hurts, now: this.now,
            onStatus: (status) => this.post({ op: "status", id, status }),
            account: msg.account ?? null,
            plan: planner ? (ask) => planner.plan(ask) : undefined,
            crowd: (rooms) => sharing(rooms, [...this.clients].filter(([other]) => other !== id).map(([, c]) => c.hunting)),
            taken: (rooms) => personHunts(rooms, this.people),
            trace: this.trace ? (event, fields) => this.post({ op: "trace", id, event, fields }) : undefined,
          }));
          break;
        }
        case "frame":
          this.clients.get(msg.id)?.receive(msg.data);
          break;
        case "start": {
          const client = this.clients.get(msg.id);
          const id = msg.id;
          const spec = readRunSpec(msg.spec); // the stored run read whole before it is played (offline-run-spec-unchecked)
          if (!client) this.post({ op: "started", id, refused: "No such session." });
          else if (!spec) this.post({ op: "started", id, refused: "The server could not read that run." });
          else client.start(spec, (refused) => this.post({ op: "started", id, refused }));
          break;
        }
        case "stop":
          this.clients.get(msg.id)?.stop(msg.why);
          break;
        case "hold":
          this.clients.get(msg.id)?.assist({ settings: msg.settings as never, monsters: {} });
          break;
        case "wind": {
          const client = this.clients.get(msg.id);
          client?.windDown(msg.why);
          if (client) this.postReport(msg.id, client);
          break;
        }
        case "plan": {
          const id = msg.id;
          if (!this.planner) this.post({ op: "planned", id, answer: null, error: "No planner." });
          else this.planner.plan(msg.ask).then(
            (answer) => this.post({ op: "planned", id, answer }),
            (err: unknown) => this.post({ op: "planned", id, answer: null, error: err instanceof Error ? err.message : String(err) }),
          );
          break;
        }
        case "close": {
          const client = this.clients.get(msg.id);
          // The last tallies first: the engine closes the report with them.
          if (client) this.postReport(msg.id, client);
          client?.close();
          this.clients.delete(msg.id);
          this.reported.delete(msg.id);
          this.plannerOf.delete(msg.id);
          break;
        }
        case "people":
          this.people = msg;
          for (const [id, c] of this.clients) if (c.hunting && personHunts(c.hunting, msg)) this.post({ op: "taken", id });
          break;
        case "map":
          break; // the worker entry parses it and calls setMap (worker.ts)
      }
    } catch (err) {
      // One character's fault stops that character's run, never the others' (ADR-0027 decision 2).
      // A plan ask's id numbers the ask, not a session: its fault stops no character.
      const id = "id" in msg && msg.op !== "plan" ? msg.id : null;
      if (id !== null) this.clients.get(id)?.stop("Autopilot stopped unexpectedly.");
      this.post({ op: "error", id, message: err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err) });
    }
  }

  private postReport(id: number, client: HeadlessClient): void {
    const report = client.report();
    const text = JSON.stringify(report);
    if (this.reported.get(id) === text) return;
    this.reported.set(id, text);
    this.post({ op: "report", id, report });
  }

  /** The runners' 500 ms timer. */
  tick(): void {
    for (const [id, client] of this.clients) {
      try {
        client.tick();
        this.postReport(id, client);
      } catch (err) {
        client.stop("Autopilot stopped unexpectedly.");
        this.post({ op: "error", id, message: err instanceof Error ? err.message : String(err) });
      }
    }
  }
}
