/**
 * SYS-platform-beta/client-actions-world-spellings: the word a catalog button sends in the running world.
 *
 * The catalog (model/actions/catalog.ts) names each button's command by the vanilla word (`l`, `i`, `st`, `sea`, `a`, `bs`, `g`) and the
 * command it must reach (`resolvesTo`). A world's words come in the login set (O75 G3b, originals.ts). The button sends:
 * - the catalog word, when the world parses it to the declared command's code (so a vanilla world sends exactly today's
 *   words; engine `clientActions.test.ts` pins that against the BYO world);
 * - else the world's first spelling for that code (shortest first, the table's order), lowercased;
 * - else the catalog word: before the set arrives, or in a world with no spelling for the code (the line then reads as the
 *   world reads any unknown word, as typing it would).
 */
import { buildCommandParser, HANDLER_CODES, type CommandParser } from "@lazarus/engine/src/shared/commandTable.js";
import type { OriginalsCommandWords } from "@lazarus/protocol/messages";
import { originalsCommandWords } from "../model/originals.js";

let cached: { words: readonly OriginalsCommandWords[]; parse: CommandParser } | null = null;

function parserFor(words: readonly OriginalsCommandWords[]): CommandParser {
  if (cached?.words !== words) cached = { words, parse: buildCommandParser(words) };
  return cached.parse;
}

/** The verb to send for a catalog command (`command`'s first word) that must reach `resolvesTo`. */
export function worldVerb(command: string, resolvesTo: string, words: readonly OriginalsCommandWords[] = originalsCommandWords()): string {
  const code = HANDLER_CODES[resolvesTo];
  if (code === undefined || words.length === 0) return command;
  if (parserFor(words)(command)?.code === code) return command;
  // The command's own whole name when the world has it (a world with short forms lists `GE` before `GET`), else its first spelling.
  const spellings = words.find((w) => w.code === code)?.spellings ?? [];
  const pick = spellings.includes(resolvesTo) ? resolvesTo : spellings[0];
  return pick ? pick.toLowerCase() : command;
}

/** A whole catalog line (`<verb> <args>`) with its verb as the world spells it. */
export function worldLine(line: string, resolvesTo: string, words: readonly OriginalsCommandWords[] = originalsCommandWords()): string {
  const m = /^(\S+)(.*)$/s.exec(line);
  return m ? worldVerb(m[1]!, resolvesTo, words) + m[2] : line;
}

/**
 * SYS-platform-beta/example-world-client-verbs: the short words the client sends on its own (vanilla's, as it has always
 * sent them), by the command each must reach. A word the client sends that is a command's whole name (`look`, `rest`,
 * `wield`) needs no row: it names its command itself.
 */
export const CLIENT_SHORT: Readonly<Record<string, string>> = {
  l: "LOOK", i: "INVENTORY", st: "STATUS", a: "ATTACK", bs: "BACKSTAB", g: "GET", sea: "SEARCH", c: "CAST", invo: "INVOKE",
  n: "NORTH", s: "SOUTH", e: "EAST", w: "WEST", ne: "NORTHEAST", nw: "NORTHWEST", se: "SOUTHEAST", sw: "SOUTHWEST", u: "UP", d: "DOWN",
};

/** The command a word the client sends must reach: its short form's, or the command it names whole; undefined = neither. */
export function clientCommand(verb: string): string | undefined {
  const v = verb.toLowerCase();
  if (Object.hasOwn(CLIENT_SHORT, v)) return CLIENT_SHORT[v];
  return HANDLER_CODES[v.toUpperCase()] !== undefined ? v.toUpperCase() : undefined;
}

/**
 * A line the client sends on its own (the first prompt's `i`/`l`, a screen's `st`, Travel, auto-combat, recovery), with its
 * verb as the running world spells it (`worldVerb`). A vanilla world parses every word here to the same command, so the line
 * goes out unchanged (engine `clientActions.test.ts`). Never for a line the player typed: that goes out as typed.
 */
export function clientLine(line: string, words: readonly OriginalsCommandWords[] = originalsCommandWords()): string {
  const m = /^(\S+)(.*)$/s.exec(line);
  const name = m ? clientCommand(m[1]!) : undefined;
  return name ? worldVerb(m![1]!, name, words) + m![2] : line;
}
