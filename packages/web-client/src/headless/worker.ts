import "./workerGlobals.js"; // first: the stores read these at load
import { parentPort, workerData, Worker } from "node:worker_threads";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { HeadlessHost, type ToRunner, type FromRunner } from "./host.js";
import { navDataFromDir } from "@lazarus/automation/headless/navDataFs";
import type { NavDataJson } from "./navDataCache.js";
import type { LayoutRoom } from "@lazarus/automation/model/stream/rooms-layout";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import { buildRoomGraph } from "@lazarus/automation/model/stream/room-graph";
import { gameNow, pollMs, setGameSpeed } from "@lazarus/automation/model/gameClock";
import { planCatalog, pocketHuntRooms } from "@lazarus/automation/nav/planLoops";
import type { RoomHurtsFile } from "@lazarus/automation/nav/roomHurts";
import { Planner } from "./planner.js";
import { PlannerClient, type FromPlanner, type PlannerPort, type ToPlanner } from "./plannerClient.js";

/**
 * The offline runner's worker entry (ADR-0027 decision 2), bundled into the engine as `dist/headless-worker.mjs`. It
 * builds the map and catalogue from the operator's data folder as the engine's `/data/*.json` does (`navDataFs.ts`), then hosts
 * every offline character until the engine closes the port.
 *
 * The same bundle is the bots' planner worker (ADR-0029 decision 3, SYS-platform-beta/bots-planner-worker): the runner
 * worker starts a second copy of itself with `role: "planner"` on the first plan ask, so a slow plan runs on its own
 * thread and never delays a runner's frame. No second bundle: the engine and `build-headless.mjs` are unchanged.
 */
type MapData = { layout: LayoutRoom[]; nav: NavCatalog; hurts: RoomHurtsFile | null };
const given = workerData as {
  dataDir: string; navJson?: NavDataJson | null; tickMs?: number; trace?: boolean; gameSpeed?: number; role?: "runner" | "planner";
};
const { dataDir, tickMs = 500, trace = false, gameSpeed = 1, role = "runner" } = given;
const port = parentPort;
if (!port) throw new Error("headless-worker: not started as a worker");
// SYS-platform-beta/bots-planner-worker-memory: the engine hands over the map text its game-data worker already built (the
// page's /data files), so this worker parses that instead of the whole data folder (rss ~130 MB instead of ~430 MB, s487
// probe). With none (a test, a failed build) it builds from the folder, and the planner gets that build as text (`runRunners`).
/**
 * The planner worker's old-space cap (SYS-platform-beta/bots-planner-worker-memory, SYS-platform-beta/way-round-every-trip).
 */
// cap: measured 59 MB is the most a plan held of 200, 30 MB between plans, 75 MB while it reads the map (scripts/soak/planner-heap.mjs, s851)
const PLANNER_OLD_SPACE_MB = 96;
if (role === "planner") runPlanner();
else runRunners();

/** The planner role: one ask at a time (the client sends the next only after an answer), answered from `Planner`. */
function runPlanner(): void {
  const planner = plannerOfText();
  port!.on("message", ({ id, ask }: ToPlanner) => {
    let msg: FromPlanner;
    try {
      msg = { id, answer: planner.plan(ask) };
    } catch (err) {
      msg = { id, error: err instanceof Error ? err.message : String(err) };
    }
    port!.postMessage(msg);
  });
}

/**
 * The planner on the map text it was started with. The worker lives on for hours, so it keeps only what a plan reads: each
 * text goes once it is parsed, the layout once the graph is built, and the catalogue is cut to `PlanCatalog` (no loops).
 * Held whole, they were 41 of the 78 MB in use before the first ask, under a cap of 96, and a low bot's plan ran out.
 */
function plannerOfText(): Planner {
  const text = given.navJson;
  given.navJson = null;
  if (!text) return new Planner(buildRoomGraph([]), null); // no game data: each ask is answered with why
  const catalog = planCatalog(JSON.parse(text.nav) as NavCatalog);
  text.nav = "";
  const layout = JSON.parse(text.layout) as LayoutRoom[];
  text.layout = "";
  return new Planner(buildRoomGraph(layout), catalog, undefined, hurtsOf(text));
}

/** The rooms that hurt, for the bots (never sent to a page); null when the build gave none. */
function hurtsOf(text: NavDataJson | null): RoomHurtsFile | null {
  return text?.hurts ? JSON.parse(text.hurts) as RoomHurtsFile : null;
}

/** The start pocket's hunting rooms at level 3, the last level a bot is held to it (engine governor.ts `newBotLimit`). */
function startRooms(nav: NavCatalog | undefined): number | null {
  return pocketHuntRooms(nav?.spawnTable, 3);
}

