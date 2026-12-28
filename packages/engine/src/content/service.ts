/**
 * The core content service (ADR-0042 rule 3; SYS-platform-beta/addon-content-service): what core offers every add-on
 * through `@lazarus/addon-api`. Core keeps the world, so the publish gate lives here, not in the editor: whoever asks, a
 * change set reaches a world's published records only through `publishGate.publish`, which runs `publishDraft`'s checks.
 *
 * Who may ask is the add-on's business (the editor's roles, `content/ops`): the gate takes the author's name it was given.
 *
 * - The live world: the game server publishes (ADR-0034), one at a time, in its LivePublisher. Core asks it over the
 *   operator CLI (`content live-use` / `content publish`, admin rows the console channel runs) and reads its answer.
 * - Any other world has no running game (ADR-0035 rule 5): nothing holds a record, and a publish only makes a new revision
 *   in that world's own content.db, here and at once.
 *
 * Errors that are not outcomes are thrown: a busy database (SQLITE_BUSY / SQLITE_LOCKED after `writeWaitMs`) and a
 * DraftError (e.g. a change set that does not exist); the caller maps them to its own answers.
 */
import type { CommandWords } from "../shared/commandTable.js";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  ChangeSetId, ChangeSetRefusal, ChangeSets, ChangeSetState, ContentService, EngineWorker, SandboxInfo, SandboxService, History, LiveUseOutcome, Pack, PackRecord, PackRefusal, Packs, PublishGate, PublishInfo as ApiPublishInfo,
  PublishOutcome, RecordKey, StepSnapshot, StoredRecord, WorldHandle, WorldHandles, WorldId, WorldOpenRefusal, WorldReads, WorldRecords, WorldRefusal, Worlds, WorldStorage,
} from "@lazarus/addon-api";
import type { ContentKind } from "@lazarus/game-model";
import {
  approveDraft,
  approvalOf, BUNDLE_MAX, changeRows, checkDraft, createDraft, discardDraft, draftChanges, draftMark, getDraft, getPublish, listDrafts, listPublishes, publishChanges,
  publishDraft, rebaseDraft, recordHistory, recordStep, requireApproval, resolveConflict, stageDelete, stageRecord, startDraftFrom, stepDraft, stepPeek, stepState, undoPublish, unstage, withDraftApplied,
  type ChangeRows, type PublishInfo,
} from "./drafts.js";
import { checkPack, exportPack, PACK_MAX, packOfTake, PackRefused } from "./packs.js";
import { ContentStore } from "./store.js";
import { isOriginalsKind, ORIGINALS_EDITED, tableProblems, wordProblems, wordRows } from "../originals/originalsEdits.js";
import { TEXT_NOTES } from "../originals/textNotes.js";
import { FACT_TABLE_NAMES } from "../originals/factTables.js";
import { storageOn, storageProblem } from "./worldStorage.js";
import { createWorld, listWorlds, LIVE_WORLD, renameWorld, worldDb, WorldRefused, type WorldHome } from "./worlds.js";
import { liveUseFrom } from "../world/liveUse.js";
import { listMaps, mapGraph, spawnMonsters } from "./mapGraph.js";
import { PrintedPreviews } from "./previewHost.js";
import { SandboxPool, type SandboxState } from "./sandboxHost.js";
import { playCountsService } from "./playCountsRead.js";
import { worldChecklist } from "./worldChecklist.js";
import { blockLines, buildQuestGraph, scriptLines } from "./questGraph.js";
import { setArg } from "./questLines.js";
import { usedByInDraft } from "./xref.js";
import { worldCopyPage } from "./worldCopy.js";
import { RESTART_KINDS } from "./livePatch.js";
import { originalString } from "../originals/text.js";
import type { CliResult } from "../platform/adminConsole.js";
import type { LiveUse } from "./xref.js";
import type { PlayHub } from "./sandboxPlay.js";
import { bootPublishOf, cancelBootPublish, publishAtBoot } from "./bootPublish.js";

