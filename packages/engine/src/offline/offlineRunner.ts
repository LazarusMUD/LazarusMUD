import { Worker } from "node:worker_threads";
import { existsSync } from "node:fs";
import { bundlePath, FROM_SOURCE, freshBundles } from "../platform/workerBundles.js";
import { LoopbackSocket } from "./loopbackSocket.js";
import { trackWorker } from "../platform/threadStats.js";
import { readTally } from "./offlineReport.js";
import type { RunTally } from "@lazarus/protocol/offlineCard";
import type { PeopleHunting } from "../platform/bots/hunters.js";

/**
 * The offline runner host (ADR-0027 decision 2): one shared `worker_threads` worker runs the browser's own client modules
 * (web-client `src/headless/`, bundled as `dist/headless-worker.mjs`) for every offline character. Each character is a
 * loopback session in the engine; its frames cross the worker's port tagged by a runner id. A runner fault stays in the
 * worker; if the worker dies, every offline character is hung up (a forced hang-up, decision 4) and the next `open`
 * starts a fresh worker.
 *
 * The protocol mirrors web-client `headless/host.ts` (`ToRunner` / `FromRunner`); the engine's `tsc` build never imports
 * web-client sources, so the shapes are restated here.
 */

/** A run the headless client plays (web-client `headless/HeadlessClient.ts` `RunSpec`), passed through as data. */
export type RunSpec = Record<string, unknown> & { pick: { kind: string; [field: string]: unknown } };

export interface RunnerStatus {
  running: boolean;
  target: string;
  kind: string;
  stepsLeft: number;
  lap: number;
  note: string;
}

type FromRunner =
  | { op: "ready"; rooms: number; loops: number; destinations: number; startRooms: number | null }
  | { op: "send"; id: number; data: string }
  | { op: "status"; id: number; status: RunnerStatus }
  | { op: "started"; id: number; refused: string | null }
  | { op: "taken"; id: number }
  | { op: "report"; id: number; report: unknown }
  | { op: "error"; id: number | null; message: string }
  | { op: "trace"; id: number; event: string; fields: Record<string, unknown> }
  | { op: "lag"; runners: number; loopP99Ms: number; loopMaxMs: number; passAvgMs: number; passMaxMs: number }
  | { op: "planned"; id: number; answer: PlanAnswer | null; error?: string }
  | { op: "mapped"; size: MapSize | null; error?: string };

/** A map as the worker reports it: rooms, catalogue loops, destinations, and the start pocket's hunting rooms (null: the world has no pocket). */
export type MapSize = { rooms: number; loops: number; destinations: number; startRooms: number | null };

/**
 * A loop plan ask and answer (web-client `headless/planner.ts` `PlanAsk` / `PlanAnswer`, ADR-0029 decision 3), passed
 * through as data: the request (band, area, budget), the start room and what the client knows of the traveller.
 */
export type PlanAsk = Record<string, unknown> & { req: Record<string, unknown>; here: string; who: Record<string, unknown> };
export interface PlanAnswer {
  result: unknown[] | { why: string };
  source: "hit" | "plan" | "exact";
  ms: number;
}

/** The worker's 10 s health line (SYS-platform-beta/bots-perf-bench): its loop delay and its 500 ms passes' cost. */
export type RunnerLag = Omit<Extract<FromRunner, { op: "lag" }>, "op">;

