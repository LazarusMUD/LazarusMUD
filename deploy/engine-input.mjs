// SYS-platform-beta/update-client-only-narrower: what counts as an engine input of a release, and its hash.
// Pure Node, no dependencies: deploy/update.mjs (the sysop's machine) and the release build (scripts/release-image.sh via
// packages/engine/scripts/engine-input.mjs) both import it, so the rule lives in one place.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Files a release may change without a new game server: the page's own files, docs, the guide, the lock itself. The
 * engine image bundles the web client's headless modules (packages/engine/scripts/build-headless.mjs), so a file under
 * packages/web-client/src and packages/automation/src are client-only only when that bundle does not import it (see `headless` below). Anything else
 * (the engine, the compose files, the Caddyfile, the console, the lockfile, web-client/package.json) is an engine input.
 * An allow-list, so an unknown file is never taken for client-only.
 */
const CLIENT_ONLY = [
  /^packages\/web-client\/(?!src\/|package\.json$)/,
  /^deploy\/guide\//,
  /^deploy\/engine-image\.json$/,
  /^(?!packages\/engine\/)[^]*\.md$/,
];

/**
 * Does a change to `file` (repo-relative, forward slashes) leave the engine image's content alone?
 * `headless` = the set of web-client src files the headless bundles import (null/undefined = not known: every src file
 * then counts as an engine input).
 */
export function isClientOnly(file, headless) {
  if (CLIENT_ONLY.some((re) => re.test(file))) return true;
  return Boolean(headless) && /^packages\/(web-client|automation)\/src\//.test(file) && !headless.has(file);
}

/** Bump when the rule above changes, so a hash made under an older rule is never compared with a new one. */
export const ENGINE_INPUT_RULE = 2;

const SKIP_DIRS = new Set([".git", "node_modules", "dist"]);

function* walk(root, rel = "") {
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(root, r); } else if (e.isFile()) yield r;
  }
}

/**
 * The hash of everything in the tree at `root` that goes into the engine image: every file that is not client-only.
 * Path and content of each, in path order. The lock (deploy/engine-image.json) is client-only, so writing it after the
 * hash is taken changes nothing.
 */
export function engineInputHash(root, headless) {
  const h = createHash("sha256");
  h.update(`engine-input-v${ENGINE_INPUT_RULE}\n`);
  for (const f of walk(root)) {
    if (isClientOnly(f, headless)) continue;
    h.update(`${f}\0${createHash("sha256").update(fs.readFileSync(path.join(root, f))).digest("hex")}\n`);
  }
  return h.digest("hex");
}
