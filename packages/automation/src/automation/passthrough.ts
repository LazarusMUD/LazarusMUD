import { buildCommandParser, COMMAND_NAME_OF_CODE } from "@lazarus/engine/src/shared/commandTable.js";
import { fromOriginals, originalsCommandWords } from "../model/originals.js";

/**
 * Which lines the player sends leave a running path or travel run alone (`SYS-platform-beta/nav-typing-passthrough`), hold
 * it until they finish (`nav-typing-pause`), or take control.
 * Built from the running world's command words (the login set, O75 G3b; parsed as the engine parses them, shared/commandTable.ts
 * buildCommandParser) and the engine's command names by code: a line passes when its verb resolves to a command that only reads the
 * game or talks. Those change nothing the runners rely on: room, combat, rest, sneak, HP, or what is carried. The
 * handlers were read for that (engine `commands/`: look, health, status, who, exp, inventory, wealth, spells, keys,
 * help, map, actionList, party, chat, host). Unknown words and LOOK at a thing pause rather than pass: the engine tries an
 * unknown word as a text exit, a room command, a spell word or a social before speech, and a social or a yell clears
 * SNEAK (`net/server/commands.ts` `routeUnparsed`); LOOK at a thing runs the room's special command when one matches
 * (`commands/look.ts`; Tower Bedroom 10:235's `look book` teleports). Bare LOOK and LOOK at a
 * direction pass. No typed-exit phrase in the data starts with a pass verb (1,446 checked, session 67).
 *
 * A pass-through line still gets a line number (`stream/lines.ts`). The engine queues every typed line behind a running
 * delay, in order (`_EXECUTE_INPUT`), so `done` reaching the runner's own number still means its own line finished.
 */

/** Commands (the engine's command names, shared/commandTable.ts COMMAND_NAME_OF_CODE) that only show something or talk. */
export const PASS_COMMANDS: ReadonlySet<string> = new Set([
  // Information.
  "LOOK", "EXITS", "HEALTH", "STATUS", "EXPERIENCE", "INVENTORY", "WEALTH", "BANKBOOK", "SPELLS", "POWERS", "WHO", "SCAN",
  "KEYS", "HELP", "MAP", "VERSION", "TOPTEN", "ACTION", "PARTY",
  // Chat and channels.
  "GOSSIP", "AUCTION", "BROADCAST", "BROADGANG", "WHISPER", "DIRECT",
]);

/**
 * Commands that change something the runners re-read rather than steer by (`SYS-platform-beta/nav-typing-pause`, owner
 * 2026-10-24): the run holds its next action until the engine has finished the player's line, then carries on from what
 * it sees. Casting and wield/wear/remove break autocombat in the engine (the combat-off line, `breakAutocombat` in cast.ts and
 * equip.ts), and the runner attacks again if the monster is still there. Ask, talk, look-at and unknown words can move
 * the player (a quest transport, `look book`, a typed exit): such a line after which the player isn't where the run left
 * them stops it ("you moved", `PlayerPause`); one of `STAY_COMMANDS` never does.
 */
export const PAUSE_COMMANDS: ReadonlySet<string> = new Set([
  // Spells and help: HP, mana, buffs.
  "CAST", "INVOKE", "AID",
  // Items and coins: weight, what is held, the ground.
  "GET", "DROP", "GIVE", "ARM", "READY", "UNREADY", "EQUIP", "WEAR", "WIELD", "REMOVE", "EAT", "DRINK", "USE", "READ",
  "LIGHT", "APPRAISE", "LIST", "SHARE",
  // ORDER is BUY's code (0x25): it takes, with BUY.
  // People and settings.
  "INVITE", "UNINVITE", "PROMOTE", "DEMOTE", "FRONTRANK", "MIDRANK", "BACKRANK", "FORGIVE", "GREET", "ASK", "TALK", "GLOBAL",
  "SET", "STATLINE", "BRIEF", "VERBOSE", "QUIET", "PAGE", "PROFILE", "SOUND", "SAVE", "FEEDBACK", "FORGET",
]);

/**
 * The pause commands that can't move the player: aid, the party's list and ranks, settings. The others can (a cast, an item's
 * spell, a word a monster or a room's script answers), so they stay suspects (SYS-platform-beta/run-cannot-move-hold).
 */
const STAY_COMMANDS: ReadonlySet<string> = new Set([
  "AID", "INVITE", "UNINVITE", "PROMOTE", "DEMOTE", "FRONTRANK", "MIDRANK", "BACKRANK", "FORGIVE", "SHARE", "APPRAISE", "LIST",
  "SET", "STATLINE", "BRIEF", "VERBOSE", "QUIET", "PROFILE", "SOUND", "SAVE",
]);

/** Whether a line the player sends can move them: any line but one whose verb is a `STAY_COMMANDS` command. */
export const mayMove = (line: string): boolean => !STAY_COMMANDS.has(lineCommand(line) ?? "");

/**
 * Commands that take control: the player is driving. Moves and the room, fights, recovering (rest and meditate are the
 * player's own choice of when), sneak and hide, following and the party, trade and training, leaving the game. Every
 * handler's command is in exactly one of the three sets, so a new handler fails `passthrough.test.ts` until it is placed. A
 * code with no name in a set (an inert one) pauses, as an unknown word does: the engine routes the line as unparsed.
 */
