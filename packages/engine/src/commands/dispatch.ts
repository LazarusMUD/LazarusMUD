import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import type { Clock, Rng } from "../util/rng.js";
import type { RoomCoords } from "../types/common.js";
import type { CommandResidue, PrfCarry } from "./colors.js";
import type { AppraiseMessage, BankBookMessage, ShopSaidMessage, ChatTag, ShopMessage, SpellBookMessage } from "@lazarus/protocol/messages";
import type { StatusView } from "./status.js";
import { worldCommandParser } from "./commandWords.js";
import { HANDLER_CODES } from "./command-table.js";

export interface CommandContext {
  player: Player;
  world: WorldState;
  gameData: GameData;
  /**
   * `chat` (here and on the room / player sends below): the line's chat channel for the web client's chat pane
   * (SYS-platform-beta/client-chat-pane). Metadata only: the text, order and recipients are the same with or without it.
   * Optional so the many ctx builders that drop it are still valid; only the live server forwards it.
   * `attack`: the line is an attack aimed at this player (SYS-platform-beta/v15-attack-cue); a frame tag, same text.
   */
  send: (text: string, chat?: ChatTag, attack?: boolean) => void;
  /**
   * A line to the room. `level` is `_TELL_ROOM`'s message level (player/prefs.ts `hearsRoomLine`): 10 and 20 lines
   * are withheld per recipient by SET MESSAGES; the sender's own copy (excludeSelf false) is never filtered.
   * Omitted = level 0 (always heard). Test ctx builders may ignore it.
   */
  /** `sightOnly` = `_TELL_ROOM`'s tell_blind argument TRB_SIGHT: listeners with ST_BLIND are skipped. */
  /** `alsoExclude`: tell_room's second except slot (a player id), e.g. attack_user_user's victim. */
  /** `acted`: players the line shows acting (or acted on) in the room, by id (party-sneak-member-seen-acting; net/server broadcastToRoom). */
  sendToRoom: (
    text: string,
    excludeSelf?: boolean,
    level?: number,
    sightOnly?: boolean,
    alsoExclude?: number,
    chat?: ChatTag,
    acted?: readonly number[],
  ) => void;
  /** `attack`: as `send`'s (v15-attack-cue). */
  sendToPlayer: (playerId: number, text: string, chat?: ChatTag, attack?: boolean) => void;
  /** A line to another player with no `_PRF_PROMPT` after it (rank moves). Falls back to `sendToPlayer`. */
  sendToPlayerNoPrompt?: (playerId: number, text: string, chat?: ChatTag, attack?: boolean) => void;
  /**
   * A line just sent to `playerId` by a per-recipient `_TELL_ROOM` loop or a line to a target (one that bypasses `sendToRoom`)
   * showed players `acted` (by id, never by the text) acting or acted on in the room: their panel lists them if it held them back
   * (SYS-platform-beta/party-sneak-member-seen-acting).
   */
  heardActing?: (playerId: number, acted: readonly number[]) => void;
  /**
   * A PvP attack line to a target with `set interrupt` (F-267): the line and a
   * prompt, then btucli (the typed line is dropped) and btuinj(CRSTG) (an empty input runs on the next host pass:
   * ). Falls back to `sendToPlayer` where no server is wired.
   */
  interruptPlayer?: (playerId: number, text: string, attack?: boolean) => void;
  /** Another in-game player's context (the party follow moves followers with the leader). */
  contextFor?: (playerId: number) => CommandContext | undefined;
  /**
   * F-121: broadcast to ALL players in an ARBITRARY room (by coords), with no
   * self-exclude. `sendToRoom` only targets the mover's CURRENT room and can
   * exclude self; the same-tick monster follow-through needs to announce the
   * departure in the OLD room and the arrival in the NEW room (including the
   * moving player, who must see the monster follow). Optional so the ~30 inline
   * test/creation ctx builders need no change — handlers no-op if it's absent.
   */
  sendToRoomAt?: (coords: RoomCoords, text: string) => void;
  /**
   * `displayRoom` just showed this player their own room (client-ui-spec §6.4: the client's
   * occupants list resets to that view). Client UI only; ctx builders without a client omit it.
   */
  roomViewed?: () => void;
  /**
   * `look <player>` just printed this player's description (SYS-platform-beta/avatar-others-look): the client shows their avatar.
   * Client UI only; ctx builders without a client omit it.
   */
  lookedAt?: (target: Player) => void;
  /**
   * `st` just printed this player's sheet (SYS-platform-beta/v15-statsheet-frame): the client gets it as a `statSheet` frame.
   * Client UI only; ctx builders without a client omit it.
   */
  statusShown?: (view: StatusView) => void;
  /**
   * `list` / a priced `appraise` / any answer to `buy`, `sell` or `appraise` in a shop just printed to this player
   * (SYS-platform-beta/v15-shop-frame, lazarus-buy-sell-parity): the client gets it as a `shop` / `appraise` / `shopSaid` frame
   * for the Lazarus Shop. Client UI only; ctx builders without a client omit it.
   */
  shopShown?: (frame: ShopMessage | AppraiseMessage | ShopSaidMessage) => void;
  /**
   * `bankbook` just printed one or more balances to this player (SYS-platform-beta/v15-bank-frame): the client gets them as a
   * `bankBook` frame for the Lazarus Bank screen. Client UI only; ctx builders without a client omit it.
   */
  bankShown?: (frame: BankBookMessage) => void;
  /**
   * `spells` / `powers` just printed this player's list (SYS-platform-beta/v15-spellbook-screen): the client gets it as a
   * `spellBook` frame for the Lazarus Spell Book. Client UI only; ctx builders without a client omit it.
   */
  spellsShown?: (frame: SpellBookMessage) => void;
  args: string;
  /**
   * Where a script's `summon` op (ScriptHost.summonMonster) puts the arrival text (and a creation spell's) instead of telling it:
   * a monster cast's text-block run collects its lines in print order (quests/host.ts `runMonsterCastTextBlock`). Absent = told.
   */
  spawnCollect?: string[];
  /**
   * The whole typed line (`INPUT`, RSTRIN-restored) — what a room special command is matched against
   * (`_PERFORM_SPECIAL_COMMAND`, quests/host.ts). Only the live dispatch sets it; others omit it.
   */
  rawInput?: string;
  /** Reached through a prefix shortcut (`/`, `>`): `args` is the raw rest of the token, untrimmed. */
  viaShortcut?: boolean;
  /**
   * A queued line's replay (`_EXECUTE_PENDING_COMMAND`): INPUT holds it over the last typed line's leftover bytes, so an RSTRIN
   * reader's text runs on into them (F-231; world/margv.ts). Only the live dispatch sets it.
   */
  replayed?: boolean;
  /**
   * Open the modal stat-allocation editor for this player (F-089 `train stats`).
   * Only the live GameServer context wires this; harness/test builders omit it,
   * so handlers must treat it as optional.
   */
  openStatEditor?: () => void;
  /**
   * Print this player's prompt mid-command (the DLL's _PRF_PROMPT). Only the live GameServer
   * context wires this; harness/test builders omit it, so handlers must treat it as optional.
   */
  sendPrompt?: () => void;
  /**
   * The DLL's immediate `_SAVE_PLAYER(slot)` (SYS-persistence/event-saves): write this player's row NOW
   * through `PlayerDatabase.savePlayer`. Only the live GameServer context wires it (a no-op when the
   * server has no DB); harness/test ctx builders omit it, so handlers must call it optionally. `durable`: on disk before
   * this returns (`PlayerDatabase.savePlayerNow`), for a save paired with another write in the same action (two players'
   * rows, a gang record); without it the save worker writes it at the tick boundary (SYS-platform-beta/save-writer-background).
   */
  saveNow?: (player: Player, durable?: boolean) => void;
  /**
   * `_CHECK_KILL_USER` inline, for a script cast's spell damage (commands/castNoTarget.ts): true = the player
   * died and the death pipeline ran. Only the live GameServer wires it; without it the server's post-command
   * check (net/server.ts) catches the death after the command.
   */
  checkKillUser?: () => boolean;
  /** the knock-down line, inline. Optional like `checkKillUser` (same fallback). */
  dropsToGround?: () => void;
  /**
   * The saved characters (WCCUSERS rows as players) for the gang verbs' user-file paths (UNINVITE MEMBER of an offline player,
   * offline PROMOTE / DEMOTE, the all-members list). `save` writes the row's gang name and gang bits back (dupdbtv). Live server only.
   */
  savedCharacters?: { all(): Player[]; save(p: Player): void };
  /** DISBAND GANG's question (no line end, no prompt): the next typed line is the answer (SUBST_DISBAND, commands/gang.ts). Live server only. */
  askDisband?: (question: string) => void;
  /** `_STOP_USERS_EXIT(this player)`: a pending quit (ST_EXITING, `+0x6e2 & 8`) is cancelled with its line; nothing otherwise. Only the live GameServer wires it. */
  stopUsersExit?: () => void;
  /**
   * Injectable RNG (Faithfulness D7). Optional so existing ctx builders/tests
   * need no change; handlers fall back to `defaultRng` (which delegates to
   * Math.random). The harness sets this to a seeded RNG for deterministic diffs.
   */
  rng?: Rng;
  /** Injectable clock (D7), for a command-side monster kill's stamp (`killMonster`); falls back to `defaultClock`. */
  clock?: Clock;
  /**
   * The command's PRF residue (`colors.ts` `CommandResidue`): set only by the live dispatch, whose send wrappers
   * prefix the first send with it. Handlers call `dropResidue` / `takeResidue`, never read it directly.
   */
  residue?: CommandResidue;
  /** The server's carried PRF text (`colors.ts` `PrfCarry`): a CLRPRF site (`dropResidue`) empties it. Set only by the live server. */
  prfCarry?: PrfCarry;
}

