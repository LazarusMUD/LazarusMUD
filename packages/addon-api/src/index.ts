/**
 * @lazarus/addon-api: the add-on host API, v1 (ADR-0042 rule 5; SYS-platform-beta/addon-content-service).
 *
 * Core keeps the world (ADR-0042 rule 3) and offers it to add-ons through the content service. This first part is the
 * publish gate: whoever made a change set, core runs its checks, applies it, reloads the running world and records the
 * history. An add-on decides who may ask (its own roles); core decides whether the change set goes in.
 *
 * A world is named by its id (`LIVE_WORLD_ID` = the one the game server runs). A change set is today's draft.
 *
 * 1.0.0: the publish gate. 1.1.0: change sets (`ChangeSets`): create, stage, unstage, discard, rebase, conflicts, steps,
 * the gate's check and reads with a change set applied. 1.2.0: history and undo (`History`), packs (`Packs`), worlds
 * (`Worlds`), and the limits `BUNDLE_MAX`, `PACK_MAX`, `PACK_FORMAT`/`PACK_VERSION`. 1.3.0: the engine worker
 * (`EngineWorker`: a record as the game prints it) and the world read surface (`WorldReads`: checklist, maps, spawn list).
 * 1.4.0: more reads (`WorldReads` quest graph, a script block's lines, used-by with a change set laid over, the game's
 * own text for labels) and `PublishGate.restartOnly`. 1.5.0: world handles (`WorldHandles`, `WorldHandle`, `WorldRecords`): one
 * world's records, reads, change sets, history and packs from core, so an add-on never opens a world's database. 1.6.0:
 * `WorldRecords.stored` (each record's stored text, for scans and comparisons) and `hash`, `ChangeSets.count`. 1.7.0:
 * `WorldRecords.ids` and `ChangeSets.staging` (which change sets stage a record), for an add-on's next free id. 1.8.0: the
 * package manifest (`AddonManifest`, `addon.json`) and its limits (`ADDON_KINDS`, `ADDON_FORMAT`, `ADDON_SIG_NAMESPACE`).
 * 1.9.0: the entry contract (`AddonActivate`, `AddonContext`, `AddonServer`, `AddonRequest`, `AddonResponse`): what the console
 * host calls when it loads an add-on, and how a request under its mount reaches it. 1.10.0: `AddonContext.settings()` (the
 * sysop's values of the settings the manifest declares) and `AddonSettingValue`. 1.11.0: `AddonContext.jobs` (`AddonJobs`:
 * work that runs every N minutes or at a time, in the console host, one at a time per add-on, stopped at the console's
 * shutdown) and its limits `ADDON_JOBS_MAX`, `ADDON_JOB_EVERY_MAX`. 1.12.0: `ChangeSets.mark` (a change set's staged rows as one
 * hash) and `ChangeSets.steps.peek` (the step an undo or redo would take: its seq and records), so an add-on keeps its own
 * data beside a step. 1.13.0: the publish gate's approval (`ChangeSets.requireApproval`, `ChangeSets.approve`): an add-on that
 * reviews says when a set needs an approval and stamps one; core's gate checks it under its write lock. `ChangeSetInfo.review`
 * is deprecated (core no longer keeps review; removed in 2.0.0, below). 1.14.0: `ChangeSets.approval` (the stamp as core keeps it:
 * needed, by whom, and whether it still holds), so an add-on keeping its own review word can settle the two to agree.
 * 1.15.0: world storage (`WorldStorage`, `WorldHandle.storage`, `AddonSql`): an add-on's own file in each world's folder,
 * attached on the handle's connection, so its writes and the world's commit or roll back in one `transaction`.
 * 1.16.0: `AddonContext.content` (`AddonContent`: worlds, world handles with the add-on's world storage, the publish gate,
 * the engine worker) and `AddonContext.openDb` (`AddonDb`: an SQLite file of its own in its data folder, declared in
 * `storage`).
 * 1.17.0: what a mount with its own sign-in needs (ADR-0042 rule 4): `AddonManifest.signIn` (signed-out requests and API
 * keys reach it), the request's context (`AddonRequest.headers`, `cookies`, `client`, `key`), cookies out
 * (`AddonResponse.cookies`, set under the console's rules), `AddonServer.bodyMax`, and `AddonContext.mail`, `secret` and
 * `publicOrigin`.
 * 1.18.0: each refusal names what refused it (`Refusal.refused`: `change-set`, `pack`, `world`, `world-open`) and the
 * guards `isChangeSetRefusal`, `isPackRefusal`, `isWorldRefusal`, `isWorldOpenRefusal` tell them apart (their `refusal`
 * words overlap: a pack's `missing` thrown inside a world call is not the world's), so an add-on needs no core class.
 * 1.19.0: `AddonContent.packs` (packs with no world: `of` and `read`, e.g. a pack of records taken from a comparison) and
 * `AddonContent.compare` (`Compare`: a world or a world with one open change set applied, read as a side; two sides record
 * by record; the records to take from one).
 * 1.20.0: publish at the game server's next boot (`ChangeSets.publishAtBoot`, `bootPublish`, `cancelBootPublish`): add-ons
 * load on the host, so only core can publish before the world loads. Core keeps the row and runs it at boot (the set's
 * mark then, the approval stamp, the publish gate); the add-on reads the outcome back.
 * 2.0.0: `ChangeSetInfo.review` removed (deprecated since 1.13.0; core dropped the column). An add-on that reviews keeps its
 * own word (`ReviewWord`). Nothing else changed: an add-on that never read `review` only widens its `hostApi` range.
 * 2.1.0: `WorldReads.scriptLines(ids)`: many blocks' parsed lines in one read, with no graph built (editor-quests S2: a
 * quest's step cards; `blockLines` builds the whole graph for one block).
 * 2.2.0: `EngineWorker.tryScript`: a quest script's test run on a pretend character (ADR-0036 rule 5, editor-quests S4): each
 * line the game looked at and how it ended, the game's own text, and what the run changed.
 * 2.3.0: `WorldReads.setScriptArg(id, at, value)`: a block's part texts with one argument's number rewritten by core's own
 * reader (only that argument's sign and digits change), for editor-quest-line-edit; the add-on stages the record itself.
 * 2.4.0: `SandboxService` (`ContentService.sandboxes`, `AddonContent.sandboxes`): a world with a change set laid over it, run by
 * the real engine with real ticks in its own worker, players in memory and never saved (editor-sandbox-play, ADR-0039 rule 6):
 * start or reuse, stop, list, status, a set-up character, the builder tools, restart with the latest change set, and a client
 * link to one character (the game protocol's frames both ways).
 * 2.5.0: `SandboxService.playPage`: the play page for one sandbox character under the add-on's mount (`<mount>/play/`), with a
 * single-use ticket in it; core serves its socket and files and gives it an opaque origin (editor-sandbox-play S2).
 * 2.6.0: `SandboxService.dropCharacter`: signs one character out of a sandbox at once (its page's link closes), so a builder
 * who switches test character keeps one in the sandbox (editor-sandbox-play S3).
 * 2.7.0: `SandboxService.playPage` takes an optional `label`, the draft's name; the page's play meta carries it with the
 * character's name (editor-sandbox-play-meta).
 * 2.8.0: `EngineWorker.realBuild`: a real build for a race, class and level read from the world (the class stat plan, the level
 * kit from the world's shops, the class's spells), and `SandboxCharacter.stats` / `.worn` (with `ScriptTry.character`): stats as
 * trained and gear put on by the game's own rules; a sandbox character's level is trained one level at a time
 * (editor-sandbox-real-build-gear).
 * 2.9.0: `SandboxService.apply`: the change set as it is now laid over a running sandbox through core's live apply, every
 * character kept as it is (editor-sandbox-live-apply).
 * 2.10.0: `SandboxService.bots` / `botsReport` / `botsStop`: a bot playtest in a running sandbox, bots set up as real builds
 * that walk or hunt an area on the sandbox's own offline runner; the report lists rooms no bot could reach, deaths and stuck
 * spots (editor-bot-playtest).
 * 2.11.0: `PlayCountsService` (`ContentService.playCounts`, `AddonContent.playCounts`): how a world is played, counted by the day
 * and never who (visits, kills, deaths, items picked up, quest lines), read-only from the world's own file
 * (editor-telemetry-map T1b).
 * 2.13.0: a pack carries a world's words and tables (`records.words` = `{id, line}`, `records.tables` = `{name, data}`);
 * `Packs.read` lists them as `{kind: "words" | "tables", id, record: {line} | {data}}`, never as deletes, and `make` from a
 * change set or picked records includes them (world-own-text-tables piece 4).
 * 2.14.0: `AddonContext.game` (`AddonGame`): read-only, named reads of the sysop's game options an add-on may show; the first
 * is `currencyName` (the fifth coin's name, USRCURNM; editor-runic-name-shown).
 * 2.15.0: `AddonGame.gossip` (`AddonGossip`): players' gossip as it goes out, while an add-on listens, and posting into the
 * game's gossip under a `[Discord]`-tagged name; an `AddonSetting` of type `secret` (kept like text, drawn masked, never
 * sent back to the console's page: a bot token) (addon-discord-gossip D2).
 * 2.16.0: `WorldStart` `{from: "records", content}`: a world made from records, words and tables an add-on read
 * (`WorldImport`: an importer of the operator's own game files), with every check a game data import makes; never listed by
 * `Worlds.starts`. `WorldOriginalsInfo.source` gains `"import"` (importer-addon-split I1).
 * 2.17.0: `AddonContext.local`: the add-on runs on a builder's own computer, with no game server; `ChangeSets.startFrom`: a
 * change set made in a copy of this world, from an earlier revision of it (editor-local-app).
 * 2.18.0: `WorldReads.copyPage` (`WorldCopyPage`): the whole published world, page by page (editor-local-app).
 * 2.19.0: a pack says which record each change is of: help topics, ability names, config and the world's settings travel in
 * `records.placed` (`{kind, id, record}`); `Packs.read` refuses a pack that lists those kinds without it (editor-local-app).
 * 2.20.0: `PrintedOutcome`, `ScriptTryOutcome` and `RealBuildOutcome` say `not-yet` when the world lacks
 * something the run needs (a race and a class, a room World names), apart from `unavailable`, which is a fault (editor-preview-missing-race).
 * 2.21.0: `PublishGate.liveUse`'s ok answer may carry `mapRoomsMax`, the most rooms the game server builds players' maps for;
 * optional both ways: an older game server leaves it out, an older add-on ignores it (map-build-heap-scales-with-world).
 * 2.22.0: a world's words take the ids `cnf:<ENTRY>` (`cnf:USREXIT`): lines an importer read from the configuration text files of the
 * operator's own game. An older server refuses them, so an add-on that sends one needs `^2.22.0` (lawful-page-from-operator-text).
 */