export interface OfflineRunnerOptions {
  /** The operator's game-data folder (the map and catalogue are built from it, as the client build does). */
  dataDir: string;
  /** The bundled worker; default `dist/headless-worker.mjs` beside the engine's build. */
  workerPath?: string;
  /** The runners' timer (the browser's 500 ms). */
  tickMs?: number;
  /** A test engine's speed (SYS-platform-beta/test-rig-speed); the worker's game clock runs this much faster. Default 1. */
  gameSpeed?: number;
  /** A runner fault or a worker death, for the log. */
  onError?(message: string, id: number | null): void;
  /** Debug lines from the runners (each room, command and wind-down step); with it the worker sends them, else not. */
  onTrace?(id: number, event: string, fields: Record<string, unknown>): void;
  /** The worker's 10 s health line, for the metrics (ADR-0029 measurement gate). */
  onLag?(lag: RunnerLag): void;
  /**
   * SYS-platform-beta/bots-planner-worker-memory: the built map text (the page's `/data/rooms-layout.json` + `nav.json`,
   * from `ClientGameData`). The runner and planner workers parse it instead of the data folder; null: the runner worker builds from `dataDir` and hands its build to the planner.
   */
  navJson?(): Promise<{ layout: string; nav: string; hurts?: string } | null>;
}

/** One offline character's channel: the engine-side socket, and its last run status. */
export interface OfflineHandle {
  readonly id: number;
  readonly socket: LoopbackSocket;
  status: RunnerStatus | null;
  /** Called on every runner status (a lap, a stop and why). */
  onStatus?: (status: RunnerStatus) => void;
  /** A person hunts the loop this run is on (bots-yield-to-players), said again each minute it stays so. */
  onTaken?: () => void;
  /** What the run gained so far (ADR-0027 decision 5), the worker's latest; null before its first. */
  report: RunTally | null;
  onReport?: (report: RunTally) => void;
}

/** The bundled worker in `dist/`; an engine run from source rebuilds it at the first boot (workerBundles.ts). */
export const DEFAULT_WORKER_PATH = bundlePath("headless-worker.mjs");