/** This core's host API version: `@lazarus/addon-api`'s HOST_API_VERSION (service.test.ts holds them equal). */
export const HOST_API_VERSION = "2.22.0";

/** Core's values of the API's limits (`@lazarus/addon-api` BUNDLE_MAX, PACK_MAX; service.test.ts holds them equal). */
export { BUNDLE_MAX, PACK_MAX };
/** Core's printable kinds (`@lazarus/addon-api` PREVIEW_KINDS; service.test.ts holds them equal). */
export { PREVIEW_KINDS } from "./previewHost.js";

/** The most bare-delete keys one `content live-use` row carries (net/server/admin.ts CONTENT_LIVE_USE_MAX_KEYS); more go in batches. */
export const LIVE_USE_BATCH = 1000;

export interface ContentServiceOptions {
  /** A world's content.db, or undefined when there is none (content/worlds.ts `worldDb`, or the live one alone). */
  dbOf(world: WorldId): string | undefined;
  /** The game server, through the operator CLI. Absent = the live world's gate answers `no-engine`. */
  engine?: { cli(args: string[]): Promise<CliResult> };
  /**
   * editor-local-app: no game server runs any world here, the `live` one (the folder a builder opened) included: its publish
   * is done here at once, as another world's is, and nothing holds its records. Never set where a game server runs.
   */
  noGame?: boolean;
  now: () => Date;
  /** How long a publish waits on a lock someone else holds before the busy error is thrown. */
  writeWaitMs: number;
  /** The printed-preview worker behind `engineWorker` (tests pass their own); default one, started on the first ask. */
  printed?: Pick<PrintedPreviews, "ask" | "tryScript" | "realBuild">;
  /** The sandboxes behind `sandboxes` (editor-sandbox-play; tests pass their own); default one pool, no worker until a start. */
  sandboxPool?: SandboxPool;
  /** The console's play area (editor-sandbox-play S2): its pool is the sandboxes' pool; `playPage` mints its tickets. */
  play?: PlayHub;
}

/** The queued row's answer from `admin ... --json` output: `{id, result}` on the last JSON line; result null = still pending. */
export function rowResult(r: CliResult): { id?: number; result: string | null } | undefined {
  const line = r.stdout.trim().split("\n").reverse().find((l) => l.startsWith("{"));
  if (!line) return undefined;
  try {
    const v = JSON.parse(line) as { id?: number; result?: unknown };
    return { id: v.id, result: typeof v.result === "string" ? v.result : null };
  } catch {
    return undefined;
  }
}