/** This package's host API version (semver). An add-on's `addon.json` `hostApi` range must accept it (ADR-0042 rule 5). */
export const HOST_API_VERSION = "2.22.0";

/** The world the game server is running (content/worlds.ts LIVE_WORLD). */
export const LIVE_WORLD_ID = "live";

export type WorldId = string;
export type ChangeSetId = number;

/** One record by kind and id (kind = a content kind, e.g. `rooms`). */
export interface RecordKey {
  kind: string;
  id: string;
}

/** Why core could not reach the game server, or what it answered instead of a result. */
export type EngineFault =
  /** No game server to ask (none configured, unreachable, or its operator command failed). */
  | { ok: false; why: "no-engine" }
  /** The game server runs a world with no content.db, so it cannot publish or say what is in use. */
  | { ok: false; why: "no-content-db"; detail: Record<string, unknown> }
  /** The game server answered something core could not read. */
  | { ok: false; why: "engine-answer"; answer: string };

/**
 * Which running things hold each record (key `kind\tid`); a record nothing holds is absent. `mapRoomsMax`: the most rooms the
 * game server builds players' maps for, when the game server says (absent from an older one, and for a world no game runs).
 */
export type LiveUseOutcome = { ok: true; holders: Map<string, string[]>; mapRoomsMax?: number } | EngineFault;

/** A publish that went in: the new revision, its hash, the backup taken before it, and the gate's check. */
export interface Published {
  ok: true;
  rev: number;
  hash: string;
  backup: string;
  check: unknown;
  /** A bundle's per-change-set parts. */
  bundle?: unknown;
  /** The running world's apply report (live world only). */
  report?: unknown;
  workerMs?: unknown;
}

export type PublishOutcome =
  | Published
  /** The game server is still running it (queued behind another); it finishes on its own. */
  | { ok: false; why: "pending"; row?: number }
  /** Committed as `rev`, but the running world could not take it: it takes effect at the next restart. */
  | { ok: false; why: "committed-not-live"; rev: unknown; reason: string; message: unknown }
  /** An earlier publish is waiting for a restart; nothing more goes in until then. */
  | { ok: false; why: "restart-needed"; detail: Record<string, unknown> }
  /** The gate refused it (its check failed, a conflict, a stale base ...): `detail` is the gate's answer. */
  | { ok: false; why: "refused"; reason?: string; detail: Record<string, unknown> }
  | EngineFault;

/** The publish gate (ADR-0042 rule 3): the only way a change set reaches a world's published records. */
export interface PublishGate {
  /** What in the running world holds these records (deletes need it before a publish). Not the live world: nothing. */
  liveUse(world: WorldId, records: readonly RecordKey[]): Promise<LiveUseOutcome>;
  /** Check, apply, reload and record one change set or a bundle, under `author`'s name. */
  publish(world: WorldId, changeSets: readonly ChangeSetId[], o: { author: string }): Promise<PublishOutcome>;
  /** 1.4.0: a change to this kind reaches the running world only at its next restart (the rest apply at once). */
  restartOnly(kind: string): boolean;
}

/** A record as stored: its fields by name (a content kind's schema says which). */
export type RecordValue = Record<string, unknown>;

export type ChangeSetState = "open" | "published" | "discarded";
/** A change set's approval stamp as the publish gate reads it (1.14.0, `ChangeSets.approval`). */
export interface ApprovalInfo {
  readonly needed: boolean;
  /** A stamp is there (it may not hold). */
  readonly stamped: boolean;
  /** The stamp's reviewer name; null = no stamp, or a stamp copied from before 1.13.0 that kept no name. */
  readonly by: string | null;
  /** A stamp is there and the set's rows are the ones it stamped (the gate would take it). */
  readonly holds: boolean;
}

/** 1.20.0: a publish set for the next boot (`ChangeSets.publishAtBoot`). */
export type BootPublishId = number;
export type BootPublishState = "waiting" | "running" | "done" | "refused" | "cancelled";
/** How a boot publish ended: published as `rev`, or refused (`reason`: `not-open`, `changed`, a publish refusal, `error`). */
export type BootPublishOutcome =
  | { readonly rev: number }
  | { readonly reason: string; readonly message: string; readonly changeSet?: ChangeSetId };
export interface BootPublishInfo {
  readonly id: BootPublishId;
  readonly changeSets: readonly ChangeSetId[];
  readonly author: string;
  readonly state: BootPublishState;
  /** Set once it ran (done or refused); null while waiting, running or cancelled. */
  readonly outcome: BootPublishOutcome | null;
  readonly setAt: string;
  /** When it ran or was cancelled (UTC ISO); null while waiting. */
  readonly ranAt: string | null;
}

/** Where an open change set is in review: an add-on's own word (core keeps none since 1.13.0; 2.0.0 dropped `ChangeSetInfo.review`). */
export type ReviewWord = "editing" | "ready" | "changes" | "approved";

export interface ChangeSetInfo {
  id: ChangeSetId;
  name: string;
  author: string;
  /** The world revision its changes were staged (or last rebased) on. */
  baseRev: number;
  state: ChangeSetState;
  createdAt: string;
  updatedAt: string;
  /** The revision this change set undoes, else null. */
  undoOf: number | null;
}

/** One record a change set adds, changes or deletes. */
export interface ChangeSetChange<K extends string = string> {
  kind: K;
  id: string;
  /** The record as published when staged (or last rebased); null = it did not exist. */
  before: RecordValue | null;
  /** The record the change set publishes; null = it deletes it. */
  after: RecordValue | null;
  /** For a delete: what replaces the record in the running world (a monster may "despawn"). */
  replacement?: string;
  /** Set by a rebase: what is published now where the change set expected `before` (null = deleted since). */
  conflict?: { published: RecordValue | null; fields?: string[] };
}

export interface StepState {
  canUndo: boolean;
  canRedo: boolean;
}

/** What the gate's check says of a change set (base issues downgraded to warnings; conflicts block). */
export interface ChangeSetCheck<K extends string = string> {
  issues: unknown[];
  /** Base issues the change set resolves. */
  fixed: unknown[];
  conflicts: ChangeSetChange<K>[];
  blocked: boolean;
  /** Changes the running world takes only at the next restart. */
  restartOnly: { kind: K; id: string }[];
}

/** Before-state of the change sets an operation is about to change (`ChangeSets.steps.snapshot`); core's, opaque. */
export interface StepSnapshot {
  readonly changeSets: readonly ChangeSetId[];
}

/**
 * Why core refused a change-set call. Core throws an Error carrying `refusal`: `state` = not possible now (no such change
 * set, not open, nothing to undo, not in conflict ...), `invalid` = the record fails its kind's schema (`problems`).
 * Anything else thrown is a fault, not a refusal.
 */
export interface ChangeSetRefusal extends Error {
  /** (1.18.0) What refused (`isChangeSetRefusal`). */
  readonly refused: "change-set";
  readonly refusal: "state" | "invalid";
  readonly kind?: string;
  readonly id?: string;
  readonly problems?: unknown;
}

/**
 * Change sets in one open world (ADR-0042 rule 3: core keeps them; an add-on stages, core holds the rows). Calls run in
 * the caller's transaction on that world, so an add-on's own writes and its change-set calls commit or roll back together.
 * `now` is the caller's clock.
 */
