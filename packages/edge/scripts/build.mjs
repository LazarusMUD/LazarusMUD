// SYS-platform-beta/edge-deploy (C4, plan §4): bundles the edge process (src/index.ts) into one file, dist/edge.js, that
// runs from the engine image (`node dist/edge.js`). The workspace packages it imports (@lazarus/protocol: link, limits, log;
// SYS-platform-beta/pkg-protocol) are inlined from their src/, so a LINK_VERSION or protocol change moves the bundle's bytes;
// release-image.sh records their sha256 as `edgeHash`. Other bare package imports (ws) stay external: the engine image's
// node_modules has them.
// Usage: node packages/edge/scripts/build.mjs [outfile]   (default packages/edge/dist/edge.js; prints the sha256)
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const EDGE_ENTRY = fileURLToPath(new URL("../src/index.ts", import.meta.url));

/** Marks every bare import external except the workspace's own `@lazarus/*` packages, which are bundled (default = src). */
const externalExceptWorkspace = {
  name: "external-except-workspace",
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => (args.path.startsWith("@lazarus/") || args.path.startsWith("node:") ? undefined : { path: args.path, external: true }));
  },
};

/** Builds the edge bundle to `outfile`; returns its sha256 (hex). Deterministic: no banner, no timestamps, no sourcemap. */
export async function buildEdge(outfile) {
  await build({
    entryPoints: [EDGE_ENTRY],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    plugins: [externalExceptWorkspace],
    legalComments: "none",
    logLevel: "warning",
  });
  return createHash("sha256").update(readFileSync(outfile)).digest("hex");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ?? fileURLToPath(new URL("../dist/edge.js", import.meta.url));
  process.stdout.write(`${await buildEdge(out)}\n`);
}
