/**
 * importer-addon-split I4: a world made from records an add-on read (`Worlds.create` `records`) has no game-data folder it was
 * built from: content.db is all there is of it. Its meta `source_fingerprint` says so with this word in place of a folder's
 * fingerprint (a sha256, so never equal). The boot then neither rebuilds it from the game-data folder (serverLoad.ts
 * sourceCheck) nor takes that folder's words over its own (originals/bootOriginals.ts), and deploy/restore.mjs
 * `findWorldGameData` (Make live, a restore that takes the backup's world) looks for no folder to put in with it.
 * A copy of such a world is one too (the meta goes with the file).
 */
export const OWN_SOURCE = "own";