export class OfflineRunner {
  private worker: Worker | null = null;
  private ready: Promise<MapSize> | null = null;
  /** The start pocket's hunting rooms on the map the worker holds; undefined until it has one (governor.ts `newBotLimit`). */
  startRooms: number | null | undefined = undefined;
  private readonly handles = new Map<number, OfflineHandle>();
  /** A handle's starts waiting for the worker's answer, oldest first: it answers each, in order (a replaced start first). */
  private readonly starts = new Map<number, ((refused: string | null) => void)[]>();
  private readonly plans = new Map<number, { resolve: (a: PlanAnswer) => void; reject: (e: Error) => void }>();
  private nextPlan = 1;
  private nextId = 1;
  private closing = false;
  /** Bumped by each boot and close: a boot still waiting for its map text after a close never starts a worker. */
  private bootGen = 0;
  /** The map text the worker holds (null: it built from the folder), so an unchanged refresh sends nothing. */
  private sentMap: { layout: string; nav: string; hurts?: string } | null = null;
  /** `map` sends waiting for the worker's `mapped`, oldest first. */
  private readonly mapping: ((size: MapSize | null) => void)[] = [];
  /** refreshMap calls run one after another, so two publishes' texts reach the worker in order. */
  private mapChain: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: OfflineRunnerOptions) {}

  /** Offline characters attached now. */
  get size(): number {
    return this.handles.size;
  }

  /** Starts the worker if it isn't running; resolves once it has built its map (what it loaded). */
  boot(): Promise<MapSize> {
    if (this.ready) return this.ready;
    const path = this.opts.workerPath ?? DEFAULT_WORKER_PATH;
    // SYS-platform-beta/bots-worker-bundle-stale: from source, the default bundle is rebuilt first (it may not exist yet).
    const rebuild = !this.opts.workerPath && FROM_SOURCE;
    if (!rebuild && !existsSync(path)) return Promise.reject(new Error(`offline runner: ${path} not built (pnpm build)`));
    this.closing = false;
    const gen = ++this.bootGen;
    const ready: Promise<MapSize> = (async () => {
      if (rebuild) {
        await freshBundles();
        if (!existsSync(path)) throw new Error(`offline runner: ${path} not built (pnpm build)`);
      }
      const navJson = this.opts.navJson ? await this.opts.navJson().catch(() => null) : null;
      if (gen !== this.bootGen) throw new Error("offline runner: closed while starting");
      this.sentMap = navJson;
      const worker = new Worker(path, {
        name: "offline", // vps-engine-cpu-episodes: the profile's file name
        workerData: { dataDir: this.opts.dataDir, navJson, tickMs: this.opts.tickMs ?? 500, trace: !!this.opts.onTrace, gameSpeed: this.opts.gameSpeed ?? 1 },
      });
      this.worker = worker;
      trackWorker("offline", worker); // vps-engine-cpu-episodes
      const booted = new Promise<MapSize>((resolve, reject) => {
        worker.once("error", reject);
        worker.on("message", (msg: FromRunner) => {
          if (msg.op === "ready") {
            this.startRooms = msg.startRooms;
            resolve({ rooms: msg.rooms, loops: msg.loops, destinations: msg.destinations, startRooms: msg.startRooms });
          }
          else this.fromWorker(msg);
        });
      });
      worker.on("error", (err) => this.opts.onError?.(`worker died: ${err instanceof Error ? err.message : String(err)}`, null));
      worker.on("exit", () => this.workerGone());
      return booted;
    })();
    this.ready = ready;
    return ready;
  }

  /**
   * Opens a loopback connection for one character (of `account`): the returned socket is handed to `GameServer.connectLocal` (or, at a
   * handover, takes the session's place). Every frame the engine sends it reaches the character's headless client.
   */
  async open(account: string | null = null): Promise<OfflineHandle> {
    await this.boot();
    const id = this.nextId++;
    const socket = new LoopbackSocket((data) => this.worker?.postMessage({ op: "frame", id, data }));
    const handle: OfflineHandle = { id, socket, status: null, report: null };
    this.handles.set(id, handle);
    // The account lets the runner load and save the character's stores through the tab's settings sync.
    this.worker?.postMessage({ op: "open", id, account });
    // The engine closed the session (quit, a kick, cleanup): the runner lets the character go.
    socket.onClose(() => this.release(id));
    return handle;
  }

  /** Starts a run on an open character; resolves with why the runner refused it, or null. */
  start(handle: OfflineHandle, spec: RunSpec): Promise<string | null> {
    if (!this.handles.has(handle.id) || !this.worker) return Promise.resolve("The character isn't attached.");
    return new Promise((resolve) => {
      const q = this.starts.get(handle.id);
      if (q) q.push(resolve); else this.starts.set(handle.id, [resolve]);
      this.worker?.postMessage({ op: "start", id: handle.id, spec });
    });
  }

  stop(handle: OfflineHandle, why: string): void {
    this.worker?.postMessage({ op: "stop", id: handle.id, why });
  }

  /** A bot without a plan waits where it is, resting and fighting back, until its next `start`. */
  hold(handle: OfflineHandle, settings: Readonly<Record<string, unknown>>): void {
    this.worker?.postMessage({ op: "hold", id: handle.id, settings });
  }

  /** Tells a running worker where people hunt; it answers with `onTaken` for each run on such a loop. */
  people(hunting: PeopleHunting): void {
    this.worker?.postMessage({ op: "people", ...hunting });
  }

  /** The run ends as a player leaves: walk out of a room with monsters, then `quit` (ADR-0027 decision 4). */
  wind(handle: OfflineHandle, why: string): void {
    this.worker?.postMessage({ op: "wind", id: handle.id, why });
  }

  /**
   * Asks the planner worker for loops (ADR-0029 decision 3): the runner worker starts it on the first ask, and it plans one
   * ask at a time off the runners' thread. Rejects with the planner's error, or when the worker goes.
   */
  async plan(ask: PlanAsk): Promise<PlanAnswer> {
    await this.boot();
    const id = this.nextPlan++;
    return new Promise((resolve, reject) => {
      this.plans.set(id, { resolve, reject });
      this.worker?.postMessage({ op: "plan", id, ask });
    });
  }

  /**
   * SYS-platform-beta/offline-runner-map-after-publish: after a publish rebuilt the page's map text (index.ts onApplied ->
   * ClientGameData.refresh), hands the new text to the running worker: characters opened from then on, and their plans,
   * use the new map; one already on a run finishes it on the old one. Resolves with the new map's size, or null when
   * nothing was sent (no worker yet: its boot reads the new text; no text; the text the worker already holds) or the worker
   * refused it (logged through onError, the old map stays). Off the game loop: the worker parses on its own thread.
   */
  refreshMap(): Promise<MapSize | null> {
    const run = this.mapChain.then(() => this.sendMap());
    this.mapChain = run.catch(() => undefined);
    return run;
  }

  private async sendMap(): Promise<MapSize | null> {
    if (!this.opts.navJson || !this.ready) return null;
    if (!(await this.ready.then(() => true, () => false)) || !this.worker) return null;
    const text = await this.opts.navJson().catch(() => null);
    const worker = this.worker;
    if (!text || !worker) return null;
    if (this.sentMap && this.sentMap.layout === text.layout && this.sentMap.nav === text.nav && this.sentMap.hurts === text.hurts) return null;
    this.sentMap = text;
    return new Promise((resolve) => {
      this.mapping.push(resolve);
      worker.postMessage({ op: "map", navJson: text });
    });
  }

  /** Ends the worker; every attached character is hung up. */
  async close(): Promise<void> {
    this.closing = true;
    this.bootGen++;
    const worker = this.worker;
    this.worker = null;
    this.ready = null;
    for (const h of [...this.handles.values()]) h.socket.terminate();
    if (worker) await worker.terminate();
  }

  private release(id: number): void {
    if (!this.handles.delete(id)) return;
    for (const r of this.starts.get(id) ?? []) r("Disconnected.");
    this.starts.delete(id);
    this.worker?.postMessage({ op: "close", id });
  }

  private fromWorker(msg: FromRunner): void {
    switch (msg.op) {
      case "send":
        // Delivered on its own turn, as a network frame is: never inside the engine's send that prompted it.
        this.handles.get(msg.id)?.socket.receive(msg.data);
        break;
      case "status": {
        const h = this.handles.get(msg.id);
        if (h) {
          h.status = msg.status;
          h.onStatus?.(msg.status);
        }
        break;
      }
      case "taken":
        this.handles.get(msg.id)?.onTaken?.();
        break;
      case "report": {
        const h = this.handles.get(msg.id);
        if (h) {
          h.report = readTally(msg.report);
          h.onReport?.(h.report);
        }
        break;
      }
      case "started":
        {
          const q = this.starts.get(msg.id);
          q?.shift()?.(msg.refused);
          if (q && q.length === 0) this.starts.delete(msg.id);
        }
        break;
      case "error":
        this.opts.onError?.(msg.message, msg.id);
        break;
      case "lag": {
        const { op: _op, ...lag } = msg;
        this.opts.onLag?.(lag);
        break;
      }
      case "trace":
        this.opts.onTrace?.(msg.id, msg.event, msg.fields);
        break;
      case "mapped":
        if (!msg.size) this.opts.onError?.(`map refresh refused: ${msg.error ?? "no reason given"}`, null);
        else this.startRooms = msg.size.startRooms;
        this.mapping.shift()?.(msg.size);
        break;
      case "planned": {
        const p = this.plans.get(msg.id);
        this.plans.delete(msg.id);
        if (msg.answer) p?.resolve(msg.answer);
        else p?.reject(new Error(msg.error ?? "The planner gave no answer."));
        break;
      }
    }
  }

  /** The worker exited: every offline character it played is hung up; the next `open` boots a new one. */
  private workerGone(): void {
    this.worker = null;
    this.ready = null;
    for (const p of this.plans.values()) p.reject(new Error("The offline runner stopped."));
    this.plans.clear();
    for (const m of this.mapping.splice(0)) m(null);
    this.sentMap = null;
    if (this.closing) return;
    for (const h of [...this.handles.values()]) h.socket.terminate();
  }
}
