/**
 * SYS-platform-beta/editor-local-app: the API keys a builder uses with other people's servers (admin/editorServer.ts). A key
 * belongs to one address and every place it can come from says which, so a world folder that names another address never gets it:
 *
 *   --key-file <file>, or LAZARUSMUD_API_KEY   lines of `<address> <key>`; used, never kept
 *   server-keys.json in editorHome()           keys typed at the question and taken by their server
 *
 * Never from an argument (the process list and the shell's history show those), and no message here holds any part of a key.
 * server-keys.json is mode 600. Windows has no such modes: there it is as private as the user's own folder it is in, which
 * other plain accounts cannot open.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { editorHome, EditorLocalError, serverOrigin } from "./editorLocal.js";

type Env = Record<string, string | undefined>;

export const KEY_ENV = "LAZARUSMUD_API_KEY";

const keptFile = (env: Env) => join(editorHome(env), "server-keys.json");

/** The kept keys by address. A file that cannot be read counts as none: the builder is asked again. */
function keptKeys(env: Env): Map<string, string> {
  try {
    const all = JSON.parse(readFileSync(keptFile(env), "utf8")) as unknown;
    if (typeof all !== "object" || all === null) return new Map();
    return new Map(Object.entries(all).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return new Map();
  }
}

function writeKept(env: Env, keys: Map<string, string>): void {
  const file = keptFile(env);
  mkdirSync(dirname(file), { recursive: true });
  const next = `${file}.${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(next, `${JSON.stringify(Object.fromEntries(keys), null, 2)}\n`, { mode: 0o600, flag: "wx" });
    renameSync(next, file); // whole or not at all, and never with an older file's wider mode
  } finally {
    rmSync(next, { force: true });
  }
}

export const keptKey = (env: Env, address: string): string | undefined => keptKeys(env).get(address);

export function keepKey(env: Env, address: string, key: string): void {
  writeKept(env, keptKeys(env).set(address, key));
}

/** False = there was none. */
export function forgetKey(env: Env, address: string): boolean {
  const keys = keptKeys(env);
  if (!keys.delete(address)) return false;
  writeKept(env, keys);
  return true;
}

/** The key for `address` among lines of `<address> <key>`. `where` names the place in a refusal. */
export function keyInLines(text: string, address: string, where: string): string | undefined {
  for (const line of text.split(/\r?\n/).map((l) => l.trim())) {
    if (!line || line.startsWith("#")) continue;
    const [to, key, ...more] = line.split(/\s+/);
    let origin: string | undefined;
    try {
      origin = serverOrigin(to!);
    } catch { /* said below */ }
    if (!origin || !key || more.length) throw new EditorLocalError(`${where} must say which server each key is for. Write one line for each: the server's address, a space, then the key.`);
    if (origin === address) return key;
  }
  return undefined;
}

/** A key file's text. Windows' own tools may write UTF-16. */
export function readKeyFile(file: string): string {
  let raw: Buffer;
  try {
    raw = readFileSync(file);
  } catch {
    throw new EditorLocalError(`The key file ${file} could not be read.`);
  }
  return raw.toString(raw[0] === 0xff && raw[1] === 0xfe ? "utf16le" : "utf8").replace(/^\uFEFF/, "");
}
