import { Worker } from "node:worker_threads";
import { bundlePath, FROM_SOURCE, freshBundles } from "../platform/workerBundles.js";
import { trackWorker } from "../platform/threadStats.js";
import type { SandboxApplied, SandboxCharacterSetup, SandboxToolAsk } from "./sandbox.js";
import type { BotPlaytestAsk, BotPlaytestReport } from "./sandboxBots.js";
import type { SandboxWorkerAsk, SandboxWorkerData, SandboxWorkerOut, SandboxWorkerStatus } from "./sandboxWorker.js";

/*
 * The console's side of the editor's sandboxes (editor-experience.md §17.2, §17.4; row editor-sandbox-play S1): one worker per
 * running sandbox (sandboxWorker.ts), so a sandbox's memory is bounded and a stop is a terminate. A sandbox is keyed by its world
 * and change set: a second start for the same pair reuses the running one (builders on one draft share it, §17.1 item 2).
 *
 * Limits (threat T6; no player notices them, so the stream sets them; measured s791 on the example world and on the full BYO
 * world, figures in editor-experience.md §17.6 "S1 built"): at most SANDBOX_MAX running sandboxes, SANDBOX_CHARACTERS_MAX
 * characters in each, a heap cap per worker, and an idle stop when no client link has been open for SANDBOX_IDLE_MS.
 */

// cap: measured s791 full BYO world, 4 characters: +366 MB resident per sandbox worker (from source); 2 keep the game's headroom
// on a small VPS (§17.4 T6). The default; the sysop sets it in Add-ons › Content editor › Remote builders (EDITOR_SANDBOXES_MAX, sandboxesMax).
export const SANDBOX_MAX = 2;
// cap: measured s791 +366 MB resident per sandbox: 8 is ~3 GB, past the target VPS's headroom for the game itself (§17.4 T6)
export const SANDBOX_MAX_MOST = 8;

/** The console setting EDITOR_SANDBOXES_MAX as a count: 1..SANDBOX_MAX_MOST; blank or anything else = SANDBOX_MAX. */
export function sandboxesMax(v: string | undefined): number {
  const t = v?.trim() ?? "";
  const n = Number(t);
  return /^\d+$/.test(t) && n >= 1 && n <= SANDBOX_MAX_MOST ? n : SANDBOX_MAX;
}
// cap: measured s791 full BYO world, 4 characters: worker heap 123 MB; a restart holds two builds for a moment (~250 MB), 384 covers that and play
export const SANDBOX_HEAP_MB = 384;
// cap: engineering  a few builders share one draft's sandbox (§17.4 T6)
export const SANDBOX_CHARACTERS_MAX = 8;
// cap: engineering  a sandbox nobody is connected to stops after 10 minutes (state is thrown away; saved set-ups stay in the editor)
export const SANDBOX_IDLE_MS = 10 * 60_000;
// cap: measured s791 full BYO world: a start is under 1 s (0.4 s); 60 s means the worker is stuck
export const SANDBOX_START_TIMEOUT_MS = 60_000;
// cap: engineering  a reply (tool, add, restart) the worker does not give in 60 s fails
export const SANDBOX_REPLY_TIMEOUT_MS = 60_000;
// cap: source @lazarus/protocol DEFAULT_RATE_LIMITS.maxPayloadBytes  the game socket's own frame cap (T9)
export const SANDBOX_FRAME_MAX = 16 * 1024;

export interface SandboxKey {
  world: string;
  changeSet: number | null;
}

export interface SandboxState extends SandboxKey {
  id: string;
  seed: number;
  startedAt: number;
  /** Client links open now. */
  links: number;
  /** When the last link closed (ms), null while one is open. */
  idleSince: number | null;
  status: SandboxWorkerStatus;
}

export type SandboxReply<T = object> = ({ ok: true } & T) | { ok: false; why: "missing" | "full" | "unavailable" | "refused"; message: string };

