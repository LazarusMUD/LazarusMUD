/**
 * A whole published world, page by page, and the world written from those pages (SYS-platform-beta/editor-local-app, "get the
 * world"; ADR-0039 rule 3; `@lazarus/addon-api` WorldReads.copyPage). A pack carries at most PACK_MAX records and puts its ids
 * in a draft; this carries every record as stored, under its stored id and in its order, with the words, the tables and the name.
 *
 * Never in it: drafts, history, the editor's own tables, the original program's raw segments (nothing reads them), and players
 * (they are not in content.db at all).
 *
 * Proof of an equal copy: `contentHash()` covers the records, and the words and tables only once an editor changed them, so
 * `textHash` covers the words and tables always. A reader checks both, on every page (a publish midway) and on what it wrote.
 * Host tooling, no game behaviour (ADR-0021).
 */
import { createHash } from "node:crypto";
import type { WorldCopyPage } from "@lazarus/addon-api";
import { CONTENT_KINDS, type ContentKind } from "@lazarus/game-model";
import { ORIGINALS_EDITED } from "../originals/originalsEdits.js";
import type { ContentStore } from "./store.js";

/** One page's records, words and tables in characters; a page holds at least one row, so a longer record still goes. */
// cap: budget a 39 MB vanilla world is about 40 pages, far under the 600 requests a key gets in 10 minutes
export const COPY_PAGE_CHARS = 1024 * 1024;

const hasOriginals = (store: ContentStore): boolean =>
  store.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'originals_text'").get() !== undefined;

/** The `originals_*` meta keys a copy carries. Whether they were edited is said apart: its value is a revision of this store. */
function originalsInfo(store: ContentStore): { meta: Record<string, string>; edited: boolean } {
  const rows = store.sqlite.prepare("SELECT key, value FROM meta WHERE key LIKE 'originals\\_%' ESCAPE '\\' ORDER BY key").all() as { key: string; value: string }[];
  return { meta: Object.fromEntries(rows.filter((r) => r.key !== ORIGINALS_EDITED).map((r) => [r.key, r.value])), edited: rows.some((r) => r.key === ORIGINALS_EDITED) };
}

/** SHA-256 over every word, table and `originals_*` key, edited or not. */
export function worldTextHash(store: ContentStore): string {
  const h = createHash("sha256");
  const { meta, edited } = originalsInfo(store);
  h.update(`${JSON.stringify([meta, edited])}\n`);
  if (hasOriginals(store)) {
    for (const r of store.sqlite.prepare("SELECT id, bytes FROM originals_text ORDER BY id").iterate() as IterableIterator<{ id: string; bytes: Buffer }>) {
      h.update(`words\t${r.id}\t`).update(r.bytes).update("\n");
    }
    for (const r of store.sqlite.prepare("SELECT name, data FROM originals_tables ORDER BY name").iterate() as IterableIterator<{ name: string; data: string }>) {
      h.update(`tables\t${r.name}\t${r.data}\n`);
    }
  }
  return h.digest("hex");
}

type Part = { part: ContentKind; seq: number } | { part: "words" | "tables"; id: string };

/** Where the last page stopped: `<kind>:<seq>`, `words:<id>` or `tables:<name>`. Undefined = not a place this read gives. */
function partOf(after: string): Part | undefined {
  const at = after.indexOf(":");
  const part = after.slice(0, at), rest = after.slice(at + 1);
  if (part === "words" || part === "tables") return { part, id: rest };
  if (!(CONTENT_KINDS as readonly string[]).includes(part) || !/^\d{1,15}$/.test(rest)) return undefined;
  return { part: part as ContentKind, seq: Number(rest) };
}

