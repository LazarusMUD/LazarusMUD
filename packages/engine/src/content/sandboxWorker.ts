/**
 * One sandbox's worker (editor-experience.md §17.2; row editor-sandbox-play S1): builds the world (base + a draft, as the
 * preview worker does) from a private in-memory copy of the world's content.db (the file opened read-only), and runs it in a SandboxEngine with real 1 s ticks. The
 * host (sandboxHost.ts) starts it with an empty environment, so no DB_PATH or other server setting reaches it (threat T4), and
 * hands it no player database: players live in memory and are gone when it stops.
 *
 * Messages in: `add`, `input`, `tool`, `drop`, `attach` (a play page takes a character, S2), `status`, `restart` (the latest draft, every character back where it stood),
 * `apply` (the latest draft laid over the running world, every character kept as it is: sandboxApply.ts).
 * Out: replies by `seq`, `{ frame: [character, json] }` for each game frame, `{ ready }` or `{ fatal }` once at start.
 */
import { parentPort, workerData } from "node:worker_threads";
import { buildGameData } from "../data/loader.js";
import { setOriginals } from "../originals/text.js";
import { setFactTables } from "../originals/factTables.js";
import { storeProvider, storeTables } from "../originals/bootOriginals.js";
import { exampleWorldText } from "../originals/exampleText.js";
import { exampleWorldTables } from "../originals/exampleTables.js";
import { ContentStore } from "./store.js";
import { getDraft, withDraftApplied } from "./drafts.js";
import { SandboxEngine, type SandboxApplied, type SandboxCharacterSetup, type SandboxToolAsk, type SandboxToolResult } from "./sandbox.js";
import { recordSnapshot, sandboxDeletes, sandboxPatch, type SandboxBuild } from "./sandboxApply.js";
import { BotPlaytest, recordsOfSnapshot, type BotPlaytestAsk, type BotPlaytestReport } from "./sandboxBots.js";
import { OfflineRunner } from "../offline/offlineRunner.js";

export interface SandboxWorkerData {
  contentDb: string;
  draftId: number | null;
  seed: number;
  /** Characters at once (sandboxHost.ts SANDBOX_CHARACTERS_MAX), held here so two adds at once cannot both pass. */
  charactersMax: number;
}

export type SandboxWorkerAsk = { seq: number } & (
  | { op: "add"; name: string; setup: SandboxCharacterSetup }
  | { op: "input"; character: number; frame: string }
  | { op: "tool"; ask: SandboxToolAsk }
  | { op: "drop"; character: number }
  | { op: "attach"; character: number }
  | { op: "status" }
  | { op: "restart" }
  | { op: "apply" }
  /** The bot playtest (SYS-platform-beta/editor-bot-playtest): the map text the runner plays on, and its built worker bundle. */
  | { op: "bots"; ask: BotPlaytestAsk; navJson: { layout: string; nav: string; hurts?: string }; workerPath: string }
  | { op: "botsReport" }
  | { op: "botsStop" }
);

export interface SandboxWorkerStatus {
  tick: number;
  paused: boolean;
  characters: number;
  heapUsed: number;
}

export type SandboxWorkerOut =
  | { ready: true; status: SandboxWorkerStatus }
  | { fatal: string }
  | { frame: [number, string] }
  | ({ seq: number } & ({ ok: true; character?: number; status?: SandboxWorkerStatus; applied?: SandboxApplied; bots?: BotPlaytestReport | null } | { ok: false; message: string }));

/** The world's GameData with the draft laid over it, and its records for a later live apply; the world's own game text installed in this worker. */
export function buildSandboxWorld(d: SandboxWorkerData): SandboxBuild {
  const store = ContentStore.memoryCopyOf(d.contentDb); // T4: the file is only read
  try {
    if (d.draftId !== null && !getDraft(store, d.draftId)) throw new Error(`There is no draft ${d.draftId}.`);
    setOriginals(storeProvider(d.contentDb) ?? exampleWorldText());
    setFactTables(storeTables(d.contentDb) ?? exampleWorldTables());
    const read = () => ({ raw: store.rawContent(), records: recordSnapshot(store) });
    const { raw, records } = d.draftId === null ? read() : withDraftApplied(store, d.draftId, read);
    const rev = store.revision() + (d.draftId === null ? 0 : 1);
    return { gameData: buildGameData(raw), records, deletes: sandboxDeletes(store, d.draftId, rev), rev };
  } finally {
    store.close();
  }
}

