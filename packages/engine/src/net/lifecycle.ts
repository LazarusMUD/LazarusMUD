/**
 * Player lifecycle — leaving the Realm (P5.2). Extracted verbatim from
 * `net/server.ts`: `quit` (silent-meditation exit), `reroll` (delete + recreate
 * with a life spent), and `suicide` (arena refusal, password gate, death). It
 * depends on `LifecycleDeps` — a small server seam — not on `GameServer`, so it
 * is testable with a mock deps object; the server keeps thin wrappers so the
 * dispatch/actionDelay call sites are unchanged. Behaviour is identical
 * (`this.*` → `this.deps.*`); the capture citations are the originals.
 */
import { tournamentOn } from "../data/sysopOptions.js";
import { ARENA_ROOM_TYPE } from "../types/common.js";
import { arenaSafeIn } from "../world/hangup.js";
import type { WorldState } from "../world/state.js";
import type { PlayerDatabase } from "../data/database.js";
import type { Player } from "../types/player.js";
import type { Session } from "./session.js";
import { CLOSE_QUIT } from "@lazarus/protocol/messages";
import { givenName } from "../player/names.js";
import { insideAutocombat, killAutocombat } from "../player/autocombat.js";
import { hearsEntrances } from "../player/prefs.js";
import { tellListeners } from "../commands/colors.js";
import { clearSearchFlags } from "../world/hiddenSearch.js";
import { cleanupAutocombatWhenUserLeaves } from "../combat/killCredit.js";
import { dll, dllLine, ownText } from "../originals/text.js";

/**
 * `_TELL_GAME` mask 1: every other in-game session, wherever it is, except those that set SET ENTRANCES OFF
 * (`+0x7b7 & 1`, player/prefs.ts); a line then the prompt. All three producers (entered, left, disconnected) are mask 1.
 */
export function tellGame(sessions: Map<number, Session>, actorId: number, text: string): void {
  const hearers = [...sessions].filter(([pid, s]) => pid !== actorId && !!s.player && hearsEntrances(s.player)).map(([, s]) => s);
  // the server's one carry, shared by every session (F-312 G-1: every hearer gets a leftover, then it is dropped)
  const carry = [...sessions.values()].find((s) => s.prfCarry)?.prfCarry;
  tellListeners(carry, hearers, (s) => {
    s.sendText(text);
    s.sendPrompt();
  });
}

/** `_STOP_USERS_EXIT`: a pending quit is cancelled with, then the prompt. */
export function stopUsersExit(session: Session): void {
  if (session.quitTicks <= 0) return;
  session.quitTicks = 0;
  session.sendText(dllLine("1118:23ec"));
  session.sendPrompt();
}

/**
 * Quit meditation, live 2026-10-11 (multisession/quitinterrupt.json): "." on the meditation line at
 * once, then "..." per tick on the same line (PRF, `_FAST_UPDATE_CHARACTER`)
 * for 5 ticks, then the save (`PRFMSG(0x4e)`) on the next tick.
 */
