/**
 * SYS-platform-beta/console-engine-version-skew (s763): the console and the engine it drives can run different code (the
 * console from a newer checkout or image while the engine container waits for its update). In s757 a console that added
 * `--from=computer` to every line drove an engine that did not know the flag, and its plain read `system-name --from=computer`
 * stored "--from=computer" as the system name (system-name-argv-leak).
 *
 * The fix is a number for the words the console's CLI lines may carry. The engine reports its number: in the channel's
 * `ready` message, and on the `docker exec` path from this module in its image (`CLI_PROTOCOL_PROBE`). An engine with no
 * number predates this file: 0. Before the console sends a line it fits it to the engine's number (`fitCliLine`): a word
 * the engine does not know is dropped when it is only a label (`--from=`), and otherwise the line is refused with a
 * message, never sent to be misread.
 *
 * Rules for a change to the console's lines:
 * - A new word the console sends (a flag, a verb, a word's new meaning) bumps ADMIN_CLI_PROTOCOL and adds a CLI_ADDITIONS
 *   row with `since` = the new number (cliProtocol.test.ts holds the two together).
 * - A newer engine keeps reading every older console's lines: an engine never refuses a line for the console's age.
 */
export const ADMIN_CLI_PROTOCOL = 2;

export interface CliAddition {
  /** The first ADMIN_CLI_PROTOCOL whose engine reads this word. */
  since: number;
  /** For the refusal message and the test. */
  what: string;
  /** True for a word an older engine may simply not get (a label): it is dropped. False: the line is refused. */
  optional: boolean;
  matches(word: string): boolean;
}

export const CLI_ADDITIONS: readonly CliAddition[] = [
  // console-actions-origin (d49f0a715, s722) added the flag before engines reported a number: an engine from between the two
  // reports 0 and gets the line without its label (its Sysop actions "From" reads "server" for it), never a misread.
  { since: 1, what: "--from=<origin>", optional: true, matches: (w) => w.startsWith("--from=") },
  // console-fact-activity-every-change (s857): the console logs a Settings save; an older engine refuses the line, and the
  // console's catch leaves the save itself standing.
  { since: 2, what: "queue log settings-saved", optional: false, matches: (w) => w === "settings-saved" },
];

/** The engine's number when unknown (no channel, the probe could not run): the line goes as it is, as before this file. */
export type EngineCliProtocol = number | null;

/** `args` fitted to an engine at `engine`: the words it does not know dropped, or a refusal when one of them matters. */
export function fitCliLine(
  args: readonly string[],
  engine: EngineCliProtocol,
  additions: readonly CliAddition[] = CLI_ADDITIONS,
  current = ADMIN_CLI_PROTOCOL,
): { args: string[] } | { refused: string } {
  if (engine === null || engine >= current) return { args: [...args] };
  const out: string[] = [];
  for (const w of args) {
    const add = additions.find((a) => a.since > engine && a.matches(w));
    if (!add) out.push(w);
    else if (!add.optional) return { refused: cliSkewRefusal(add.what) };
  }
  return { args: out };
}

export function cliSkewRefusal(what: string): string {
  return `The game server runs older code than this console and would not understand ${what}. Apply the update on the Game server card, then try again.\n`;
}

/** The engine's number from its `ready` message (a channel engine from before this file sends none: 0). */
export function readyCliProtocol(m: Record<string, unknown>): number {
  return typeof m.cli === "number" && Number.isInteger(m.cli) && m.cli >= 0 ? m.cli : 0;
}

/**
 * `docker exec <engine> ...CLI_PROTOCOL_PROBE` prints the image's number, or 0 for an image without this module (the
 * import fails, the catch prints 0). Run from the image's working directory, where `dist/admin/cli.js` is.
 */
export const CLI_PROTOCOL_PROBE = [
  "node", "--input-type=module", "-e",
  "import('./dist/admin/cliProtocol.js').then((m) => console.log(m.ADMIN_CLI_PROTOCOL), () => console.log(0))",
];

/** The probe's answer: a whole number, else unknown. */
export function parseCliProtocolProbe(code: number, stdout: string): EngineCliProtocol {
  if (code !== 0) return null;
  const t = stdout.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}