export interface ChangeSets<K extends string = string> {
  create(o: { name: string; author: string; now: Date; undoOf?: number }): ChangeSetId;
  get(id: ChangeSetId): ChangeSetInfo | undefined;
  list(state?: ChangeSetState): ChangeSetInfo[];
  changes(id: ChangeSetId): ChangeSetChange<K>[];
  /** 1.6.0: how many records the change set adds, changes or deletes (`changes(id).length`, without reading them). */
  count(id: ChangeSetId): number;
  /**
   * 1.12.0: the change set's staged rows (each change's kind, id, before, after and replacement) as one hash: equal marks =
   * the same content to publish. Stable across versions, so a mark an add-on stored compares with one made later.
   */
  mark(id: ChangeSetId): string;
  /**
   * 1.13.0: whether this set's publish needs an approval (an add-on's review setting decides; call it on each publish ask).
   * The publish gate refuses `review` under its write lock when it is needed and no approval holds.
   */
  requireApproval(id: ChangeSetId, needed: boolean): void;
  /**
   * 1.13.0: stamps an approval by `by` (the name the publish records as its reviewer) on the set as it is now; null takes it
   * away. The stamp holds while `mark(id)` is the one stamped (a rebase keeps a stamp that held); an add-on also takes it
   * away itself when its review withdraws the approval or an edit lands.
   */
  approve(id: ChangeSetId, by: string | null, now: Date): void;
  /**
   * 1.14.0: the set's approval as the publish gate sees it: `needed` (the last `requireApproval`), `stamped`, `by` (the
   * stamp's name) and `holds` (a stamp whose mark is `mark(id)` now). Throws for a set core does not have.
   */
  approval(id: ChangeSetId): ApprovalInfo;
  /**
   * 1.20.0: sets these change sets (one, or a bundle in publish order) to publish at the game server's next boot, under
   * `author`'s name, as they are now (each set's `mark` is kept). At boot, core refuses a set that is no longer open
   * (`not-open`), or whose mark moved and whose approval stamp does not hold (`changed`); else it runs the publish gate,
   * which checks the stamp itself. Refuses (a `ChangeSetRefusal`, `state`) a set that is not open now. Answers the row's id.
   */
  publishAtBoot(ids: readonly ChangeSetId[], o: { author: string; now: Date }): BootPublishId;
  /** 1.20.0: a boot publish row as it stands (undefined = no such row). */
  bootPublish(id: BootPublishId): BootPublishInfo | undefined;
  /** 1.20.0: cancels a waiting boot publish. False = it is running, ran or was cancelled already. */
  cancelBootPublish(id: BootPublishId, now: Date): boolean;
  /**
   * 1.7.0: every change set that stages this record, in any state, oldest first; `deletes` = it stages the record's delete.
   * For a new record's id (one a change set holds is taken) and "is this record in the world or an open change set".
   */
  staging(kind: K, recordId: string): StagingOf[];
  /** Stages a record (add or change; schema-checked); returns its id (taken from the record unless `id`). */
  stage(id: ChangeSetId, kind: K, record: RecordValue, o: { now: Date; id?: string }): string;
  stageDelete(id: ChangeSetId, kind: K, recordId: string, o: { now: Date; replacement?: string }): void;
  unstage(id: ChangeSetId, kind: K, recordId: string, now: Date): void;
  discard(id: ChangeSetId, now: Date): void;
  /** Brings it onto the latest revision; the changes left in conflict come back (also kept on the change). */
  rebase(id: ChangeSetId, now: Date): { conflicts: ChangeSetChange<K>[]; dropped: number };
  /**
   * (2.17.0) Says the set's changes were made from revision `base.rev` of this world, in a copy of it, and rebases it from
   * there: what was published since merges or is marked in conflict, as for a set begun at that revision. Answers undefined,
   * changing nothing, when this world never had that revision with that hash. For a set just filled.
   */
  startFrom(id: ChangeSetId, base: { rev: number; hash: string | null }, now: Date): { conflicts: ChangeSetChange<K>[]; dropped: number } | undefined;
  resolveConflict(id: ChangeSetId, kind: K, recordId: string, take: "mine" | "theirs", now: Date): void;
  /** Runs `read` on the would-be world (published + this change set), always rolled back. */
  withApplied<T>(id: ChangeSetId, read: () => T): T;
  /**
   * The publish gate's check, without publishing. `holders` = what the running world holds (`PublishGate.liveUse`'s
   * answer, key `kind\tid`); an empty map for a world nothing runs.
   */
  check(id: ChangeSetId, holders: ReadonlyMap<string, readonly string[]>): ChangeSetCheck<K>;
  /** Undo steps: one operation = one step per change set it changed. */
  readonly steps: {
    /** Before an operation: the open change sets among `ids` as they are. */
    snapshot(ids: readonly ChangeSetId[]): StepSnapshot;
    /** After it: one step for each that changed since `before`; returns those. */
    record(before: StepSnapshot): ChangeSetId[];
    state(id: ChangeSetId): StepState;
    /** One step back or forward; `check` sees each record of the step first and may throw to refuse it. */
    move(id: ChangeSetId, dir: "undo" | "redo", now: Date, check?: (kind: K, recordId: string) => void): void;
    /**
     * 1.12.0: the step `move(id, dir)` would take, else undefined: its `seq` (unique in the change set while the step
     * stands; after an undo, a new step may take the seq of a step it drops) and the records it touches. Right after
     * `record`, `peek(id, "undo")` is the step just recorded.
     */
    peek(id: ChangeSetId, dir: "undo" | "redo"): { seq: number; records: RecordKey[] } | undefined;
  };
}

/** 1.7.0: one change set that stages a record (`ChangeSets.staging`). */
export interface StagingOf {
  id: ChangeSetId;
  state: ChangeSetState;
  deletes: boolean;
}

/** The most change sets one publish takes (a bundle, all or none). */
export const BUNDLE_MAX = 20; // cap: input one publish takes at most 20 change sets

/** One publish in a world's history (newest first in `History.publishes`). */
export interface PublishInfo {
  rev: number;
  at: string;
  author: string;
  /** The change set it published; null for the world's first import. */
  changeSet: ChangeSetId | null;
  name: string;
  hash: string;
  /** The revision this publish undid, else null. */
  undoOf: number | null;
  /** Who approved the change set (an add-on's review word, kept with the publish), null = none. */
  reviewer: string | null;
  /** The first revision of the bundle it was part of, null = published alone. */
  bundle: number | null;
  /** How many records it changed. */
  changes: number;
}

/** One record a publish changed. */
export interface HistoryEntry<K extends string = string> {
  rev: number;
  kind: K;
  id: string;
  before: RecordValue | null;
  after: RecordValue | null;
  replacement?: string;
}

/**
 * A world's publish history (ADR-0042 rule 3: history and undo are core's). Undo is a new change set that puts a publish
 * back (all of it, or `only` some records); a record changed again since is staged as a conflict. Undo refuses with
 * `refusal: "state"` when the revision has nothing to put back. Calls run in the caller's transaction, as `ChangeSets`.
 */
export interface History<K extends string = string> {
  publishes(limit?: number): PublishInfo[];
  publish(rev: number): PublishInfo | undefined;
  changes(rev: number): HistoryEntry<K>[];
  ofRecord(kind: K, id: string): HistoryEntry<K>[];
  undo(rev: number, o: { author: string; now: Date; only?: readonly { kind: K; id: string }[] }): ChangeSetId;
}

/** A content pack's file format and the version this API reads and writes. */
export const PACK_FORMAT = "lazarus-pack";
export const PACK_VERSION = 1;
/** The most records (and deletes) one pack carries. */
export const PACK_MAX = 5000; // cap: input records and deletes per pack

/**
 * A content pack: some records of one world (and a change set's deletes) as one JSON file, to come into another world.
 * 2.13.0: `records.words` and `records.tables` may carry the world's words (`{id, line}`) and tables (`{name, data}`).
 * 2.19.0: `records.placed` carries the records whose fields do not say which one they are, as `{kind, id, record}`.
 */
export interface Pack<K extends string = string> {
  format: typeof PACK_FORMAT;
  version: typeof PACK_VERSION;
  name: string;
  /** When it was made (ISO). */
  made: string;
  /** The world it was made from, as that world stood. */
  from: { world: string | null; revision: number; hash: string | null };
  records: Partial<Record<K | "placed", RecordValue[]>>;
  deletes: { kind: K; id: string }[];
}

/** One record a pack brings: the record, or null = delete it. */
export interface PackRecord<K extends string = string> {
  kind: K;
  id: string;
  record: RecordValue | null;
}

/** What a pack is made of: a change set's changes, picked published records, or whole kinds. */
export type PackSource<K extends string = string> = { changeSet: ChangeSetId } | { records: { kind: K; id: string }[] } | { kinds: K[] };

/**
 * Packs in one open world. Making or reading a pack refuses with `refusal: "invalid"` (no name, empty, too big, not a pack,
 * a kind this server does not know ...) or `refusal: "missing"` (no such change set or record). A pack comes into a world
 * as a change set: `read` gives its records, which the add-on stages (`ChangeSets.stage` / `stageDelete`) like any other.
 */
export interface Packs<K extends string = string> {
  /** A pack of this world's records. */
  make(source: PackSource<K>, o: { name: string; now: Date }): Pack<K>;
  /** A pack of records the add-on already holds (e.g. picked from another world), made as from `from`. */
  of(records: readonly PackRecord<K>[], o: { name: string; now: Date; from: Pack["from"] }): Pack<K>;
  /** Checks a pack's shape (its records' fields are checked when staged) and lists what it brings. */
  read(input: unknown): { pack: Pack<K>; records: PackRecord<K>[] };
}

/** Why a pack or world call was refused (an Error carrying `refusal`); anything else thrown is a fault. */
export interface PackRefusal extends Error {
  /** (1.18.0) What refused (`isPackRefusal`). */
  readonly refused: "pack";
  readonly refusal: "invalid" | "missing";
}

/** A world on this host (`LIVE_WORLD_ID` = the one the game server runs). */
export interface WorldSummary {
  id: WorldId;
  name: string;
  live: boolean;
  revision: number;
  /** Records across every kind (0 = an empty world). */
  records: number;
}

/**
 * 2.16.0: what an importer add-on hands core to make a world (`WorldStart` `records`). Core checks all of it as it checks a
 * game data folder and a world folder's own `text.json` / `tables.json`; anything it refuses is a `WorldRefusal` `invalid`.
 */
export interface WorldImport {
  /**
   * Records by content kind, as a game data folder's JSON files hold them: `races`, `classes`, `monsters`, `items`, `rooms`
   * and `spells` are required; `shops`, `messages`, `textblocks`, `actions`, `spawnmonsters`, `helptopics`, `maps` and
   * `abilitynames` may be left out. Each is an array.
   */
  records: Record<string, readonly unknown[]>;
  /** The game's options file as `[key, value]` lines in file order (core's `config`). */
  config: readonly (readonly [string, string])[];
  /** The world's anchors (a game data folder's `world.json`); absent or null = the defaults. */
  world?: unknown;
  /**
   * The world's words by text id (like), each a line of Latin-1 characters with its line end, as a world folder's
   * `text.json` `lines`; `fallback` (ending in `\r`) is said for an id it has no line for (absent = every id the game reads
   * must be here).
   */
  words: { lines: Readonly<Record<string, string>>; fallback?: string };
  /** The world's fact tables by name, as a world folder's `tables.json` `tables` (every table but `names` is required). */
  tables: Readonly<Record<string, unknown>>;
  /** Who read them, kept with the world (the add-on's name and version, and what it read); at most 200 characters. */
  importedBy: string;
}

/**
 * How a new world starts: empty, the example world, a copy of another world here, the host's own game data, or (2.16.0)
 * records an add-on read (`WorldImport`).
 */
export type WorldStart =
  | { from: "empty" }
  | { from: "example" }
  | { from: "import" }
  | { from: "copy"; world: WorldId }
  | { from: "records"; content: WorldImport };

/**
 * `invalid` = a bad name or start; `missing` = no such world; `taken` = the name is another world's; `unavailable` = this
 * host cannot (no game data folder to import).
 */
export interface WorldRefusal extends Error {
  /** (1.18.0) What refused (`isWorldRefusal`). */
  readonly refused: "world";
  readonly refusal: "invalid" | "missing" | "taken" | "unavailable";
}