if (parentPort) {
  const port = parentPort;
  const data = workerData as SandboxWorkerData;
  const kept = new Map<number, { name: string; setup: SandboxCharacterSetup }>();
  let records = new Map<string, string>();
  const make = (): SandboxEngine => {
    const built = buildSandboxWorld(data);
    const next = new SandboxEngine(built.gameData, {
      seed: data.seed,
      onFrame: (character, frame) => port.postMessage({ frame: [character, frame] } satisfies SandboxWorkerOut),
    });
    records = built.records;
    return next;
  };
  let engine: SandboxEngine;
  const status = (): SandboxWorkerStatus => ({
    tick: engine.tick(), paused: engine.isPaused, characters: engine.characterCount(), heapUsed: process.memoryUsage().heapUsed,
  });
  /** The sandbox's playtest, running or the last one (one at a time, main s795c); its bots' name letter counts runs. */
  let playtest: BotPlaytest | null = null;
  let playtests = 0;
  const reply = (seq: number, r: SandboxToolResult & { character?: number; status?: SandboxWorkerStatus; applied?: SandboxApplied; bots?: BotPlaytestReport | null }): void =>
    port.postMessage({ seq, ...r } as SandboxWorkerOut);
  try {
    engine = make();
    engine.start();
    port.postMessage({ ready: true, status: status() } satisfies SandboxWorkerOut);
  } catch (err) {
    port.postMessage({ fatal: err instanceof Error ? err.message : String(err) } satisfies SandboxWorkerOut);
  }
  port.on("message", (ask: SandboxWorkerAsk) => {
    try {
      switch (ask.op) {
        case "input":
          engine.input(ask.character, ask.frame);
          return;
        case "add": {
          if (engine.characterCount() >= data.charactersMax) {
            return reply(ask.seq, { ok: false, message: `This sandbox has ${data.charactersMax} characters, the most one sandbox holds.` });
          }
          const r = engine.addCharacter(ask.name, ask.setup);
          if (r.ok) kept.set(r.character, { name: ask.name, setup: ask.setup });
          return reply(ask.seq, r.ok ? { ...r, status: status() } : r);
        }
        case "tool":
          return reply(ask.seq, engine.tool(ask.ask));
        case "attach":
          return reply(ask.seq, engine.attach(ask.character));
        case "drop":
          engine.dropCharacter(ask.character);
          kept.delete(ask.character);
          return reply(ask.seq, { ok: true });
        case "status":
          return reply(ask.seq, { ok: true, status: status() });
        case "bots": {
          // cap: internal  sandbox host load (main s795c, design §18.4): one playtest per sandbox at a time
          if (playtest?.isRunning) return reply(ask.seq, { ok: false, message: "A playtest is already running in this sandbox." });
          const navJson = ask.navJson;
          const runner = new OfflineRunner({ dataDir: "", workerPath: ask.workerPath, navJson: async () => navJson });
          const test = new BotPlaytest({
            sandbox: engine, runner, gameData: engine.gameDataOf(), records: recordsOfSnapshot(records), seed: data.seed,
            free: data.charactersMax - engine.characterCount(),
          }, playtests++);
          playtest = test;
          void test.start(ask.ask).then(
            (refused) => (refused ? reply(ask.seq, { ok: false, message: refused }) : reply(ask.seq, { ok: true, bots: test.report() })),
            (err: unknown) => reply(ask.seq, { ok: false, message: err instanceof Error ? err.message : String(err) }),
          );
          return;
        }
        case "botsReport":
          return reply(ask.seq, { ok: true, bots: playtest?.report() ?? null });
        case "botsStop":
          void playtest?.stop();
          return reply(ask.seq, { ok: true, bots: playtest?.report() ?? null });
        case "restart": {
          void playtest?.stop(); // its bots belong to the world being replaced
          const where = engine.rooms();
          const paused = engine.isPaused;
          const next = make(); // a draft that no longer builds throws here, and the running sandbox carries on
          engine.close();
          engine = next;
          for (const [n, k] of kept) {
            if (!where.has(n)) { kept.delete(n); continue; } // signed out (quit, died and left): not brought back
            const r = engine.addCharacter(k.name, { ...k.setup, room: where.get(n) }, n);
            if (!r.ok) engine.addCharacter(k.name, { ...k.setup, room: undefined }, n); // its room left the draft: the start room
          }
          if (!paused) engine.start();
          return reply(ask.seq, { ok: true, status: status() });
        }
        case "apply": {
          const { patch, records: kept } = sandboxPatch(records, buildSandboxWorld(data)); // a draft that no longer builds throws: nothing changes
          if (!patch) return reply(ask.seq, { ok: true, status: status(), applied: { applied: {}, restart: [] } });
          const r = engine.applyLive(patch);
          if (!r.ok) return reply(ask.seq, r);
          records = kept;
          return reply(ask.seq, { ok: true, status: status(), applied: { applied: r.applied, restart: r.restart } });
        }
      }
    } catch (err) {
      reply(ask.seq, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  });
}
