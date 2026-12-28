// SYS-platform-beta/console-make-world-live: the Worlds card's data (GET /api/worlds) and its words.
import { arrOf, isBool, isNum, isStr, opt, optNul, shape, type Guard } from "./reply";
import { isStep, openedText, type Step } from "./server-backups";
import { plural } from "./format";

/** content/worlds.ts WorldSummary. */
export interface WorldRow {
  id: string; name: string; live: boolean; revision: number; records: number;
  /** Not on the live world: making it live keeps the characters (a copy of the live world) or starts them fresh. */
  characters?: "keep" | "fresh";
}
/** deploy/world-live.mjs newState (world-live.json). */
export interface WorldLiveRun {
  status: string; interrupted?: boolean; id: string; name?: string; message: string; endedAt?: string | null; closedText?: string;
  close?: { text?: string } | null; steps: Step[];
}
export interface WorldsView { configured?: boolean; worlds?: WorldRow[]; error?: string; run?: WorldLiveRun | null }

const isCharacters = (v: unknown): v is "keep" | "fresh" => v === "keep" || v === "fresh";
const isWorldRow: Guard<WorldRow> = shape({ id: isStr, name: isStr, live: isBool, revision: isNum, records: isNum, characters: opt(isCharacters) });
const isWorldLiveRun: Guard<WorldLiveRun> = shape({
  status: isStr, interrupted: opt(isBool), id: isStr, name: opt(isStr), message: isStr, endedAt: optNul(isStr), closedText: opt(isStr),
  close: optNul(shape({ text: opt(isStr) })), steps: arrOf(isStep),
});
export const isWorldsView: Guard<WorldsView> = shape({ configured: opt(isBool), worlds: opt(arrOf(isWorldRow)), error: opt(isStr), run: optNul(isWorldLiveRun) });

/** A world's line in the list: its edits and size, so two worlds with one name can be told apart. */
export const worldLine = (w: WorldRow): string =>
  `${w.revision > 1 ? `${plural(w.revision - 1, "published change")}` : "Not edited"}, ${plural(w.records, "record")}.`;

/**
 * What Make Live does, said before it is confirmed: a copy of the live world keeps the characters (owner s824), any other
 * world starts them fresh (owner s614), including one that cannot show it is a copy (engine content/lineage.ts).
 */
export const makeLiveLines = (w: WorldRow): string[] => [
  `${w.name} takes the place of the live world, and every player is warned, saved and disconnected first.`,
  "A backup of the players is made first, and it shows on Server › Backups.",
  ...(w.characters === "keep"
    ? [
      `${w.name} is a copy of the live world, so characters are kept, and accounts and server settings stay too.`,
      "If a saved character is in a room or holds an item that this world removed, the switch stops without changing anything and tells you what is missing.",
    ]
    : [`Every character starts fresh in ${w.name}, because the game does not know it as a copy of the live world. A copy made before the game began to record copies counts as a new world too. Accounts and server settings stay.`]),
  "The world that is live now stays in this list, so you can make it live again.",
  "The game stays closed at the end, so you can look around first.",
];

/** The run's status line, as the Backup list words a restore's. `opened` = the game was opened after the run closed it. */
export function runText(run: WorldLiveRun | null | undefined, busy: boolean, when: (iso: string) => string, opened = false): string {
  if (!run) return "";
  if (run.interrupted) return "Making the world live stopped partway because its process ended, so the game may be closed or stopped. Check the Game Server card on Server › Updates.";
  if (busy) return `Making ${run.name ?? run.id} live. The steps show here as they run.`;
  const text = `Last change of world${run.endedAt ? `, ended ${when(run.endedAt)}` : ""}: ${run.message}`;
  return opened ? openedText(text, run.closedText ?? "The game is closed. Check the new world, then open it.") : text;
}