export const TAKE_COMMANDS: ReadonlySet<string> = new Set([
  // Moves and the room: the runner's position.
  "NORTH", "SOUTH", "EAST", "WEST", "NORTHEAST", "NORTHWEST", "SOUTHEAST", "SOUTHWEST", "UP", "DOWN",
  "OPEN", "CLOSE", "LOCK", "PICKLOCK", "BASH", "SEARCH", "DRAG", "FOLLOW", "JOIN", "LEAVE", "QUIT", "SUICIDE", "REROLL",
  // Fights and abilities: combat, sneak.
  "ATTACK", "BACKSTAB", "PUNCH", "KICK", "JUMPKICK", "SMASH", "KILLBLOW", "MESMERIZE",
  "SHOOT", "HIDE", "SNEAK", "HUNT", "TRACK", "GUARD", "DISARM", "BREAK", "AUTOCOMBAT", "MEDITATE", "REST",
  // Trade, the bank and training.
  "BUY", "SELL", "STOCK", "UNSTOCK", "STASH", "ROB", "DEPOSIT", "WITHDRAW", "REPAY", "TRAIN", "PURGE", "CREATE", "MARKUP",
  // The party as a whole, and the sysop.
  "DISBAND", "SYSOP",
]);

/** What a player's line does to a running path or travel run. */
export type LineEffect = "pass" | "pause" | "take";

/** The command name a typed verb parses to in the running world, or undefined (no command, or no set yet). */
const parseVerb = fromOriginals(() => {
  const parse = buildCommandParser(originalsCommandWords());
  return (word: string, rest?: string): { name: string | undefined; prefix?: string } | undefined => {
    const p = parse(word, rest);
    return p && { name: COMMAND_NAME_OF_CODE.get(p.code), prefix: p.prefix };
  };
});
const commandOf = (word: string): string | undefined => parseVerb()(word)?.name;

/**
 * What a line the player sends does to a run: `pass` leaves it alone, `pause` holds it until the line is done, `take`
 * stops it. Unknown words pause: the engine tries them as a text exit, a room command, a spell word or a social before
 * speech (`net/server/commands.ts` `routeUnparsed`), and the runner re-reads what changed (the room, sneak from the terminal).
 */
export function lineEffect(line: string): LineEffect {
  const text = line.replace(/[\r\n]+$/, "");
  // A blank line is LOOK. A line that starts with a blank is speech, its words not parsed (`net/server.ts`).
  if (text.trim() === "") return "pass";
  if (/^[ \t]/.test(text)) return "pass";
  // `.text` is speech. It is checked before the world's words (net/server.ts).
  if (text.startsWith(".")) return "pass";
  const trimmed = text.trim();
  const sp = trimmed.search(/\s/);
  const verb = sp === -1 ? trimmed : trimmed.slice(0, sp);
  const parsed = parseVerb()(verb, sp === -1 ? "" : trimmed.slice(sp));
  if (parsed === undefined || parsed.name === undefined) return "pause";
  // A prefix form (`/name text`, `'text`) carries its text attached: whatever follows is the command's argument.
  if (parsed.prefix !== undefined) return effectOf(parsed.name);
  const args = sp === -1 ? [] : trimmed.slice(sp).trim().split(/\s+/);
  if (parsed.name === "LOOK" && args.length > 0) return args.length === 1 && DIRECTIONS.has(commandOf(args[0]) ?? "") ? "pass" : "pause";
  return effectOf(parsed.name);
}

function effectOf(command: string): LineEffect {
  return PASS_COMMANDS.has(command) ? "pass" : PAUSE_COMMANDS.has(command) ? "pause" : TAKE_COMMANDS.has(command) ? "take" : "pause";
}

/**
 * The engine command name a sent line's verb parses to in the running world (`REMOVE`, `WEAR`); undefined for speech, a blank
 * line, or a word the world's set does not parse (or no set yet).
 */
export function lineCommand(line: string): string | undefined {
  const text = line.replace(/[\r\n]+$/, "");
  if (text.trim() === "" || /^[ \t]/.test(text) || text.startsWith(".")) return undefined;
  const trimmed = text.trim();
  const sp = trimmed.search(/\s/);
  const parsed = parseVerb()(sp === -1 ? trimmed : trimmed.slice(0, sp), sp === -1 ? "" : trimmed.slice(sp));
  return parsed?.prefix === undefined ? parsed?.name : undefined;
}

/** Whether a line the player sends leaves a running path or travel run going untouched. */
export function passesThrough(line: string): boolean {
  return lineEffect(line) === "pass";
}

/** Whether a typed line is a move: a word the running world parses to a direction (`n`, `north`, `ne`). */
export function isMoveLine(line: string): boolean {
  const words = line.replace(/[\r\n]+$/, "").trim().split(/\s+/);
  return words.length === 1 && !/^[ \t]/.test(line) && DIRECTIONS.has(commandOf(words[0]) ?? "");
}

const DIRECTIONS = new Set(["NORTH", "SOUTH", "EAST", "WEST", "NORTHEAST", "NORTHWEST", "SOUTHEAST", "SOUTHWEST", "UP", "DOWN"]);
