// Prints the engine-input hash of a release tree (SYS-platform-beta/update-client-only-narrower). Used by
// scripts/release-image.sh to write `engineInput` into deploy/engine-image.json.
// Usage: node packages/engine/scripts/engine-input.mjs <tree>
// Needs esbuild (the dev repo's), not the tree's node_modules.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { engineInputHash } from "../../../deploy/engine-input.mjs";
import { headlessWebClientFiles } from "./build-headless.mjs";

const tree = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) { console.error("usage: engine-input.mjs <tree>"); process.exit(2); }
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const headless = new Set(await headlessWebClientFiles(tree));
  if (headless.size < 5) { console.error(`engine-input: the headless bundle graph of ${tree} has only ${headless.size} web-client files; not trusting it.`); process.exit(1); }
  console.log(engineInputHash(tree, headless));
}
