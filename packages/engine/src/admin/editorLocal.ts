/**
 * SYS-platform-beta/editor-local-app: the editor on a builder's own computer (ADR-0039 rule 1, the local host; design
 * mmud/docs/ideas/editor-local-host.md). It opens one world folder, loads the installed, signed editor add-on through the
 * same add-on host a console uses (ADR-0042), and serves it on 127.0.0.1 behind the console's own request gate
 * (platform/mountGate.ts). One person, the Owner: no accounts, no API keys, no game server, no console.
 *
 * Who may use it: a browser that opened the address this start printed. Its key is made fresh at every start and traded for
 * a cookie; a request without the cookie gets nothing but a 401, page files included. A write also takes the console's Origin
 * and X-Requested-With checks, so another page in the same browser cannot write even though the cookie rides along.
 * The command itself is admin/lazarusmud.ts. Host tooling, no game behaviour (ADR-0021).
 */
import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { WorldCopyPage } from "@lazarus/addon-api";
import { CONSOLE_COOKIE } from "../addons/addonRequest.js";
import { addonsDir, startAddons, type StartedAddons } from "../addons/consoleStart.js";
import { installRelease } from "../addons/coreVersion.js";
import { devSigners } from "../addons/devSigner.js";
import { draftChanges, getDraft, listDrafts } from "../content/drafts.js";
import { ADDON_KEYS_FILE, AddonHost, addonSignersIn } from "../addons/host.js";
import { PackRefused, packOfTake, PACK_MAX, type Pack, type PackRecord } from "../content/packs.js";
import { SandboxPool } from "../content/sandboxHost.js";
import { PlayHub } from "../content/sandboxPlay.js";
import { HOST_API_VERSION } from "../content/service.js";
import { CONTENT_DB_FILE, CONTENT_MIGRATE_DIR, CONTENT_SCHEMA_VERSION, ContentStore, migrateContentStore } from "../content/store.js";
import type { ConsoleMounts } from "../platform/adminConsole.js";
import { EDITOR_PAGE } from "../platform/builderDoor.js";
import { createMountGate, hostOk, loopbackPort, parseCookies, sameSecret, send, sendJson } from "../platform/mountGate.js";
import { writeWorldCopy } from "../content/worldCopy.js";
import { changesSinceCopy, SendTakeRefused } from "../content/worldSend.js";
import { createWorld, LIVE_WORLD, WORLD_ID, worldName } from "../content/worlds.js";
import { loadSecret } from "./secretFile.js";

type Env = Record<string, string | undefined>;

/** The only address it listens on. */
export const LOCAL_HOST = "127.0.0.1";

const EDITOR_ADDON = "editor";

/** Where this computer keeps the editor add-on, its settings and its own secret (never in a world folder). */
export function editorHome(env: Env, home = homedir()): string {
  return env.LAZARUSMUD_EDITOR_HOME ? resolve(env.LAZARUSMUD_EDITOR_HOME) : join(home, ".lazarusmud", "editor");
}

/** Something the builder can put right; the message is plain words for the terminal. */
export class EditorLocalError extends Error {}

/** The server does not take this API key, or not for this; another one may do. */
export class KeyRefused extends EditorLocalError {}

/** An API key, or how to come by one for the address it is about to be sent to: asked for only after everything on this computer is found in order. */
export type KeySource = string | ((address: string) => string | Promise<string>);

/**
 * Checks that `folder` is a world and brings its content.db up to this release's schema (the old file is kept beside it, as a
 * server's start does). Returns the content.db path; anything else throws an EditorLocalError and writes nothing.
 */
export function openWorldFolder(folder: string, now: Date): string {
  const dir = resolve(folder);
  const db = join(dir, CONTENT_DB_FILE);
  if (!existsSync(dir)) throw new EditorLocalError(`There is no folder ${dir}.`);
  if (!statSync(dir).isDirectory()) throw new EditorLocalError(`${dir} is a file. Give the folder that holds the world.`);
  if (!existsSync(db)) throw new EditorLocalError(`${dir} is not a world: it has no ${CONTENT_DB_FILE}.`);
  // A game server loads its world at start and is told of each publish; one made behind its back would not reach players.
  if (existsSync(join(dir, "players.db"))) {
    throw new EditorLocalError(`${dir} is a game server's own folder (it holds its players). Open that world in the server's admin console instead.`);
  }
  const notWorld = `${dir} is not a world: its ${CONTENT_DB_FILE} is not a LazarusMUD world file.`;
  let version: number;
  try {
    const raw = new Database(db, { readonly: true, fileMustExist: true });
    try {
      version = raw.pragma("user_version", { simple: true }) as number;
      if (version > 0) raw.prepare("SELECT kind, id FROM records LIMIT 1").get();
    } finally {
      raw.close();
    }
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code.startsWith("SQLITE_CANTOPEN") || code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_READONLY")) {
      throw new EditorLocalError(`The world in ${dir} could not be opened: another program is using it, or you may not write to that folder.`);
    }
    throw new EditorLocalError(notWorld);
  }
  if (version <= 0) throw new EditorLocalError(notWorld);
  if (version > CONTENT_SCHEMA_VERSION) throw new EditorLocalError(`The world in ${dir} was saved by a newer LazarusMUD. Update LazarusMUD on this computer, then open it again.`);
  try {
    migrateContentStore(db, { snapshotDir: join(dir, CONTENT_MIGRATE_DIR), now });
    ContentStore.open(db, { existing: true }).close();
  } catch (e) {
    throw new EditorLocalError(`The world in ${dir} could not be opened: ${e instanceof Error ? e.message : String(e)}`);
  }
  return db;
}