/**
 * The worlds this host holds. Who may make or rename one is the add-on's business (its roles); core checks the rest. Which
 * world a call works in is the caller's: it names the world (S4 hands out a world handle for the reads).
 */
export interface Worlds {
  /** The live world first, then the rest by name. */
  list(): WorldSummary[];
  /** The starts this host offers a builder (`import` only when it has a game data folder; `records` is never listed). */
  starts(): WorldStart["from"][];
  create(o: { name: unknown; start: WorldStart; now: Date }): WorldSummary;
  /** Renames a world; its id stays. */
  rename(id: WorldId, name: unknown): WorldSummary;
}

/** The kinds the engine can print (a room as you stand in it, an item you hold, a monster you face). */
export type PreviewKind = "rooms" | "items" | "monsters";
export const PREVIEW_KINDS: readonly PreviewKind[] = ["rooms", "items", "monsters"];

/**
 * A record as the game prints it (`EngineWorker.printed`): the engine's own output, ANSI colours included. Refused:
 * `no-world` (the world has no content yet), `missing` (no such change set or record; `message` says which), `unavailable`
 * (the worker could not build it, stopped or took too long; `message` says so), `not-yet` (2.20.0: the world lacks something the
 * preview needs; `message` says what to add).
 */
export type PrintedOutcome = { ok: true; text: string } | { ok: false; why: "no-world" | "missing" | "unavailable" | "not-yet"; message: string };

/**
 * The engine run on a world in a worker, never on the game's tick thread and never on players.db (ADR-0039 rule 6). One worker
 * per host, started on the first ask; asks are answered in order.
 */
export interface EngineWorker {
  printed(world: WorldId, changeSet: ChangeSetId | null, kind: PreviewKind, id: string): Promise<PrintedOutcome>;
  /** A quest script's test run (`ScriptTry`), in the same worker. Refusals as `printed`'s. */
  tryScript(world: WorldId, changeSet: ChangeSetId | null, ask: ScriptTry): Promise<ScriptTryOutcome>;
  /** 2.8.0: a real build for `ask`'s race, class and level, read from the world with the change set laid over it. */
  realBuild(world: WorldId, changeSet: ChangeSetId | null, ask: RealBuildAsk): Promise<RealBuildOutcome>;
}

/** 2.8.0: the class a real build is for. `level` 1..9999. */
export interface RealBuildAsk {
  raceId: number;
  classId: number;
  level: number;
}

/** 2.8.0: the six stats, as a character trains them (natural values). */
export type TrainedStats = Record<"str" | "int" | "wil" | "agi" | "hea" | "chr", number>;

/**
 * 2.8.0: what a player of that race, class and level would have: each level trained, the class stat plan with every character
 * point it can spend (`cpLeft` = what a tier step left over), the gear to wield or wear in order (a weapon, then the main armour
 * slots, from the world's own shops, each one the character may use), carried items (a light), the class's spells up to the
 * level, and a purse in copper.
 */
export interface RealBuild extends RealBuildAsk {
  stats: TrainedStats;
  cpLeft: number;
  worn: number[];
  items: number[];
  spells: number[];
  copper: number;
}

export type RealBuildOutcome =
  | { ok: true; build: RealBuild }
  | { ok: false; why: "no-world" | "missing" | "unavailable" | "not-yet"; message: string };

/**
 * A quest script's test run (ADR-0036 rule 5): a pretend character stands in `room` (`map/room`) and either types `words`
 * there through the game's own command path, or has one block run on it as the game runs it (`words` for a pattern block).
 * Unset character fields keep the engine's viewer: the world's first creatable race and class, level 1, nothing carried, no
 * coins, grants or spells. `monsters` (template ids) stand in the room first. `seed`: the game RNG's (default 1).
 */
export interface ScriptTry {
  room: string;
  run: { how: "type"; words: string } | { how: "block"; block: number; mode: ScriptRunMode; words?: string };
  character?: {
    raceId?: number;
    classId?: number;
    level?: number;
    items?: number[];
    grants?: { id: number; value: number }[];
    copper?: number;
    spells?: number[];
    /** 2.8.0: stats as trained, each from the race's base to its cap, within the level's character points. */
    stats?: Partial<TrainedStats>;
    /** 2.8.0: items put on in this order by the game's own wield / wear rules (after `items`, which are carried). */
    worn?: number[];
  };
  monsters?: number[];
  seed?: number;
}

/**
 * One line the run looked at, in order, numbered as `WorldReads.scriptLines` numbers them (`part` from 0, `line` from 1);
 * `stoppedAt` = the index in that line's `tokens` of the token it stopped on (a pattern or threshold head is token 0), -1 = ran to its
 * end; `skipped` = its pattern or threshold lost, so it did not run; `no-match` = it ran and held no op; `depth` 0 = the block
 * the run started in (a `random`, `checkspell` or skill fail block runs one deeper).
 */
export interface ScriptTryLine {
  block: number;
  mode: ScriptRunMode;
  part: number;
  line: number;
  status: "done" | "failed" | "no-match" | "skipped";
  stoppedAt: number;
  depth: number;
}

/** What the run changed. Item lists are template ids, one per copy; rooms are `map/room`; an exit is its room and direction. */
export interface ScriptTryChanges {
  itemsGained: number[];
  itemsLost: number[];
  copperBefore: number;
  copperAfter: number;
  expGained: number;
  grantsSet: { id: number; value: number }[];
  grantsCleared: number[];
  spellsLearned: number[];
  spellsLost: number[];
  roomBefore: string;
  roomAfter: string;
  roomItemsAdded: number[];
  roomItemsRemoved: number[];
  monstersAdded: number[];
  exitsChanged: { room: string; dir: string }[];
}

export type ScriptTryOutcome =
  | {
    ok: true;
    /** The game's own output to the character, ANSI colours included. */
    text: string;
    /** Each block the run entered, in order (`roll` = a random block's 0..99 roll). */
    blocks: { block: number; mode: ScriptRunMode; depth: number; roll?: number }[];
    lines: ScriptTryLine[];
    changes: ScriptTryChanges;
  }
  | { ok: false; why: "no-world" | "missing" | "unavailable" | "not-yet"; message: string };

/**
 * 2.4.0: a sandbox's test character. As `ScriptTry.character` (unset fields keep a new character's: the world's first race and
 * class it may take, level 1, nothing carried, no coins, grants or spells), plus `room` (`map/room`; unset = the start room).
 * 2.8.0: a level above 1 is trained one level at a time as the game trains it (HP rolls, character points), full HP and mana.
 */
export interface SandboxCharacter {
  raceId?: number;
  classId?: number;
  level?: number;
  items?: number[];
  grants?: { id: number; value: number }[];
  copper?: number;
  spells?: number[];
  room?: string;
  /** 2.8.0: as `ScriptTry.character.stats`. */
  stats?: Partial<TrainedStats>;
  /** 2.8.0: as `ScriptTry.character.worn`; a refused item stops the set-up with the game's own line. */
  worn?: number[];
}

/**
 * 2.4.0: a builder tool (never a game command: no player can type one). `character` = the sandbox's own number for it
 * (`SandboxService.addCharacter`). `step` runs `ticks` (1..600) at once; `reseed` sets the game RNG's seed; `resetRooms` puts
 * each room (`map/room`) back as at boot.
 */
export type SandboxTool =
  | { tool: "goto"; character: number; room: string }
  | { tool: "level"; character: number; level: number }
  | { tool: "give"; character: number; item: number }
  | { tool: "coins"; character: number; copper: number }
  | { tool: "pause" }
  | { tool: "resume" }
  | { tool: "step"; ticks?: number }
  | { tool: "reseed"; seed: number }
  | { tool: "resetRooms"; rooms: string[] };

/** 2.4.0: one running sandbox. `links` = client links open now; `idleSince` = when the last closed (ms), null while one is open. */
export interface SandboxInfo {
  id: string;
  world: WorldId;
  changeSet: ChangeSetId | null;
  seed: number;
  startedAt: number;
  links: number;
  idleSince: number | null;
  tick: number;
  paused: boolean;
  characters: number;
}

/**
 * 2.4.0: refused: `no-world` (the world has no content yet), `missing` (no such change set or sandbox), `full` (the most
 * sandboxes, or characters in one, are running), `refused` (the sandbox said no: `message` says why), `unavailable` (it
 * stopped or did not answer).
 */
export type SandboxOutcome<T = object> =
  | ({ ok: true } & T)
  | { ok: false; why: "no-world" | "missing" | "full" | "refused" | "unavailable"; message: string };

/** 2.4.0: a client's link to one sandbox character: the game protocol's frames both ways. `send` is false once it is closed. */
export interface SandboxLink {
  send(frame: string): boolean;
  close(): void;
}

/**
 * 2.10.0: a bot playtest ask: the area's rooms (`map/room`), 1-4 bots, their level band (levels spread over it), `walk` (each
 * bot Travels to the rooms in turn, from the world's start room) or `hunt` (each plays the planner's loop for the band from a
 * room of the area), and 1-10 game minutes. One playtest per sandbox at a time.
 */
export interface SandboxBotsAsk {
  rooms: string[];
  count: number;
  band: { min: number; max: number };
  kind: "walk" | "hunt";
  minutes: number;
}

/** 2.10.0: one bot's playtest: rooms it stood in (`map/room`), its deaths (the striker as the game named it) and stuck spots (the runner's words). */
export interface SandboxBotResult {
  character: number;
  name: string;
  race: string;
  className: string;
  level: number;
  entered: string[];
  deaths: { room: string; roomName: string; killedBy: string }[];
  stops: { room: string | null; note: string }[];
}

/**
 * 2.10.0: a playtest's report. `unreachable`: the area's rooms no plain exit chain reaches from the start room (from the
 * graph); `unentered`: reachable on paper, but no bot entered; `failed`: why it ended early, else null.
 */
export interface SandboxBotsReport {
  running: boolean;
  kind: "walk" | "hunt";
  ticks: number;
  ticksMax: number;
  bots: SandboxBotResult[];
  unreachable: string[];
  unentered: string[];
  failed: string | null;
}

