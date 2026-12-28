import { OWN_SOURCE } from "./ownWorld.js";
import { lineageOf, newLineage } from "./lineage.js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { EDITOR_SIDECARS, editorDbPathFor, editorTwinName } from "./worldFiles.js";
import { dirname, join, resolve } from "node:path";
import { readJsonContent, type RawContent } from "../data/loader.js";
import { ContentStore, ContentValidationError, type ImportSummary, type StoredOriginals } from "./store.js";
import { readWorldOriginals, storedFromImport, storedFromWorld, WorldOriginalsRefused } from "../originals/worldOriginals.js";
import type { ContentKind } from "@lazarus/game-model";
import type { LiveUseIndex } from "../world/liveUse.js";

/*
 * Builds a world's `content.db` from a JSON data folder (ADR-0033 rule 6): `pnpm content import` and the server's first
 * boot (content/serverLoad.ts). The new store is built beside the target and swapped in only when the whole import passed,
 * so a refused record leaves the old store working. An old store is checkpointed and moved to `backups/` beside it, never
 * deleted. A store that has publishes past the import (revision > 1) holds edits the JSON lacks: replacing it needs
 * `replace: true`.
 */

export class ImportRefused extends Error {}

/** SHA-256 of a JSON folder's content as the loader reads it: tells a server its game data folder changed since the import. */
export function sourceFingerprint(raw: RawContent): string {
  return createHash("sha256").update(JSON.stringify(raw)).digest("hex");
}

/**
 * SYS-platform-beta/editor-restore-take-world-game-data: the `sourceFingerprint` of a game data folder, or null when it is
 * not one (a required file missing or unreadable). deploy/restore.mjs matches it against a store's `importedFrom()` to put
 * a restored world's own game data back with it (`content fingerprint`).
 */
export function folderFingerprint(dir: string): string | null {
  try {
    return sourceFingerprint(readJsonContent(dir));
  } catch {
    return null;
  }
}

export interface ImportResult extends ImportSummary {
  /** The old store's new name in `backups/`, if there was one. */
  replaced?: string;
  /**
   * SYS-platform-beta/beta-content-source-refused-dangling-item: saved holds (`savedUse`) that neither the kept world nor the
   * new one has. The swap loses none of them, so they do not refuse it; the caller reports them.
   */
  danglingHolds?: string[];
}

/**
 * SYS-platform-beta/editor-import-replace-saves-check: an import starts an empty history, so no published delete can name a
 * replacement for a save. Like a publish's delete check (ADR-0034 rule 4), a world that lacks a record the saved state holds
 * (`savedUse`: world/liveUse.ts `savedStateUseIndex`) is refused, the old store untouched. A hold the kept world lacks too is
 * already dangling and the swap loses nothing by it, so it does not refuse (SYS-platform-beta/beta-content-source-refused-
 * dangling-item): `importWorld` returns it as `danglingHolds` for the caller to report, so no world swaps silently.
 */
export function missingHolds(savedUse: LiveUseIndex, has: (kind: ContentKind, id: string) => boolean): string[] {
  const out: string[] = [];
  for (const [key, holders] of savedUse) {
    const [kind, id] = key.split("\t") as [ContentKind, string];
    if (!has(kind, id)) out.push(`${kind} ${id} (${holders.slice(0, 2).join("; ")}${holders.length > 2 ? `; and ${holders.length - 2} more` : ""})`);
  }
  return out;
}

/**
 * import-dll-originals (ADR-0040 rule 1): the originals an import writes. Given ones first (the server's boot already read and
 * checked the world folder); else the world folder's own text.json + tables.json; else the store being replaced keeps its own (a re-import of the DAT JSON alone must not drop the
 * world's text). Undefined = the new store has none (the example world, whose words are in code, or a folder with none: that world cannot boot).
 */
function importOriginals(sourceDir: string, target: string, given: StoredOriginals | undefined): StoredOriginals | undefined {
  if (given) return given;
  // A folder with its own text and tables (world-own-text-tables) imports them; it needs no DLL.
  try {
    const own = readWorldOriginals(sourceDir);
    if (own) return storedFromWorld(own);
  } catch (e) {
    if (e instanceof WorldOriginalsRefused) throw new ImportRefused(e.message);
    throw e;
  }
  if (!existsSync(target)) return undefined;
  const old = ContentStore.open(target, { readonly: true });
  try {
    return old.readOriginals() ?? undefined;
  } finally {
    old.close();
  }
}

const REQUIRED_KINDS = ["races", "classes", "monsters", "items", "rooms", "spells"] as const;
const OPTIONAL_KINDS = ["shops", "messages", "textblocks", "actions", "spawnmonsters", "helptopics", "maps", "abilitynames"] as const;

/**
 * importer-addon-split I1: an importer add-on's `WorldImport` (`@lazarus/addon-api` 2.16.0) as the records and originals an
 * import writes. Its shape is checked here (kinds, arrays, config lines); the records are checked by the store as a game data
 * folder's are, the words and tables as a world folder's (storedFromImport). Throws ImportRefused with the add-on's message.
 */