export function contentService(o: ContentServiceOptions): ContentService {
  const engineRow = async (args: string[]): Promise<{ id?: number; result: string | null } | undefined> => {
    if (!o.engine) return undefined;
    const r = await o.engine.cli([...args, "--json"]).catch(() => undefined);
    return r ? rowResult(r) : undefined;
  };

  const liveUse = async (world: WorldId, records: readonly RecordKey[]): Promise<LiveUseOutcome> => {
    const holders = new Map<string, string[]>();
    if (o.noGame || world !== LIVE_WORLD) return { ok: true, holders };
    let mapRoomsMax: number | undefined;
    const done = (): LiveUseOutcome => (mapRoomsMax === undefined ? { ok: true, holders } : { ok: true, holders, mapRoomsMax });
    if (records.length === 0) {
      // No record to ask about: one ask for the room limit alone. Nothing holds anything either way, so a failed ask is no fault.
      const row = await engineRow(["content", "live-use", "[]"]);
      try {
        const n = (JSON.parse(row?.result ?? "null") as { mapRoomsMax?: unknown } | null)?.mapRoomsMax;
        if (typeof n === "number" && Number.isFinite(n)) mapRoomsMax = n;
      } catch {
        // an answer core cannot read: no limit known
      }
      return done();
    }
    for (let i = 0; i < records.length; i += LIVE_USE_BATCH) {
      const row = await engineRow(["content", "live-use", JSON.stringify(records.slice(i, i + LIVE_USE_BATCH))]);
      if (!row || row.result === null) return { ok: false, why: "no-engine" };
      let answer: { holders?: Record<string, string[]>; mapRoomsMax?: unknown; error?: string };
      try {
        answer = JSON.parse(row.result) as typeof answer;
      } catch {
        return { ok: false, why: "no-engine" };
      }
      if (answer.error === "no-content-db") return { ok: false, why: "no-content-db", detail: {} };
      if (!answer.holders) return { ok: false, why: "engine-answer", answer: row.result };
      for (const [k, v] of Object.entries(answer.holders)) holders.set(k, v);
      if (typeof answer.mapRoomsMax === "number" && Number.isFinite(answer.mapRoomsMax)) mapRoomsMax = answer.mapRoomsMax;
    }
    return done();
  };

  /** Another world: no game runs it, so nothing holds a record and the publish is this world's own, at once. */
  const publishHere = (db: string, ids: readonly ChangeSetId[], author: string): PublishOutcome => {
    const store = ContentStore.open(db, { existing: true, timeout: o.writeWaitMs });
    try {
      return publishInProcess(store, ids, { author, now: o.now(), live: liveUseFrom(new Map()), backupDir: join(dirname(db), "backups") });
    } finally {
      store.close();
    }
  };

  const publishLive = async (ids: readonly ChangeSetId[], author: string): Promise<PublishOutcome> => {
    const row = await engineRow(["content", "publish", ids.join(","), "--author", author]);
    if (!row) return { ok: false, why: "no-engine" };
    // The CLI stopped waiting; the row is the engine's and finishes on its own (a publish queued behind another).
    if (row.result === null) return { ok: false, why: "pending", ...(row.id !== undefined ? { row: row.id } : {}) };
    let outcome: Record<string, unknown>;
    try {
      outcome = JSON.parse(row.result) as Record<string, unknown>;
    } catch {
      return { ok: false, why: "engine-answer", answer: row.result };
    }
    if (outcome.ok === true) {
      const r = outcome.result as { rev: number; hash: string; backup: string; check: unknown; bundle?: unknown };
      return { ok: true, rev: r.rev, hash: r.hash, backup: r.backup, check: r.check, ...(r.bundle ? { bundle: r.bundle } : {}), report: outcome.report, workerMs: outcome.workerMs };
    }
    const reason = (outcome.reason ?? (outcome.result as { reason?: unknown } | undefined)?.reason) as string | undefined;
    // Committed to content.db before the apply threw (livePublish.ts drain): published, live only from the next restart.
    if (reason === "apply-failed") return { ok: false, why: "committed-not-live", rev: outcome.rev, reason, message: outcome.message };
    if (reason === "restart-needed") return { ok: false, why: "restart-needed", detail: outcome };
    if (reason === "no-content-db") return { ok: false, why: "no-content-db", detail: outcome };
    return { ok: false, why: "refused", ...(reason !== undefined ? { reason } : {}), detail: outcome };
  };

  const publishGate: PublishGate = {
    liveUse,
    restartOnly: (kind) => !o.noGame && RESTART_KINDS.has(kind as ContentKind),
    publish: async (world, changeSets, { author }) => {
      if (world === LIVE_WORLD && !o.noGame) return publishLive(changeSets, author);
      const db = o.dbOf(world);
      if (!db) throw new Error(`There is no world ${world}.`);
      return publishHere(db, changeSets, author);
    },
  };
  const printed = o.printed ?? new PrintedPreviews();
  const engineWorker: EngineWorker = {
    printed: async (world, changeSet, kind, id) => {
      const db = o.dbOf(world);
      if (!db || !existsSync(db)) return { ok: false, why: "no-world", message: "There is no published world on this computer yet." };
      const r = await printed.ask(db, changeSet, kind, id);
      if (r.ok) return r;
      if (r.notYet) return { ok: false, why: "not-yet", message: r.message };
      // The worker's refusals for a change set or record that is not there all start "There is no " (previewWorker.ts, preview.ts).
      return { ok: false, why: r.message.startsWith("There is no ") ? "missing" : "unavailable", message: r.message };
    },
    tryScript: async (world, changeSet, ask) => {
      const db = o.dbOf(world);
      if (!db || !existsSync(db)) return { ok: false, why: "no-world", message: "There is no published world on this computer yet." };
      const r = await printed.tryScript(db, changeSet, ask);
      if (r.ok) return r;
      if (r.notYet) return { ok: false, why: "not-yet", message: r.message };
      return { ok: false, why: r.message.startsWith("There is no ") ? "missing" : "unavailable", message: r.message };
    },
    realBuild: async (world, changeSet, ask) => {
      const db = o.dbOf(world);
      if (!db || !existsSync(db)) return { ok: false, why: "no-world", message: "There is no published world on this computer yet." };
      const r = await printed.realBuild(db, changeSet, ask);
      if (r.ok) return r;
      if (r.notYet) return { ok: false, why: "not-yet", message: r.message };
      return { ok: false, why: r.message.startsWith("There is no ") ? "missing" : "unavailable", message: r.message };
    },
  };
  const pool = o.sandboxPool ?? o.play?.pool ?? new SandboxPool();
  const info = (s: SandboxState): SandboxInfo => ({
    id: s.id, world: s.world, changeSet: s.changeSet, seed: s.seed, startedAt: s.startedAt, links: s.links, idleSince: s.idleSince,
    tick: s.status.tick, paused: s.status.paused, characters: s.status.characters,
  });
  const sandboxes: SandboxService = {
    start: async (world, changeSet, so) => {
      const db = o.dbOf(world);
      if (!db || !existsSync(db)) return { ok: false, why: "no-world", message: "There is no published world on this computer yet." };
      const r = await pool.start(db, { world, changeSet }, so?.seed);
      return r.ok ? { ok: true, sandbox: info(r.sandbox), reused: r.reused } : r;
    },
    stop: (id) => pool.stop(id),
    list: () => pool.list().map(info),
    status: async (id) => {
      const s = await pool.refresh(id);
      return s && info(s);
    },
    addCharacter: (id, name, setup) => pool.addCharacter(id, name, setup),
    tool: (id, tool) => pool.tool(id, tool),
    dropCharacter: (id, character) => pool.dropCharacter(id, character),
    restart: async (id) => {
      const r = await pool.restart(id);
      return r.ok ? { ok: true, sandbox: info(r.sandbox) } : r;
    },
    apply: async (id) => {
      const r = await pool.apply(id);
      return r.ok ? { ok: true, sandbox: info(r.sandbox), applied: r.applied, restart: r.restart } : r;
    },
    bots: async (id, ask) => {
      // the sandbox's own map text (its play page's), which its runner plays on (SYS-platform-beta/editor-bot-playtest)
      if (!pool.status(id)) return { ok: false, why: "missing", message: `There is no running sandbox ${id}.` };
      const text = o.play ? await o.play.maps.text(id) : null;
      if (!text) return { ok: false, why: "unavailable", message: "This sandbox's map could not be built, so bots cannot find their way." };
      return pool.bots(id, ask, text);
    },
    botsReport: (id) => pool.botsReport(id),
    botsStop: (id) => pool.botsStop(id),
    connect: (id, character, onFrame) => pool.connect(id, character, onFrame),
    playPage: (id, character, account, label) =>
      o.play ? o.play.page(id, character, account, label) : { ok: false, why: "unavailable", message: "This server has no play area." },
  };
  // editor-telemetry-map T1b: the world's play counts, read-only (core writes them; platform/playCounts.ts)
  return { hostApi: HOST_API_VERSION, publishGate, engineWorker, sandboxes, playCounts: playCountsService(o.dbOf) };
}

