import type { ManualBlock, ManualSection } from "./types.js";

/**
 * SYS-platform-beta/player-differences-page: one manual section listing every register row a player could notice. Owner picks
 * s743 (pick page https://claude.ai/artifact/1jnS2zTp8a2H6hEw6CxWan): Grouping C (five topics, the server-setting rows last under
 * their own heading, fixes tagged), Retired A (rows that now play as vanilla are left out). Owner rule s744 (reword): player text
 * never compares the game with vanilla, directly or indirectly; each row says what this game does. Title "Changes in This Version". Each line is traced through its register row: mmud/docs/DIVERGENCE.md (D-) or
 * mmud/docs/vanilla-bug-fixes.md (BF-), which carry the code. differences.test.ts fails when a register row is neither shown
 * nor left out with a reason here.
 *
 * Server-dependent facts stay unnumbered (types.ts rule): D-027's grace length and D-030's CLEANKICK are sysop settings the
 * client cannot read, so their lines say "by default" instead of a figure.
 */

export type DifferenceGroup =
  | "Your Character"
  | "Combat"
  | "Items and Money"
  | "Parties and Other Players"
  | "Playing in a Browser"
  | "Only If Your Server Turns It On";

export type Difference =
  | { id: string; show: true; group: DifferenceGroup; line: string }
  | { id: string; show: false; why: string };

const SERVER: DifferenceGroup = "Only If Your Server Turns It On";