export function rawFromImport(content: unknown): { raw: RawContent; originals: StoredOriginals } {
  if (typeof content !== "object" || content === null) throw new ImportRefused("The import has no content.");
  const c = content as Record<string, unknown>;
  const records = c.records as Record<string, unknown> | null | undefined;
  if (typeof records !== "object" || records === null || Array.isArray(records)) throw new ImportRefused("The import has no records.");
  const known = new Set<string>([...REQUIRED_KINDS, ...OPTIONAL_KINDS]);
  const odd = Object.keys(records).filter((k) => !known.has(k));
  if (odd.length) throw new ImportRefused(`The import names record kinds this server does not have: ${odd.join(", ")}.`);
  for (const k of REQUIRED_KINDS) if (!Array.isArray(records[k])) throw new ImportRefused(`The import has no ${k}.`);
  for (const k of OPTIONAL_KINDS) if (records[k] !== undefined && !Array.isArray(records[k])) throw new ImportRefused(`The import's ${k} is not a list.`);
  const config = c.config;
  if (!Array.isArray(config) || !config.every((l) => Array.isArray(l) && l.length === 2 && typeof l[0] === "string" && typeof l[1] === "string")) {
    throw new ImportRefused("The import's options are not a list of [key, value] lines.");
  }
  if (c.world !== undefined && c.world !== null && (typeof c.world !== "object" || Array.isArray(c.world))) {
    throw new ImportRefused("The import's world anchors are not an object.");
  }
  let originals: StoredOriginals;
  try {
    originals = storedFromImport({ words: c.words, tables: c.tables, importedBy: c.importedBy });
  } catch (e) {
    if (e instanceof WorldOriginalsRefused) throw new ImportRefused(e.message);
    throw e;
  }
  const raw = {
    ...Object.fromEntries([...REQUIRED_KINDS, ...OPTIONAL_KINDS].filter((k) => records[k] !== undefined).map((k) => [k, records[k]])),
    config: config.map((l) => [l[0], l[1]] as [string, string]),
    world: (c.world ?? null) as RawContent["world"],
  } as RawContent;
  return { raw, originals };
}

export function importWorld(
  sourceDir: string,
  target: string,
  o: { replace?: boolean; now: Date; raw?: RawContent; savedUse?: LiveUseIndex; originals?: StoredOriginals; /** The world comes from no folder (ownWorld.ts): `raw` and `originals` are all of it. */ own?: boolean },
): ImportResult {
  const temp = `${target}.importing`;
  const clean = () => {
    for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) if (existsSync(f)) rmSync(f);
  };
  if (existsSync(target) && !o.replace) {
    const old = ContentStore.open(target, { readonly: true });
    const rev = old.revision();
    old.close();
    if (rev > 1) {
      throw new ImportRefused(
        `${target} is at revision ${rev}: it has published edits the JSON folder does not have. Re-run with --replace to ` +
          `replace it anyway (the old store is kept in backups/).`,
      );
    }
  }
  clean();
  let summary: ImportSummary;
  let danglingHolds: string[] = [];
  try {
    mkdirSync(dirname(target), { recursive: true });
    const originals = importOriginals(sourceDir, target, o.originals);
    const store = ContentStore.open(temp);
    const raw = o.raw ?? readJsonContent(sourceDir);
    summary = store.importRaw(raw, o.now.toISOString(), o.own ? OWN_SOURCE : sourceFingerprint(raw));
    // The store keeps its world's line across a re-import (console-make-world-live, content/lineage.ts); a new store starts one.
    store.setLineage((existsSync(target) ? lineageOf(target) : null) ?? newLineage(o.now));
    let missing = o.savedUse ? missingHolds(o.savedUse, (k, id) => store.has(k, id)) : [];
    if (missing.length && existsSync(target)) {
      const old = ContentStore.open(target, { readonly: true });
      try {
        danglingHolds = missingHolds(o.savedUse!, (k, id) => store.has(k, id) || old.has(k, id));
        const dangling = new Set(danglingHolds);
        missing = missing.filter((m) => !dangling.has(m));
      } finally {
        old.close();
      }
    }
    if (missing.length) {
      store.close();
      throw new ImportRefused(
        `the saved game holds ${missing.length} record(s) the new world lacks: ${missing.slice(0, 5).join(", ")}` +
          `${missing.length > 5 ? `, and ${missing.length - 5} more` : ""}. Put them back in the game data, or start the players fresh.`,
      );
    }
    if (originals) store.writeOriginals(originals);
    store.checkpoint();
    store.close();
  } catch (e) {
    clean();
    // A record the store refuses (outside its stored width, wrong type) is a refusal of the import, not a crash: the
    // server keeps the old world, or names the record and stops on a first boot (main s665, editor-field-ranges-enums).
    if (e instanceof ContentValidationError) throw new ImportRefused(`the game data has a record the world store refuses: ${e.message}`);
    throw e;
  }
  let replaced: string | undefined;
  if (existsSync(target)) {
    const old = ContentStore.open(target);
    replaced = `content.r${old.revision()}.${(old.contentHash() ?? "nohash").slice(0, 8)}.pre-import.db`;
    old.checkpoint();
    old.close(); // the last connection closing removes an empty -wal/-shm
    const backups = resolve(dirname(target), "backups");
    mkdirSync(backups, { recursive: true });
    renameSync(target, resolve(backups, replaced));
    // The old world's editor.db goes aside with it (editor-addon-move M2): the new world starts with none.
    const ed = editorDbPathFor(target);
    for (const side of EDITOR_SIDECARS) if (existsSync(ed + side)) renameSync(ed + side, resolve(backups, editorTwinName(replaced)! + side));
  }
  renameSync(temp, target);
  return { ...summary, ...(replaced ? { replaced } : {}), ...(danglingHolds.length ? { danglingHolds } : {}) };
}