/** Refuses a place a new world folder cannot go; answers its full path. An empty folder will do: the builder made it for this. */
function newFolderAt(folder: string): string {
  const dir = resolve(folder);
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) throw new EditorLocalError(`${dir} is a file. Give a new folder for the world.`);
    if (existsSync(join(dir, CONTENT_DB_FILE))) throw new EditorLocalError(`${dir} already holds a world. Open that one, or give another folder.`);
    if (readdirSync(dir).length) throw new EditorLocalError(`${dir} already has files in it. Give a new or empty folder for the world.`);
  } else if (!existsSync(dirname(dir))) throw new EditorLocalError(`There is no folder ${dirname(dir)} to make the world in.`);
  return dir;
}

/** Builds a world folder beside `dir` and moves it in whole, so a failure leaves nothing. `build` answers the folder it made in `temp`. */
function placeWorldFolder(dir: string, build: (temp: string) => string): string {
  let temp: string | undefined;
  try {
    temp = mkdtempSync(join(dirname(dir), ".lazarusmud-new-"));
    const made = build(temp);
    if (existsSync(dir)) rmdirSync(dir); // empty (newFolderAt checked); rmdir refuses one that is not
    renameSync(made, dir);
  } catch (e) {
    // A copied world's kinds and ids are in some of these messages: nothing a server sent may steer the terminal.
    const why = (e instanceof Error ? e.message : String(e)).replace(/[\p{Cc}\p{Cf}]/gu, "?").slice(0, 400);
    throw new EditorLocalError(`The world could not be made in ${dir}: ${why}`);
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
  return dir;
}

/** Makes `folder` an empty world named after it. */
export function newWorldFolder(folder: string, now: Date): string {
  const dir = newFolderAt(folder);
  return placeWorldFolder(dir, (temp) => {
    const made = createWorld({ liveDb: undefined, dir: temp }, { name: worldName(basename(dir)) ?? "New World", start: { from: "empty" }, now });
    return join(temp, "worlds", made.id);
  });
}

/** The file in a copied world's folder that says which server's world it is a copy of. Never the API key. */
export const COPIED_FROM_FILE = "copied-from.json";

export interface CopiedFrom {
  /** The server's origin, e.g. `https://build.example.com`. */
  address: string;
  /** The world's id there (`live` = the server's own). */
  world: string;
  /** The server's revision and content hash that were copied. */
  revision: number;
  hash: string;
  /** The revision the copy started at in this folder. */
  localRevision: number;
}

export interface GetWorldOptions {
  folder: string;
  address: string;
  /** An API key made on the server's Builders page; any role may read. */
  key: KeySource;
  /** Default the server's own world. */
  world?: string;
  now: Date;
  /** Called once the server has taken the key. */
  onKey?: (key: string) => void;
  /** Called after each page that arrived, with the number so far in this read. */
  onPage?: (pages: number) => void;
}

// cap: budget a publish takes seconds and is rare, so a read overtaken 3 times means a server being worked on now
const COPY_TRIES = 3;
// cap: budget 13 vanilla worlds; a key gets 600 requests in 10 minutes, so a longer read could not finish anyway
const COPY_PAGES_MAX = 500;
// cap: budget a page is about 1 MB, so a minute is a line of 140 kbit/s; past it the server is taken as gone
const COPY_PAGE_TIMEOUT_MS = 60_000;
// cap: safety one reply: a page is about 1 MB of rows, or 1 row that is longer, so this stops only a server that never ends
const COPY_REPLY_MAX = 64 * 1024 * 1024;
// cap: safety a whole read, held in memory until it is written: 15 vanilla worlds
const COPY_BYTES_MAX = 600 * 1024 * 1024;
/** The editor API that first had the whole-world read (editor server/routes/api.ts EDITOR_API_VERSION). */
const COPY_API = { major: 1, minor: 30 };
/** The editor API that first took a pack whose every record says which one it is. An older server must not be sent one. */
const SEND_API = { major: 1, minor: 31 };
// cap: input the server's own limit for a pack (editor server/routes/compare.ts PACK_BODY_MAX), said here before anything is sent
export const SEND_BODY_MAX = 8 * 1024 * 1024;
// cap: budget a server gives a request 5 minutes to arrive (Node's requestTimeout), so waiting longer gains nothing
const SEND_TIMEOUT_MS = 300_000;
// cap: input the longest name a pack, and so the draft it makes, may have (content/packs.ts NAME_MAX)
const SEND_NAME_MAX = 80;

/** The server's origin from an address as typed: https, or plain http only to this computer (the key travels in each request). */
export function serverOrigin(address: string): string {
  let u: URL;
  try {
    u = new URL(address.trim());
  } catch {
    throw new EditorLocalError("That is not a server address. Give it whole, like https://build.example.com.");
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))) {
    throw new EditorLocalError("The server address must start with https://, so that nobody on the way can read your API key.");
  }
  // A URL's host may hold quotes, $ and the like. No real one does, and this one is printed in commands to copy.
  if (!/^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)$/.test(u.hostname)) throw new EditorLocalError("That is not a server address. Give it whole, like https://build.example.com.");
  return u.origin;
}

