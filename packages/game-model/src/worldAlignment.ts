/**
 * A world's reputation words (SYS-platform-beta/world-alignment-words): `legalnames`, the word `who` prints
 * ahead of a player's name for their legal level (`_GET_LEGAL_LEVEL`, engine commands/equip.ts getLegalLevel), and the lawful
 * word that takes its place for a lawful player. They are lines of game text the engine reads at use
 * (commands/who.ts LEGAL_WORD_IDS) and the client matches by position (protocol originalsClient roles whoWords, neutralWord),
 * so the editor's Names page edits those lines, like the coin and worn-slot words.
 */

/** Each reputation line, best first: the legal level (null = the lawful word) and its evil-point band in plain words. */
export const ALIGNMENT_TEXT: ReadonlyArray<{ id: string; level: number | null; band: string }> = [
  { id: "11a0:100", level: 7, band: "Evil points below -200" },
  { id: "11a0:fb", level: 6, band: "Evil points -200 to -51" },
  { id: "11a0:cf", level: 0, band: "Evil points -50 to 29 (the player list leaves this one blank; the wide list prints it)" },
  { id: "11a0:d7", level: 1, band: "Evil points 30 to 39" },
  { id: "11a0:dd", level: 2, band: "Evil points 40 to 79" },
  { id: "11a0:e4", level: 3, band: "Evil points 80 to 119" },
  { id: "11a0:ed", level: 4, band: "Evil points 120 to 209" },
  { id: "11a0:f5", level: 5, band: "Evil points 210 and up" },
  { id: "1160:2188", level: null, band: "A lawful player, in place of any word but the blank one (when the sysop's lawful option is on)" },
];

/** The longest reputation word: who's player list prints it `%8.8s`, so a longer word would be cut and read as another. */
// cap: source recovered-source (who row, %8.8s)
export const ALIGNMENT_WORD_MAX = 8;

/** What is wrong with a set of reputation words (by text id): a blank, a word too long for the list, or two lines with one word. */
export function alignmentWordProblems(words: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const a of ALIGNMENT_TEXT) {
    const w = (words[a.id] ?? "").trim();
    const said = a.level === null ? "The lawful word" : `The reputation for ${a.band.split(" (")[0]!.toLowerCase()}`;
    if (w === "") { problems.push(`${said} needs a word.`); continue; }
    if (w.length > ALIGNMENT_WORD_MAX) problems.push(`${said}: "${w}" is longer than ${ALIGNMENT_WORD_MAX} letters, and the player list would cut it.`);
    const key = w.toLowerCase();
    const other = seen.get(key);
    if (other) problems.push(`${said} has the same word as ${other.charAt(0).toLowerCase()}${other.slice(1)}: players' reputations would read the same.`);
    else seen.set(key, said);
  }
  return problems;
}