/**
 * Core's reads of an open world's records (`@lazarus/addon-api` WorldReads; S4): the checklist, the maps and the spawn list;
 * S4b the quest graph, a block's lines, used-by (a change set's changes laid over) and the game's own label text.
 * They read `store.all`, so inside `changeSetsOver(store).withApplied` they see the world with that change set applied.
 */
export function readsOver(store: ContentStore): WorldReads<ContentKind> {
  const records = (k: ContentKind) => store.all(k);
  return {
    checklist: () => worldChecklist(records),
    maps: () => listMaps(records),
    map: (n) => mapGraph(records, n) ?? undefined,
    spawnMonsters: () => spawnMonsters(records),
    quests: () => buildQuestGraph(store),
    blockLines: (id) => blockLines(store, id) ?? undefined,
    scriptLines: (ids) => scriptLines(store, ids),
    setScriptArg: (id, at, value) => {
      const block = store.get("textblocks", String(id)) as { text: string; partTexts?: string[] } | undefined;
      if (!block) return undefined;
      try {
        return { partTexts: setArg(block, at, value) };
      } catch (e) {
        return { refused: e instanceof Error ? e.message : String(e) };
      }
    },
    usedBy: (kind, id, changeSet) =>
      changeSet === undefined ? store.whereUsed(kind, id) : usedByInDraft(store.whereUsed(kind, id), asContent(draftChanges(store, changeSet)), kind, id),
    gameText: (ids) => Object.fromEntries([...store.originalsTextOf(ids)].map(([id, b]) => [id, originalString(b).trim()])),
    originals: () => {
      const line = (id: string) => (store.get("words", id)?.line as string | undefined) ?? null;
      const edited = store.originalsMeta(ORIGINALS_EDITED);
      const source = store.originalsMeta("originals_source");
      return {
        source: source === "world" || source === "dll" || source === "import" ? source : null,
        edited: edited === null ? null : Number(edited),
        fallback: store.originalsMeta("originals_fallback"),
        words: wordRows(line, TEXT_NOTES),
        tables: FACT_TABLE_NAMES.map((name) => {
          const data = store.get("tables", name)?.data ?? null;
          return { name, data, problems: data === null ? [] : tableProblems(name, data, (store.get("tables", "command_words")?.data as CommandWords[] | undefined)) };
        }),
      };
    },
    copyPage: (after) => worldCopyPage(store, after),
    checkWord: (id, line) => wordProblems(id, line, (store.get("words", id)?.line as string | undefined) ?? undefined),
  };
}

