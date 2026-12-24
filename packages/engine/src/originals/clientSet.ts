/**
 * SYS-platform-beta/client-matchers-from-server (ADR-0040 rule 4; mmud/docs/ideas/dll-originals.md §d): the `originals`
 * set the server sends a client, built from the running world's text for the ids in @lazarus/protocol/originalsClient.
 * A vanilla world answers DLL ids from the operator's DLL and `msg:<n>` from its DAT messages; any world answers only
 * what it has (never a provider's neutral fallback line), and the client disables a matcher whose id is missing (never a guess).
 */
import { createHash } from "node:crypto";
import { originalsClientIds } from "@lazarus/protocol/originalsClient";
import { CNF_ID, ownText, type DllId } from "./text.js";
import type { CommandWords } from "../shared/commandTable.js";

export interface ClientOriginals {
  /** Names the set (ids and text), so a client that holds it is sent the hash only. */
  hash: string;
  text: Record<string, string>;
  /** The world's command words (fact table `command_words`): the client parses a typed verb with them (O75 G3b). */
  commandWords: CommandWords[];
}

const DLL_ID = /^[0-9a-f]+:[0-9a-f]+$/;
const MSG_ID = /^msg:(\d+)(?::([123]))?$/;

/**
 * The world's text for one client id: a DLL string as `dll()` reads it, or a DAT message line (`msg:<n>` = line 1,
 * `msg:<n>:<1|2|3>` = that line); undefined when absent or empty.
 */
export function worldTextOf(messages: ReadonlyMap<number, { line1: string; line2?: string; line3?: string }>): (id: string) => string | undefined {
  return (id) => {
    const m = MSG_ID.exec(id);
    if (m) {
      const row = messages.get(Number(m[1]));
      return (m[2] === "2" ? row?.line2 : m[2] === "3" ? row?.line3 : row?.line1) || undefined;
    }
    if (!DLL_ID.test(id) && !CNF_ID.test(id)) return undefined;
    try {
      return ownText(id as DllId) || undefined; // a world's neutral fallback line is not its text for this id
    } catch {
      return undefined; // no originals installed
    }
  };
}

/** The set for `ids` (default: the client manifest), in manifest order. */
export function clientOriginals(
  textOf: (id: string) => string | undefined,
  ids: readonly string[] = originalsClientIds(),
  commandWords: readonly CommandWords[] = [],
): ClientOriginals {
  const text: Record<string, string> = {};
  for (const id of ids) {
    const t = textOf(id);
    if (t !== undefined) text[id] = t;
  }
  const words = [...commandWords];
  const hashed = words.length > 0 ? [Object.entries(text), words] : Object.entries(text);
  const hash = createHash("sha256").update(JSON.stringify(hashed)).digest("hex").slice(0, 32);
  return { hash, text, commandWords: words };
}
