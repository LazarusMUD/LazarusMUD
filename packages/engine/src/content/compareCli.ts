import { existsSync, writeFileSync } from "node:fs";
import { CONTENT_KINDS, type ContentKind } from "@lazarus/game-model";
import { compareSides, readSide } from "./compare.js";
import type { PackSource } from "@lazarus/addon-api";
import type { WorldHandle } from "@lazarus/addon-api";
import { worldHandlesOver } from "./service.js";

/*
 * `content compare` and `content pack` (editor-packs-compare S1; ideas/editor-experience.md §14), the store's CLI as itself
 * (the Owner). A world is its content.db file (world ids are the HTTP routes' job, SYS-platform-beta/editor-packs-compare S1b); `<file>:<d>` = that world with its
 * open draft d applied.
 *   compare <from>[:<d>] <into>[:<d>] [--kinds a,b]           the counts, then one line per differing record
 *   pack export <file.json> (--draft <d> | --records kind:id,... | --kinds a,b) [--name <name>]   from the --db store
 * `pack import` (a pack as a new draft) was the editor's, and is dropped with its other CLI verbs (editor-addon-move M3,
 * main s767; mmud/docs/ideas/editor-addon.md §8): a pack is imported on the editor's page or by its API.
 * Answers the lines to print; undefined = not this shape.
 */

function kindList(v: string): ContentKind[] {
  const out = v.split(",").filter(Boolean);
  for (const k of out) if (!(CONTENT_KINDS as readonly string[]).includes(k)) throw new Error(`There is no kind called ${k}.`);
  return out as ContentKind[];
}

/** `<file>` or `<file>:<draft>`. */
function sideArg(word: string): { file: string; draftId?: number } {
  const m = /^(.*):(\d{1,9})$/.exec(word);
  const file = m ? m[1]! : word;
  if (!existsSync(file)) throw new Error(`There is no content.db at ${file}.`);
  return m ? { file, draftId: Number(m[2]) } : { file };
}

function opt(words: string[], name: string): string | undefined {
  const i = words.indexOf(name);
  if (i < 0) return undefined;
  const v = words[i + 1];
  if (v === undefined) throw new Error(`${name} needs a value.`);
  words.splice(i, 2);
  return v;
}

function withStore<T>(file: string, draftSide: boolean, fn: (h: WorldHandle<ContentKind>) => T): T {
  // A draft side is read inside a rolled-back write transaction (drafts.ts withDraftApplied), so it needs a writer.
  // S4c: core opens the file (the operator named it on the server's own shell; there is no world id here).
  try {
    return worldHandlesOver(() => file, { writeWaitMs: 5000 }).use(file, draftSide ? "write" : "read", fn);
  } catch (e) {
    // A core refusal (addon-api 1.18.0 `refused`) is said in its own words; anything else is a fault.
    throw e instanceof Error && typeof (e as { refused?: unknown }).refused === "string" ? new Error(e.message) : e;
  }
}

export function compareCli(verb: string, input: readonly string[], db: string, now: Date): string[] | undefined {
  const words = [...input];
  if (verb === "compare") {
    const kinds = opt(words, "--kinds");
    if (words.length !== 2) return undefined;
    const [fa, fb] = words.map(sideArg) as [ReturnType<typeof sideArg>, ReturnType<typeof sideArg>];
    const from = withStore(fa.file, fa.draftId !== undefined, (s) => readSide(s, words[0]!, fa.draftId));
    const into = withStore(fb.file, fb.draftId !== undefined, (s) => readSide(s, words[1]!, fb.draftId));
    const c = compareSides(from, into, kinds ? { kinds: kindList(kinds) } : {});
    const lines = c.kinds
      .filter((k) => k.added || k.removed || k.changed)
      .map((k) => `${k.kind}: ${k.added} added, ${k.removed} removed, ${k.changed} changed, ${k.same} same`);
    if (!lines.length) return [`${c.from} and ${c.into} hold the same records.`];
    for (const d of c.differences) {
      lines.push(`${d.is.padEnd(8)} ${d.kind} ${d.id}${d.name ? ` "${d.name}"` : ""}${d.is === "changed" ? `: ${d.fields.join(", ")}` : ""}`);
    }
    return lines;
  }
  if (verb !== "pack") return undefined;
  const [sub, file, ...rest] = words;
  if (!file) return undefined;
  const name = opt(rest, "--name");
  if (sub === "export") {
    const draft = opt(rest, "--draft");
    const records = opt(rest, "--records");
    const kinds = opt(rest, "--kinds");
    if (rest.length || [draft, records, kinds].filter((x) => x !== undefined).length !== 1) return undefined;
    let source: PackSource<ContentKind>;
    if (draft !== undefined) {
      if (!/^\d{1,9}$/.test(draft)) return undefined;
      source = { changeSet: Number(draft) };
    } else if (records !== undefined) {
      source = {
        records: records.split(",").map((kv) => {
          const i = kv.indexOf(":");
          if (i < 1) throw new Error(`${kv}: a record is kind:id.`);
          return { kind: kindList(kv.slice(0, i))[0]!, id: kv.slice(i + 1) };
        }),
      };
    } else source = { kinds: kindList(kinds!) };
    const pack = withStore(db, false, (h) => h.packs.make(source, { name: name ?? `Pack from ${h.records.name() ?? "this world"}`, now }));
    writeFileSync(file, `${JSON.stringify(pack, null, 1)}\n`);
    const n = Object.values(pack.records).reduce((k, l) => k + l.length, 0);
    return [`Wrote ${file}: "${pack.name}", ${n} record(s), ${pack.deletes.length} delete(s).`];
  }
  return undefined;
}