/**
 * The publish gate run here, on an open store, with no game server to ask: a world nothing runs (the gate's own path), and
 * the restart run at the game server's boot (content/scheduleBoot.ts), before the world loads, where `live` is the saved
 * players' state. Same checks, outcomes and errors as `publishGate.publish`.
 */
export function publishInProcess(
  store: ContentStore,
  ids: readonly ChangeSetId[],
  o: { author: string; now: Date; live: LiveUse; backupDir: string },
): PublishOutcome {
  const r = publishDraft(store, ids, o);
  if (!r.ok) return { ok: false, why: "refused", reason: r.reason, detail: { ...r } };
  return { ok: true, rev: r.rev, hash: r.hash, backup: r.backup, check: r.check, ...(r.bundle ? { bundle: r.bundle } : {}) };
}

/** True when `e` is a refusal core threw from a change-set call (`ChangeSetRefusal`), not a fault. */
export function isRefusal(e: unknown): e is ChangeSetRefusal {
  return e instanceof Error && ((e as { refusal?: unknown }).refusal === "state" || (e as { refusal?: unknown }).refusal === "invalid");
}

/** True when `e` is a pack refusal (`@lazarus/addon-api` PackRefusal), not a fault. */
export function isPackRefusal(e: unknown): e is PackRefusal {
  const r = e instanceof Error ? (e as { refusal?: unknown }).refusal : undefined;
  return e instanceof PackRefused && (r === "invalid" || r === "missing");
}

