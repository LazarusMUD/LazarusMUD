/**
 * Operator CLI entry (SYS-platform-beta/admin-tools): `node dist/admin/cli.js <verb> ...`. Every verb, its usage text and
 * its output live in adminCommands.ts, which the engine's console channel also runs in-process
 * (SYS-platform-beta/console-instant-reads), so a shell and the console read the same bytes.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AdminUsage, runAdmin, type AdminIo } from "./adminCommands.js";

export { newInviteCode, parseCloseArgs, parseEventsArgs, parseOptionsArgs, parseRatesArgs, takeOrigin } from "./adminCommands.js";

/** The shell's io: lines to stdout / stderr, the exit status to the process, stdin read once on demand. */
export const shellIo: AdminIo = {
  log: (line) => console.log(line),
  error: (line) => console.error(line),
  exit: (code) => { process.exitCode = code; },
  stdin: () => readFileSync(0, "utf8"),
};

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  runAdmin(process.argv.slice(2), shellIo).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(err instanceof AdminUsage ? 2 : 1);
  });
}