/** 2.11.0: what is counted (one per way a world is played). */
export type PlayCountMeasure = "visit" | "kill" | "death" | "pickup" | "quest";
export const PLAY_COUNT_MEASURES: readonly PlayCountMeasure[] = ["visit", "kill", "death", "pickup", "quest"];

/**
 * 2.11.0: one count, summed over the asked days. Only record ids, never who: `visit` a room; `kill` a room and the monster;
 * `death` a room and the monster that struck the last blow, or `other` (poison, bleeding, a player, a hang-up in a fight);
 * `pickup` an item and the room; `quest` a text block's part and line that ran. Rooms are `map/room` (the editor's room id).
 */
export interface PlayCount {
  measure: PlayCountMeasure;
  value: number;
  room?: string;
  monster?: number;
  other?: true;
  item?: number;
  block?: number;
  part?: number;
  line?: number;
}

/** 2.11.0: a read of the counts. Days are `YYYY-MM-DD` in the console's time zone, inclusive; absent = no bound. */
export interface PlayCountsAsk {
  from?: string;
  to?: string;
  measures?: readonly PlayCountMeasure[];
  /** Only counts in these rooms (`map/room`); quest lines have no room and are left out when this is given. */
  rooms?: readonly string[];
  items?: readonly number[];
  blocks?: readonly number[];
}

/**
 * 2.11.0: the world's play counts (editor-telemetry-map; core counts the live world, by the day, in a file beside its
 * content.db; ADR-0039 rule 5). Read-only. A world never played (or not yet written) reads as no counts. The console's
 * Play counts switch may be off: counting stops then, and what was kept stays readable.
 */
export interface PlayCountsService {
  /** The counts over the asked days, one per measure and bucket. `refused` when a day is not `YYYY-MM-DD` or a measure unknown. */
  read(world: WorldId, ask?: PlayCountsAsk): { ok: true; counts: PlayCount[] } | { ok: false; message: string };
  /** The first and last day with any count; null when nothing was counted yet. */
  days(world: WorldId): { first: string; last: string } | null;
}

/**
 * 2.4.0: the editor's sandboxes (ADR-0042 rule 3: core runs the engine; the add-on decides who may play). One worker per
 * sandbox; a sandbox nobody is linked to stops by itself after a while, and its state is thrown away.
 */
export interface SandboxService {
  /** Starts a sandbox for the world with the change set laid over it, or returns the running one for that pair (`reused`). */
  start(world: WorldId, changeSet: ChangeSetId | null, o?: { seed?: number }): Promise<SandboxOutcome<{ sandbox: SandboxInfo; reused: boolean }>>;
  stop(id: string): Promise<boolean>;
  list(): SandboxInfo[];
  status(id: string): Promise<SandboxInfo | undefined>;
  /** A new character, signed in and set up; `name` is its first name (letters). */
  addCharacter(id: string, name: string, setup: SandboxCharacter): Promise<SandboxOutcome<{ character: number }>>;
  tool(id: string, tool: SandboxTool): Promise<SandboxOutcome>;
  /** 2.6.0: signs `character` out at once (nothing is saved); `missing` when the sandbox is not running. */
  dropCharacter(id: string, character: number): Promise<SandboxOutcome>;
  /** Rebuilds the sandbox from the change set as it is now; every character back in the room it stood in. */
  restart(id: string): Promise<SandboxOutcome<{ sandbox: SandboxInfo }>>;
  /**
   * 2.9.0: lays the change set as it is now over the running sandbox, through core's live apply (ADR-0034), as a publish reaches
   * the live world: every character keeps its room, items and state (Restart puts each back to its saved set-up). `applied`
   * counts the records laid over, by kind (empty: nothing differed); `restart` lists changes of the kinds only a Restart builds in
   * (maps, world, config). `refused` when the draft no longer builds, or deletes with no replacement something the sandbox still
   * uses; then nothing changed.
   */
  apply(id: string): Promise<SandboxOutcome<{ sandbox: SandboxInfo; applied: Record<string, number>; restart: { kind: string; id: string }[] }>>;
  /** 2.10.0: starts a bot playtest; answers with its first report. `refused` when one is running or the ask is out of bounds. */
  bots(id: string, ask: SandboxBotsAsk): Promise<SandboxOutcome<{ bots: SandboxBotsReport }>>;
  /** 2.10.0: the playtest's report, running or the last one; null when the sandbox has had none. */
  botsReport(id: string): Promise<SandboxOutcome<{ bots: SandboxBotsReport | null }>>;
  /** 2.10.0: ends the playtest now (its bots signed out); the report stays. */
  botsStop(id: string): Promise<SandboxOutcome<{ bots: SandboxBotsReport | null }>>;
  /** A link to one character; null when the sandbox is not running. */
  connect(id: string, character: number, onFrame: (frame: string) => void): SandboxLink | null;
  /**
   * 2.5.0: the play page for `character` of sandbox `id`, as the add-on's answer to a GET of `<mount>/play/`, which the add-on
   * serves only to a signed-in builder who may open the draft (`account` names them in core's log). The page carries a ticket:
   * single use, 60 seconds, this sandbox and character only. Core answers the page's socket (`<mount>/play/ws`) and files, and
   * sends every answer under `<mount>/play/` with an opaque origin (CSP sandbox), whatever headers the add-on sets.
   * `unavailable` when the play client is not built on this server. 2.7.0: `label`, the draft's name, is the page's marker
   * text (blank = the client's default).
   */
  playPage(id: string, character: number, account: string, label?: string): SandboxOutcome<{ page: { status: 200; type: string; body: string } }>;
}

/** What a world checklist line checks (`WorldReads.checklist`). */
export type ChecklistKey = "startRoom" | "temple" | "bank" | "trainer" | "shop" | "huntingLoop" | "raceAndClass" | "help";

/** One line of "is this world playable": met or what is missing, and the record to open or the kind to make. */
export interface ChecklistLine<K extends string = string> {
  key: ChecklistKey;
  /** The line's words (client style guide glossary). */
  label: string;
  met: boolean;
  /** When met: the record that meets it (a room's name); when not: what is missing, in a few words. */
  detail?: string;
  open?: { kind: K; id: string };
  /** A sentence on what the line checks, where the line alone could mislead. */
  help?: string;
  make: K;
}

/** A map that holds a room, with its room count. */
export interface MapSummary {
  map: number;
  rooms: number;
}

/** One exit of a map room: raw numbers only (the add-on names directions and exit types itself). */
export interface MapExit {
  direction: number;
  /** The raw exit type; 0 = open. */
  type: number;
  /** The destination room id, or null when the exit names no room. */
  to: string | null;
  otherMap: boolean;
  /** The destination names a room that is not in the world. */
  missing: boolean;
}

/** A room's spawn fields, as the spawn pick reads them. */
export interface RoomSpawnFields {
  monsterType: number;
  minIndex: number;
  maxIndex: number;
  maxRegen: number;
  byNumber: number;
}

export interface MapRoom {
  id: string;
  room: number;
  name: string;
  exits: MapExit[];
  /** The shopType of the shop the room serves, else null. */
  shopType: number | null;
  /** The room can make a monster. */
  spawns: boolean;
  spawn: RoomSpawnFields;
  start: boolean;
  recall: boolean;
}

/** One map's rooms, in room order. */
export interface MapGraph {
  map: number;
  rooms: MapRoom[];
}

/** A monster as the spawn pick reads it (Spawn Group, Spawn Index). */
export interface SpawnCandidate {
  id: number;
  name: string;
  group: number;
  index: number;
}

/** What a script touches: an ability, an item, a spell or an exit. */
export type QuestStateKind = "ability" | "item" | "spell" | "exit";
export type QuestEffect = "gives" | "needs" | "takes" | "needsNot" | "tests";
/** How a script block runs from its entry (display = shown, not run). */
export type ScriptRunMode = "pattern" | "whole" | "random";

export interface QuestNode {
  /** `entry:<kind>:<id>:<field>`, `block:<id>`, `ability:<id>`, `item:<id>`, `spell:<id>`, `exit:<room>.<exit>`. */
  id: string;
  type: "entry" | "block" | QuestStateKind;
  label: string;
}

export interface QuestEdge {
  from: string;
  to: string;
  kind: "runs" | "links" | QuestEffect;
  mode?: "display" | ScriptRunMode;
  /** Item edges: carried or in the room. */
  place?: "carried" | "room";
  /** The line it comes from (links and state edges). */
  part?: number;
  line?: number;
  /** The script op (its word). */
  op?: string;
}

export interface QuestProblem {
  severity: "warning";
  code: "unsourced" | "flag" | "dead-link" | "unreached";
  kind: "textblocks";
  id: string;
  part: number;
  line: number;
  token?: string;
  message: string;
  /** What would fix it. */
  fix: string;
}

/** One quest: a connected part of the graph. */
export interface Quest {
  /** Every node of the component, entries first. */
  nodes: string[];
  entries: string[];
  blocks: string[];
  states: string[];
}

/** The scripts of a world as a graph: what starts them, what runs or links what, and what they give, need or take. */
export interface QuestGraph {
  nodes: QuestNode[];
  edges: QuestEdge[];
  quests: Quest[];
  problems: QuestProblem[];
  /** The world would not load (the engine refuses it): nothing else is filled. */
  loadError?: string;
}

/** One word of a script line, read as the game reads it. */
export interface ScriptToken {
  text: string;
  /** The line's head (a pattern or threshold), not an op. */
  head?: "pattern" | "threshold";
  op: string | null;
  skill?: string;
  area?: string;
  args: {
    pos: number;
    word: string;
    value: number;
    numeric: boolean;
    afterSkillWord: boolean;
    /** An id argument: the record kind and id it names (null = "none"). */
    ref?: { kind: string; id: string | null; playerMap?: boolean };
  }[];
}

export interface ScriptLine {
  /** The record part, 0-based. */
  part: number;
  /** The line within the part, 1-based. */
  line: number;
  tokens: ScriptToken[];
}

/** A script block's lines, how it is reached and its problems. */
export interface BlockLines {
  id: number;
  linkTo: number;
  /** parts[p] = the lines of part p. */
  parts: ScriptLine[][];
  reachedBy: { from: string; kind: QuestEdge["kind"]; mode?: QuestEdge["mode"] }[];
  problems: QuestProblem[];
  /** The world would not load: no reachedBy or problems (the lines are still parsed). */
  loadError?: string;
}