/** Every row of both registers, in register order. */
export const DIFFERENCES: readonly Difference[] = [
  { id: "D-001", show: false, why: "transport internals" },
  { id: "D-002", show: true, group: "Your Character", line: "You choose your race, class and stats on one web form, and the same form opens when you type `train stats`." },
  { id: "D-003", show: true, group: "Playing in a Browser", line: "The browser client shows your stats, the room and a map along with the game text." },
  { id: "D-004", show: false, why: "storage internals" },
  { id: "D-005", show: false, why: "text reflow, no content change" },
  { id: "D-006", show: true, group: "Items and Money", line: "The game never charges time or credits for play." },
  { id: "D-007", show: true, group: "Items and Money", line: "No area or add-on needs to be bought first." },
  { id: "D-008", show: false, why: "monster cache internals" },
  { id: "D-009", show: true, group: "Your Character", line: "Your given name, and your family name if you give one, must each be at least 3 letters long." },
  { id: "D-010", show: true, group: SERVER, line: "A server can change the experience or coins you earn, and the client shows a badge when it does." },
  { id: "D-011", show: true, group: "Playing in a Browser", line: "Directions in exits and movement lines appear as plain words, so you can copy them and screen readers read them." },
  { id: "D-012", show: false, why: "boot pacing, same end state" },
  { id: "D-013", show: true, group: "Parties and Other Players", line: "The Top Ten board shows all at once." },
  { id: "D-014", show: false, why: "sub-second monster ordering" },
  { id: "D-015", show: false, why: "host capacity setting" },
  { id: "D-016", show: true, group: "Parties and Other Players", line: "Operator commands such as `lance` and `jail` aren't part of play, so typing one speaks the word aloud." },
  { id: "D-017", show: false, why: "host spawn throttle" },
  { id: "D-018", show: false, why: "memory limit internals" },
  { id: "D-019", show: false, why: "retired, internal content updater" },
  { id: "D-020", show: false, why: "retired, now matches the original (tournament play)" },
  { id: "D-021", show: false, why: "retired, now matches the original (the menu after a quit)" },
  { id: "D-022", show: false, why: "output echo only, no gameplay change" },
  { id: "D-023", show: true, group: "Parties and Other Players", line: "The Top Ten board is always up to date, including experience you gain or lose outside a fight." },
  { id: "D-024", show: false, why: "retired, now matches the original (attacking another player)" },
  { id: "D-025", show: false, why: "retired, now matches the original (founding a gang)" },
  { id: "D-026", show: false, why: "retired, now matches the original (stocking a gang shop)" },
  { id: "D-027", show: true, group: "Playing in a Browser", line: "By default, if your connection drops, your character stays in the game for a short while so you can reconnect. Monsters can still attack it then." },
  { id: "D-028", show: true, group: SERVER, line: "A server can run timed events that multiply the experience you earn, announced to everyone when they start and end." },
  { id: "D-029", show: true, group: SERVER, line: "A server can run timed events that multiply the coins monsters drop, announced to everyone." },
  { id: "D-030", show: true, group: "Playing in a Browser", line: "By default, the nightly cleanup keeps you signed in, so fights and your session carry on." },
  { id: "D-031", show: true, group: SERVER, line: "A server can run timed events that make monsters drop items more often." },
  { id: "D-032", show: true, group: SERVER, line: "A server can run timed events that make monsters appear sooner and more often." },
  { id: "D-033", show: true, group: SERVER, line: "A server can run timed events that make you regain HP and mana faster." },
  { id: "D-034", show: true, group: "Playing in a Browser", line: "The automation weapon pickers list only the weapons that can work for that job." },
  { id: "D-035", show: true, group: SERVER, line: "Servers can have computer-played characters; they show (bot) after their names in who, party and Top Ten lists." },
  { id: "D-036", show: true, group: SERVER, line: "A server can set an everyday rate for how often monsters drop items." },
  { id: "D-037", show: true, group: SERVER, line: "A server can set an everyday rate for how quickly monsters respawn." },
  { id: "D-038", show: true, group: SERVER, line: "A server can set an everyday rate for how fast you regain HP and mana." },
  { id: "BF-001", show: true, group: "Combat", line: "When a monster follows you through a door, you see its whole arrival line." },
  { id: "BF-002", show: true, group: "Combat", line: "The few monsters with the heaviest armour soak up your blows as their armour says." },
  { id: "BF-003", show: true, group: "Items and Money", line: "Shop buy and sell prices come out right for the costliest items too." },
  { id: "BF-004", show: false, why: "internal boot-time text corruption" },
  { id: "BF-005", show: true, group: "Combat", line: "Monsters continue to attack after spending their energy." },
  { id: "BF-006", show: true, group: "Your Character", line: "A quest that takes experience away takes only that amount, never below none." },
  { id: "BF-007", show: false, why: "retired, not a fix" },
  { id: "BF-008", show: true, group: "Parties and Other Players", line: "A command you type ahead never picks up words from another player's line." },
  { id: "BF-009", show: false, why: "undefined value, unknowable live" },
  { id: "BF-010", show: true, group: "Parties and Other Players", line: "A spell resist message reaches only the players it's meant for." },
  { id: "BF-011", show: false, why: "obscure angel dismissal edge case" },
  { id: "BF-012", show: true, group: "Combat", line: "Every monster keeps healing and following you; none freezes in place." },
  { id: "BF-013", show: false, why: "crash and memory bug" },
  { id: "BF-014", show: false, why: "operator command only" },
  { id: "BF-015", show: false, why: "operator command memory bug" },
  { id: "BF-016", show: false, why: "internal gang cache bug" },
  { id: "BF-017", show: true, group: "Parties and Other Players", line: "The list of all gang members shows each member's current rank." },
  { id: "BF-018", show: false, why: "tournament mode, not in play" },
  { id: "BF-019", show: true, group: "Your Character", line: "Saving in `train stats` keeps your hair and eye choices." },
  { id: "BF-020", show: true, group: "Parties and Other Players", line: "Who lists only players in the game, even after someone hangs up in the stat editor." },
  { id: "BF-021", show: true, group: "Parties and Other Players", line: "A gossip, say or telepath line you queue behind a move goes out whole." },
  { id: "BF-022", show: false, why: "only a code a sysop mistypes into an action record reaches it" },
  { id: "BF-023", show: true, group: "Combat", line: "A thrown weapon that glances off armour is described in a proper sentence." },
  { id: "BF-024", show: true, group: "Items and Money", line: "A large fortune is counted at its full worth when you pay." },
];

/** Grouping C: the five topics, then the server-setting rows. */
export const DIFFERENCE_GROUPS: readonly DifferenceGroup[] = [
  "Your Character", "Combat", "Items and Money", "Parties and Other Players", "Playing in a Browser", SERVER,
];

/** The tag beside a vanilla-bug-fix row (pick C: "fixes tagged"). */
export const FIXED_TAG = "Fixed";

export const DIFFERENCES_SECTION: ManualSection = {
  id: "differences",
  title: "Changes in This Version",
  summary: "How this game handles things you might run into, by topic.",
  blocks: () => {
    const blocks: ManualBlock[] = [
      { kind: "p", text: "How this game handles things you might run into as you play. Rows tagged Fixed work as intended now." },
    ];
    for (const g of DIFFERENCE_GROUPS) {
      const rows = DIFFERENCES.filter((d): d is Extract<Difference, { show: true }> => d.show && d.group === g);
      if (!rows.length) continue;
      blocks.push({ kind: "h", text: g });
      blocks.push({
        kind: "list",
        items: rows.map((r) => r.line),
        tags: Object.fromEntries(rows.filter((r) => r.id.startsWith("BF-")).map((r) => [r.line, FIXED_TAG])),
      });
    }
    return blocks;
  },
};
