/**
 * The `lazarusmud` command on a builder's own computer (SYS-platform-beta/editor-local-app). Started by deploy/lazarusmud.mjs:
 *
 *   lazarusmud editor <world-folder> [--port <n>] [--no-open]   open a world in the editor, in your browser
 *   lazarusmud editor --new <folder>                            make an empty world there and open it
 *   lazarusmud editor --add-on <file.lzaddon>                   install or update the editor add-on
 *   lazarusmud editor --get <address> <folder>                  copy a server's world into a new folder (editorServer.ts)
 *   lazarusmud editor --send <folder> [--draft <n>] [--name <text>]   send the folder's changes back as a draft
 *   lazarusmud editor --forget-key <address>                    forget the API key kept for a server
 *
 * Ctrl-C stops it. The server's own command is `lazarusmud-admin` (consoleCtl.ts).
 */
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { stopAddonsOnSignal } from "../addons/consoleStart.js";
import { hasDesktop, openerFor } from "./consoleHost.js";
import { editorHome, EditorLocalError, installEditorAddon, newWorldFolder, startEditorLocal } from "./editorLocal.js";
import { forgetCommand, getCommand, sendCommand, shellWord } from "./editorServer.js";
import { KEY_ENV } from "./editorServerKeys.js";

const env = process.env;
const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
/** A path as typed: the launcher runs this in the engine's folder and names the one the builder is in. */
const typed = (p: string) => resolve(env.INIT_CWD ?? process.cwd(), p);
/** What to type for this command: nothing puts a `lazarusmud` on the PATH yet. */
const command = `node ${shellWord(join(repoDir, "deploy", "lazarusmud.mjs"))}`;

const USAGE = `Usage:
  lazarusmud editor <world-folder> [--port <number>] [--no-open]
      Open a world in the editor, in your browser.
  lazarusmud editor --new <folder>
      Make an empty world in a new folder, and open it.
  lazarusmud editor --get <address> <folder>
      Copy the world of a LazarusMUD server into a new folder on this computer. The address is the one its editor opens at,
      like https://build.example.com.
  lazarusmud editor --send <folder> [--draft <number>] [--name <text>]
      Send what you changed in a copied world back to its server, as one draft. Nothing is published there.
      --draft   an open draft of the folder to send too, by its number; none sends only what is published in the folder
      --name    the name of the draft on the server
  lazarusmud editor --forget-key <address>
      Forget the API key kept on this computer for a server.
  lazarusmud editor --add-on <file.lzaddon>
      Install or update the editor add-on.

--get and --send need an API key from the people who run the server, and ask for it. A script gives it with
--key-file <file>, or in the environment variable ${KEY_ENV}: one line with the server's address, a space, and the key.

In place of lazarusmud, type:
  ${command}`;

async function main(argv: string[]): Promise<number | undefined> {
  if (argv.some((a) => /^--?(api-?)?key(=|$)/.test(a))) {
    console.error("An API key is never typed in the command, where other programs can read it. Leave it out: you are asked for it.");
    return 2;
  }
  let args;
  try {
    args = parseArgs({ args: argv, allowPositionals: true, options: { port: { type: "string" }, "no-open": { type: "boolean" }, "add-on": { type: "string" }, new: { type: "boolean" }, get: { type: "boolean" }, send: { type: "boolean" }, draft: { type: "string" }, name: { type: "string" }, "key-file": { type: "string" }, "forget-key": { type: "string" }, help: { type: "boolean", short: "h" } } });
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = args;
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const [verb, ...words] = positionals;
  const folder = values.get ? words[1] : words[0];
  const port = values.port === undefined ? 0 : Number(values.port);
  // What may stand beside each way to use it, and how many words it takes.
  const ways = [["new", 1, "port", "no-open"], ["get", 2, "key-file"], ["send", 1, "draft", "name", "key-file"], ["add-on", 0], ["forget-key", 0]] as const;
  const [way, takes, ...beside] = ways.find(([w]) => values[w] !== undefined) ?? (["open", 1, "port", "no-open"] as const);
  if (verb !== "editor" || words.length !== takes || Object.keys(values).some((v) => v !== way && !(beside as readonly string[]).includes(v))) {
    console.error(USAGE);
    return 2;
  }
  const server = { env, command, now: () => new Date(), ...(values["key-file"] === undefined ? {} : { keyFile: typed(values["key-file"]) }) };
  if (values["forget-key"] !== undefined) {
    forgetCommand({ ...server, address: values["forget-key"] });
    return 0;
  }
  if (values.get) {
    await getCommand({ ...server, address: words[0]!, folder: typed(folder!) });
    return 0;
  }
  if (values.send) {
    await sendCommand({ ...server, folder: typed(folder!), draft: values.draft, name: values.name });
    return 0;
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new EditorLocalError("--port takes a number from 1 to 65535.");
  if (values["add-on"] !== undefined) {
    const r = installEditorAddon(typed(values["add-on"]), { env, repoDir });
    console.log([r.message, ...r.permissions.map((p) => `  - ${p}`)].join("\n"));
    return 0;
  }
  // The log of this run only, in a file: the terminal shows what the builder needs.
  const logFile = join(editorHome(env), "editor.log");
  mkdirSync(dirname(logFile), { recursive: true });
  writeFileSync(logFile, "", { mode: 0o600 });
  const log = (line: Record<string, unknown>) => appendFileSync(logFile, `${JSON.stringify({ time: new Date().toISOString(), ...line })}\n`);
  if (values.new) console.log(`Made an empty world in ${newWorldFolder(typed(folder!), new Date())}.\n`);
  const running = await startEditorLocal({ folder: typed(folder!), port, env, repoDir, log });
  stopAddonsOnSignal(() => running.stop(), { close: () => undefined, log });
  console.log(`The editor is open on ${typed(folder!)}.\n\n  ${running.url}\n\nOnly this computer can reach that address, and only with its key. Press Ctrl-C to stop.`);
  if (!values["no-open"] && hasDesktop(process.platform, env)) {
    const c = openerFor(process.platform, running.openOnceUrl());
    execFile(c.cmd, c.args, { windowsHide: true }, () => undefined); // no browser to open: the address is on the screen
  }
  return undefined;
}

try {
  const code = await main(process.argv.slice(2));
  if (code !== undefined) process.exitCode = code;
} catch (e) {
  console.error(e instanceof EditorLocalError ? e.message : e);
  process.exitCode = 1;
}
