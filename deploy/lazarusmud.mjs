#!/usr/bin/env node
// SYS-platform-beta/editor-local-app: the `lazarusmud` command on a builder's own computer, from any folder:
//
//   node <LazarusMUD folder>/deploy/lazarusmud.mjs editor <world-folder>
//
// Runs packages/engine/src/admin/lazarusmud.ts (what it does and its options are there) in the engine's folder, where its
// packages are; INIT_CWD is the folder the builder typed it in, which paths are read from.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const engine = resolve(fileURLToPath(new URL(".", import.meta.url)), "../packages/engine");
const child = spawn(process.execPath, ["--import", "tsx", "src/admin/lazarusmud.ts", ...process.argv.slice(2)], {
  cwd: engine, stdio: "inherit", env: { ...process.env, NODE_NO_WARNINGS: "1", INIT_CWD: process.cwd() },
});
process.on("SIGINT", () => undefined); // Ctrl-C reaches the child itself: wait for it to stop
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("error", (e) => {
  console.error(`LazarusMUD could not start: ${e.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143);
});
