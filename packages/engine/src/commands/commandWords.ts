import { factTable } from "../originals/factTables.js";
import { buildCommandParser, type CommandParser, type CommandWords, spellingCodes } from "../shared/commandTable.js";

// The running world's command words (fact table `command_words`), read per call: a world installed later (boot, a test's
// install) is seen at once. The parse is rebuilt only when the installed table changes.
let builtFor: ReadonlyArray<CommandWords> | undefined;
let parser: CommandParser = () => undefined;
let spellings = new Map<string, number>();

function sync(): void {
  const words = factTable("command_words");
  if (words === builtFor) return;
  parser = buildCommandParser(words);
  spellings = spellingCodes(words);
  builtFor = words;
}

/** The running world's parse of a typed first word (shared/commandTable.ts buildCommandParser). */
export function worldCommandParser(): CommandParser {
  sync();
  return parser;
}

/** The command code of a whole word in the running world (lowercase or not), or undefined; no prefix forms, no stems. */
export function commandCodeOfWord(word: string): number | undefined {
  sync();
  return spellings.get(word.toLowerCase());
}

/**
 * `_PARSE_COMMAND` on the first word of `text` (a handler parsing one of its own arguments, e.g. a direction): the
 * running world's code for it, or undefined. The rest of `text` follows the word, as the host buffer does.
 */
export function parseFirstWord(text: string): number | undefined {
  const t = text.trim();
  if (t === "") return undefined;
  const sp = t.search(/\s/);
  return (sp === -1 ? worldCommandParser()(t) : worldCommandParser()(t.slice(0, sp), t.slice(sp)))?.code;
}