/** A record that points at another, by which field. */
export interface UsedByRow<K extends string = string> {
  kind: string;
  id: string;
  field: string;
  refKind: K;
  refId: string;
  /** The referrer as the change set has it (added or edited there). */
  fromDraft?: true;
}

/**
 * Reads of one world's records worked out by core (the world as published, or with a change set applied when called inside
 * `ChangeSets.withApplied`).
 */
export interface WorldReads<K extends string = string> {
  checklist(): ChecklistLine<K>[];
  /** Every map that holds a room, in map order. */
  maps(): MapSummary[];
  /** One map's graph; undefined when the map has no room. */
  map(n: number): MapGraph | undefined;
  /** Every monster as the spawn pick reads it, by group then index. */
  spawnMonsters(): SpawnCandidate[];
  /** 1.4.0: the world's scripts as a graph. */
  quests(): QuestGraph;
  /** 1.4.0: a script block's lines; undefined = no such block. */
  blockLines(id: number): BlockLines | undefined;
  /** 2.1.0: these blocks' lines (parts[p] = record part p's lines), parsed only (no graph); a missing block is left out. */
  scriptLines(ids: readonly number[]): Record<string, ScriptLine[][]>;
  /**
   * 2.3.0: block `id`'s part texts with one argument set to `value`: `at` numbers it as `scriptLines` does (part from 0, line
   * from 1, token as split on ":", pos = the argument's read index). Only that argument's sign and digits change. Undefined =
   * no such block; `refused` = the place names no number, or the value does not fit (the reason, in plain words).
   */
  setScriptArg(id: number, at: ScriptArgPlace, value: number): { partTexts: string[] } | { refused: string } | undefined;
  /** 1.4.0: what points at a record, as published, or with a change set's changes laid over (it must exist). */
  usedBy(kind: K, id: string, changeSet?: ChangeSetId): UsedByRow<K>[];
  /** 1.4.0: the game's own words for these text ids (labels: line end and padding trimmed); an id with none is left out. */
  gameText(ids: readonly string[]): Record<string, string>;
  /**
   * 2.12.0: the world's own text and game tables as the editor's Words and Tables pages show them (world-own-text-tables
   * piece 3): one row per text id the game reads, with what the game needs of its line, and each table. Inside
   * `ChangeSets.withApplied` it shows the change set's lines. A change set stages them under `ORIGINALS_KINDS`.
   */
  originals(): WorldOriginalsInfo;
  /** 2.12.0: why `line` cannot be the words for `id` (the check a stage makes), against the line it would replace; empty = it can. */
  checkWord(id: string, line: string): string[];
  /**
   * 2.18.0: the whole published world, one page at a time: null for the first page, then the last page's `next` until it is
   * null. Undefined = `after` is not a place this read gives. Each page is one moment of the world: a reader whose `revision`,
   * `hash` or `textHash` changes between pages starts over.
   */
  copyPage(after: string | null): WorldCopyPage<K> | undefined;
}

/** 2.18.0: one page of a whole-world copy (`WorldReads.copyPage`). No drafts, no history, no players. */
export interface WorldCopyPage<K extends string = string> {
  revision: number;
  /** The world's content hash; null when it was never published. It covers the words and tables only once they were edited. */
  hash: string | null;
  /** A hash of every word and table, edited or not. */
  textHash: string;
  name: string | null;
  /** The world's content line, which every copy carries; null on a world from before it was recorded. */
  lineage: string | null;
  /** The kinds the world has, the empty ones too. */
  kinds: K[];
  /** What core keeps about the words and tables: where they came from. */
  textInfo: Record<string, string>;
  /** True when an editor changed the words or tables. */
  textEdited: boolean;
  /** Records as stored, by kind and then in the world's order. */
  records: StoredRecord[];
  /** Lines as Latin-1 text, one character a byte. */
  words: { id: string; line: string }[];
  /** Tables as stored (JSON). */
  tables: { name: string; data: string }[];
  next: string | null;
}

/**
 * 2.12.0: the kinds a change set stages a world's text and game tables under, beside the content kinds. `words`: id = a text
 * id, record `{ line }` (the line as Latin-1 text, its fill-ins and line end kept). `tables`: id = a table's name, record
 * `{ data }`. They are changed, never added or deleted; a publish takes effect at the game server's next start
 * (`ChangeSetCheck.restartOnly`), and a change set's `changes` and history rows may carry them.
 */
export const ORIGINALS_KINDS = ["words", "tables"] as const;

/** 2.12.0: one text id's row (`WorldReads.originals`). */
export interface WordRow {
  id: string;
  /** The part of the game that shows it (login, world, items, combat, talk, ...; "other"). */
  area: string;
  /** What the game uses the line for, when core has a note (a fact about the game, not the world's words). */
  note: string | null;
  /** The world's line, or null when it has none (the world's fallback line is shown then). */
  line: string | null;
  /** How many values the game fills in, for each way it is shown (all must match the line). */
  fills: number[];
  /** The game reads it as a whole line: the line must keep its line end. */
  lineEnd: boolean;
  /** Why the line does not fit the game (empty = it fits). */
  problems: string[];
}

/** 2.12.0: one game table's row. */
export interface TableRow {
  name: string;
  data: unknown;
  problems: string[];
}

/** 2.12.0: what `WorldReads.originals` answers. */
export interface WorldOriginalsInfo {
  /** Where the store's text came from: the world's own files, the operator's game DLL, an importer add-on (2.16.0), or none yet. */
  source: "world" | "dll" | "import" | null;
  /** The revision an editor publish last changed the words or tables in (then the world folder's files no longer override them), or null. */
  edited: number | null;
  /** The line a world with its own text shows for an id it has no line for, or null. */
  fallback: string | null;
  words: WordRow[];
  tables: TableRow[];
}

/** 2.3.0: one argument of a block's line (`WorldReads.setScriptArg`). */
export interface ScriptArgPlace {
  part: number;
  line: number;
  token: number;
  pos: number;
}

/**
 * 1.5.0: one world's records as it holds them (as published, or with a change set applied when called inside
 * `ChangeSets.withApplied`). A record is its stored fields; `undefined` = no such record.
 */
export interface WorldRecords<K extends string = string> {
  /** The world's published revision. */
  revision(): number;
  /** The world's own name; null when it was never named. */
  name(): string | null;
  get(kind: K, id: string): Record<string, unknown> | undefined;
  /** Every record of a kind, in the world's order. */
  all(kind: K): Record<string, unknown>[];
  has(kind: K, id: string): boolean;
  count(kind: K): number;
  /** 1.7.0: the ids of a kind's records, in the world's order (without reading the records). */
  ids(kind: K): string[];
  /**
   * 1.6.0: each record's stored text (JSON, as `get` parses it), in the world's order: one kind by its order, or every kind
   * by the order records were stored. For scans (search) and comparisons, without parsing every record.
   */
  stored(kind?: K): StoredRecord[];
  /** 1.6.0: the published world's content hash; null before its first publish stamp. */
  hash(): string | null;
}

/** 1.6.0: one record's stored text (`WorldRecords.stored`). */
export interface StoredRecord {
  kind: string;
  id: string;
  data: string;
}

/**
 * 1.5.0: one world, open for a call (`WorldHandles.use`). A `read` handle sees the world as published; a `write` handle may
 * stage and step change sets, and `transaction` makes its writes (and the add-on's, on the same handle) one.
 */
export interface WorldHandle<K extends string = string> {
  readonly world: WorldId;
  readonly mode: "read" | "write";
  readonly records: WorldRecords<K>;
  readonly reads: WorldReads<K>;
  readonly changeSets: ChangeSets<K>;
  readonly history: History<K>;
  readonly packs: Packs<K>;
  transaction<T>(fn: () => T): T;
  /**
   * 1.15.0: the add-on's world storage (`WorldStorage`) on this handle's connection, attached under its `schema` (made and
   * migrated first). The first call must come before `transaction` opens (SQLite attaches no file inside one). On a `read`
   * handle it is read-only. Throws when the handles were made with no world storage.
   */
  storage(): AddonSql;
}

/** 1.15.0: one prepared statement (the subset of better-sqlite3's `Statement` core offers). */
export interface AddonStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

/**
 * 1.15.0: SQL on a connection core opened (the subset of better-sqlite3's `Database` core offers). Name the add-on's tables
 * `<schema>.<table>`; the connection's other schemas are core's and not part of the API. Transactions: `WorldHandle.transaction`.
 */
export interface AddonSql {
  prepare(sql: string): AddonStatement;
  exec(sql: string): unknown;
  pragma(source: string, o?: { simple?: boolean }): unknown;
  readonly inTransaction: boolean;
}

/**
 * 1.15.0: an add-on's own file in each world's folder (ADR-0042 rule 4: `editor.db`). Core makes it, carries it with the world
 * (copy, backups, restore, switch, update) and attaches it on a world handle (`WorldHandle.storage`); the add-on owns its
 * tables. This version carries one file name only: `editor.db` (`WORLD_STORAGE_FILES`).
 */
export interface WorldStorage {
  file: string;
  /** The schema name it is attached under: lower-case letters, not `main`, `temp` or `src`. */
  schema: string;
  /** Its schema version (the file's `PRAGMA user_version`); a file a newer version wrote is refused. */
  version: number;
  /**
   * Brings schema `schema` on `sql` from version `from` to `version`, inside one transaction core opens on a writable
   * connection (core then sets the version). `legacy` names the world's content schema on that connection, read only by a
   * first open (`from` 0) copying rows core kept for the add-on before 1.15.0; never written.
   */
  migrate(sql: AddonSql, schema: string, from: number, legacy: string): void;
}

/** 1.15.0: the world storage file names core carries with a world. */
export const WORLD_STORAGE_FILES: readonly string[] = ["editor.db"];

/** 1.5.0: `missing` = no such world or it holds no content yet; `busy` = another writer (a publish) held it past the wait, on open or inside the call. */
export interface WorldOpenRefusal extends Error {
  /** (1.18.0) What refused (`isWorldOpenRefusal`). */
  readonly refused: "world-open";
  readonly refusal: "missing" | "busy";
}

