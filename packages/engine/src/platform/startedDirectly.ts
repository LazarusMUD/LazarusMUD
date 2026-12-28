// SYS-platform-beta/engine-commands-silent-through-symlink: tells "started by name" from "imported by another module".
// Node.js gives `import.meta.url` with symlinks (and Windows junctions) followed and `process.argv[1]` as it was typed, so
// both sides are compared as real paths. `deploy/started-directly.mjs` is the same rule for the host scripts, which the
// engine image does not carry.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** True when the module at `metaUrl` (its `import.meta.url`) is the one Node.js was started with. */
export function startedDirectly(metaUrl: string): boolean {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false; // started with no script file (`node -e`)
  }
}