/** The page after `after` (null = the first), read as one moment of the world. Undefined = `after` is no place in this read. */
export function worldCopyPage(store: ContentStore, after: string | null, maxChars = COPY_PAGE_CHARS): WorldCopyPage<ContentKind> | undefined {
  const from = after === null ? undefined : partOf(after);
  if (after !== null && !from) return undefined;
  return store.transaction(() => {
    const { meta, edited } = originalsInfo(store);
    const present = store.presentKinds();
    const page: WorldCopyPage<ContentKind> = {
      revision: store.revision(), hash: store.contentHash(), textHash: worldTextHash(store), name: store.worldName(), lineage: store.lineage(),
      kinds: CONTENT_KINDS.filter((k) => present.has(k)), textInfo: meta, textEdited: edited, records: [], words: [], tables: [], next: null,
    };
    let chars = 0;
    let last = "";
    /** False = the page is full: the row goes on the next one, after `last`. */
    const fits = (n: number, place: string): boolean => {
      if (last !== "" && chars + n > maxChars) return false;
      chars += n;
      last = place;
      return true;
    };
    const inRecords = !from || "seq" in from;
    if (inRecords) {
      const first = from ? CONTENT_KINDS.indexOf(from.part as ContentKind) : 0;
      const rows = store.sqlite.prepare("SELECT id, seq, data FROM records WHERE kind = ? AND seq > ? ORDER BY seq");
      for (const kind of CONTENT_KINDS.slice(first)) {
        const past = from && "seq" in from && from.part === kind ? from.seq : -1;
        for (const r of rows.iterate(kind, past) as IterableIterator<{ id: string; seq: number; data: string }>) {
          if (!fits(r.id.length + r.data.length, `${kind}:${r.seq}`)) return { ...page, next: last };
          page.records.push({ kind, id: r.id, data: r.data });
        }
      }
    }
    if (!hasOriginals(store)) return page;
    if (inRecords || from.part === "words") {
      const past = from && "id" in from ? from.id : "";
      for (const r of store.sqlite.prepare("SELECT id, bytes FROM originals_text WHERE id > ? ORDER BY id").iterate(past) as IterableIterator<{ id: string; bytes: Buffer }>) {
        if (!fits(r.id.length + r.bytes.length, `words:${r.id}`)) return { ...page, next: last };
        page.words.push({ id: r.id, line: r.bytes.toString("latin1") });
      }
    }
    const past = from?.part === "tables" ? from.id : "";
    for (const r of store.sqlite.prepare("SELECT name, data FROM originals_tables WHERE name > ? ORDER BY name").iterate(past) as IterableIterator<{ name: string; data: string }>) {
      if (!fits(r.name.length + r.data.length, `tables:${r.name}`)) return { ...page, next: last };
      page.tables.push({ name: r.name, data: r.data });
    }
    return page;
  });
}

/**
 * Writes the pages of one whole read into a new, empty store, as its revision 1. Throws when what it then holds is not what
 * the pages said (both hashes), so a caller that keeps the store only on a return keeps only an equal copy.
 */
export function writeWorldCopy(store: ContentStore, pages: readonly WorldCopyPage[], now: Date): void {
  const head = pages[0];
  if (!head) throw new Error("the copy has no pages");
  for (const t of pages.flatMap((p) => p.tables)) {
    try { JSON.parse(t.data); } catch { throw new Error(`the copy's ${t.name} table is damaged`); }
  }
  // Words and tables first: the content hash the records' import stamps covers them once they were edited.
  store.writeOriginals({
    segments: [],
    text: new Map(pages.flatMap((p) => p.words.map((w) => [w.id, Buffer.from(w.line, "latin1")] as const))),
    tables: new Map(pages.flatMap((p) => p.tables.map((t) => [t.name, t.data] as const))),
    meta: { ...head.textInfo, ...(head.textEdited ? { [ORIGINALS_EDITED]: "1" } : {}) }, // "edited in revision": the copy has only 1
  });
  const rows = new Map<ContentKind, { id: string; rec: Record<string, unknown> }[]>();
  for (const k of head.kinds) rows.set(k as ContentKind, []);
  for (const p of pages) {
    for (const r of p.records) {
      const list = rows.get(r.kind as ContentKind);
      if (!list) throw new Error(`the copy holds a ${r.kind} record but does not list that kind`);
      list.push({ id: r.id, rec: JSON.parse(r.data) as Record<string, unknown> });
    }
  }
  store.importRows(rows, now.toISOString());
  if (head.lineage !== null) store.setLineage(head.lineage);
  if (store.contentHash() !== head.hash || worldTextHash(store) !== head.textHash) throw new Error("the copy is not equal to the server's world");
}