interface Running {
  state: SandboxState;
  worker: Worker;
  seq: number;
  waiting: Map<number, { resolve: (r: SandboxWorkerOut) => void; timer: NodeJS.Timeout }>;
  sinks: Map<number, Set<(frame: string) => void>>;
  /** Play pages' links by character (S2): one page per character, as the game has one link per character. */
  plays: Map<number, { end(): void }>;
  /** Each character's first name, as added (the play page's meta names it, editor-sandbox-play-meta). */
  names: Map<number, string>;
  idleTimer: NodeJS.Timeout | null;
  /** The world it was started from, and how many restarts (each reads the draft again) it has had. */
  contentDb: string;
  generation: number;
}

export interface SandboxPoolOptions {
  /** ms clock for `startedAt` / `idleSince` (host bookkeeping). */
  now?: () => number;
  idleMs?: number;
  max?: number;
  /** A fresh sandbox's seed when the ask has none. */
  seed?: () => number;
  /** The bot playtest's runner bundle (web-client headless worker); default the engine's, rebuilt first when run from source. */
  runnerWorkerPath?: string;
}

/** Every running sandbox in this host. */
export class SandboxPool {
  private readonly running = new Map<string, Running>();
  /** Starts in flight by world + change set: they hold a slot against the cap, and a second ask for the pair shares the first. */
  private readonly starting = new Map<string, Promise<SandboxReply<{ sandbox: SandboxState; reused: boolean }>>>();
  private nextId = 1;
  private readonly now: () => number;

  constructor(private readonly o: SandboxPoolOptions = {}) {
    this.now = o.now ?? (() => performance.timeOrigin + performance.now());
  }

  list(): SandboxState[] {
    return [...this.running.values()].map((r) => ({ ...r.state }));
  }

  status(id: string): SandboxState | undefined {
    const r = this.running.get(id);
    return r ? { ...r.state } : undefined;
  }

  /** The first name `character` of sandbox `id` was added with; undefined when it is not in that running sandbox. */
  characterName(id: string, character: number): string | undefined {
    return this.running.get(id)?.names.get(character);
  }

  /**
   * The world sandbox `id` plays (editor-sandbox-play-map-data): its content.db, its draft, and its restart count (a restart
   * reads the draft again, so its map files are built again). Undefined when it is not running.
   */
  world(id: string): { contentDb: string; changeSet: number | null; generation: number } | undefined {
    const r = this.running.get(id);
    return r ? { contentDb: r.contentDb, changeSet: r.state.changeSet, generation: r.generation } : undefined;
  }

  /** Starts a sandbox for `key` from `contentDb`, or returns the running one. */
  async start(contentDb: string, key: SandboxKey, seed?: number): Promise<SandboxReply<{ sandbox: SandboxState; reused: boolean }>> {
    for (const r of this.running.values()) {
      if (r.state.world === key.world && r.state.changeSet === key.changeSet) return { ok: true, sandbox: { ...r.state }, reused: true };
    }
    const pairKey = `${key.world}\n${key.changeSet}`;
    const inFlight = this.starting.get(pairKey);
    if (inFlight) return inFlight.then((r) => (r.ok ? { ...r, reused: true } : r));
    const held = this.running.size + this.starting.size;
    if (held >= (this.o.max ?? SANDBOX_MAX)) {
      return { ok: false, why: "full", message: `${held} sandboxes are running, the most this server runs at once. Stop one first.` };
    }
    const p = this.launch(contentDb, key, seed);
    this.starting.set(pairKey, p);
    try {
      return await p;
    } finally {
      this.starting.delete(pairKey);
    }
  }