export function quitSavedText(): string {
  // The entry less its leading reset and line end and its last line end (quitPresence.oracle.test.ts).
  return ownText("cnf:USREXIT")?.replace(/^\x1b\[0m\n/, "").replace(/\n$/, "") ?? QUIT_SAVED_OWN;
}
/** Our words for a world without the entry. */
const QUIT_SAVED_OWN = "Your character is saved. Come back soon.";

/** Server-capability seam the lifecycle flow needs (supplied by `GameServer`). */
export interface LifecycleDeps {
  world: WorldState;
  playerDb: PlayerDatabase | null;
  playerSessions: Map<number, Session>;
  /** `acted`: players the line shows acting in the room, by id (party-sneak-member-seen-acting). */
  broadcastToRoom(player: Player, text: string, excludeSelf?: boolean, acted?: readonly number[]): void;
  sendCreationStart(session: Session): void;
  executePlayerDeath(session: Session, mode: "combat" | "suicide"): void; // the server names a suicide's cause
  /** `_CLEANUP_WHEN_USER_LEAVES`'s party half (`_STOP_FOLLOWING(me, 0xffff)`, commands/party.ts). */
  cleanupParty?(player: Player): void;
  /** `_CLEANUP_WHEN_USER_LEAVES`'s `_DISMISS_USERS_ANGELS` leg (world/dismissAngels.ts). */
  dismissAngels?(player: Player): void;
  /** SYS-platform-beta/load-telemetry-counters: the character left the game (the hourly session-length totals). */
  sessionEnded?(session: Session, player: Player): void;
  /** The deleted character's items stop counting against their game limits (world/itemLimits.ts). */
  releaseItems?(player: Player): void;
}

export class PlayerLifecycle {
  constructor(private deps: LifecycleDeps) {}

  handleQuit(session: Session): void {
    if (!session.player) return;
    // `_CMD_QUIT`: refused at HP < 1, before anything else. A TYPED quit never gets here when downed
    // `_HANDLE_COMMANDS`' gate (commands/downedGate.ts) answers first (live hninjtmp at HP -64); this stays for the
    // handler's other callers.
    if (session.player.hp < 1) {
      session.sendText(dllLine("11e8:325"));
      session.sendPrompt();
      return;
    }
    // `_CMD_QUIT`: `_IS_INSIDE_AUTOCOMBAT` -> `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)` (*Combat Off*
    // no room line at mode 0), then `_KILL_AUTOCOMBAT(usr, 1)` always. A monster's lock on the player is no
    // gate (capture-23: `x` in autocombat -> *Combat Off*, then the meditation).
    if (insideAutocombat(session.player)) {
      session.sendText(`\x1b[0;33m${dllLine("1188:484")}`);
      session.sendPrompt(); // `_DISPLAY_AUTOCOMBAT_BROKEN`'s `_PRF_PROMPT`
    }
    // The rest of `_CMD_QUIT` touches neither resting / meditating nor a lit light, and refuses nothing
    // but HP < 1: no arena or room test (live s121-live/group1.json, hcritmys quit in Arena Practice Room 2519).
    killAutocombat(session.player);
    session.quitTicks = 6;
    session.sendText(dll("11e8:360").split("\r")[0]); // the line before the DLL string's trailing "\r."
    // `_CMD_QUIT` clears hidden (0x5ec) and then tells the room its meditation line
    //  unconditionally. Oracle 2026-09-26 (MS_SCRIPT=quit): the bystander sees this
    // line at once, then the leaving line when the save completes. (F-135: this is the
    // line older notes had attributed to the MEDITATE command.)
    session.player.hidden = false;
    session.player.sneaking = false; // the same `_CMD_QUIT` clear (ST_SNEAKING)
    this.deps.broadcastToRoom(session.player, dllLine("11e8:395", givenName(session.player)), true, [session.player.id]); // shows them here (party-sneak-member-seen-acting)
    session.sendPartial("."); // no prompt while meditating (live 2026-10-11)
  }

  /** One FAST tick of the quit meditation (`_FAST_UPDATE_CHARACTER`): "..." while it runs, the save at 0. */
  tickQuit(session: Session): void {
    session.quitTicks--;
    if (session.quitTicks > 0) session.sendPartial("...");
    else this.completeQuit(session);
  }

  completeQuit(session: Session): void {
    if (!session.player) return;
    // `_CLEANUP_WHEN_USER_LEAVES`, `_SAVE_PLAYER`, PRFMSG(0x4e), then
    // The leaving line goes through `_TELL_GAME` to the whole game, not the room
    // (live 2026-10-11 quitflow: a player in another room saw it). Hidden was cleared by `_CMD_QUIT`.
    // The recipients' SET ENTRANCES filter (+0x7b7 & 1) is applied by `tellGame`.
    const id = session.player.id;
    const name = givenName(session.player);
    // a room with a hang-up room (+0x567, the ExitRoom the hangup also uses) puts the leaver there before the
    // save, so the next entry starts from it (room number only, map unchanged; driven fast-passes.json quit0-hup-163), after
    // `clear_search_flags`.
    const quitRoom = this.deps.world.getRoom(session.player.room);
    clearSearchFlags(session.player, quitRoom);
    cleanupAutocombatWhenUserLeaves(this.deps.world, session.player); // kill_autocombat_against, then his own
    const exitRoom = quitRoom?.template.exitRoom ?? 0;
    this.deps.world.leaveRoom(id);
    if (exitRoom !== 0) session.player.room = { ...session.player.room, x: exitRoom };
    this.deps.cleanupParty?.(session.player);
    this.deps.dismissAngels?.(session.player);
    if (this.deps.playerDb) {
      this.deps.playerDb.savePlayer(session.player);
    }
    this.deps.sessionEnded?.(session, session.player);
    this.deps.world.removePlayer(id);
    this.deps.playerSessions.delete(id);
    session.sendPartial("\n");
    session.sendText(quitSavedText());
    tellGame(this.deps.playerSessions, id, dllLine("1130:1800", name));
    // Detach before the socket closes: the close handler is the HANGUP path (HUPROU's flag, relocation,
    // the disconnected broadcast, a second save), which a completed quit never takes (live quitflow
    // only the leaving line reached the others).
    session.player = null;
    session.transport.close(CLOSE_QUIT, "quit");
  }

  /**
   * `_CMD_SUICIDE` for SUICIDE and REROLL (command 0x31). False = not the command at all: more than
   * one word, or REROLL with any (`_CMD_SUICIDE` returns 0, the line is speech). REROLL is SUICIDE with 0x6e2 | 1 set
   * unconditionally: the deleting death with lives left, no confirm and no line of its own (live aplus5a step 6 = aplus5b
   * step 17's `suicide now`, plus the carried deed's 1240:0 line); a set suicide-password prompts first. The next login creates.
   */
  handleSuicideCommand(session: Session, args = "", reroll = false): boolean {
    if (!session.player) return true;
    // Tournament play refuses first, ahead of the argument count
    if (tournamentOn()) {
      session.sendText(dllLine("11e8:25f3"));
      session.sendPrompt();
      return true;
    }
    // MARGC > 2 returns 0 (speech) after the tournament refusal; so does REROLL with MARGC != 1.
    const argv = args.trim().split(/\s+/).filter(Boolean);
    if (argv.length > 1 || (reroll && argv.length > 0)) return false;

    // F-092: vanilla refuses in an ARENA room (room type 5) before anything else — no
    // password prompt, no death, no life spent. Oracle 2026-07-28 (hcritmys, already
    // resident in an Arena Practice Room): the reply is the line below and the life count
    // held at 9/9, which is what proves a refusal rather than a silently swallowed command.
    // DLL: _CMD_SUICIDE checks room type before proceeding, while `arenasafe` is on.
    if (this.deps.world.getRoom(session.player.room)?.template.roomType === ARENA_ROOM_TYPE && arenaSafeIn(this.deps.world)) {
      session.sendText(dllLine("11e8:2627"));
      session.sendPrompt();
      return true;
    }
    // 0x6e2 & {2,4,1} and 0x5ec cleared, then `suicide now` (`_LJNSAME(argv, "now")`) sets 0x6e2 | 1: the
    // deleting death even with lives left (live aplus5b.json 2026-10-14: no period, back to the menu, at 7 lives).
    session.player.forcedPermadeath = reroll || (argv.length === 1 && "now".startsWith(argv[0].toLowerCase()));
    session.player.hidden = false;
    session.player.sneaking = false;
    session.player.dragging = null;
    session.player.dragBitOnly = false; // the same 0x6e2 & 2 clear

    if (!session.player.suicidePassword) {
      // Capture: capture-2026-05-13-22-48-47 - no password set, suicide executes immediately
      this.executeSuicide(session);
      return true;
    }

    // Capture: capture-2026-05-13-19-56-42
    session.sendText(`\x1b[0;37;40m${dll("11e8:2658")}`);
    session.suicidePasswordPending = true;
    return true;
  }

  executeSuicide(session: Session): void {
    if (!session.player) return;
    const p = session.player;

    // DLL: _COMMIT_SUICIDE - similar to _CHECK_KILL_USER but different messages
    // Capture: capture-2026-05-13-19-56-42 (self), capture-2026-05-13-20-06-16 (room)
    // Two DLL strings: the deleting branch (lives < 2) has no period (capture
    // 2026-05-13-23-42-22 line 157), the life-losing branch has one (live consumers.json 2026-10-14). The delete
    // test's other arm, player+0x6e2 & 1, is not modelled here (SYS-death-respawn/suicide-keyword: 'suicide now' sets it).
    // The line itself prints inside the death pipeline, after the drop and spell loops (world/playerDeath.ts).

    // (one fixed string, %s = the name; capture-2026-05-13-20-06-16 line 222), told to the
    // room only on the life-losing branch: the deleting branch (lives < 2, or 0x6e2 & 1 from SUICIDE NOW
    // REROLL) tells nobody (live aplus5a step 6: the reroll's onlookers saw nothing).
    if (p.lives >= 2 && !p.forcedPermadeath) this.deps.broadcastToRoom(p, dllLine("1240:182", givenName(p)), true);

    this.deps.executePlayerDeath(session, "suicide");
  }
}
