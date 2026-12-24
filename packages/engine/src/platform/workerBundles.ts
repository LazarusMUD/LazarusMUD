/**
 * SYS-platform-beta/bots-worker-bundle-stale: the engine's two worker bundles (offline runner `headless-worker.mjs`, game
 * data `nav-data-worker.mjs`) are esbuild bundles of web-client sources (scripts/build-headless.mjs). A compiled engine
 * (`pnpm build`, the release image) builds them beside `dist/index.js` in the same step, so they always match. An engine run
 * from source (`tsx src/index.ts`, `pnpm dev`, vitest) used to read whatever `dist/` held: s506's live pass ran bots on a
 * bundle older than the planner fix. From source, the first worker start in a process now rebuilds both bundles (about
 * 0.1 s), so a source run always plays the source it was started from.
 */
import { renameSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { log } from "@lazarus/protocol/log";

/** True when this module runs as TypeScript source (tsx / vitest), not from the compiled `dist/`. */
export const FROM_SOURCE = import.meta.url.endsWith(".ts");

export type WorkerBundle = "headless-worker.mjs" | "nav-data-worker.mjs";

/** Where a bundle lives: beside the compiled engine (`dist/<file>`); from source, the engine's `dist/` too. */
export function bundlePath(file: WorkerBundle, fromSource = FROM_SOURCE): string {
  return fromSource
    ? fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) // verify-lanes: build-output (scripts/build-headless.mjs)
    : fileURLToPath(new URL(`../${file}`, import.meta.url)); // verify-lanes: build-output (scripts/build-headless.mjs)
}

type Builder = { buildHeadlessWorker(out: string): Promise<void>; buildNavDataWorker(out: string): Promise<void> };

let fresh: Promise<void> | null = null;

/**
 * From source: rebuilds both bundles once per process (later calls share the first build). Compiled: does nothing. Each
 * bundle is written to a temp file and renamed into place, so a parallel test worker or engine never reads half a file.
 * Never rejects: a failed build is logged and the bundle already in `dist/` (if any) is used.
 */
export function freshBundles(fromSource = FROM_SOURCE): Promise<void> {
  if (!fromSource) return Promise.resolve();
  return (fresh ??= (async () => {
    const script = new URL("../../scripts/build-headless.mjs", import.meta.url).href;
    const b = (await import(script)) as Builder;
    const build = async (file: WorkerBundle, run: (out: string) => Promise<void>) => {
      const out = bundlePath(file, true);
      const tmp = `${out}.${process.pid}.tmp.mjs`;
      try {
        await run(tmp);
        renameSync(tmp, out);
      } finally {
        rmSync(tmp, { force: true });
      }
    };
    await Promise.all([
      build("headless-worker.mjs", (o) => b.buildHeadlessWorker(o)),
      build("nav-data-worker.mjs", (o) => b.buildNavDataWorker(o)),
    ]);
  })().catch((e: unknown) => log("warn", "worker_bundle_build_failed", { message: String(e instanceof Error ? e.message : e).slice(0, 500) })));
}
