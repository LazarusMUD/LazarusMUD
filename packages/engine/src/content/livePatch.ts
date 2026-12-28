import type { GameData, HelpTopic, SpawnMonster } from "../types/templates.js";
import { deleteRows, type DeleteRow } from "./contentDeletes.js";
import type { HistoryEntry } from "./drafts.js";
import type { ContentKind } from "@lazarus/game-model";
import type { ContentStore, DraftKind } from "./store.js";
import { isOriginalsKind } from "../originals/originalsEdits.js";
import { buildGameData } from "../data/loader.js";

/*
 * A publish's live patch (ADR-0034 rule 2; SYS-platform-beta/editor-p1-live-reload): the templates a publish changed, built
 * the way a boot builds them (`buildGameData` over the published store), as plain data. It is built off the tick thread (the
 * publish worker) and crosses to the main thread, which applies it in place between two steps (content/liveApply.ts).
 *
 * Only the changed records travel: the rest of the world is already in the live maps. The two list kinds addressed by
 * position (help topics, ability names) and the unread spawn list travel whole when any of their records changed.
 */

/** Kinds the live path does not apply: the published revision takes effect at the next restart (ADR-0034 rules 3 and 5). */
export const RESTART_KINDS: ReadonlySet<ContentKind> = new Set<ContentKind>([
  "maps", // read when a player types MAP; kept with the anchors as the ADR's restart row (start / recall rules, map rules)
  "world", // the anchors and map rules, read at boot
  "config", // WCCMMUD.ini settings, read at boot
]);

/** One changed record: its new template, or null for a delete (with the replacement the publish named). */
export interface PatchRecord {
  kind: ContentKind;
  id: string;
  template: unknown;
  replacement?: string;
}

export interface LivePatch {
  /** The revision this patch brings the live world to. */
  rev: number;
  /** Changed records of the kinds applied live, in publish order. */
  records: PatchRecord[];
  /** The whole help-topic list when a topic changed (topics are addressed by position). */
  helpTopics?: HelpTopic[];
  /** The whole ability-name table when a name changed (indexed by ability id). */
  abilityNames?: (string | null)[];
  /** The whole spawn list when it changed (no runtime reader; kept so the count stays true). */
  spawnMonsters?: SpawnMonster[];
  /** Changes of a restart kind: published, applied at the next boot. */
  /** Words and tables too (originals/originalsEdits.ts): the boot reads them, so they apply at the next restart. */
  restart: { kind: DraftKind; id: string }[];
  /** Every delete with a replacement in the store's history after this publish (`gameData.content.deletes`). */
  deletes: DeleteRow[];
}

/** The map key a record id has in `GameData` (rooms by coordinates, actions by lower-case name, the rest by number). */
export function mapKey(kind: ContentKind, id: string): string | number {
  if (kind === "rooms") {
    const [map, room] = id.split("/").map(Number);
    return `${map}:${room},0,0`; // roomKey({ map, x: room, y: 0, z: 0 })
  }
  if (kind === "actions") return id.toLowerCase();
  return Number(id);
}

const MAP_KINDS = {
  races: "races",
  classes: "classes",
  monsters: "monsters",
  items: "items",
  rooms: "rooms",
  spells: "spells",
  shops: "shops",
  messages: "messages",
  textblocks: "textBlocks",
  actions: "actions",
} as const satisfies Partial<Record<ContentKind, keyof GameData>>;

export type MapKind = keyof typeof MAP_KINDS;
export const gameDataMap = (gd: GameData, kind: MapKind): Map<string | number, unknown> =>
  gd[MAP_KINDS[kind]] as unknown as Map<string | number, unknown>;
export const isMapKind = (k: ContentKind): k is MapKind => k in MAP_KINDS;

/**
 * Builds the patch for publish `rev` from the published store and that publish's history rows (`publishChanges`). `built` is
 * the store's world already built (the worker builds it once; tests pass their own).
 */
export function buildLivePatch(
  store: ContentStore,
  rev: number,
  changes: readonly Pick<HistoryEntry, "kind" | "id" | "after" | "replacement">[],
  built: GameData = buildGameData(store.rawContent()),
): LivePatch {
  return livePatchOf(deleteRows(store), rev, changes, built);
}

/**
 * The patch from changed records and the delete list it carries (`gameData.content.deletes`). A publish passes the store's
 * history; a sandbox (content/sandboxApply.ts, SYS-platform-beta/editor-sandbox-live-apply) its own list, history plus the draft's.
 */
export function livePatchOf(
  deletes: DeleteRow[],
  rev: number,
  changes: readonly Pick<HistoryEntry, "kind" | "id" | "after" | "replacement">[],
  built: GameData,
): LivePatch {
  const patch: LivePatch = { rev, records: [], restart: [], deletes };
  for (const c of changes) {
    if (isOriginalsKind(c.kind) || RESTART_KINDS.has(c.kind)) {
      patch.restart.push({ kind: c.kind, id: c.id });
    } else if (c.kind === "helptopics") {
      patch.helpTopics = built.helpTopics;
    } else if (c.kind === "abilitynames") {
      patch.abilityNames = built.abilityNames ?? [];
    } else if (c.kind === "spawnmonsters") {
      patch.spawnMonsters = built.spawnMonsters;
    } else if (isMapKind(c.kind)) {
      const template = c.after === null ? null : (gameDataMap(built, c.kind).get(mapKey(c.kind, c.id)) ?? null);
      patch.records.push({ kind: c.kind, id: c.id, template, ...(c.replacement !== undefined ? { replacement: c.replacement } : {}) });
    } else {
      patch.restart.push({ kind: c.kind, id: c.id }); // a kind added to the schema later: safe until the live path knows it
    }
  }
  return patch;
}
