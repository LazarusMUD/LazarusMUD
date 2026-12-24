// Bundles the engine's two workers from the web client's headless modules into one file each, started as worker_threads
// workers: the offline runner (ADR-0027 decision 2, web-client src/headless/worker.ts) and the game-data worker that
// builds the page's map and travel files (SYS-platform-beta/client-runtime-data, src/headless/navDataWorker.ts). The
// engine's tsc build never compiles web-client sources; these bundles are how they reach it.
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ENTRY = fileURLToPath(new URL("../../web-client/src/headless/worker.ts", import.meta.url));
export const NAV_DATA_ENTRY = fileURLToPath(new URL("../../web-client/src/headless/navDataWorker.ts", import.meta.url));

/**
 * The TypeScript options esbuild compiles the bundles with, pinned (SYS-platform-beta/engine-image-worker-build-parity). Left to
 * itself esbuild reads each file's nearest tsconfig.json, and the engine image (deploy/Dockerfile.engine) copies the web
 * client's and automation's `src` without their tsconfig files, so the image built other code than the checkout (v0.1.42:
 * classic JSX, "React is not defined"). With `tsconfigRaw` set esbuild reads no tsconfig file, so both trees build alike.
 * These are the checkout's options that change esbuild's output (web-client tsconfig.json `jsx`; tsconfig.base.json `target`,
 * which sets class-field semantics); headlessBuildParity.test.ts fails if a build that reads the checkout's files differs.
 */
export const PINNED_TSCONFIG = Object.freeze({ compilerOptions: Object.freeze({ jsx: "react-jsx", target: "ES2022" }) });

/**
 * Builds the offline runner's worker bundle to `outfile`. `extra`: esbuild options for a test (headlessNoJsx.test.ts builds
 * it as the engine image used to, with no web-client tsconfig; `tsconfigRaw: null` reads the tsconfig files on disk instead
 * of the pin, for the parity test).
 */
export function buildHeadlessWorker(outfile, extra = {}) {
  return bundleWorker(ENTRY, outfile, extra);
}

/** Builds the game-data worker bundle to `outfile` (`extra` as above). */
export function buildNavDataWorker(outfile, extra = {}) {
  return bundleWorker(NAV_DATA_ENTRY, outfile, extra);
}

/** One bundle of `entry` to `outfile` with the workers' options (exported for the parity test's fixture). */
export async function bundleWorker(entry, outfile, extra = {}) {
  const options = {
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "warning",
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false", "import.meta.env.PROD": "true" },
    // A CommonJS dependency (react) bundled into ESM needs a require.
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    // SYS-platform-beta/editor-json-readers-from-store: the game-data worker reads content.db; the SQLite driver is a native
    // module, so it is loaded from the engine's node_modules beside dist/, never bundled.
    external: ["better-sqlite3"],
    tsconfigRaw: PINNED_TSCONFIG,
    ...extra,
  };
  if (options.tsconfigRaw === null) delete options.tsconfigRaw;
  await build(options);
}

/**
 * The web-client files the two bundles import, as paths relative to the repo root under `root` (default: this repo), read
 * from esbuild's metafile. Bare package imports are left external, so this needs no node_modules (it runs on a release
 * tree). SYS-platform-beta/update-client-only-narrower: the release lock's engine-input hash covers exactly these.
 */
export async function headlessWebClientFiles(root = fileURLToPath(new URL("../../..", import.meta.url))) {
  const files = new Set();
  for (const rel of ["packages/web-client/src/headless/worker.ts", "packages/web-client/src/headless/navDataWorker.ts"]) {
    const r = await build({
      entryPoints: [path.join(root, rel)], absWorkingDir: root, bundle: true, write: false, metafile: true, packages: "external",
      // @lazarus/automation is a workspace package (exports "./model/*" -> src/model/*.ts, "./*" -> src/*.ts): alias it to its
      // sources so its files stay in the graph instead of being left external with the other bare imports.
      alias: { "@lazarus/automation/model": path.join(root, "packages/automation/src/model"), "@lazarus/automation": path.join(root, "packages/automation/src") },
      platform: "node", format: "esm", target: "node22", logLevel: "warning",
    });
    for (const input of Object.keys(r.metafile.inputs)) files.add(path.relative(root, path.resolve(root, input)).split(path.sep).join("/"));
  }
  return [...files].filter((f) => f.startsWith("packages/web-client/") || f.startsWith("packages/automation/")).sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = process.argv[2] ?? fileURLToPath(new URL("../dist/headless-worker.mjs", import.meta.url)); // verify-lanes: build-output
  const navOut = process.argv[3] ?? fileURLToPath(new URL("../dist/nav-data-worker.mjs", import.meta.url)); // verify-lanes: build-output
  await Promise.all([buildHeadlessWorker(out), buildNavDataWorker(navOut)]);
  console.log(`headless worker -> ${out}; game-data worker -> ${navOut}`);
}
