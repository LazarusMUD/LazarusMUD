/**
 * The admin CLI's world verbs (split from admin/adminCommands.ts, SYS-platform-beta/file-splits, review R2):
 * `world switch-reset|info|make-live`. runAdmin calls worldSwitchVerb, which hands the other two on.
 */

import { dirname, resolve } from "node:path";
import { existsSync } from "node:fs";
import { backupStamp, contentDbPath } from "../content/serverLoad.js";
import { makeLiveCharactersFor, makeWorldLive, resetForNewWorld } from "./worldSwitch.js";
import type { MakeLiveCharacters } from "../content/lineage.js";
import { ContentStore } from "../content/store.js";
import { LIVE_WORLD, liveWorldName, worldDb } from "../content/worlds.js";
import type { AdminIo } from "./adminCommands.js";

/**
 * SYS-platform-beta/editor-example-world-install-choice: `world switch-reset --yes` (admin/worldSwitch.ts), the installer's
 * reset when the server changes worlds. It replaces players.db, so it runs before the live DB is opened, with the game
 * server stopped. True when it handled `argv`.
 */
export async function worldSwitchVerb(argv: string[], dbPath: string, io: AdminIo): Promise<boolean> {
  if (argv[0] === "world" && argv[1] === "make-live") return worldMakeLiveVerb(argv, dbPath, io);
  if (argv[0] === "world" && argv[1] === "info") return worldInfoVerb(argv, dbPath, io);
  if (argv[0] !== "world" || argv[1] !== "switch-reset") return false;
  // The console runs this file in-process beside the live game (io.db): never there, it would pull players.db out from under it.
  if (io.db) throw new Error("world switch-reset runs only with the game server stopped (the installer runs it when you change worlds).");
  if (!argv.includes("--yes")) throw new Error("world switch-reset backs up, then deletes every character (accounts and settings stay); add --yes to confirm");
  const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
  if (!dir) throw new Error("No backup folder is set, so the players cannot be backed up first. Set BACKUP_DIR.");
  const r = await resetForNewWorld({ dbPath, backupDir: dir, now: new Date(), ...backupStamp(process.env, dbPath) });
  io.log(argv.includes("--json") ? JSON.stringify(r)
    : `Backed up ${r.accounts} account(s) and ${r.players} character(s) as ${r.backup}; kept ${r.keptAccounts} account(s), ${r.settings} settings and ${r.rows} rows in ${r.tables} host tables; old files in ${r.movedTo}`);
  return true;
}

/**
 * SYS-platform-beta/console-make-world-live: `world info <id> --json`, what the make-live host job checks before it stops the game.
 * A world with no published edits (revision 1) is rebuilt from game-data on boot when its import source differs
 * (content/serverLoad.ts sourceCheck), so the job puts that world's own game data in place first, as a restore does
 * (deploy/restore.mjs findWorldGameData), or refuses. Read-only; runs beside the live game.
 */
function worldInfoVerb(argv: string[], dbPath: string, io: AdminIo): boolean {
  const id = argv.slice(2).find((a) => !a.startsWith("--"));
  if (!id) throw new Error("world info takes a world id (the folder name under worlds/)");
  const live = contentDbPath(process.env, dbPath);
  const db = worldDb({ liveDb: live, dir: dirname(live) }, id);
  if (!db || !existsSync(db)) throw new Error(`There is no world ${id} on this server.`);
  const s = ContentStore.open(db, { readonly: true });
  try {
    const revision = s.revision();
    // characters: what making it live does to them (admin/worldSwitch.ts MAKE_LIVE_CHARACTERS); the job passes it back.
    const characters = id === LIVE_WORLD ? null : makeLiveCharactersFor(live, db);
    const r = { id, name: id === LIVE_WORLD ? liveWorldName(s.worldName()) : s.worldName(), revision, edited: revision > 1, importedFrom: s.importedFrom(), characters, copiedFrom: s.copiedFrom() };
    io.log(argv.includes("--json") ? JSON.stringify(r)
      : `${r.name ?? id}: revision ${revision}, ${r.edited ? "edited" : "not edited"}, imported from ${r.importedFrom ?? "nothing"}${characters ? `; made live, characters ${characters === "keep" ? "are kept" : "start fresh"}` : ""}`);
  } finally {
    s.close();
  }
  return true;
}

/**
 * SYS-platform-beta/console-make-world-live (ADR-0035 rule 2): `world make-live <id> --yes`, makeWorldLive (admin/worldSwitch.ts).
 * A world switch: the console's host job runs it in a one-off container with the game server stopped, as the installer runs
 * switch-reset.
 */
async function worldMakeLiveVerb(argv: string[], dbPath: string, io: AdminIo): Promise<boolean> {
  if (io.db) throw new Error("world make-live runs only with the game server stopped (the console's Worlds page runs it for you).");
  const id = argv.slice(2).find((a, n, rest) => !a.startsWith("--") && rest[n - 1] !== "--characters");
  if (!id) throw new Error("world make-live takes a world id (the folder name under worlds/)");
  if (!argv.includes("--yes")) throw new Error("world make-live backs up, then keeps the characters (a copy of the live world) or starts every character fresh (any other world; accounts and settings stay); add --yes to confirm");
  // --characters keep|fresh: what the sysop was shown (world info); a world that would do the other refuses.
  const ci = argv.indexOf("--characters");
  const characters = ci >= 0 ? argv[ci + 1] : undefined;
  if (ci >= 0 && characters !== "keep" && characters !== "fresh") throw new Error("--characters takes keep or fresh");
  const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
  if (!dir) throw new Error("No backup folder is set, so the players cannot be backed up first. Set BACKUP_DIR.");
  const r = await makeWorldLive({ dbPath, world: id, backupDir: dir, now: new Date(), ...backupStamp(process.env, dbPath), ...(characters ? { characters: characters as MakeLiveCharacters } : {}) });
  io.log(argv.includes("--json") ? JSON.stringify(r)
    : `World ${r.world} is live. Backed up ${r.accounts} account(s) and ${r.players} character(s) as ${r.backup}; kept ${r.keptAccounts} account(s)` +
      `${r.characters === "keep" ? ` and ${r.keptPlayers} character(s)` : ", every character starts fresh"}${r.keptAs ? `; the old live world is now world ${r.keptAs}` : ""}; old files in ${r.movedTo}`);
  return true;
}