/** (1.18.0) What a core refusal names as the refuser; anything thrown without one of these is a fault. */
export type Refuser = "change-set" | "pack" | "world" | "world-open";
const refusedBy = (e: unknown, by: Refuser): boolean =>
  e instanceof Error && (e as { refused?: unknown }).refused === by && typeof (e as { refusal?: unknown }).refusal === "string";
/** (1.18.0) A change-set call's refusal (`ChangeSetRefusal`), not a fault. */
export const isChangeSetRefusal = (e: unknown): e is ChangeSetRefusal => refusedBy(e, "change-set");
/** (1.18.0) A pack call's refusal (`PackRefusal`), not a fault. */
export const isPackRefusal = (e: unknown): e is PackRefusal => refusedBy(e, "pack");
/** (1.18.0) A world call's refusal (`WorldRefusal`), not a fault. */
export const isWorldRefusal = (e: unknown): e is WorldRefusal => refusedBy(e, "world");
/** (1.18.0) A world core could not open (`WorldOpenRefusal`), not a fault. */
export const isWorldOpenRefusal = (e: unknown): e is WorldOpenRefusal => refusedBy(e, "world-open");

/**
 * 1.5.0: core opens a world for the length of one call and closes it after (a publish is seen at the next call). Throws a
 * `WorldOpenRefusal` when it cannot open it; anything `fn` throws passes through.
 */
export interface WorldHandles<K extends string = string> {
  use<T>(world: WorldId, mode: "read" | "write", fn: (h: WorldHandle<K>) => T): T;
}

/** The content service core offers every add-on (grows by minor versions: change sets, packs, history, engine worker). */
export interface ContentService {
  readonly hostApi: string;
  readonly publishGate: PublishGate;
  /** 1.3.0. */
  readonly engineWorker: EngineWorker;
  /** 2.4.0. */
  readonly sandboxes: SandboxService;
  /** 2.11.0. */
  readonly playCounts: PlayCountsService;
}

// --- The add-on package (ADR-0042 rules 1, 6, 7; SYS-platform-beta/addon-host-core) ---------------------------------------

/** What an add-on may carry (ADR-0042 rule 1). Core loads `tool`, `world` and `theme` in the console host; the engine loads
 * `module` at boot (ADR-0041). */
export type AddonKind = "tool" | "world" | "module" | "theme";
export const ADDON_KINDS: readonly AddonKind[] = ["tool", "world", "module", "theme"];

/** The package's outer format: `<name>-<version>.lzaddon` is a tar of `payload.tar.gz` and its detached signature
 * `payload.tar.gz.sig` (an SSH signature, `ssh-keygen -Y sign -n lzaddon`). */
export const ADDON_FORMAT = { ext: ".lzaddon", payload: "payload.tar.gz", signature: "payload.tar.gz.sig", manifest: "addon.json" } as const;
/** The SSH signature namespace an add-on is signed under: a release tag's signature (namespace `git`) is not an add-on's. */
export const ADDON_SIG_NAMESPACE = "lzaddon";

/** One console nav entry an add-on declares (rule 6): a label and a path under its mount. */
export interface AddonNavEntry {
  label: string;
  path: string;
}

/** One sysop setting an add-on declares (rule 6); the console draws it, the add-on reads it. */
export interface AddonSetting {
  key: string;
  label: string;
  /** (2.15.0) `secret`: a text the add-on reads as it is, which the console draws masked and never sends back to its page
   * (a saved one shows only that it is set); it has no default. */
  type: "text" | "number" | "switch" | "secret";
  default?: string | number | boolean;
}

/** `addon.json` (ADR-0042 rule 1). */
export interface AddonManifest {
  /** Lower-case letters, digits and dashes; the folder and the mount's default. */
  name: string;
  /** Plain semver (no pre-release): `1.2.3`. */
  version: string;
  /** Shown in the console. */
  title?: string;
  description?: string;
  kinds: AddonKind[];
  /** A semver range the host API version (`HOST_API_VERSION`) must satisfy. */
  hostApi: string;
  /** A semver range the core release must satisfy. */
  core: string;
  /** Precompiled JS inside the payload, relative (`server/index.js`). */
  entry: string;
  /** Static files inside the payload, relative (`page/`); optional. */
  page?: string;
  /** Its public mount (`/editor`); optional, a tool add-on with a page has one. */
  mount?: string;
  nav?: AddonNavEntry[];
  settings?: AddonSetting[];
  /** Plain words shown at install: what it may touch. */
  permissions: string[];
  /** Its own storage, files inside its data folder (`editor.db`). */
  storage?: string[];
  /** (1.17.0) Its mount does its own sign-in (`AddonSignIn`); absent = only the console's signed-in sysop reaches it. */
  signIn?: AddonSignIn;
}

/**
 * 1.17.0 (ADR-0042 rule 4): a mount that signs in people of its own (the editor's builders). With it, a request the console's
 * sign-in does not cover reaches the add-on too, with `owner` false: the add-on decides from the request's cookies (or its
 * key) who it is, and answers undefined for no one: a GET is then served from its page files as for the sysop (so its own
 * sign-in page loads signed out), anything else is the console's 401. A write still passes the console's
 * cross-site checks first (Origin and X-Requested-With: lazarusmud-console), signed in or not.
 */
export interface AddonSignIn {
  /**
   * A path under the mount (`/api/`, starting and ending with `/`) where a program may send an API key
   * (`Authorization: Bearer <secret>`, as `AddonRequest.key`); absent = core refuses keys on this mount. A key never comes
   * with a cookie (core refuses both at once), and a write with a key needs X-Requested-With `lazarusmud-api` or
   * `lazarusmud-mcp` instead of the Origin check (a page in a browser cannot send the header without a preflight).
   */
  keys?: string;
}

// --- The entry contract (1.9.0; ADR-0042 rules 2, 6; SYS-platform-beta/addon-host-core H2) -------------------------------

/** A setting's value: a `text` or `secret` setting's string, a `number`'s number, a `switch`'s boolean. */
export type AddonSettingValue = string | number | boolean;

/** What core hands an add-on when the console host loads it. */
export interface AddonContext {
  readonly name: string;
  readonly version: string;
  /** The host API version core offers (`HOST_API_VERSION`). */
  readonly hostApi: string;
  /** Its storage folder: kept across versions and by a plain remove. */
  readonly dataDir: string;
  /** Its unpacked files (read-only to it). */
  readonly dir: string;
  /** One line in the console's log, tagged with the add-on's name. */
  log(event: string, fields?: Record<string, unknown>): void;
  /** (1.10.0) The settings its manifest declares, as the sysop saved them on the Add-ons page, else their `default`; a
   * setting with neither is absent. Read on each call: a saved change applies at once, with no restart. */
  settings(): Readonly<Record<string, AddonSettingValue>>;
  /** (1.11.0) Work that runs on a timer in the console host (`AddonJobs`). */
  readonly jobs: AddonJobs;
  /** (1.16.0) The content service (`AddonContent`); absent when this server has no world yet (a console with no content.db). */
  readonly content?: AddonContent;
  /**
   * (1.16.0) Opens an SQLite file of its own in `dataDir` (`AddonDb`), made if missing. `file` must be one its manifest's
   * `storage` lists, a plain name ending `.db` (no folder). The add-on closes it (at `stop` at the latest).
   */
  openDb(file: string): AddonDb;
  /** (1.17.0) The game's mail, as the sysop set it up on the console's Settings page (`AddonMail`). */
  readonly mail: AddonMail;
  /**
   * (1.17.0) A secret of its own for `purpose` (letters, digits, dashes; at most 40), for keying what it signs or hashes
   * (sign-in sessions, API keys): 43 characters of base64url, the same on every start, different for every add-on and purpose.
   * Made from the console's own sign-in secret, never that secret: rotating it (which signs the sysop's browsers and phones
   * out) changes these too.
   */
  secret(purpose: string): string;
  /** (1.17.0) Where people outside this computer reach the console (`https://host`, its phone name), for links in mail;
   * absent when it has none. */
  readonly publicOrigin?: string;
  /** (2.14.0) Reads of the sysop's game options (`AddonGame`). */
  readonly game: AddonGame;
  /** (2.17.0) True when this is a builder's own computer (`lazarusmud editor`): no game server, no console and no one else.
   * Absent on a server. */
  readonly local?: boolean;
}

/**
 * 2.14.0: the sysop's game options an add-on may read, each by its own name (never a dump of them all), read only: the game's
 * own settings change on the console's Game options page alone. Each read is of the value as the game server last saved it,
 * and needs no game server running and no one signed in. A read rejects when the game's settings cannot be reached (no
 * player database yet, or the game's container cannot be asked).
 */
export interface AddonGame {
  /** The fifth coin's name (Game options › Custom Currency Name, USRCURNM): one name for one coin and for more; the game's own
   * default (`runic coins`) until the sysop sets another. */
  currencyName(): Promise<string>;
  /** (2.15.0) The game's gossip channel, out and in (`AddonGossip`). */
  readonly gossip: AddonGossip;
}

/**
 * 2.15.0 (addon-discord-gossip): the game's gossip channel for a chat bridge. It works while the game server is up and the
 * console reaches it over its private channel (an install's console; a hand-run local console has none, so nothing is heard
 * and every post rejects).
 */
export interface AddonGossip {
  /**
   * Hear each player's gossip as it goes out: the speaker's name and the text, as typed. While any add-on listens, the game
   * relays (and tells each player once that their gossip leaves the game); with no listener left it stops. A gossip said
   * while the console is away is never heard later. Returns the unsubscribe; call it at `stop` at the latest.
   */
  onGossip(fn: (who: string, text: string) => void): () => void;
  /**
   * Post into the game's gossip as `[Discord] <name> gossips: <text>`, to every player with gossip on, within each one's own
   * gossip limit. `limited`: that name has had its share of this 3-second window (the players' limit); try later.
   * `from` is the sender's stable id where the add-on has one (a Discord user id): the limit counts by it, so a renamed
   * sender keeps their count; absent, by the name. All Discord senders together also share a limit per window. The text is
   * cleaned as a typed line is (control characters dropped). Rejects with the reason when the game refuses it (an empty or
   * over-long text, a name past 32 characters or with a control or format character) or cannot be reached.
   */
  post(name: string, text: string, from?: string): Promise<"sent" | "limited">;
}

