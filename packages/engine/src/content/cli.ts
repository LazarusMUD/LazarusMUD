import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dataDir } from "../data/loader.js";
import { compareCli } from "./compareCli.js";
import { draftChanges, listDrafts, listPublishes, publishChanges } from "./drafts.js";
import { folderFingerprint, ImportRefused, importWorld } from "./importWorld.js";
import { contentDbPath, savedUseFor } from "./serverLoad.js";
import { ContentStore, ContentValidationError } from "./store.js";

/*
 * `pnpm content <verb>` (ADR-0033): the world store's command line.
 *   import [dataDir] [--replace]   build content.db from a JSON data folder (refuses over published edits without --replace)
 *   status                         revision, hash, open drafts
 *   history [n]                    the last n publishes (default 20)
 *   show <rev>                     what one publish changed
 *   drafts                         every draft and its change count
 *   compare <db>[:<d>] <db>[:<d>] [--kinds a,b]   two worlds (or a draft) record by record (compareCli.ts)
 *   pack export <file.json> ...                    a content pack out of the store (compareCli.ts)
 *   fingerprint <dir>...           one JSON line: each folder's import fingerprint, null when it is not game data
 *                                  (deploy/restore.mjs, SYS-platform-beta/editor-restore-take-world-game-data)
 * The store is the server's (`CONTENT_DB_PATH`, else beside `DB_PATH`, else packages/engine/data/content.db); `--db <file>`
 * names another. Stop the engine before an import (it reads the store at boot). Publishing goes through the running server
 * (it checks deletes against live players), not this tool.
 */

function usage(): never {
  console.error("usage: content import [dataDir] [--replace] | status | history [n] | show <rev> | drafts | compare <db>[:<d>] <db>[:<d>] [--kinds a,b] | pack export <file> (--draft <d>|--records k:id,...|--kinds a,b) [--name n] | fingerprint <dir>...   [--db <content.db>]");
  process.exit(2);
}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const option = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined) usage();
  args.splice(i, 2);
  return v;
};
// editor-packs-compare S1: these verbs parse their own words (compareCli.ts); `--db` names the store a pack goes out of or into.
if (args[0] === "compare" || args[0] === "pack") {
  const verb0 = args.shift()!;
  const dbOpt = args.indexOf("--db");
  const db = dbOpt >= 0 ? resolve(args.splice(dbOpt, 2)[1] ?? usage()) : contentDbPath(process.env, resolve(fileURLToPath(import.meta.url), "../../../data/players.db"));
  try {
    const lines = compareCli(verb0, args, db, new Date());
    if (!lines) usage();
    for (const l of lines) console.log(l);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
const replace = flag("--replace");
const dbArg = option("--db");
const [verb, arg] = args;
const defaultDb = resolve(fileURLToPath(import.meta.url), "../../../data/players.db");
const target = dbArg ? resolve(dbArg) : contentDbPath(process.env, defaultDb);

const now = new Date();
switch (verb) {
  case "import": {
    const dir = resolve(arg ?? dataDir);
    try {
      // editor-import-replace-saves-check: the players.db beside it (DB_PATH, else the dev default) must still fit
      const r = importWorld(dir, target, { replace, now, savedUse: savedUseFor(process.env.DB_PATH ? resolve(process.env.DB_PATH) : defaultDb, target) });
      if (r.replaced) console.log(`old store moved to backups/${r.replaced}`);
      const counts = Object.entries(r.counts).map(([k, n]) => `${k} ${n}`).join(", ");
      console.log(`${target}: revision ${r.revision}, hash ${r.hash.slice(0, 16)}: ${counts}`);
    } catch (e) {
      if (e instanceof ContentValidationError) {
        console.error(`import refused, nothing changed: ${e.message}`);
        process.exit(1);
      }
      if (e instanceof ImportRefused) {
        console.error(`import refused, nothing changed: ${e.message}`);
        process.exit(1);
      }
      throw e;
    }
    break;
  }
  case "fingerprint": {
    // read-only: the folders are only read, no store is opened
    const folders = args.slice(1);
    if (!folders.length) usage();
    console.log(JSON.stringify({ folders: folders.map((dir) => ({ dir, fingerprint: folderFingerprint(resolve(dir)) })) }));
    break;
  }
  case "status":
  case "history":
  case "show":
  case "drafts": {
    const store = ContentStore.open(target, { readonly: true });
    try {
      if (verb === "status") {
        const open = listDrafts(store, "open");
        console.log(`${target}\nrevision ${store.revision()}, hash ${(store.contentHash() ?? "none").slice(0, 16)}, ${open.length} open draft(s)`);
      } else if (verb === "history") {
        for (const p of listPublishes(store, Number(arg ?? 20))) {
          const n = publishChanges(store, p.rev).length;
          const undo = p.undoOf ? ` (undoes ${p.undoOf})` : "";
          console.log(`r${p.rev}  ${p.at || "-"}  ${p.author}  "${p.name}"${undo}  ${n} change(s)  ${p.hash.slice(0, 8)}${p.backup ? `  backup ${p.backup}` : ""}`);
        }
      } else if (verb === "show") {
        if (!arg) usage();
        for (const c of publishChanges(store, Number(arg))) {
          const what = c.before === null ? "added" : c.after === null ? `deleted${c.replacement ? ` (replaced by ${c.replacement})` : ""}` : "changed";
          console.log(`${c.kind} ${c.id}: ${what}`);
        }
      } else {
        for (const d of listDrafts(store)) {
          const ch = draftChanges(store, d.id);
          const conflicts = ch.filter((c) => c.conflict).length;
          console.log(`#${d.id}  ${d.state}  "${d.name}"  ${d.author}  base r${d.baseRev}  ${ch.length} change(s)${conflicts ? `, ${conflicts} conflict(s)` : ""}`);
        }
      }
    } finally {
      store.close();
    }
    break;
  }
  default:
    usage();
}