  private async launch(contentDb: string, key: SandboxKey, seed?: number): Promise<SandboxReply<{ sandbox: SandboxState; reused: boolean }>> {
    const id = `sb${this.nextId++}`;
    const data: SandboxWorkerData = { contentDb, draftId: key.changeSet, seed: seed ?? this.o.seed?.() ?? 1, charactersMax: SANDBOX_CHARACTERS_MAX };
    const worker = new Worker(new URL(FROM_SOURCE ? "./sandboxWorker.ts" : "./sandboxWorker.js", import.meta.url), {
      name: `sandbox-${id}`,
      workerData: data,
      env: {}, // T4: nothing of the server's environment (DB_PATH, mail, Discord, telemetry) reaches the sandbox
      execArgv: FROM_SOURCE ? ["--import", "tsx"] : [],
      resourceLimits: { maxOldGenerationSizeMb: SANDBOX_HEAP_MB },
    });
    trackWorker("sandbox", worker);
    worker.unref(); // a running sandbox never keeps the console host from shutting down
    const r: Running = {
      state: { id, ...key, seed: data.seed, startedAt: this.now(), links: 0, idleSince: this.now(), status: { tick: 0, paused: true, characters: 0, heapUsed: 0 } },
      worker, seq: 0, waiting: new Map(), sinks: new Map(), plays: new Map(), names: new Map(), idleTimer: null,
      contentDb, generation: 0,
    };
    const ready = await new Promise<SandboxWorkerOut>((resolve) => {
      const timer = setTimeout(() => resolve({ fatal: "The sandbox took too long to start." }), SANDBOX_START_TIMEOUT_MS);
      const first = (m: SandboxWorkerOut): void => {
        if ("ready" in m || "fatal" in m) {
          clearTimeout(timer);
          worker.off("message", first);
          resolve(m);
        }
      };
      worker.on("message", first);
      worker.once("error", (e) => { clearTimeout(timer); resolve({ fatal: e instanceof Error ? e.message : String(e) }); });
      worker.once("exit", () => { clearTimeout(timer); resolve({ fatal: "The sandbox stopped while starting." }); });
    });
    if ("fatal" in ready) {
      void worker.terminate();
      return { ok: false, why: ready.fatal.startsWith("There is no ") ? "missing" : "unavailable", message: ready.fatal };
    }
    if ("ready" in ready) r.state.status = ready.status;
    worker.on("message", (m: SandboxWorkerOut) => this.onMessage(r, m));
    worker.on("error", () => this.drop(r));
    worker.on("exit", () => this.drop(r));
    this.running.set(id, r);
    this.armIdle(r);
    return { ok: true, sandbox: { ...r.state }, reused: false };
  }