/** True when `e` is a world refusal (`@lazarus/addon-api` WorldRefusal), not a fault. */
export function isWorldRefusal(e: unknown): e is WorldRefusal {
  return e instanceof WorldRefused;
}

/** Core's step snapshot: each open change set's rows. */
interface CoreSnapshot extends StepSnapshot {
  rows: Map<ChangeSetId, ChangeRows>;
}

/**
 * Change sets in an open world (`@lazarus/addon-api` ChangeSets): core's draft tables, in the caller's transaction on
 * `store`. Until the add-on API hands out world handles (addon-content-service S4, with the read surface) the editor opens
 * the store itself and asks for its change sets here.
 *
 * A step holds only core's rows: an add-on keeps its own beside it by the step's seq (`steps.peek`; editor-addon-move M1
 * moved the editor's area rows out to ops/stepAreas.ts).
 */
/**
 * A change set's changes as the add-on API types them. Since 2.12.0 a change may also carry `words` or `tables` (a world's text
 * and fact tables, originals/originalsEdits.ts), which the API names as kinds beside the content kinds (`ORIGINALS_KINDS`).
 */
const asContent = <T extends { kind: string }>(rows: T[]): (T & { kind: ContentKind })[] => rows as (T & { kind: ContentKind })[];
const asContentKind = (k: string): ContentKind => k as ContentKind;

export function changeSetsOver(store: ContentStore): ChangeSets<ContentKind> {
  return {
    create: (o) => createDraft(store, o),
    get: (id) => getDraft(store, id),
    list: (state) => listDrafts(store, state),
    changes: (id) => asContent(draftChanges(store, id)),
    count: (id) => (store.sqlite.prepare("SELECT COUNT(*) AS n FROM draft_changes WHERE draft_id = ?").get(id) as { n: number }).n,
    mark: (id) => draftMark(store, id),
    requireApproval: (id, needed) => requireApproval(store, id, needed),
    approve: (id, by, now) => approveDraft(store, id, by, now),
    approval: (id) => approvalOf(store, id),
    publishAtBoot: (ids, o) => publishAtBoot(store, ids, o),
    bootPublish: (id) => bootPublishOf(store, id),
    cancelBootPublish: (id, now) => cancelBootPublish(store, id, now),
    staging: (kind, recordId) =>
      (store.sqlite.prepare(
        "SELECT c.draft_id AS id, d.state AS state, c.after IS NULL AS deletes FROM draft_changes c JOIN drafts d ON d.id = c.draft_id WHERE c.kind = ? AND c.id = ? ORDER BY c.draft_id",
      ).all(kind, recordId) as { id: number; state: ChangeSetState; deletes: number }[]).map((r) => ({ id: r.id, state: r.state, deletes: r.deletes === 1 })),
    stage: (id, kind, record, o) => stageRecord(store, id, kind, record, o),
    stageDelete: (id, kind, recordId, o) => stageDelete(store, id, kind, recordId, o),
    unstage: (id, kind, recordId, now) => unstage(store, id, kind, recordId, now),
    discard: (id, now) => discardDraft(store, id, now),
    rebase: (id, now) => {
      const r = rebaseDraft(store, id, now);
      return { ...r, conflicts: asContent(r.conflicts) };
    },
    startFrom: (id, base, now) => {
      const r = startDraftFrom(store, id, base, now);
      return r && { ...r, conflicts: asContent(r.conflicts) };
    },
    resolveConflict: (id, kind, recordId, take, now) => resolveConflict(store, id, kind, recordId, take, now),
    withApplied: (id, read) => withDraftApplied(store, id, read),
    check: (id, holders) => {
      const c = checkDraft(store, id, { uses: (kind, rid) => [...(holders.get(`${kind}\t${rid}`) ?? [])] });
      return { ...c, conflicts: asContent(c.conflicts), restartOnly: asContent(c.restartOnly) };
    },
    steps: {
      snapshot: (ids) => {
        const rows = new Map<ChangeSetId, ChangeRows>();
        for (const d of ids) if (!rows.has(d) && getDraft(store, d)?.state === "open") rows.set(d, changeRows(store, d));
        const snap: CoreSnapshot = { changeSets: [...rows.keys()], rows };
        return snap;
      },
      record: (before) => {
        const snap = before as CoreSnapshot;
        return [...snap.rows].filter(([d, rows]) => recordStep(store, d, rows)).map(([d]) => d);
      },
      state: (id) => stepState(store, id),
      move: (id, dir, now, check) => stepDraft(store, id, dir, now, check && ((k, rid) => check(asContentKind(k), rid))),
      peek: (id, dir) => stepPeek(store, id, dir),
    },
  };
}

