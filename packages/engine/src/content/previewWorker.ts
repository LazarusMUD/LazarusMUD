/**
 * The printed-preview worker (ADR-0035 rule 3; SYS-platform-beta/editor-preview-printed): builds one world's GameData (base +
 * a draft) and renders records with the real engine (content/preview.ts), off the tick thread and the console's request
 * thread. Each worker has its own module state, so the world's game text and fact tables are installed here, from the
 * world's own content.db (a world with none stored is the example world, which carries its own words).
 *
 * One engine is kept: the last world + draft it was built for, keyed by the store's revision and the draft's changes, so
 * clicking through records of an unchanged draft builds once. A quest script's test run (editor-quests S4) builds a fresh
 * engine over that world's cached GameData for each run, as a run changes the world it runs in.
 */
import { worldLoadWords } from "./worldLoadWords.js";
import { WorldDataError } from "../data/worldData.js";
import { createHash } from "node:crypto";
import { parentPort } from "node:worker_threads";
import { buildGameData } from "../data/loader.js";
import { setOriginals } from "../originals/text.js";
import { setFactTables } from "../originals/factTables.js";
import { storeProvider, storeTables } from "../originals/bootOriginals.js";
import { exampleWorldText } from "../originals/exampleText.js";
import { exampleWorldTables } from "../originals/exampleTables.js";
import { ContentStore } from "./store.js";
import { draftChanges, getDraft, withDraftApplied } from "./drafts.js";
import { PreviewEngine, WorldNotReady, type PreviewKind, type PreviewResult, type ScriptTryAsk, type ScriptTryResult } from "./preview.js";
import type { GameData } from "../types/templates.js";
import { realBuild, type RealBuild, type RealBuildAsk } from "./realBuild.js";

/** A printed record (`kind` + `id`), or a quest script's test run (`try`; ADR-0036 rule 5). */
export type PreviewAskBody = { contentDb: string; draftId: number | null } & (
  { kind: PreviewKind; id: string } | { kind: "try"; ask: ScriptTryAsk } | { kind: "build"; ask: RealBuildAsk }
);
export type PreviewAsk = { seq: number } & PreviewAskBody;
/** A real build for a class (content/realBuild.ts; editor-sandbox-real-build-gear). */
export type RealBuildResult = { ok: true; build: RealBuild } | { ok: false; message: string; notYet?: true };
export type PreviewReply = { seq: number } & (PreviewResult | ScriptTryResult | RealBuildResult);

let cached: { key: string; engine: PreviewEngine; gameData: GameData } | null = null;
let textFor: string | null = null;

function engineFor(ask: PreviewAsk): PreviewEngine | string {
  const store = ContentStore.open(ask.contentDb, { existing: true });
  try {
    if (ask.draftId !== null && !getDraft(store, ask.draftId)) return `There is no draft ${ask.draftId}.`;
    const changes = ask.draftId === null ? "" : JSON.stringify(draftChanges(store, ask.draftId));
    const key = createHash("sha256").update(`${ask.contentDb}\n${store.revision()}\n${ask.draftId}\n${changes}`).digest("hex");
    if (cached?.key === key) return cached.engine;
    if (textFor !== ask.contentDb) {
      setOriginals(storeProvider(ask.contentDb) ?? exampleWorldText());
      setFactTables(storeTables(ask.contentDb) ?? exampleWorldTables());
      textFor = ask.contentDb;
    }
    const raw = ask.draftId === null ? store.rawContent() : withDraftApplied(store, ask.draftId, () => store.rawContent());
    cached?.engine.close();
    cached = null;
    const gameData = buildGameData(raw);
    const engine = new PreviewEngine(gameData);
    cached = { key, engine, gameData };
    return engine;
  } finally {
    store.close();
  }
}

export function answer(ask: PreviewAsk): PreviewReply {
  try {
    const e = engineFor(ask);
    if (typeof e === "string") return { seq: ask.seq, ok: false, message: e };
    if (ask.kind === "build") {
      const b = realBuild(cached!.gameData, ask.ask);
      return typeof b === "string" ? { seq: ask.seq, ok: false, message: b } : { seq: ask.seq, ok: true, build: b };
    }
    if (ask.kind !== "try") return { seq: ask.seq, ...e.render(ask.kind, ask.id) };
    // A run changes the world it runs in: each gets its own engine over the cached world, dropped after.
    const run = new PreviewEngine(cached!.gameData, ask.ask.seed ?? 1);
    try {
      return { seq: ask.seq, ...run.tryScript(ask.ask) };
    } finally {
      run.close();
    }
  } catch (err) {
    if (err instanceof WorldDataError) return { seq: ask.seq, ok: false, notYet: true, message: `The game can't load this world. ${worldLoadWords(err)}` };
    if (err instanceof WorldNotReady) return { seq: ask.seq, ok: false, notYet: true, message: err.message };
    return { seq: ask.seq, ok: false, message: `The preview could not be built: ${err instanceof Error ? err.message : String(err)}` };
  }
}

parentPort?.on("message", (ask: PreviewAsk) => parentPort!.postMessage(answer(ask)));