function runRunners(): void {
  // Kept for the planner workers this one starts (each takes a copy of the text).
  const navJson = given.navJson ?? null;
  const data: MapData | null = navJson
    ? { layout: JSON.parse(navJson.layout) as LayoutRoom[], nav: JSON.parse(navJson.nav) as NavCatalog, hurts: hurtsOf(navJson) }
    : navDataFromDir(dataDir);
  const graph = buildRoomGraph(data?.layout ?? []);
  // SYS-platform-beta/test-rig-speed: a test engine's speed (1 on a real host), so offline runs keep pace with its ticks.
  setGameSpeed(gameSpeed);
  const post = (msg: FromRunner) => port!.postMessage(msg);
  // SYS-platform-beta/bots-planner-worker-memory: without a cap V8 let the planner grow to ~224 MB before collecting (s488 probe). Bench s488 (1 core, 100 runners, planner flat out):
  // no cap rss max 727 MB, old 160 MB still 727, old 96 + young 8 MB 605 (passes the 700 check) at ~35% slower plans
  // (avg 86 vs 63 ms; bots ask rarely). A planner that still runs out exits and PlannerClient starts a fresh one.
  // SYS-platform-beta/verify-red-planner-oom: the planner never builds the catalogue itself. With no map text from the
  // engine (a test, a failed client build) this worker's own build goes over as text: a folder build runs the loop
  // families (nav/families.ts, s577) and runs out of the planner's old-space cap.
  const plannerJson: NavDataJson | null = navJson ?? (data ? { layout: JSON.stringify(data.layout), nav: JSON.stringify(data.nav), hurts: JSON.stringify(data.hurts) } : null);
  const plannerOn = (text: NavDataJson | null) => new PlannerClient(() => new Worker(new URL(import.meta.url), {
    workerData: { dataDir, navJson: text, role: "planner" },
    resourceLimits: { maxOldGenerationSizeMb: PLANNER_OLD_SPACE_MB, maxYoungGenerationSizeMb: 8 },
  }));
  let planner = plannerOn(plannerJson);
  /** Planners of an older map, closed once no open character uses one and it has no ask waiting. */
  const retired = new Set<PlannerClient>();
  const host = new HeadlessHost(post, graph, data?.nav ?? null, gameNow, trace, planner, data?.hurts ?? null);
  // SYS-platform-beta/offline-runner-map-after-publish: a publish that changed the map sends the new text; the next
  // characters and their plans use it (a planner worker of its own, started on its first ask), open ones finish on theirs.
  const remap = (text: NavDataJson) => {
    try {
      const nav = JSON.parse(text.nav) as NavCatalog;
      const next = buildRoomGraph(JSON.parse(text.layout) as LayoutRoom[]);
      retired.add(planner);
      planner = plannerOn(text);
      host.setMap(next, nav, planner, hurtsOf(text));
      post({ op: "mapped", size: { rooms: next.rooms.size, loops: nav.loops.length, destinations: nav.destinations.length, startRooms: startRooms(nav) } });
    } catch (err) {
      post({ op: "mapped", size: null, error: err instanceof Error ? err.message : String(err) });
    }
  };
  const closeRetired = () => {
    const used = host.plannersInUse();
    for (const p of retired) {
      if (used.has(p) || p.pending > 0) continue;
      p.close();
      retired.delete(p);
    }
  };
  port!.on("message", (msg: ToRunner) => {
    if (msg.op === "map") remap(msg.navJson);
    else host.receive(msg);
  });
  // SYS-platform-beta/bots-perf-bench (ADR-0029 gate): every 10 s the worker's own loop delay (a late frame or timer) and
  // its 500 ms passes' cost go to the engine's metrics, so a planner or a crowd of runners slowing the runners shows up.
  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  loopDelay.enable();
  let passMsMax = 0;
  let passMsSum = 0;
  let passes = 0;
  const timer = setInterval(() => {
    const t0 = performance.now();
    host.tick();
    if (retired.size) closeRetired();
    const ms = performance.now() - t0;
    passMsMax = Math.max(passMsMax, ms);
    passMsSum += ms;
    passes++;
  }, pollMs(tickMs));
  const lagTimer = setInterval(() => {
    const ns = (v: number) => Math.round((v / 1e6) * 10) / 10;
    post({ op: "lag", runners: host.size, loopP99Ms: ns(loopDelay.percentile(99)), loopMaxMs: ns(loopDelay.max),
      passAvgMs: passes ? Math.round((passMsSum / passes) * 10) / 10 : 0, passMaxMs: Math.round(passMsMax * 10) / 10 });
    loopDelay.reset();
    passMsMax = passMsSum = passes = 0;
  }, 10_000);
  port!.on("close", () => { clearInterval(timer); clearInterval(lagTimer); planner.close(); for (const p of retired) p.close(); });
  post({ op: "ready", rooms: graph.rooms.size, loops: data?.nav.loops.length ?? 0, destinations: data?.nav.destinations.length ?? 0, startRooms: startRooms(data?.nav) });
}