/**
 * A handler returns nothing for a normal command. To reproduce the vanilla
 * precondition→speech fallback (F-019) — where a recognised command whose
 * precondition fails (no arg / no such target or item / wrong context) routes
 * the RAW input to the speech path instead of printing an error — a handler
 * returns `{ fallthrough: true }`. The server then treats the original input as
 * unrecognised (talk-FAST: spoken; talk-SLOW:).
 */
export interface CommandOutcome {
  fallthrough?: true;
  /** With `fallthrough`: the line the later stages read instead of the typed one (GLOBAL rewrites INPUT before returning 0). */
  reparsed?: string;
  /** The handler queued work for the FAST tick (a move: `_CMD_MOVE` echoes no prompt; SYS-movement/deferred-move). */
  noPrompt?: true;
}

export interface CommandHandler {
  name: string;
  priority: number;
  queueable?: boolean;
  execute(ctx: CommandContext): void | CommandOutcome;
}

/** The line's first word and the rest after it (`rest` keeps its leading whitespace: the parse may read into it). */
function splitWord(trimmed: string): { word: string; rest: string } {
  const sp = trimmed.search(/\s/);
  return sp === -1 ? { word: trimmed, rest: "" } : { word: trimmed.slice(0, sp), rest: trimmed.slice(sp) };
}

