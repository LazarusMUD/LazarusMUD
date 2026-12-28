import { existsSync } from "node:fs";
import { join } from "node:path";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";
import { sysopOptions } from "../data/sysopOptions.js";

/**
 * The avatar files (owner s380, SYS-platform-beta/avatars-folder + avatars-server-toggle). The host's
 * `${LAZARUSMUD_DATA}/avatars` was mounted read-write in the engine at AVATARS_DIR and read-only in Caddy at `/avatars/`; no install mounts it now (mmud/docs/ideas/avatars-parked-s869.md).
 * A pack counts as installed when the folder holds `pack.json`; the pack installer writes it last
 * (SYS-platform-beta/avatar-pack-installer), so a half-unpacked pack is never "installed".
 *
 * Avatars are on for players only when the console's AVATARS switch is on AND a pack is installed: until then the server
 * sends no looks and the client shows no avatar settings. Turning the switch off never touches the files.
 */
export const PACK_MANIFEST = "pack.json";

let folder: string | undefined;
let installed = false;

/** Boot: where the folder is (unset = no folder, so never installed), then look for the pack. */
export function setAvatarsFolder(dir: string | undefined): void {
  folder = dir;
  refreshAvatarsInstalled();
}

/** Look again whether a pack is installed (boot, a console change to AVATARS, and later the pack installer). */
export function refreshAvatarsInstalled(): boolean {
  installed = !!folder && existsSync(join(folder, PACK_MANIFEST));
  return installed;
}

/** Whether the folder holds a pack, as last looked. */
export const avatarsInstalled = (): boolean => installed;

/** Avatars as players get them: available in this build (parked, owner s869), the switch, and an installed pack. */
export const avatarsOn = (): boolean => AVATARS_AVAILABLE && sysopOptions.AVATARS && installed;

/** Tests: set whether a pack counts as installed without a folder. */
export function setAvatarsInstalledForTest(v: boolean): void {
  installed = v;
}