  async stop(id: string): Promise<boolean> {
    const r = this.running.get(id);
    if (!r) return false;
    this.drop(r);
    await r.worker.terminate();
    return true;
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.running.keys()].map((id) => this.stop(id)));
  }

  /** A new character in the sandbox, set up as asked. `name`: its first name (letters). */
  async addCharacter(id: string, name: string, setup: SandboxCharacterSetup): Promise<SandboxReply<{ character: number }>> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    // the worker holds the count (so two adds at once cannot both pass) and refuses past SANDBOX_CHARACTERS_MAX
    const m = await this.ask(r, { op: "add", name, setup });
    if ("ok" in m && m.ok && m.character !== undefined) {
      if (m.status) r.state.status = m.status;
      r.names.set(m.character, name);
      return { ok: true, character: m.character };
    }
    if ("message" in m && m.message.startsWith(FULL)) return { ok: false, why: "full", message: m.message };
    return refused(m);
  }

  async tool(id: string, ask: SandboxToolAsk): Promise<SandboxReply> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    const m = await this.ask(r, { op: "tool", ask });
    if (ask.tool === "pause" || ask.tool === "resume") r.state.status.paused = ask.tool === "pause";
    if (!("ok" in m && m.ok)) return refused(m);
    await this.refresh(id); // the answer's state is the one after the tool
    return { ok: true };
  }

  /** Signs one character out at once (editor-sandbox-play S3: a builder switching test character). */
  async dropCharacter(id: string, character: number): Promise<SandboxReply> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    const m = await this.ask(r, { op: "drop", character });
    if (!("ok" in m && m.ok)) return refused(m);
    r.names.delete(character);
    await this.refresh(id);
    return { ok: true };
  }

  /** Rebuilds the sandbox from the change set as it is now; every character back where it stood. */
  async restart(id: string): Promise<SandboxReply<{ sandbox: SandboxState }>> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    const m = await this.ask(r, { op: "restart" });
    if ("ok" in m && m.ok) r.generation++;
    if ("ok" in m && m.ok && m.status) r.state.status = m.status;
    return "ok" in m && m.ok ? { ok: true, sandbox: { ...r.state } } : refused(m);
  }

  /**
   * Lays the change set as it is now over the running sandbox (SYS-platform-beta/editor-sandbox-live-apply): every character
   * keeps its room, items and state. `applied` counts records by kind; `restart` lists the changes only a Restart builds in.
   */
  async apply(id: string): Promise<SandboxReply<{ sandbox: SandboxState } & SandboxApplied>> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    const m = await this.ask(r, { op: "apply" });
    if (!("ok" in m) || !m.ok) return refused(m);
    const applied = m.applied ?? { applied: {}, restart: [] };
    if (Object.keys(applied.applied).length) r.generation++; // the map files are built again (sandboxMapData.ts)
    if (m.status) r.state.status = m.status;
    return { ok: true, sandbox: { ...r.state }, ...applied };
  }

  /**
   * Starts a bot playtest (SYS-platform-beta/editor-bot-playtest; editor-experience.md §18): `navJson` is the sandbox's map
   * text (SandboxMapData.text), which its own offline runner plays on. Answers with the first report, or why not.
   */
  async bots(id: string, ask: BotPlaytestAsk, navJson: { layout: string; nav: string; hurts?: string }): Promise<SandboxReply<{ bots: BotPlaytestReport }>> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    let workerPath = this.o.runnerWorkerPath;
    if (!workerPath) {
      if (FROM_SOURCE) await freshBundles();
      workerPath = bundlePath("headless-worker.mjs");
    }
    const m = await this.ask(r, { op: "bots", ask, navJson, workerPath });
    if (!("ok" in m && m.ok && m.bots)) return refused(m);
    void this.refresh(id);
    return { ok: true, bots: m.bots };
  }

  /** The sandbox's playtest report (running or the last one); null when it has had none. */
  async botsReport(id: string): Promise<SandboxReply<{ bots: BotPlaytestReport | null }>> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    const m = await this.ask(r, { op: "botsReport" });
    return "ok" in m && m.ok ? { ok: true, bots: m.bots ?? null } : refused(m);
  }

  /** Ends the sandbox's playtest now (its bots signed out); the report stays. */
  async botsStop(id: string): Promise<SandboxReply<{ bots: BotPlaytestReport | null }>> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    const m = await this.ask(r, { op: "botsStop" });
    return "ok" in m && m.ok ? { ok: true, bots: m.bots ?? null } : refused(m);
  }

  async refresh(id: string): Promise<SandboxState | undefined> {
    const r = this.running.get(id);
    if (!r) return undefined;
    const m = await this.ask(r, { op: "status" });
    if ("ok" in m && m.ok && m.status) r.state.status = m.status;
    return { ...r.state };
  }

  /**
   * A client link to one character: its game frames go to `onFrame`; `send` takes the client's frames (refused past
   * SANDBOX_FRAME_MAX, T9). While any link is open the sandbox does not idle-stop. `close` signs nothing out.
   */
  connect(id: string, character: number, onFrame: (frame: string) => void): { send(frame: string): boolean; close(): void } | null {
    const r = this.running.get(id);
    if (!r) return null;
    let sinks = r.sinks.get(character);
    if (!sinks) r.sinks.set(character, (sinks = new Set()));
    sinks.add(onFrame);
    r.state.links++;
    r.state.idleSince = null;
    if (r.idleTimer) clearTimeout(r.idleTimer);
    r.idleTimer = null;
    let open = true;
    return {
      send: (frame) => {
        if (!open || !this.running.has(id) || Buffer.byteLength(frame) > SANDBOX_FRAME_MAX) return false;
        r.worker.postMessage({ seq: 0, op: "input", character, frame } satisfies SandboxWorkerAsk);
        return true;
      },
      close: () => {
        if (!open) return;
        open = false;
        sinks.delete(onFrame);
        r.state.links--;
        if (r.state.links === 0) {
          r.state.idleSince = this.now();
          this.armIdle(r);
        }
      },
    };
  }

  /**
   * A play page takes `character` (S2, editor-experience.md §17.3): a link as `connect` gives, after the game's own reconnect
   * in the worker (SandboxEngine.attach), so the page's first frames are a resumed client's. A page already on the character is
   * ended first (`onEnd`), as a second sign-in takes a character over; so is every page when the sandbox stops.
   */
  async attach(id: string, character: number, onFrame: (frame: string) => void, onEnd: () => void): Promise<SandboxReply<{ link: { send(frame: string): boolean; close(): void } }>> {
    const r = this.running.get(id);
    if (!r) return missing(id);
    r.plays.get(character)?.end();
    const link = this.connect(id, character, onFrame);
    if (!link) return missing(id);
    let ended = false;
    const play = {
      end: () => {
        if (ended) return;
        ended = true;
        if (r.plays.get(character) === play) r.plays.delete(character);
        link.close();
        onEnd();
      },
    };
    r.plays.set(character, play);
    const m = await this.ask(r, { op: "attach", character });
    if (!("ok" in m && m.ok)) {
      play.end();
      return refused(m);
    }
    return {
      ok: true,
      link: {
        send: (f) => !ended && link.send(f),
        close: () => {
          if (ended) return;
          ended = true;
          if (r.plays.get(character) === play) r.plays.delete(character);
          link.close();
        },
      },
    };
  }

  private armIdle(r: Running): void {
    if (r.idleTimer) clearTimeout(r.idleTimer);
    r.idleTimer = setTimeout(() => void this.stop(r.state.id), this.o.idleMs ?? SANDBOX_IDLE_MS);
    r.idleTimer.unref();
  }

  private ask(r: Running, body: AskBody): Promise<SandboxWorkerOut> {
    const seq = ++r.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        r.waiting.delete(seq);
        resolve({ seq, ok: false, message: "The sandbox did not answer in time." });
      }, SANDBOX_REPLY_TIMEOUT_MS);
      timer.unref();
      r.waiting.set(seq, { resolve, timer });
      r.worker.postMessage({ seq, ...body } as SandboxWorkerAsk);
    });
  }

  private onMessage(r: Running, m: SandboxWorkerOut): void {
    if ("frame" in m) {
      for (const sink of r.sinks.get(m.frame[0]) ?? []) sink(m.frame[1]);
      return;
    }
    if (!("seq" in m)) return;
    const w = r.waiting.get(m.seq);
    if (!w) return;
    r.waiting.delete(m.seq);
    clearTimeout(w.timer);
    w.resolve(m);
  }

  private drop(r: Running): void {
    if (this.running.get(r.state.id) !== r) return;
    this.running.delete(r.state.id);
    if (r.idleTimer) clearTimeout(r.idleTimer);
    for (const [seq, w] of r.waiting) {
      clearTimeout(w.timer);
      w.resolve({ seq, ok: false, message: "The sandbox stopped." });
    }
    r.waiting.clear();
    for (const p of [...r.plays.values()]) p.end();
  }
}

/** How the worker's character-cap refusal starts (sandboxWorker.ts). */
export const FULL = "This sandbox has ";

type AskBody = SandboxWorkerAsk extends infer A ? (A extends { op: "input" } ? never : Omit<A, "seq">) : never;

const missing = (id: string): { ok: false; why: "missing"; message: string } => ({ ok: false, why: "missing", message: `There is no running sandbox ${id}.` });

function refused(m: SandboxWorkerOut): { ok: false; why: "refused" | "unavailable"; message: string } {
  const message = "message" in m ? m.message : "The sandbox could not do that.";
  return { ok: false, why: message === "The sandbox stopped." || message.startsWith("The sandbox did not") ? "unavailable" : "refused", message };
}