/** 1.17.0: one mail (`AddonMail.send`). Core sets the sender (the game's mail settings). */
export interface AddonMailMessage {
  /** One address. */
  to: string;
  /** One line, at most 200 characters. */
  subject: string;
  text: string;
  html?: string;
}

/** 1.17.0: the game's mail. Its settings are read on each call: a change the sysop saves applies at once. */
export interface AddonMail {
  /** Whether mail is set up (`configured`), the game's name in mails (`name`), and the settings still missing (`missing`). */
  status(): { configured: boolean; name?: string; missing?: string[] };
  /** Sends one mail; rejects when mail is not set up, the message is malformed, or the mail server refuses it. */
  send(m: AddonMailMessage): Promise<void>;
}

/** 1.16.0: what core offers an add-on of the world (ADR-0042 rule 3): the same worlds, gate and worker the server uses. */
export interface AddonContent {
  readonly worlds: Worlds;
  readonly publishGate: PublishGate;
  readonly engineWorker: EngineWorker;
  /** 2.4.0. */
  readonly sandboxes: SandboxService;
  /** 2.11.0. */
  readonly playCounts: PlayCountsService;
  /** World handles; with `storage`, `WorldHandle.storage()` attaches that world file (a spec core refuses throws here). */
  handles(storage?: WorldStorage): WorldHandles;
  /** 1.19.0: packs with no world open: a pack of records the add-on holds, and reading one (`make` needs a world's `packs`). */
  readonly packs: Pick<Packs, "of" | "read">;
  /** 1.19.0: comparing two worlds (or a world with a change set applied), the same reads core's own content CLI uses. */
  readonly compare: Compare;
}

// --- Compare (1.19.0) -----------------------------------------------------------------------------------------------------

/** One side as read: kind -> id -> the record's stored JSON text. */
export interface CompareSide<K extends string = string> {
  label: string;
  records: Map<K, Map<string, string>>;
  /** The world it was read from, as it stood (a pack's `from`); absent on a side built by hand. */
  world?: Pack["from"];
}

/** A record only in `from` (added), only in `into` (removed), or in both with these top-level fields different (changed). */
export type CompareDifference<K extends string = string> =
  | { kind: K; id: string; name: string | null; is: "added" | "removed" }
  | { kind: K; id: string; name: string | null; is: "changed"; fields: string[] };

export interface CompareKindCount<K extends string = string> { kind: K; added: number; removed: number; changed: number; same: number }

export interface Comparison<K extends string = string> {
  from: string;
  into: string;
  kinds: CompareKindCount<K>[];
  differences: CompareDifference<K>[];
}

/** A record to take from a side: as that side has it; null = the side has none (take its delete). */
export interface TakenRecord<K extends string = string> {
  kind: K;
  id: string;
  record: Record<string, unknown> | null;
}

/** Read-only: nothing is written or logged. A change-set side is read inside a transaction that is always rolled back. */
export interface Compare<K extends string = string> {
  /** A world's published records, or (changeSet: a write handle) the world as that open change set would make it. */
  side(h: WorldHandle<K>, label: string, changeSet?: ChangeSetId): CompareSide<K>;
  compare(from: CompareSide<K>, into: CompareSide<K>, o?: { kinds?: readonly K[] }): Comparison<K>;
  /** The records `from` has for these picks; a pick that is a record of neither side (given `into`) throws by name. */
  take(from: CompareSide<K>, picks: readonly { kind: K; id: string }[], into?: CompareSide<K>): TakenRecord<K>[];
}

/** 1.16.0: an SQLite file of the add-on's own (`AddonContext.openDb`). */
export interface AddonDb extends AddonSql {
  /** Runs `fn` in one transaction (nested calls join it): commits on return, rolls back on a throw. */
  transaction<T>(fn: () => T): T;
  close(): void;
}

// --- Jobs (1.11.0; ADR-0042 rule 5; SYS-platform-beta/addon-host-core) ---------------------------------------------------

/** What a job runs. `signal` is aborted when the console shuts down (or the job is cancelled): a long job should stop at it. */
export type AddonJobRun = (signal: AbortSignal) => Promise<void> | void;

/** A job core holds for an add-on: its name, and when it runs next (an ISO time; absent while it runs or once it is done). */
export interface AddonJobInfo {
  name: string;
  kind: "every" | "at";
  /** `every`: its period in minutes. */
  minutes?: number;
  next?: string;
  running: boolean;
}

/**
 * Jobs core runs for an add-on in the console host, off the game's tick. An add-on's jobs run one at a time: a job due while
 * another of its own runs waits for it, and a repeating job still running when its next turn comes skips that turn. A throw
 * or a rejected promise is logged and the job keeps its timer. All of them stop at the console's shutdown, before the
 * add-on's own `stop`. Jobs live as long as the console process: an add-on that must run at a time after a restart keeps
 * that time in its own storage and sets the job again when it starts.
 *
 * A job name is lower-case letters, digits and dashes (at most 40). Setting a name already set replaces it (a run under way
 * finishes). A bad name, period or time, or more than `ADDON_JOBS_MAX` jobs, throws.
 */
export interface AddonJobs {
  /** Run every `minutes` (a whole number, 1 to `ADDON_JOB_EVERY_MAX`), the first run one period from now. */
  every(name: string, minutes: number, run: AddonJobRun): void;
  /** Run once at `when` (a Date or an ISO time); a time already past runs at once. Gone after it runs. */
  at(name: string, when: Date | string, run: AddonJobRun): void;
  /** Stop a job (a run under way is told through its signal); false if there was none by that name. */
  cancel(name: string): boolean;
  list(): AddonJobInfo[];
}

/** The most jobs one add-on may hold at once. */
export const ADDON_JOBS_MAX = 20; // cap: input add-on jobs held at once
/** The longest period an `every` job may have, in minutes (a week). */
export const ADDON_JOB_EVERY_MAX = 7 * 24 * 60; // cap: input longest add-on job period, a week

/** A request under the add-on's mount. Core answers its own sign-in and the cross-site checks first: `owner` is true for the
 * console's signed-in sysop; only a mount whose manifest has `signIn` sees requests with `owner` false (1.17.0). */
export interface AddonRequest {
  method: string;
  /** The path under the mount, starting with `/` (`/editor/api/x` on mount `/editor` is `/api/x`). */
  path: string;
  query: URLSearchParams;
  /** A write's body (at most `ADDON_BODY_MAX` bytes, or what `AddonServer.bodyMax` allows); absent for a GET. */
  body?: string;
  owner: boolean;
  /** (1.17.0) The request's headers, names lower-case, without `cookie` and `authorization` (those come as `cookies` and `key`). */
  headers: Readonly<Record<string, string>>;
  /**
   * (1.17.0) Its cookies by the names the add-on set them under (`AddonResponse.cookies`): core keeps each browser's per-port
   * names apart, as it does for its own. Never the console's own sign-in cookie.
   */
  cookies: Readonly<Record<string, string>>;
  /** (1.17.0) Who sent it, as core sees it: for rate limits and plain labels, never for trust. */
  client: AddonClient;
  /** (1.17.0) An API key (`AddonSignIn.keys`): its secret, and the program that sent it (X-Requested-With `lazarusmud-mcp` = `mcp`). */
  key?: { secret: string; via: "api" | "mcp" };
}

/** 1.17.0: the client of a request. */
export interface AddonClient {
  /** Its address: Cloudflare's CF-Connecting-IP when it came by the console's phone name, else the connection's. */
  address?: string;
  /** It came by the console's phone name (https, through Cloudflare). */
  https: boolean;
  /** The Host it asked for. */
  host?: string;
}

/**
 * 1.17.0: a cookie the add-on sets. Core writes it under the console's rules: HttpOnly, SameSite=Strict, Path = the mount,
 * Secure when the request came by https, and on a loopback address a name carrying the port (two consoles on one computer
 * never sign each other out). At the builders' door (a `signIn` add-on on its own public address, ADR-0039 Amendment 2)
 * core writes `__Host-<mount>-<name>` instead (Secure, Path=/, no Domain) and reads back only those; the add-on still sees
 * `name`. `name` is a lower-case letter then up to 39 lower-case letters, digits or underscores, never the
 * console's own; `value` is cookie-safe (letters, digits, `-._~`; at most 512). `maxAge` in seconds; 0 clears it.
 */
export interface AddonCookie {
  name: string;
  value: string;
  maxAge: number;
}

/** What an add-on answers; core adds its own security headers (and refuses `Set-Cookie` in `headers`: use `cookies`). */
export interface AddonResponse {
  status: number;
  type: string;
  body: string | Uint8Array;
  headers?: Record<string, string>;
  /** (1.17.0) Cookies to set (`AddonCookie`); a bad one is a 500 with no cookie set. */
  cookies?: AddonCookie[];
}

/** The largest write body core reads for an add-on. */
export const ADDON_BODY_MAX = 256 * 1024; // cap: input add-on write body size, default
/** (1.17.0) The most `AddonServer.bodyMax` may allow. */
export const ADDON_BODY_LIMIT = 8 * 1024 * 1024; // cap: input add-on write body size, most a server may allow

/** What `activate` returns. `handle` answers a request under the mount, or undefined to let core serve the add-on's page
 * files (`page`) or a 404. `stop` runs when the console shuts down. */
export interface AddonServer {
  handle?(req: AddonRequest): Promise<AddonResponse | undefined> | AddonResponse | undefined;
  /** (1.17.0) The largest body this write may send, asked before a byte is read (an upload); capped at `ADDON_BODY_LIMIT`,
   * absent = `ADDON_BODY_MAX`. */
  bodyMax?(req: Omit<AddonRequest, "body">): number;
  stop?(): Promise<void> | void;
}

/** The entry file's named export `activate`. A throw (or a rejected promise) leaves the add-on unloaded, named with the
 * reason on the Add-ons page; the console and the game carry on. */
export type AddonActivate = (ctx: AddonContext) => AddonServer | Promise<AddonServer>;
