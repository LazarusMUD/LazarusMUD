/**
 * SYS-platform-beta/console-instant-reads: the console channel's worker thread. It runs the operator CLI's own code
 * (adminCommands.ts `runAdmin`) on its own handle to the game database, off the game's event loop, so a slow read (a
 * long list, a metrics chart, a backup listing) never delays a tick. Its output is the CLI's, byte for byte.
 *
 * A queued row is reported as the shell does (`{id, result}` once it has run, or `{id}`), but without the 500 ms poll:
 * - a lookup (`isAdminLookup`) has no row: the main thread is asked for its text (`GameServer.adminLookup`), nothing is written;
 * - a write row stays queued for the game's next admin poll (every 1 s), and the main thread says when it is done.
 * Each request carries its origin (`--from=`); the handle's `adminCommands.adminOrigin` reads it from the request's async context, so
 * requests can overlap without one stamping another's rows.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { parentPort, workerData } from "node:worker_threads";
import { setFactTables, type FactTables } from "../originals/factTables.js";
import { PlayerDatabase } from "../data/database.js";
import { AdminUsage, runAdmin, takeOrigin, type AdminIo } from "./adminCommands.js";

/** Main thread -> worker. */
export type ToConsoleWorker =
  | { t: "req"; req: number; args: string[]; stdin?: string }
  | { t: "ran"; ask: number; result: string | null }
  | { t: "done"; id: number; result: string };

/** Worker -> main thread. `accepted`: a write row queued for request `req` (the console marks it pending at once). */
export type FromConsoleWorker =
  | { t: "ready" }
  | { t: "res"; req: number; out: string; err: string; code: number }
  | { t: "accepted"; req: number; id: number }
  | { t: "run-now"; ask: number; verb: string; arg: string };

/** The longest a waited row is waited for, as the shell's 30 tries of 500 ms. */
// cap: engineering longest waited row, the shell's 30 tries x 500 ms
export const WAIT_ROW_MS = 15_000;

if (parentPort && workerData?.consoleWorker) {
  const port = parentPort;
  // The world's fact tables, as the server thread installed them (a save strips level-gated grants; a level set reads XP).
  if (workerData.factTables) setFactTables(workerData.factTables as FactTables);
  const db = new PlayerDatabase(workerData.dbPath as string);
  const origins = new AsyncLocalStorage<string>();
  Object.defineProperty(db.adminCommands, "adminOrigin", { get: () => origins.getStore() ?? null, set: () => {} });

  /** Lookups asked of the main thread, by number: resolved by `ran`, or with null after WAIT_ROW_MS. */
  const asked = new Map<number, (result: string | null) => void>();
  let nextAsk = 1;
  const lookup = (verb: string, arg: string) => new Promise<string | null>((resolve) => {
    const ask = nextAsk++;
    const answer = (result: string | null) => { clearTimeout(timer); asked.delete(ask); resolve(result); };
    const timer = setTimeout(() => answer(null), WAIT_ROW_MS);
    asked.set(ask, answer);
    port.postMessage({ t: "run-now", ask, verb, arg } satisfies FromConsoleWorker);
  });

  /** Write rows waited on, by id: resolved by `done` (the poll ran it). */
  const waiting = new Map<number, () => void>();
  const settle = (id: number) => {
    const f = waiting.get(id);
    if (f) {
      waiting.delete(id);
      f();
    }
  };
  const waitFor = (id: number, ms: number) => new Promise<void>((resolve) => {
    const timer = setTimeout(() => { waiting.delete(id); resolve(); }, ms);
    waiting.set(id, () => { clearTimeout(timer); resolve(); });
  });

  const handle = async (req: number, args: string[], stdin: string | undefined): Promise<void> => {
    const out: string[] = [];
    const err: string[] = [];
    let code = 0;
    const io: AdminIo = {
      log: (line) => out.push(line),
      error: (line) => err.push(line),
      exit: (c) => { code = c; },
      stdin: () => stdin ?? "",
      db,
      lookup,
      queued: async (qdb, id, { wait, json }) => {
        port.postMessage({ t: "accepted", req, id } satisfies FromConsoleWorker);
        if (!wait) {
          io.log(json ? JSON.stringify({ id }) : `queued #${id}`);
          return;
        }
        const now = qdb.adminCommands.getAdminCommand(id);
        if (!now?.done_at) await waitFor(id, WAIT_ROW_MS);
        const done = qdb.adminCommands.getAdminCommand(id);
        if (done?.done_at) {
          io.log(json ? JSON.stringify({ id, result: done.result }) : `#${id} -> ${done.result}`);
          return;
        }
        io.log(json ? JSON.stringify({ id, result: null }) : `#${id} still pending (is the server running?)`);
        io.exit(3);
      },
    };
    try {
      await origins.run(takeOrigin(args).origin, () => runAdmin(args, io));
    } catch (e) {
      err.push(e instanceof Error ? e.message : String(e));
      code = e instanceof AdminUsage ? 2 : 1;
    }
    const text = (lines: string[]) => (lines.length ? `${lines.join("\n")}\n` : "");
    port.postMessage({ t: "res", req, out: text(out), err: text(err), code } satisfies FromConsoleWorker);
  };

  port.on("message", (msg: ToConsoleWorker) => {
    if (msg.t === "req") void handle(msg.req, msg.args, msg.stdin);
    else if (msg.t === "ran") asked.get(msg.ask)?.(msg.result);
    else settle(msg.id);
  });
  port.postMessage({ t: "ready" } satisfies FromConsoleWorker);
}