/** A prefix form that is not a letter (1.11p: ' - / >) commits at the line's first character; the rest of the line is the text. */
const isPunctuationPrefix = (p: string): boolean => !/[A-Z]/.test(p);

export class CommandDispatcher {
  private handlers: CommandHandler[] = [];
  private handlersByCode = new Map<number, CommandHandler>();

  /**
   * Register a handler under the command names it answers (default: its own name, uppercased). Each name is a command
   * code (`HANDLER_CODES`); the running world's words reach the handler through that code.
   */
  register(handler: CommandHandler, commandNames?: string[]): void {
    this.handlers.push(handler);
    this.handlers.sort((a, b) => a.priority - b.priority);

    const names = commandNames ?? [handler.name.toUpperCase()];
    for (const name of names) {
      const code = HANDLER_CODES[name];
      if (code === undefined) throw new Error(`No command code is wired to the handler name ${name} (shared/commandTable.ts HANDLER_CODES).`);
      this.handlersByCode.set(code, handler);
    }
  }

  /**
   * `code` is the command index the running world's parser yields for the typed word (`_PARSE_COMMAND`'s; the per-index gates
   * of `_HANDLE_COMMANDS` key on it). `viaShortcut` marks a punctuation prefix form (`'text`, `/name text`): the rest of the
   * line is the handler's text, untrimmed (F-107).
   */
  resolve(input: string): { handler: CommandHandler; args: string; viaShortcut?: true; code: number } | null {
    const trimmed = input.trim();
    if (trimmed.length === 0) return null;
    const { word, rest } = splitWord(trimmed);
    const parsed = worldCommandParser()(word, rest);
    if (!parsed) return null;
    const handler = this.handlersByCode.get(parsed.code);
    if (!handler) return null;
    if (parsed.prefix !== undefined && isPunctuationPrefix(parsed.prefix)) {
      return { handler, args: trimmed.slice(parsed.prefix.length), viaShortcut: true, code: parsed.code };
    }
    return { handler, args: rest.trim(), code: parsed.code };
  }

  /**
   * The first word is one of the running world's command words (the parser yields an index), whether or not the engine has a
   * handler for it: such a line passes `_HANDLE_COMMANDS`' PRF at (BORROW's stub returns 0, then the typed
   * exits run with the residue still in the buffer; SYS-host-services/prf-residue-room).
   */
  parses(input: string): boolean {
    return this.parseCode(input) !== undefined;
  }

  /**
   * The parser's command index for the line's first word, or undefined when the word is no command. `_HANDLE_COMMANDS`' per-index
   * gates (the mortally-wounded filter) key on it whether or not a handler exists (SYS-command-parsing/sweep-disagreements: FIRE,
   * THROW, DEFEND ... are refused when downed).
   */
  parseCode(input: string): number | undefined {
    const trimmed = input.trim();
    if (trimmed === "") return undefined;
    const { word, rest } = splitWord(trimmed);
    return worldCommandParser()(word, rest)?.code;
  }

  dispatch(input: string, ctx: Omit<CommandContext, "args">): boolean {
    const resolved = this.resolve(input);
    if (!resolved) return false;
    resolved.handler.execute({ ...ctx, args: resolved.args, viaShortcut: resolved.viaShortcut });
    return true;
  }
}