/** A reply's text, read no further than COPY_REPLY_MAX bytes (unpacked); undefined = it is longer. */
async function replyText(r: Response): Promise<{ text: string; bytes: number } | undefined> {
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for await (const part of (r.body ?? []) as AsyncIterable<Uint8Array>) {
    bytes += part.length;
    if (bytes > COPY_REPLY_MAX) return undefined; // leaving the loop ends the connection
    parts.push(part);
  }
  return { text: Buffer.concat(parts).toString("utf8"), bytes };
}

/** What a server said to a send: its status and, when it answered in JSON, its body. */
interface SendReply { status: number; body: Record<string, unknown> | undefined }

/** Every request on its own connection: reading or comparing a big world between two requests can outlast a server's 5 s wait on an idle one. */
const NEW_LINE = { Connection: "close" };

/** Sends a pack. Undefined = the connection was lost or ran out of time, so nobody here knows whether it arrived. */
async function postPack(origin: string, key: string, world: string, body: string): Promise<SendReply | undefined> {
  try {
    const r = await fetch(`${origin}/editor/api/packs?world=${encodeURIComponent(world)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, ...NEW_LINE, "Content-Type": "application/json", "X-Requested-With": "lazarusmud-api" },
      body,
      redirect: "manual", // the key goes to the address the world was copied from and nowhere else
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    const reply = await replyText(r);
    let said: unknown;
    try {
      said = reply && JSON.parse(reply.text);
    } catch {
      said = undefined;
    }
    return { status: r.status, body: typeof said === "object" && said !== null ? (said as Record<string, unknown>) : undefined };
  } catch {
    return undefined;
  }
}

/** One GET of the server's editor API. Nothing the server says is printed: every refusal is put in our own words. */
async function askServer(origin: string, key: string, path: string): Promise<{ body: Record<string, unknown>; bytes: number }> {
  let status: number;
  let reply: { text: string; bytes: number } | undefined;
  try {
    const r = await fetch(`${origin}/editor/api/${path}`, {
      headers: { Authorization: `Bearer ${key}`, ...NEW_LINE },
      redirect: "manual", // the key goes to the address the builder gave and nowhere else
      signal: AbortSignal.timeout(COPY_PAGE_TIMEOUT_MS),
    });
    status = r.status;
    if (status === 200) reply = await replyText(r);
    else await r.body?.cancel();
  } catch (e) {
    throw new EditorLocalError((e as { name?: string }).name === "TimeoutError"
      ? `${origin} took too long to answer. Try again later.`
      : `${origin} could not be reached, or the connection was lost. Check the address and your connection, then try again.`);
  }
  const notEditor = `There is no LazarusMUD editor at ${origin}.`;
  if (status === 401 || status === 403) throw new KeyRefused(`${origin} did not accept the API key. Check it, or ask the server's owner for a new one.`);
  if (status === 429) throw new EditorLocalError(`${origin} has had too many requests with this API key. Wait 10 minutes, then try again.`);
  if (status >= 300 && status < 400) throw new EditorLocalError(`${origin} sends visitors on to another address. Give the address the editor itself opens at.`);
  if (status === 404) throw new EditorLocalError(path === "version" ? notEditor : `${origin} has no such world.`);
  if (status !== 200) throw new EditorLocalError(`${origin} could not answer (status ${status}). Try again later.`);
  if (!reply) throw new EditorLocalError(`${origin} sent more than a world's page can hold. Nothing was copied.`);
  let body: unknown;
  try {
    body = JSON.parse(reply.text);
  } catch {
    throw new EditorLocalError(notEditor);
  }
  if (typeof body !== "object" || body === null) throw new EditorLocalError(notEditor);
  return { body: body as Record<string, unknown>, bytes: reply.bytes };
}

/** Refuses a server whose editor API is not `need`'s major at its minor or later, or that does not take the key. */
async function checkServer(origin: string, key: string, need: { major: number; minor: number }, cannot: string): Promise<void> {
  const { api } = (await askServer(origin, key, "version")).body;
  const v = /^(\d+)\.(\d+)$/.exec(String(api));
  if (!v) throw new EditorLocalError(`There is no LazarusMUD editor at ${origin}.`);
  if (Number(v[1]) > need.major) throw new EditorLocalError(`${origin} runs a newer LazarusMUD. Update LazarusMUD on this computer, then try again.`);
  if (Number(v[1]) < need.major || Number(v[2]) < need.minor) throw new EditorLocalError(`${origin} runs an older LazarusMUD that cannot ${cannot}. Its owner needs to update it first.`);
}

async function keyFrom(source: KeySource, address: string): Promise<string> {
  const key = typeof source === "string" ? source : await source(address);
  if (!/^[\x21-\x7e]+$/.test(key)) throw new KeyRefused("That is not an API key. Copy it whole from the server's Builders page.");
  return key;
}

/** Every page of one published revision. A publish midway starts the read over. */
async function readWorld(origin: string, key: string, o: GetWorldOptions): Promise<WorldCopyPage[]> {
  await checkServer(origin, key, COPY_API, "hand out a whole world");
  o.onKey?.(key);
  const world = encodeURIComponent(o.world ?? LIVE_WORLD);
  for (let tries = 0; tries < COPY_TRIES; tries++) {
    const pages: WorldCopyPage[] = [];
    let bytes = 0;
    for (;;) {
      const next = pages.at(-1)?.next;
      const got = await askServer(origin, key, `world?world=${world}${next ? `&after=${encodeURIComponent(next)}` : ""}`);
      const page = got.body as unknown as WorldCopyPage;
      if (![page.records, page.words, page.tables, page.kinds].every(Array.isArray) || !(page.next === null || typeof page.next === "string")) {
        throw new EditorLocalError(`${origin} answered with something that is not a world. Try again later.`);
      }
      const head = pages[0] ?? page;
      if (page.revision !== head.revision || page.hash !== head.hash || page.textHash !== head.textHash) break; // published midway
      pages.push(page);
      o.onPage?.(pages.length);
      if (page.next === null) return pages;
      bytes += got.bytes;
      if (pages.length >= COPY_PAGES_MAX || bytes > COPY_BYTES_MAX) throw new EditorLocalError(`The world at ${origin} is too big to copy.`);
    }
  }
  throw new EditorLocalError(`The world at ${origin} kept changing while it was being copied. Try again when nobody is publishing.`);
}

/**
 * Copies a server's whole published world into a new folder, as its revision 1. The folder appears only when what it holds
 * equals the server's world (content/worldCopy.ts writeWorldCopy checks both hashes). Throws an EditorLocalError.
 */
export async function getWorldFolder(o: GetWorldOptions): Promise<{ dir: string; name: string; from: CopiedFrom }> {
  const dir = newFolderAt(o.folder);
  const address = serverOrigin(o.address);
  const pages = await readWorld(address, await keyFrom(o.key, address), o);
  const { revision, hash } = pages[0]!;
  if (hash === null) throw new EditorLocalError(`The world at ${address} has never been published, so there is nothing to copy.`);
  const name = worldName(pages[0]!.name ?? "") ?? worldName(basename(dir)) ?? "New World";
  const from: CopiedFrom = { address, world: o.world ?? LIVE_WORLD, revision, hash, localRevision: 1 };
  placeWorldFolder(dir, (temp) => {
    const made = join(temp, "world");
    mkdirSync(made);
    const s = ContentStore.open(join(made, CONTENT_DB_FILE));
    try {
      writeWorldCopy(s, pages, o.now);
      s.setWorldName(name);
      s.checkpoint();
    } finally {
      s.close();
    }
    writeFileSync(join(made, COPIED_FROM_FILE), `${JSON.stringify(from, null, 2)}\n`);
    return made;
  });
  return { dir, name: plain(name), from };
}

/**
 * What `copied-from.json` says, checked: the folder may come from someone else, and its address is where the key goes. The
 * command keeps a key by its address and names the address when it asks for one, so a changed file gets no other server's key.
 */
export function copiedFrom(folder: string): CopiedFrom {
  const dir = resolve(folder);
  const file = join(dir, COPIED_FROM_FILE);
  if (!existsSync(file)) throw new EditorLocalError(`The world in ${dir} was not copied from a server, so there is nowhere to send it.`);
  const damaged = new EditorLocalError(`${file} is damaged, so there is no telling which server this world came from. Copy the world from the server again, into a new folder.`);
  let f: Partial<CopiedFrom>;
  try {
    f = JSON.parse(readFileSync(file, "utf8")) as Partial<CopiedFrom>;
  } catch {
    throw damaged;
  }
  const rev = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;
  if (typeof f !== "object" || f === null || typeof f.address !== "string" || typeof f.world !== "string" || !(f.world === LIVE_WORLD || WORLD_ID.test(f.world))
    || !rev(f.revision) || !rev(f.localRevision) || typeof f.hash !== "string" || !/^[0-9a-f]{64}$/.test(f.hash)) throw damaged;
  let address: string;
  try {
    address = serverOrigin(f.address);
  } catch {
    throw damaged;
  }
  return { address, world: f.world, revision: f.revision, hash: f.hash, localRevision: f.localRevision };
}

export interface SendWorldOptions {
  folder: string;
  /** An API key of the server the folder was copied from, of a Builder or higher. */
  key: KeySource;
  /** An open draft of this folder to send too; everything published here since the copy always goes. */
  draftId?: number;
  /** The draft's name on the server; default the picked draft's, else this world's. */
  name?: string;
  now: Date;
  /** Called once the server has taken the key. */
  onKey?: (key: string) => void;
  /** Called as the changes go out, with what to say if this ends before the server's answer is here. */
  onSend?: (unsure: string) => void;
}

export interface SentWorld {
  from: CopiedFrom;
  /** The draft made on the server. */
  draft: { id: number; name: string };
  /** How many records were sent, and how many of them as deletes. */
  records: number;
  deletes: number;
  /** The server's revision now, and the records both sides changed, which wait to be settled in that draft. */
  since: { revision: number; conflicts: { kind: string; id: string }[] };
}

/** Text of the world's or the builder's, safe on a terminal line. */
export const plain = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");

/** The folder's open drafts, for the builder to pick from. */
export function openDraftsIn(folder: string, now: Date): { id: number; name: string; changes: number }[] {
  const s = ContentStore.memoryCopyOf(openWorldFolder(folder, now));
  try {
    return listDrafts(s, "open").map((d) => ({ id: d.id, name: plain(d.name), changes: draftChanges(s, d.id).length }));
  } finally {
    s.close();
  }
}

/** The pack a folder's changes make, and what is in it. */
function packToSend(o: SendWorldOptions, from: CopiedFrom): { pack: Pack; take: PackRecord[] } {
  const s = ContentStore.memoryCopyOf(openWorldFolder(o.folder, o.now));
  try {
    const open = listDrafts(s, "open").filter((d) => d.id !== o.draftId).map((d) => d.id);
    let take: PackRecord[];
    try {
      take = changesSinceCopy(s, { rev: from.localRevision, hash: from.hash }, o.draftId, o.now);
    } catch (e) {
      if (!(e instanceof SendTakeRefused)) throw e;
      if (e.why === "no-draft") throw new EditorLocalError(`This folder has no open draft ${o.draftId}.${open.length ? ` Open drafts: ${open.join(", ")}.` : ""}`);
      if (e.why === "unsettled") throw new EditorLocalError(`Draft ${o.draftId} has changes waiting to be settled (${e.count}). Settle them in the editor, then send it again.`);
      throw new EditorLocalError(`The world in this folder is no longer the one copied from ${from.address}: its content was replaced, so its changes cannot be told apart. Copy the world again, into a new folder.`);
    }
    if (!take.length) {
      throw new EditorLocalError(`There is nothing to send: the world in this folder is as it was copied.${open.length ? ` Open drafts are sent only when you pick one: ${open.join(", ")}.` : ""}`);
    }
    if (take.length > PACK_MAX) throw new EditorLocalError(`There are ${take.length} changed records here, and one send carries at most ${PACK_MAX}. Nothing was sent.`);
    const draft = o.draftId === undefined ? undefined : getDraft(s, o.draftId);
    const name = o.name ?? (draft?.name.slice(0, SEND_NAME_MAX) || s.worldName() || basename(resolve(o.folder)));
    try {
      return { take, pack: packOfTake(take, { name, now: o.now, from: { world: s.worldName(), revision: from.revision, hash: from.hash } }) };
    } catch (e) {
      if (e instanceof PackRefused) throw new EditorLocalError(`A draft needs a name of 1 to ${SEND_NAME_MAX} characters.`);
      throw e;
    }
  } finally {
    s.close();
  }
}

/** A send the server refused, in our own words. What it names is used only where it is a record that was sent. */
function sendRefusal(origin: string, r: SendReply, take: readonly PackRecord[]): EditorLocalError {
  const reason = r.body?.reason;
  const nothing = "Nothing was sent.";
  const about = take.find((t) => t.kind === r.body?.kind && t.id === r.body?.id);
  const record = about ? `${about.kind} ${plain(about.id)}` : undefined;
  const say = (text: string) => new EditorLocalError(text);
  const otherKey = (text: string) => new KeyRefused(text);
  if (r.status === 403 && reason === "role") return otherKey(`This API key may read the world at ${origin} but not change it. ${nothing} Ask the server's owner for a Builder's key.`);
  if (r.status === 403 && reason === "scope") return say(`This API key may change only part of the world at ${origin}, and ${record ? `${record} is` : "some of what you changed is"} outside it. ${nothing}`);
  if (r.status === 401 || r.status === 403) return otherKey(`${origin} did not accept the API key. Check it, or ask the server's owner for a new one.`);
  if (r.status === 404) return say(`${origin} no longer has the world this folder was copied from. ${nothing}`);
  if (r.status === 409 && reason === "other-world") return say(`The world at ${origin} is not the one this folder was copied from: it was replaced, or has another history. ${nothing} Copy the world again, into a new folder.`);
  if (r.status === 409 && reason === "nothing-new") return say(`The world at ${origin} already has everything you changed here. ${nothing}`);
  if (r.status === 413) return say(`The changes in this folder are too big for ${origin}. ${nothing}`);
  if (r.status === 429) return say(`${origin} has had too many requests with this API key. Wait 10 minutes, then try again.`);
  if (r.status >= 300 && r.status < 400) return say(`${origin} sends visitors on to another address. ${nothing}`);
  return say(`${origin} refused the changes${record ? ` because of ${record}` : ""} (status ${r.status}). ${nothing}`);
}

/**
 * Sends what was changed in a copied world back to its server as one new draft there, never published: everything published
 * in the folder since the copy, and one open draft if picked. Nothing in the folder changes. Sent twice, it makes a second
 * draft and leaves the first alone (ideas/editor-local-host.md "Sent twice"). Throws an EditorLocalError.
 */
export async function sendWorldDraft(o: SendWorldOptions): Promise<SentWorld> {
  const from = copiedFrom(o.folder);
  const { address } = from;
  const { pack, take } = packToSend(o, from);
  const body = JSON.stringify({ pack, sameWorld: true });
  if (Buffer.byteLength(body) > SEND_BODY_MAX) throw new EditorLocalError(`The changes in this folder are too big to send at once (more than ${SEND_BODY_MAX / 1024 / 1024} MB). Nothing was sent.`);
  const key = await keyFrom(o.key, address);
  await checkServer(address, key, SEND_API, "take a world's changes back");
  o.onKey?.(key);
  const unsure = `It may or may not have the draft: look for “${plain(pack.name)}” among its drafts before you send again.`;
  o.onSend?.(unsure);
  const r = await postPack(address, key, from.world, body);
  if (!r) throw new EditorLocalError(`The connection to ${address} was lost while sending. ${unsure}`);
  if (r.status >= 500) throw new EditorLocalError(`${address} failed while taking the changes (status ${r.status}). ${unsure}`);
  if (r.status < 200 || r.status >= 300) throw sendRefusal(address, r, take);
  const draft = r.body?.draft as { id?: unknown } | undefined;
  const since = r.body?.since as { revision?: unknown; conflicts?: unknown } | undefined;
  if (!Number.isSafeInteger(draft?.id) || !Number.isSafeInteger(since?.revision) || !Array.isArray(since?.conflicts)) {
    throw new EditorLocalError(`${address} answered with something this LazarusMUD does not understand. ${unsure}`);
  }
  const marked = new Set((since.conflicts as { kind?: unknown; id?: unknown }[]).map((c) => `${String(c?.kind)}\u0000${String(c?.id)}`));
  return {
    from,
    draft: { id: draft!.id as number, name: plain(pack.name) },
    records: take.length,
    deletes: take.filter((t) => t.record === null).length,
    since: {
      revision: since.revision as number,
      conflicts: take.filter((t) => marked.has(`${t.kind}\u0000${t.id}`)).map((t) => ({ kind: t.kind, id: plain(t.id) })),
    },
  };
}

const SIGNED_OUT = "This page belongs to the editor on this computer, which may have been stopped or started again since. Open it from the address shown in the terminal where it runs.\n";

/** How long the address handed to the browser opener works (once). */
// cap: abuse single-use browser key lifetime (it is visible in the process list while the opener runs)
export const OPEN_ONCE_MS = 60_000;

export interface EditorLocalServer {
  server: Server;
  /** The address to open, its key included. Known once it listens. */
  url(): string;
  /** An address for the browser opener: its own key, good once and for OPEN_ONCE_MS, as other accounts can read a command line. */
  openOnceUrl(): string;
}

/** The loopback server over the editor's mount. `key` (in the opened address) and the cookie it buys live as long as it runs. */
export function createEditorLocalServer(o: { mounts: ConsoleMounts; play?: PlayHub; now?: () => Date }): EditorLocalServer {
  const key = randomBytes(32).toString("base64url");
  const session = randomBytes(32).toString("base64url");
  const now = o.now ?? (() => new Date());
  let once: { key: string; until: number } | undefined;
  const takeOnce = (given: string): boolean => {
    if (!once || !sameSecret(given, once.key)) return false;
    const live = now().getTime() < once.until;
    once = undefined;
    return live;
  };
  // Named like the console's own, so it is never handed to the add-on (addonRequest.ts); the port keeps two apart.
  const cookieName = (host: string | undefined) => `${CONSOLE_COOKIE}-editor-${loopbackPort(host)}`;
  const gate = createMountGate({ mounts: o.mounts, ...(o.play ? { play: o.play } : {}) });
  const server = createServer((req, res) => {
    void (async () => {
      if (!hostOk(req.headers.host)) return send(res, 421, "text/plain", "wrong host\n");
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      if (req.method === "GET" && url.pathname === "/open") {
        const given = url.searchParams.get("key") ?? "";
        if (!sameSecret(given, key) && !takeOnce(given)) return send(res, 403, "text/plain; charset=utf-8", SIGNED_OUT);
        return send(res, 303, "text/plain", "", {
          Location: EDITOR_PAGE,
          "Set-Cookie": `${cookieName(req.headers.host)}=${session}; HttpOnly; SameSite=Strict; Path=/editor`,
        });
      }
      if (req.method === "GET" && url.pathname === "/") return send(res, 302, "text/plain", "", { Location: EDITOR_PAGE });
      if (url.pathname === "/favicon.ico") return send(res, 204, "text/plain", ""); // browsers ask for it unasked
      const play = gate.playAt(url.pathname)?.kind;
      // The play page has an opaque origin and sends no cookie for its files; they are the public client and, behind an
      // unguessable folder name, the sandbox's map (sandboxPlay.ts), as on the console.
      const open = (req.method === "GET" || req.method === "HEAD") && (play === "file" || play === "data");
      if (!open && !sameSecret(parseCookies(req.headers.cookie)[cookieName(req.headers.host)] ?? "", session)) {
        return req.method === "GET" && !url.pathname.startsWith(`${EDITOR_PAGE}api/`)
          ? send(res, 401, "text/plain; charset=utf-8", SIGNED_OUT)
          : sendJson(res, 401, { error: "signed out" });
      }
      if (o.mounts.holds(url.pathname) && (await gate.askMount(o.mounts, req, res, url, true))) return;
      return sendJson(res, 404, { error: "not found" });
    })().catch((err: unknown) => {
      if (!res.headersSent) sendJson(res, 500, { error: String(err instanceof Error ? err.message : err) });
      else res.end();
    });
  });
  server.on("upgrade", gate.playUpgrade());
  const address = (k: string) => `http://${LOCAL_HOST}:${(server.address() as AddressInfo).port}/open?key=${k}`;
  return {
    server,
    url: () => address(key),
    openOnceUrl: () => {
      once = { key: randomBytes(32).toString("base64url"), until: now().getTime() + OPEN_ONCE_MS };
      return address(once.key);
    },
  };
}

export interface EditorLocalOptions {
  folder: string;
  /** The port to listen on; absent or 0 = a free one the system picks. */
  port?: number;
  env: Env;
  /** The LazarusMUD folder (its release, its add-on key, the play client). */
  repoDir: string;
  now?: () => Date;
  log?: (line: Record<string, unknown>) => void;
  /** Tests: the release, and importing the add-on's entry file. */
  release?: string;
  importEntry?: (file: string) => Promise<Record<string, unknown>>;
}

export interface RunningEditor {
  url: string;
  port: number;
  openOnceUrl(): string;
  stop(): Promise<void>;
}

/** This computer's add-on host, with only the editor in it. */
function localHost(o: Pick<EditorLocalOptions, "env" | "repoDir" | "release" | "now">): AddonHost {
  const home = editorHome(o.env);
  return new AddonHost({
    dir: addonsDir({}, home),
    core: { hostApi: HOST_API_VERSION, core: o.release ?? installRelease(o.repoDir) },
    addonSigners: () => addonSignersIn(o.repoDir),
    devSigners: () => devSigners(o.repoDir),
    keysFile: join(home, ADDON_KEYS_FILE),
    now: o.now ?? (() => new Date()),
  });
}

/** Installs (or updates) the editor add-on from a downloaded file and turns it on. Signed by LazarusMUD's add-on key, as on a server. */
export function installEditorAddon(file: string, o: Pick<EditorLocalOptions, "env" | "repoDir" | "release" | "now">): { message: string; permissions: string[] } {
  let pkg: Buffer;
  try {
    pkg = readFileSync(file);
  } catch {
    throw new EditorLocalError(`The file ${file} could not be read.`);
  }
  const host = localHost(o);
  const seen = host.inspect(pkg);
  if (!seen.ok) throw new EditorLocalError(seen.reason);
  if (seen.manifest.name !== EDITOR_ADDON) throw new EditorLocalError(`${seen.manifest.title ?? seen.manifest.name} is not the editor. Only the editor add-on runs here.`);
  if (seen.signerChanged) throw new EditorLocalError("This file is signed by another key than the installed editor. Nothing was changed.");
  const r = host.install(pkg);
  if (!r.ok) throw new EditorLocalError(r.reason);
  const on = host.setOn(EDITOR_ADDON, true);
  if (!on.ok) throw new EditorLocalError(on.reason);
  return { message: `The editor ${seen.manifest.version} is installed.`, permissions: [...(seen.manifest.permissions ?? [])] };
}

/** Opens the folder, loads the editor and listens. Throws an EditorLocalError with what to do when it cannot. */
export async function startEditorLocal(o: EditorLocalOptions): Promise<RunningEditor> {
  const now = o.now ?? (() => new Date());
  const contentDb = openWorldFolder(o.folder, now());
  const home = editorHome(o.env);
  const clientDir = resolve(o.repoDir, "packages/web-client/dist-play");
  const pool = new SandboxPool();
  const play = new PlayHub(pool, existsSync(join(clientDir, "index.html")) ? clientDir : undefined);
  const started = await startAddons({}, {
    repoDir: o.repoDir, stateDir: home, now,
    ...(o.release ? { release: o.release } : {}), ...(o.importEntry ? { importEntry: o.importEntry } : {}), ...(o.log ? { log: o.log } : {}),
    content: { home: { liveDb: contentDb, dir: resolve(o.folder) }, noGame: true, now, writeWaitMs: 2000, play },
    local: true,
    consoleSecret: loadSecret(join(home, "editor.session")),
  });
  if (!started || "problem" in started) throw new EditorLocalError(`The editor could not start. ${started?.problem ?? ""}`.trim());
  const stopAll = async () => {
    await started.stop();
    await pool.stopAll();
  };
  if (!started.hook.holds(EDITOR_PAGE)) {
    await stopAll();
    throw new EditorLocalError(missingEditor(started));
  }
  const local = createEditorLocalServer({ mounts: started.hook, play, now });
  try {
    await new Promise<void>((ok, bad) => {
      local.server.once("error", bad);
      local.server.listen(o.port ?? 0, LOCAL_HOST, ok);
    });
  } catch (e) {
    await stopAll();
    const code = (e as NodeJS.ErrnoException).code;
    throw new EditorLocalError(code === "EADDRINUSE" ? `Port ${o.port} is already in use. Pick another, or leave --port out to get a free one.` : `The editor could not listen on port ${o.port ?? 0} (${code ?? String(e)}).`);
  }
  return {
    url: local.url(),
    openOnceUrl: local.openOnceUrl,
    port: (local.server.address() as AddressInfo).port,
    async stop() {
      const closed = new Promise<void>((ok) => local.server.close(() => ok()));
      local.server.closeAllConnections();
      await closed;
      await stopAll();
    },
  };
}

/** Why the editor did not load: what the loader said of it, or that it is not installed here yet. */
function missingEditor(started: StartedAddons): string {
  const why = started.skipped.find((s) => s.name === EDITOR_ADDON)?.reason;
  return why ? `The editor did not load. ${why}` : "The editor add-on is not installed on this computer yet. Download it (a .lzaddon file), then run: lazarusmud editor --add-on <file>";
}
