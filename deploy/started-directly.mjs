// SYS-platform-beta/deploy-scripts-silent-through-symlink: the one check the scripts here use to tell "started by name" from
// "imported by another script". Node.js gives `import.meta.url` with symlinks (and Windows junctions) followed and
// `process.argv[1]` as it was typed, so both sides are compared as real paths.
// Only Node.js's own modules here: the installer runs it before anything is installed.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

/** True when the script at `metaUrl` (its `import.meta.url`) is the one Node.js was started with. */
export function startedDirectly(metaUrl) {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false; // started with no script file (`node -e`)
  }
}