/** A publish as the API shows it: its change set by that name, the changes it made counted, no backup file. */
function apiPublish(p: PublishInfo, changes: number): ApiPublishInfo {
  return { rev: p.rev, at: p.at, author: p.author, changeSet: p.draftId, name: p.name, hash: p.hash, undoOf: p.undoOf, reviewer: p.reviewer, bundle: p.bundle, changes };
}

/** A world's publish history and undo (`@lazarus/addon-api` History; S3), in the caller's transaction on `store`. */
export function historyOver(store: ContentStore): History<ContentKind> {
  const count = (rev: number): number => (store.sqlite.prepare("SELECT COUNT(*) AS n FROM history WHERE rev = ?").get(rev) as { n: number }).n;
  return {
    publishes: (limit) => listPublishes(store, limit).map((p) => apiPublish(p, count(p.rev))),
    publish: (rev) => {
      const p = getPublish(store, rev);
      return p && apiPublish(p, count(rev));
    },
    changes: (rev) => asContent(publishChanges(store, rev)),
    ofRecord: (kind, id) => asContent(recordHistory(store, kind, id)),
    undo: (rev, o) => undoPublish(store, rev, o),
  };
}

/**
 * Packs of one open world (`@lazarus/addon-api` Packs; S3). Bringing one in is the add-on's (it stages `read`'s records).
 * `of` and `read` need no world: with no store, only `make` is refused (a fault: the caller named no world).
 */
export function packsOver(store: ContentStore | undefined): Packs<ContentKind> {
  return {
    make: (source, o) => {
      if (!store) throw new Error("packs.make needs an open world");
      return exportPack(store, "changeSet" in source ? { draftId: source.changeSet } : source, o);
    },
    of: (records, o) => packOfTake(records, o),
    read: (input) => {
      const { pack, take } = checkPack(input);
      // A pack may bring words and tables (packs.ts): typed as the API's K like ChangeSets.stage, which takes them too.
      return { pack, records: take } as unknown as { pack: Pack<ContentKind>; records: PackRecord<ContentKind>[] };
    },
  };
}

/**
 * The host's worlds (`@lazarus/addon-api` Worlds; S3). `dbOf` is core's, not the API's: until S4 hands out world handles the
 * editor opens a world's store itself, by the path core names (never a path a request names).
 */
export function worldsOver(home: WorldHome): Worlds & { dbOf(id: WorldId): string | undefined } {
  return {
    list: () => listWorlds(home),
    starts: () => ["empty", "example", "copy", ...(home.gameDataDir && existsSync(home.gameDataDir) ? (["import"] as const) : [])],
    create: (o) => createWorld(home, o),
    rename: (id, name) => renameWorld(home, id, name),
    dbOf: (id) => worldDb(home, id),
  };
}

/** A world core could not open (`@lazarus/addon-api` WorldOpenRefusal; S4c). */
export class WorldOpenRefused extends Error implements WorldOpenRefusal {
  readonly refused = "world-open" as const;
  constructor(readonly refusal: "missing" | "busy", message: string) {
    super(message);
  }
}

/** True when `e` is a world-open refusal, not a fault. */
export function isWorldOpenRefusal(e: unknown): e is WorldOpenRefusal {
  return e instanceof WorldOpenRefused;
}

const isSqliteBusy = (e: unknown): boolean => typeof (e as { code?: unknown })?.code === "string" && /^SQLITE_(BUSY|LOCKED)/.test((e as { code: string }).code);

/** One open store's records as the API shows them (in the caller's transaction, so `withApplied` sees the change set). */
function recordsOver(store: ContentStore): WorldRecords<ContentKind> {
  return {
    revision: () => store.revision(),
    name: () => store.worldName(),
    get: (kind, id) => store.get(kind, id),
    all: (kind) => store.all(kind),
    has: (kind, id) => store.has(kind, id),
    count: (kind) => store.count(kind),
    ids: (kind) => (store.sqlite.prepare("SELECT id FROM records WHERE kind = ? ORDER BY seq").all(kind) as { id: string }[]).map((r) => r.id),
    // The editor's search and table page read the stored text as it always has (ORDER BY seq; one kind by its seq).
    stored: (kind) =>
      (kind === undefined
        ? store.sqlite.prepare("SELECT kind, id, data FROM records ORDER BY seq").all()
        : store.sqlite.prepare("SELECT kind, id, data FROM records WHERE kind = ? ORDER BY seq").all(kind)) as StoredRecord[],
    hash: () => store.contentHash(),
  };
}


/** A handle over an open store (S4c): records, reads, change sets, history and packs, all on that one connection. */
export function handleOver(store: ContentStore, world: WorldId, mode: "read" | "write", storage?: WorldStorage): WorldHandle<ContentKind> {
  let sets: ChangeSets<ContentKind> | undefined;
  let hist: History<ContentKind> | undefined;
  let packs: Packs<ContentKind> | undefined;
  const h: WorldHandle<ContentKind> = {
    world,
    mode,
    records: recordsOver(store),
    reads: readsOver(store),
    get changeSets() { return (sets ??= changeSetsOver(store)); },
    get history() { return (hist ??= historyOver(store)); },
    get packs() { return (packs ??= packsOver(store)); },
    transaction: (fn) => store.transaction(fn),
    storage: () => storageOn(store.sqlite, storage),
  };
  return h;
}

/**
 * The host's world handles (`@lazarus/addon-api` WorldHandles; S4c): core opens the world's content.db (the path core names,
 * never one a request names) for one call and closes it after. `read` opens read-only, so a publish is seen at the next call;
 * `write` opens the existing store and waits `writeWaitMs` for a writer (then refuses `busy`).
 */
export function worldHandlesOver(dbOf: (id: WorldId) => string | undefined, o: { writeWaitMs: number; storage?: WorldStorage }): WorldHandles<ContentKind> {
  if (o.storage) {
    const p = storageProblem(o.storage);
    if (p) throw new Error(p);
  }
  return {
    use: (world, mode, fn) => {
      const db = dbOf(world);
      if (!db || !existsSync(db)) throw new WorldOpenRefused("missing", `There is no world ${world}.`);
      let store: ContentStore;
      try {
        store = mode === "read" ? ContentStore.open(db, { readonly: true }) : ContentStore.open(db, { existing: true, timeout: o.writeWaitMs });
      } catch (e) {
        if (isSqliteBusy(e)) throw new WorldOpenRefused("busy", `World ${world} is busy (a publish may be running).`);
        throw e;
      }
      try {
        return fn(handleOver(store, world, mode, o.storage));
      } catch (e) {
        if (isSqliteBusy(e)) throw new WorldOpenRefused("busy", `World ${world} is busy (a publish may be running).`);
        throw e;
      } finally {
        store.close();
      }
    },
  };
}

