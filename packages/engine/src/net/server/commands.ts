/**
 * A typed game command: handleCommand and its routing (text exits, unparsed and unrecognized lines, say/yell,
 * confusion and mute refusals), the after-command death check, and the lifecycle/autocombat casts the tick asks for.
 * Moved verbatim from net/server.ts (SYS-platform-beta/split-server-and-database-files); state stays on GameServer, reached
 * through `CommandRunnerHost` (`this.x` became `this.host.x`).
 */
import { chatRefusal, hearsChat } from "../../commands/chatRules.js";
import { pvpAutocombatTurn } from "../../commands/pvpMelee.js";
import { deathHpInForce } from "../../data/sysopOptions.js";
import { clearSearchFlags } from "../../world/hiddenSearch.js";
import { knockOutUser } from "../../player/knockOut.js";
import { clearDownedSlot } from "../../world/playerDeath.js";
import { deathThresholdIn } from "../../world/colliseum.js";
import type { Player } from "../../types/player.js";
import { roomKey } from "../../types/templates.js";
import { pickValidRandomDirection } from "../../world/wander.js";
import { HOW_SPELL, type RoutineSpellHost } from "../../world/playerRoutineSpell.js";
import type { CommandContext } from "../../commands/dispatch.js";
import { tryTextExit } from "../../commands/textExits.js";
import { combatOff, isMuted } from "../../commands/castUserTargetHooks.js";
import { updateDynamicStats } from "../../player/stats.js";
import { castSpellWord } from "../../commands/cast.js";
import type { MonsterHitSpellOutcome, MonsterTextBlockRun } from "../../combat/monsterHitSpell.js";
import type { MonsterInstance } from "../../types/world.js";
import type { RoomCoords } from "../../types/common.js";
import { deliverLifecycleAreaCast } from "../../world/lifecycleDelivery.js";
import { blockIsLive, recastOnPlayer, runMonsterCastTextBlock, runRoomSpecialCommand } from "../../quests/host.js";
import {
  commandCastMonsterTarget, commandCastMonsterTargetPorted, commandCastNoTarget, commandCastPorted,
  commandCastUserTarget, commandCastUserTargetPorted,
} from "../../quests/castEntry.js";
import { moveUser } from "../../commands/move.js";
import { userCanUseSpell } from "../../quests/script.js";
import { displayRoom } from "../../commands/look.js";
import { STATLINE_FULL, STATLINE_FULL_CUSTOM } from "../../commands/statline.js";
import { dropParty } from "../../commands/party.js";
import { answerDisband } from "../../commands/gang.js";
import { Session, type SessionQuestion } from "../session.js";
import type { ChatTag } from "@lazarus/protocol/messages";
import { tryAction } from "../../commands/action.js";
import { clearRestMeditateOnEntry } from "../../commands/entryClears.js";
import { stopUsersExit } from "../lifecycle.js";
import { givenName } from "../../player/names.js";
import { speakerEcho, speakerEchoTag } from "../../player/prefs.js";
import { yellNeighbours } from "../yell.js";
import { DIRECTION_NAMES, type Direction } from "../../types/common.js";
import {
  C, COMMAND_RESIDUE, dropResidue, takeResidue, tellListeners, type CommandResidue,
} from "../../commands/colors.js";
import { checkConfusion, exemptFromConfusion } from "../../player/confusion.js";
import { downedRefusal, downedRefuses, isDowned } from "../../commands/downedGate.js";
import { metrics } from "@lazarus/protocol/metrics";
import { suicideWord } from "./shared.js";
import { dll, dllf, dllLine } from "../../originals/text.js";
import type { GameServer } from "../server.js";

/** YELLCHAR, the DLL option CHROPT(0x22); static image `"` (v2.c ~10748). */
const YELL_CHAR = "\"";

/** The GameServer members CommandRunner reaches (state stays on GameServer). */
export type CommandRunnerHost = Pick<GameServer,
  | "broadcastToRoom"
  | "commandContext"
  | "countCommand"
  | "dispatcher"
  | "executePlayerDeath"
  | "executeSuicide"
  | "gameData"
  | "guarded"
  | "handleCombatEvent"
  | "handleQuit"
  | "heardActing"
  | "lifecycle"
  | "partyIo"
  | "passwords"
  | "playerSessions"
  | "prfCarry"
  | "releaseInput"
  | "clock"
  | "rng"
  | "sendToPlayer"
  | "sendToRoom"
  | "sessions"
  | "verifySuicidePassword"
  | "world"
>;

export class CommandRunner {
  constructor(private readonly host: CommandRunnerHost) {}

  /**
   * The typed answer to the question the player was asked (`usrptr->substt`, ljngame_sttrou). Only a typed line gets
   * here: a queued one runs as a command and leaves the question open (execute_pending_command).
   */
  private answerQuestion(session: Session, player: Player, question: SessionQuestion, trimmed: string): void {
    session.question = null;
    // The suicide password is stored hashed (SYS-platform-beta/password-hashing). The DLL reads it as `echsec('*',8)` input
    // (8 characters at most) and compares MARGV[0] with SAMEAS (case-insensitive): `suicideWord`. While a hash runs, later
    // lines are held so they still run in order (`releaseInput`). Live 2026-10-30 fixtures/s178-live/bootdeath.json.
    // SET SUICIDE step 1, a password already set (SUBST_SUICIDE_OLDPW): blank cancels, the right one asks
    // for the new one, a wrong one refuses.
    if (question === "suicide-old") {
      const word = suicideWord(trimmed);
      if (word === "") {
        session.sendText(`\r\n${dllLine("1120:6cb3").slice(1)}`);
        session.sendPrompt();
        return;
      }
      session.inputHold = [];
      this.host.verifySuicidePassword(word, trimmed, player.suicidePassword, (ok) => {
        this.host.guarded(session, "suicide-password:old", () => {
          if (!this.host.sessions.has(session.transport) || !session.player) return;
          if (ok) {
            session.sendText(`\x1b[0;37;40m${dll("1120:6cca")}`);
            session.question = "suicide-new";
          } else {
            session.sendText(`\r\n${dll("1120:6cde").slice(1)}`);
            session.sendPrompt();
          }
        });
        this.host.releaseInput(session);
      });
      return;
    }

    // SET SUICIDE step 2 (SUBST_SUICIDE_NEWPW): nothing typed leaves the password as it was.
    if (question === "suicide-new") {
      const word = suicideWord(trimmed);
      if (word === "") {
        session.sendText(`\r\n${dllLine("1120:6cb3").slice(1)}`);
        session.sendPrompt();
        return;
      }
      session.inputHold = [];
      this.host.passwords.hash(word, (stored) => {
        this.host.guarded(session, "suicide-password:set", () => {
          player.suicidePassword = stored;
          player.dirty = true;
          session.sendText(`\r\n${dllLine("1120:6d3c").slice(1)}`);
          session.sendPrompt();
        });
        this.host.releaseInput(session);
      });
      return;
    }

    // DISBAND GANG's answer (SUBST_DISBAND): the next typed line, whatever it is (commands/gang.ts).
    if (question === "disband") {
      answerDisband(this.host.commandContext(session, trimmed), trimmed, () => session.sendPrompt());
      return;
    }

    // SUICIDE / REROLL with a password set (SUBST_SUICIDE): only the right word commits.
    if (question === "suicide") {
      const refuse = () => {
        session.sendText(`\r\n${dllLine("1120:6c95").slice(1)}`);
        session.sendPrompt();
      };
      const word = suicideWord(trimmed);
      if (word === "") {
        refuse();
        return;
      }
      session.inputHold = [];
      this.host.verifySuicidePassword(word, trimmed, player.suicidePassword, (ok) => {
        this.host.guarded(session, "suicide-password:verify", () => {
          if (!this.host.sessions.has(session.transport) || !session.player) return;
          if (ok) this.host.executeSuicide(session);
          else refuse();
        });
        this.host.releaseInput(session);
      });
      return;
    }
  }

  handleCommand(session: Session, text: string, fromQueue = false): void {
    if (session.creation.step === "wizard") {
      return;
    }

    if (!session.player) {
      session.sendError("Not authenticated.");
      return;
    }

    const trimmed = text.trim();
    // The line as typed, trailing blanks kept: speech and yells say INPUT verbatim (live s170 dot-lines.json)
    const line = text.replace(/[\r\n]+$/, "");
    // The host parses every typed line into the shared INPUT / MARGV before the module sees it; a queued line's replay is
    // `_EXECUTE_PENDING_COMMAND`'s STRCPY + PARSIN over what the last typed line left (world/margv.ts).
    if (fromQueue) this.host.world.margv.replay(text, session.player.id);
    else this.host.world.margv.typed(text.replace(/[\r\n]+$/, ""), session.player.id, session.asksPassword);

    // ljngame_sttrou picks the handler by `substt` before `execute_input` sees the line, a pending quit included; a queued
    // line goes straight to `execute_input(1)`. SYS-command-parsing/queued-line-answers-prompt.
    if (!fromQueue && session.question) {
      this.answerQuestion(session, session.player, session.question, trimmed);
      return;
    }

    // `_EXECUTE_INPUT` while a quit is pending: only the first word "break" (11b0:c) stops it (`break now` too, ` break` not: its margv[0] is empty); any
    // other line (blank too) is refused with and no prompt, and the countdown runs on (live
    // 2026-10-11 multisession/quitinterrupt.json).
    if (session.quitTicks > 0) {
      if (this.host.world.margv.arg(0)?.toLowerCase() === "break") stopUsersExit(session);
      else session.sendText(dllLine("11b0:12"));
      return;
    }

    // `_EXECUTE_INPUT`: a TYPED line, any line (blank, QUIT, an emote, speech), waits behind a
    // running action delay or already-pending commands, before it is parsed (`_ADD_DELAYED_COMMAND`, the same
    // depth rules as the moves). Live aplus4.json 2026-10-14: `smile` typed after two moves printed after both.
    // SYS-action-delay/queue-gate.
    if (!fromQueue && (session.player.actionDelay > 0 || session.commandQueue.length > 0)) {
      this.host.world.margv.rstrin(); // `_ADD_DELAYED_COMMAND` RSTRINs before it copies the line
      session.enqueueCommand(line); // whole, its leading and trailing blanks kept (add_delayed_command)
      return;
    }

    // An empty line (execute_input, margc 0): for a FULL status line (or mode 4, never set in 1.11p), `display_room_desc(usrnum
    // 0,...)`, the BRIEF room whatever the verbose setting, with no looking-around line (that is LOOK's); then the prompt. The
    // INJOIP gate is the host's teleconference join: no-finding: the engine has no teleconference. Live: session 57 typed-line-spacing.json
    // (blank lines) and session 70 live-boot1.json (the interrupt's injected empty input). SYS-command-parsing/empty-line-brief.
    if (trimmed.length === 0) {
      const mode = session.player.statlineMode;
      if (mode === STATLINE_FULL || mode === STATLINE_FULL_CUSTOM) displayRoom(this.host.commandContext(session, ""), session.player.room, undefined, false);
      session.sendPrompt();
      return;
    }

    // A line that starts with a blank or a tab: the host's PARSIN leaves margv[0] on the NUL, so the verb is "" and no command,
    // shortcut ('.', '"', 'x') or room word matches; the line is speech, its leading whitespace kept (live session 57,
    // typed-line-spacing.json: `  look` said "  look", ` .hi` said " .hi", a tab is said too). SYS-command-parsing/typed-line-spacing.
    if (/^[ \t]/.test(text)) {
      this.host.countCommand(session, null, true);
      if (this.refusedByMute(session)) return;
      this.routeUnrecognized(session, line);
      return;
    }

    if (trimmed.startsWith(".")) {
      if (this.refusedByConfusion(session, trimmed)) return;
      // A queued `.` line says INPUT after RSTRIN past the dot, the last typed line's leftovers included (live session 57:
      // a queued `.hi` said "hi a bbbb cccc dddd eeee ffff gggg"). SYS-command-parsing/queued-input-tail.
      if (fromQueue) this.host.world.margv.rstrin();
      dropResidue({ prfCarry: this.host.prfCarry }); // speech is stage 11, past the spell-word stage's `terminate_multiple_matches(1)` (F-312 G-5)
      // The talk character is skipped and the rest said as it stands: `.` alone says "", `. hi` says " hi", trailing blanks kept
      // (`text=input+1`; live s170 dot-lines.json). SYS-command-parsing/empty-and-dot-lines.
      this.host.countCommand(session, null, true);
      if (this.refusedByMute(session)) return;
      this.handleSay(session, (fromQueue ? this.host.world.margv.line() || line : line).slice(1));
      return;
    }

    // `_EXECUTE_INPUT` : the whole first word `x` (any case, arguments ignored) goes straight to `_CMD_QUIT`
    // after the delay queue above and before confusion and `_HANDLE_COMMANDS` (so before its downed filter and the
    // parse's PRF residue). Live 2026-10-19 (hwarelf): `x`, `X`, `x foo` quit like `quit`; `xyz` is speech.
    // Not driven live: `x` while downed or confused (SYS-quit-reroll-disconnect/x-exit).
    if (trimmed.split(/\s+/)[0].toLowerCase() === "x") {
      this.host.countCommand(session, "QUIT");
      this.host.handleQuit(session);
      return;
    }

    const resolved = this.host.dispatcher.resolve(trimmed);
    this.host.countCommand(session, resolved?.handler.name ?? null); // SYS-platform-beta/metrics-collect: the family, never the text

    // F-156: `_EXECUTE_INPUT` runs `_CHECK_CONFUSION` on every non-empty input except `x` before
    // `_HANDLE_COMMANDS` — AFTER the delay-queue test above, so a queued line is gated when it replays.
    if (this.refusedByConfusion(session, trimmed)) return;

    // The index `_PARSE_COMMAND` yields, for a word the engine builds no handler for too (FIRE, THROW, BORROW ...).
    const parsedCode = resolved?.code ?? this.host.dispatcher.parseCode(trimmed);

    if (!resolved) {
      // `_HANDLE_COMMANDS`' mortally-wounded filter keys on the parsed index alone (below), so an unbuilt command word is refused too.
      if (parsedCode !== undefined && isDowned(session.player) && downedRefuses(parsedCode)) {
        session.sendText(downedRefusal());
        session.sendPrompt();
        return;
      }
      // An unbuilt table word (DEPOSIT, WITHDRAW ...) still ends resting / meditating at the DLL's command entry (driven, entryClears.ts).
      clearRestMeditateOnEntry(session.player, parsedCode, trimmed.replace(/^\S+\s*/, ""));
      // A table word routed here (BORROW, whose DLL stub returns 0) still passed the dispatch's PRF.
      this.routeUnparsed(session, trimmed, this.host.dispatcher.parses(trimmed) ? { pending: true } : undefined);
      return;
    }

    // `_HANDLE_COMMANDS`: a mortally wounded player (HP < 1) runs only the commands of the table at
    // any other parsed command, and JOIN which the table points at the refusal itself, answers 1128:0 + and
    // ends there with the prompt. After the parse (speech never gets here), before every handler incl. QUIT / REROLL.
    // Live: `e`, `quit` at HP -64 (hninjtmp raw), `n` / `s` at HP -5 (draglife.json downedPartner).
    if (resolved.code !== undefined && isDowned(session.player) && downedRefuses(resolved.code)) {
      session.sendText(downedRefusal());
      session.sendPrompt();
      return;
    }

    // QUIT and REROLL are parsed commands: they pass, so their first line carries the PRF residue (raw: 46/46
    // lines of). The partial is wire-identical to a prefix on that line, whichever it is.
    if (resolved.handler.name === "quit") {
      session.sendPartial(COMMAND_RESIDUE);
      this.host.handleQuit(session);
      return;
    }

    if (resolved.handler.name === "reroll") {
      clearRestMeditateOnEntry(session.player, resolved.code, resolved.args);
      if (!this.host.lifecycle.handleSuicideCommand(session, resolved.args, true)) this.routeUnrecognized(session, line);
      return;
    }

    // `_CMD_SET` MARGC == 2 tests SUICIDE first, by SAMETO prefix (`set s`, `set su`, ... all reach it); with
    // more words it is not a SET keyword at all, so only the single-word form starts the password prompt.
    const setWord = resolved.args.trim();
    if (resolved.handler.name === "set" && setWord !== "" && !/\s/.test(setWord) && "suicide".startsWith(setWord.toLowerCase())) {
      // `_CMD_SET`: with a password set it asks for the current one first, else for the new one.
      if (session.player.suicidePassword) {
        session.sendText(`\x1b[0;37;40m${dll("11b8:21ef")}`);
        session.question = "suicide-old";
      } else {
        session.sendText(`\x1b[0;37;40m\r\n${dll("11b8:220b").slice(1)}`);
        session.question = "suicide-new";
      }
      return;
    }

    if (resolved.handler.name === "suicide") {
      clearRestMeditateOnEntry(session.player, resolved.code, resolved.args);
      if (!this.host.lifecycle.handleSuicideCommand(session, resolved.args)) this.routeUnrecognized(session, line);
      return;
    }

    // The HP the post-command death / knock-down checks compare against; a hook that already announced moves it.
    const hp = { before: session.player.hp, dead: false };

    // SYS-stealth/hidden-entry-clears: HIDE (0x5ec) and SNEAK (0x6e2&4) are cleared inside the handlers that clear them
    // (driven per command index, restClear.drivenTrace.test.ts), never at dispatch.
    // SYS-rest-meditate/clear-lifecycle: the command ends resting and meditating before its own body (driven table, entryClears.ts).
    clearRestMeditateOnEntry(session.player, resolved.code, resolved.args);

    // `_HANDLE_COMMANDS` PRFs the reset at for every parsed command (SYS-host-services/prf-residue-room).
    const residue: CommandResidue = { pending: true };
    const outcome = resolved.handler.execute({
      ...this.host.commandContext(session, resolved.args, residue), viaShortcut: resolved.viaShortcut, rawInput: trimmed, replayed: fromQueue,
      checkKillUser: () => this.killIfDead(session, hp),
      dropsToGround: () => this.announceDropsToGround(session, hp),
    });
    if (hp.dead) return;

    // F-019: a handler whose precondition failed routes the raw input to the
    // speech/no-effect path (talk-mode aware), exactly like an unknown command.
    if (outcome?.fallthrough) {
      this.routeUnparsed(session, outcome.reparsed ?? trimmed, residue);
      return;
    }

    this.afterCommand(session, hp, residue, outcome?.noPrompt);
  }
  /**
   * The prompt after a dispatched command or a spell word. No death or knock-down check here: `_EXECUTE_INPUT` has none (the only
   * input-routine `check_kill_user` is the logon one). The paths that kill or knock down call it themselves (the casts
   * DISARM, scripts); BASH's self-injury, REMOVE's ability 88 and the trap sweep do not, so the next SLOW tick's bleed
   * `check_kill_user` is what kills (F-195). SYS-traps-picklock/after-command-threshold-kill.
   */
  private afterCommand(session: Session, hp: { before: number; dead: boolean }, residue: CommandResidue, noPrompt?: boolean): void {
    if (!session.player) return;

    // A handler that sent nothing leaves the residue for `_PRF_PROMPT`'s `_TELL_USER` (census: TALK, STATLINE).
    if (!noPrompt) {
      if (residue.pending) session.sendPartial(takeResidue({ residue }));
      session.sendPrompt();
    }
  }
  /** `_EXECUTE_INPUT`'s spell word (commands/cast.ts `castSpellWord`): true when `_CMD_CAST` took the line. */
  private trySpellWord(session: Session, trimmed: string, residue?: CommandResidue): boolean {
    if (!session.player || session.player.hp <= 0) return false;
    const hp = { before: session.player.hp, dead: false };
    const r = residue ?? { pending: false };
    const outcome = castSpellWord({
      ...this.host.commandContext(session, trimmed, r), rawInput: trimmed,
      checkKillUser: () => this.killIfDead(session, hp),
      dropsToGround: () => this.announceDropsToGround(session, hp),
    });
    if (outcome === null || outcome?.fallthrough) return false;
    if (!hp.dead) this.afterCommand(session, hp, r);
    return true;
  }
  /** @internal net/server modules */
  /**
   * `_CHECK_KILL_USER` for a command's own damage (the post-command check, and a script cast's inline call,
   * commands/castNoTarget.ts): HP < 1 and at or below the threshold kills. True = the player died.
   */
  killIfDead(session: Session, hp: { before: number; dead: boolean }): boolean {
    const p = session.player;
    if (!p || hp.dead) return false;
    // `check_kill_user` at HP 0 or below: his party breaks up (`stop_following(unum, -1)`, before any kill line), the
    // search flag clears (:4337), a player only down loses his drag slot (SYS-death-respawn/downed-follow-clear, downed-slot-clear-callers)
    if (p.hp < 1) dropParty(this.host.partyIo(), p);
    clearDownedSlot(p);
    if (p.hp < 1) clearSearchFlags(p, this.host.world.getRoom(p.room));
    if (p.hp >= 1 || p.hp > deathThresholdIn(this.host.world, p, deathHpInForce())) return false;
    p.combatTarget = null;
    p.dirty = true;
    session.sendText(`\x1b[1;31;40m${dllLine("1118:113c")}`);
    this.host.broadcastToRoom(p, `\x1b[1;31;40m\r\n${givenName(p)} is dead.`, true);
    hp.dead = true;
    this.host.executePlayerDeath(session);
    return true;
  }
  /** @internal net/server modules */
  /**  (knock_out_user): the knock-out state, then to the whole room, the player too. */
  announceDropsToGround(session: Session, hp: { before: number }): void {
    const p = session.player;
    if (!p) return;
    knockOutUser(p);
    const incapMsg = `\x1b[0;37m\x1b[41m${dllf("1160:2c7b", givenName(p))}\x07\x1b[40m`; // has no CR
    session.sendText(incapMsg);
    this.host.broadcastToRoom(p, incapMsg, true);
    hp.before = p.hp;
  }
  /**
   * A monster cast's ability 148 over an in-game victim (`monster_cast`): the text block runs as the victim's special
   * command and its lines come back for the round's narration (quests/host.ts `runMonsterCastTextBlock`). Nothing when he is not online.
   * SYS-monster-spellcasting/text-block-148.
   */
  runMonsterTextBlock(playerId: number, block: number, deathThreshold: number): MonsterTextBlockRun {
    const session = this.host.playerSessions.get(playerId);
    if (!session?.player) return { toUser: [], toRoom: [] };
    return runMonsterCastTextBlock(this.host.commandContext(session, ""), block, deathThreshold);
  }
  /** Whether a text block runs whole (every cast it makes is ported): a monster spell with a refused block is not cast. */
  monsterTextBlockLive(block: number): boolean {
    return blockIsLive({ gameData: this.host.gameData }, block);
  }
  /**
   * A creation / death spell's area cast (`monster_cast_area` from `generate_monster` / `check_kill_monster`): what the DLL told the room's
   * players while it ran, their knock-downs and their deaths, in its order (world/lifecycleDelivery.ts). The HP effect is already applied.
   * SYS-monster-spellcasting/lifecycle-area-delivery.
   */
  deliverLifecycleCast(cast: { monster: MonsterInstance; outcome: MonsterHitSpellOutcome; where: RoomCoords }): void {
    deliverLifecycleAreaCast({
      tell: (p, lines) => {
        const s = this.host.playerSessions.get(p.id);
        if (!s) return;
        for (const l of lines) s.sendText(l);
        s.sendPrompt();
      },
      tellRoomExcept: (p, lines) => { for (const l of lines) this.host.broadcastToRoom(p, l, true); },
      tellRoom: (coords, lines) => { for (const l of lines) this.host.sendToRoom(coords, l); },
      playerDied: (p) => {
        p.combatTarget = null;
        this.host.handleCombatEvent({
          type: "playerDeath", playerId: p.id, monsterInstanceId: cast.monster.instanceId, monsterName: cast.monster.name,
          monsterTemplateId: cast.monster.templateId,
        });
      },
    }, this.host.gameData, cast.outcome, cast.monster.name, cast.where);
  }
  /**
   * The server half of `perform_routine_spell_player_upk` for one in-game player (SYS-spells/player-routine-spell-effects; the MEDIUM
   * `timedEffects` subsystem runs it per occupied spell slot): the prompt, `knock_out_user(-1, plr)`, `pick_valid_random_direction` +
   * `move_user(usernum, dir, HOW_SPELL)` and the `check_kill_user` that follows each slot. Nothing for a player without a session.
   */
  routineSpellHost(player: Player): (RoutineSpellHost & { checkKillUser(): boolean }) | undefined {
    const session = this.host.playerSessions.get(player.id);
    if (!session?.player) return undefined;
    const hp = { before: player.hp, dead: false };
    return {
      rng: this.host.rng,
      prompt: () => session.sendPrompt(),
      knockOut: () => this.announceDropsToGround(session, hp),
      pickDirection: () => {
        const room = this.host.gameData.rooms.get(roomKey(player.room));
        return room ? pickValidRandomDirection(room.exits, this.host.rng) : null;
      },
      move: (dir) => {
        moveUser(this.host.commandContext(session, ""), dir, HOW_SPELL);
      },
      checkKillUser: () => this.killIfDead(session, hp),
    };
  }
  /** A 151 recast on an in-game player (`quests/host.ts` `recastOnPlayer`); nothing when the player is not online. */
  recastOnPlayer(playerId: number, spellId: number): void {
    const session = this.host.playerSessions.get(playerId);
    if (session?.player) recastOnPlayer(this.host.commandContext(session, ""), spellId);
  }
  /**
   * A weapon's Auto Use cast inside the melee round (combat/weaponAutoUse.ts; `use_monster_target`'s 43 arm): the spell
   * must exist and `user_can_use_spell` pass, then `cast_monster_target(spl, usr, monster, 1)` with `inautocmb` set (quests/host.ts
   * `commandCastMonsterTarget`, autocombat and manual). The world changes now; the output is held and returned in order, for the round's
   * narration to flush after the swing's lines. The level gate's refusal PRFs
   * and nothing clears it: it rides the next send (`prfCarry`; no-finding: data-unreachable today, the one level-gated Auto Use spell is the
   * fangblade's 896 at level 25 on an item that asks level 35). SYS-melee-combat/weapon-spell-proc.
   */
  autoUseCastAtMonster(playerId: number, monsterId: number, spellId: number): (() => void)[] {
    const out: (() => void)[] = [];
    const session = this.host.playerSessions.get(playerId);
    const spell = this.host.gameData.spells.get(spellId);
    if (!session?.player || !spell) return out; // `spl->number != 0` (a missing record is data-unreachable)
    const can = userCanUseSpell(this.host.gameData, session.player, spell);
    if (can === "too-powerful") out.push(() => void (this.host.prfCarry.text += dll("1118:23c6")));
    // no-finding: every shipped Auto Use spell is admitted (none carries an ability in CMT_UNWIRED_ABILITIES; weaponAutoUse.test.ts)
    if (can !== true || !commandCastMonsterTargetPorted({ gameData: this.host.gameData }, spellId)) return out;
    const ctx = this.host.commandContext(session, "");
    const hold = <A extends unknown[]>(f: (...a: A) => void) => (...a: A): void => void out.push(() => f(...a));
    const held: CommandContext = {
      ...ctx,
      send: hold(ctx.send),
      sendToRoom: hold(ctx.sendToRoom),
      sendToPlayer: hold(ctx.sendToPlayer),
      ...(ctx.sendToRoomAt ? { sendToRoomAt: hold(ctx.sendToRoomAt) } : {}),
      ...(ctx.sendToPlayerNoPrompt ? { sendToPlayerNoPrompt: hold(ctx.sendToPlayerNoPrompt) } : {}),
      ...(ctx.interruptPlayer ? { interruptPlayer: hold(ctx.interruptPlayer) } : {}),
      ...(ctx.sendPrompt ? { sendPrompt: hold(ctx.sendPrompt) } : {}),
    };
    commandCastMonsterTarget(held, spellId, monsterId, true, true);
    return out;
  }
  /**
   * A spell record's autocombat turn (`_DO_AUTOCOMBAT_FOR_USER` -> `_CAST_MONSTER_TARGET`, quests/host.ts
   * `commandCastMonsterTarget` with `autocombat` set). A player not online leaves the ring.
   */
  castMonsterAutocombat(playerId: number, monsterId: number, spellId: number): { engaged: boolean } {
    const session = this.host.playerSessions.get(playerId);
    if (!session?.player || !commandCastMonsterTargetPorted({ gameData: this.host.gameData }, spellId)) return { engaged: false };
    return { engaged: commandCastMonsterTarget(this.host.commandContext(session, ""), spellId, monsterId, true).engaged };
  }
  /**
   * A no-target spell record's autocombat turn (`_DO_AUTOCOMBAT_FOR_USER`): HP under 1 = *Combat Off* and out of the ring
   * else `_CAST_NO_TARGET(spell, usr, 0)` with set (quests/host.ts `commandCastNoTarget`). A player not online, or a
   * spell the port no longer admits, leaves the ring. SYS-spells/autocombat-cast-no-target.
   */
  /** A CLRPRF outside any command (the monster pass's `get_user_number`, a killerless `check_kill_monster`): the carried leftover is dropped (F-312). */
  clearPrf(): void {
    this.host.prfCarry.text = "";
  }
  castNoTargetAutocombat(playerId: number, spellId: number): { engaged: boolean } {
    const session = this.host.playerSessions.get(playerId);
    if (!session?.player) return { engaged: false };
    const ctx = this.host.commandContext(session, "");
    if (session.player.hp < 1) {
      ctx.send(combatOff());
      ctx.sendPrompt?.();
      return { engaged: false };
    }
    if (!commandCastPorted(ctx, spellId)) return { engaged: false };
    const r = commandCastNoTarget(ctx, spellId, true);
    this.host.prfCarry.text += r.leftover; // the DLL's PRF buffer is global: the tick's leftover resist line rides the next tell of ANY player (SYS-spells/resist-line-tick-leak)
    return { engaged: r.engaged };
  }
  /**
   * A player-target spell record's autocombat turn (`_DO_AUTOCOMBAT_FOR_USER`): HP under 1, or a target that is not in the
   * game, = *Combat Off* and out of the ring; else `_CAST_USER_TARGET(spell, usr, target, 0, 0, 1)` with
   * set (quests/host.ts `commandCastUserTarget`). A caster not online, or a spell the port no longer admits, leaves the ring.
   * SYS-spells/cast-user-target-engage.
   */
  /** A melee record at a player: `attack_user_user` with `inautocmb` set (commands/pvpMelee.ts). SYS-pvp/combat. */
  meleeUserTargetAutocombat(playerId: number, targetId: number): { engaged: boolean } {
    const session = this.host.playerSessions.get(playerId);
    if (!session?.player) return { engaged: false };
    return pvpAutocombatTurn(this.host.commandContext(session, ""), this.host.playerSessions.get(targetId)?.player ?? undefined);
  }
  castUserTargetAutocombat(playerId: number, targetId: number, spellId: number): { engaged: boolean } {
    const session = this.host.playerSessions.get(playerId);
    if (!session?.player) return { engaged: false };
    const ctx = this.host.commandContext(session, "");
    const target = this.host.playerSessions.get(targetId)?.player;
    if (session.player.hp < 1 || !target || target.hungUp) {
      ctx.send(combatOff());
      ctx.sendPrompt?.();
      return { engaged: false };
    }
    if (!commandCastUserTargetPorted(ctx, spellId, target)) return { engaged: false };
    return commandCastUserTarget(ctx, spellId, target, true);
  }
  /**
   * F-156 `_CHECK_CONFUSION` gate (player/confusion.ts): true = the command was consumed — the refusal
   * text went out, the 1 s delay is charged, and the caller must not run the command.
   */
  private refusedByConfusion(session: Session, input: string): boolean {
    const player = session.player;
    if (!player || exemptFromConfusion(input)) return false;
    const r = checkConfusion(player, this.host.gameData, this.host.rng);
    if (!r.confused) return false;
    for (const line of r.toUser) session.sendText(line);
    for (const line of r.toRoom) this.host.broadcastToRoom(player, line, true);
    session.sendPrompt();
    return true;
  }
  /**
   * F-163: `_EXECUTE_INPUT`'s exit loop, reached when `_HANDLE_COMMANDS` returned 0 and before the LJN
   * actions and speech (commands/textExits.ts). True = consumed, with the prompts the DLL prints.
   */
  private tryTextExit(session: Session, input: string, residue?: CommandResidue): boolean {
    const outcome = tryTextExit(this.host.commandContext(session, "", residue), input);
    if (!outcome) return false;
    for (let i = 0; i < outcome.prompts; i++) session.sendPrompt();
    return true;
  }
  /**
   * Route an input the parser/handler couldn't act on (unknown command, or a
   * recognised command whose precondition failed — F-019) through the vanilla
   * talk-mode fallback: FAST speaks it (`You say "..."`), SLOW reports
   * Both forms send their own prompt.
   */
  /**
   * `_EXECUTE_INPUT`'s unparsed-input path. An unknown verb and a handler that returns 0
   * (`{ fallthrough: true }`, e.g. bare GREET) both land here: a typed exit line, then the
   * action table, then speech. Oracle: bare `greet` sends its singleToUser and singleToRoom lines (aplusverbs.json).
   */
  private routeUnparsed(session: Session, trimmed: string, residue?: CommandResidue): void {
    // A parsed command that returned 0 still holds its PRF residue here: the typed exits run before `_EXECUTE_INPUT`'s
    // CLRPRF, so a skiff's room line carries it (raw: the skiff climb-in room line after the skiff borrow command).
    if (this.tryTextExit(session, trimmed, residue)) return;
    // The room's special command: HP > 0, a consumed line gets the prompt.
    if (session.player && session.player.hp > 0 && runRoomSpecialCommand(this.host.commandContext(session, ""), trimmed)) {
      if (session.player) session.sendPrompt(); // a lethal cast on the last life leaves no player (the deletion)
      return;
    }
    if (this.trySpellWord(session, trimmed, residue)) return;
    // `terminate_multiple_matches(1)` after the spell-word stage: CLRPRF, so neither the residue nor a tick's leftover
    // reaches an action, speech or (F-312 G-5)
    dropResidue({ residue, prfCarry: this.host.prfCarry });
    if (this.refusedByMute(session)) return;
    const spaceIdx = trimmed.indexOf(" ");
    const cmd = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
    const actionArgs = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();
    const ctx = {
      player: session.player!,
      world: this.host.world,
      rng: this.host.rng,
      gameData: this.host.gameData,
      send: (t: string) => session.sendText(t),
      sendToRoom: (t: string, excludeSelf?: boolean, level?: number, sightOnly?: boolean, also?: number, chat?: ChatTag, acted?: readonly number[]) =>
        this.host.broadcastToRoom(session.player!, t, excludeSelf, level, sightOnly, also, chat, acted),
      sendToRoomAt: (coords: { map: number; x: number; y: number; z: number }, t: string) =>
        this.host.sendToRoom(coords, t), // F-121
      sendToPlayer: (pid: number, t: string) => this.host.sendToPlayer(pid, t),
      heardActing: (pid: number, acted: readonly number[]) => this.host.heardActing(pid, acted),
      args: actionArgs,
    };
    if (tryAction(cmd, actionArgs, ctx)) {
      session.sendPrompt();
      return;
    }
    this.routeUnrecognized(session, trimmed);
  }
  /**
   * Stage 10: a muted player cannot speak or act. Every line that reaches the social actions or speech passes it: the
   * talk-character and leading-blank lines too (stage 11, live 2026-12-03 `.hi`, ` hi`, `"hi`). SYS-chat/mute-status
   * SYS-chat/mute-dot-line-bypass.
   */
  private refusedByMute(session: Session): boolean {
    if (!isMuted(session.player!, this.host.gameData)) return false;
    updateDynamicStats(session.player!, this.host.gameData); // after the stored-bit gate (SYS-rest-meditate/derived-refresh-window)
    session.sendText(`${C.bRed}${dllLine("11b0:b6")}`);
    session.sendPrompt();
    return true;
  }
  private routeUnrecognized(session: Session, rawInput: string): void {
    if (rawInput.startsWith(YELL_CHAR) && session.player) {
      // INPUT after RSTRIN, the yell character skipped: `"` alone yells "", trailing blanks kept (live s170 dot-lines.json)
      this.host.world.margv.rstrin();
      this.handleYell(session, (this.host.world.margv.line() || rawInput).slice(1));
      return;
    }
    if (session.player?.talkFast) {
      // The speech is INPUT after RSTRIN: a replayed line runs on into the bytes the last typed line left behind its NUL
      // (world/margv.ts; live session 55: a queued `say hello` said "say hello  cccc dddd eeee ffff").
      this.host.world.margv.rstrin();
      this.handleSay(session, this.host.world.margv.line() || rawInput);
    } else {
      session.sendText(dllLine("11b0:1cc"));
      session.sendPrompt();
    }
  }
  /**
   * SYS-chat/yell: `_EXECUTE_INPUT`'s yell block (strings) for a line that
   * starts with YELLCHAR (CHROPT 0x22, `"`). The yeller unhides. The room hears the yelling line.
   * Every exit slot with a destination (no door, lock, hidden or type test) sends one line into room (the SPEAKER'S map, the
   * slot's room number; a map-change exit does not go to its other map, `yellNeighbours`)
   * "from above"/"from below" for up/down, else "from the <dir>". The dir is seen from the listener, so it
   * is the opposite of the exit, as in `_MOVE_USER`'s arrival line. `_TELL_ROOM` level 0 + flagA means no
   * message-level, entrance or hidden filter. A slow talker nobody heard gets the no-effect line.
   * Live: same room and self (aplusverbs.json). The adjacent rooms, a slow talker's plain
   * lines (which the DLL also routes through this block, with the verb "say") and the Brief-responses
   * are uncaptured: SYS-chat/yell.
   */
  private handleYell(session: Session, msg: string): void {
    const player = session.player!;
    const refused = chatRefusal(session.player!, msg, this.host.clock); // the host's mute and body cap, before the yeller unhides
    if (refused) return void (session.sendText(refused), session.sendPrompt());
    player.hidden = false;
    player.sneaking = false;
    const name = givenName(player);
    const room = this.host.world.getRoom(player.room);
    const near = (ids: Iterable<number>) => [...ids].filter((id) => id !== player.id).map((id) => this.host.playerSessions.get(id)).filter((s): s is Session => !!s);
    // `heard` is `_TELL_ROOM`'s count, which leaves hidden listeners out: a room of hidden players hears the yell
    // and a slow talker still gets "no effect"
    const seen = (s: Session) => !s.player?.hidden;
    let heard = tellListeners(this.host.prfCarry, near(room?.players ?? []), (other) => {
      if (!hearsChat(other.player!, player)) return; // still counted: the yeller sees what they would
      other.sendText(`\x1b[0;32m${dllLine("11b0:140", name, msg)}`, { ch: "room", who: name });
      other.sendPrompt();
    }, seen);
    for (const { from, at } of room ? yellNeighbours(room.template.exits, room.coords.map) : []) {
      const dest = this.host.world.getRoom(at);
      if (!dest) continue;
      const line = from === 8 ? dllLine("11b0:159", msg)
        : from === 9 ? dllLine("11b0:178", msg)
        : dllLine("11b0:197", DIRECTION_NAMES[from as Direction], msg);
      heard += tellListeners(this.host.prfCarry, near(dest.players), (other) => {
        if (!hearsChat(other.player!, player)) return;
        other.sendText(`\x1b[0;32m${line}`, { ch: "room" }); // the line hides the yeller: no `who`
        other.sendPrompt();
      }, seen);
    }
    if (!player.talkFast && heard === 0) {
      session.sendText(dllLine("11b0:1cc"));
    } else {
      session.sendText(`\x1b[0;32m${speakerEcho(player, `You yell "${msg}"`)}`, speakerEchoTag(player, msg)); // SET RESPONSES BRIEF
    }
    session.sendPrompt();
  }
  private handleSay(session: Session, text: string): void {
    // Said as it stands, leading and trailing blanks kept and an empty text said too (live session 57 and s170 dot-lines.json).
    const msg = text;
    const refused = chatRefusal(session.player!, msg, this.host.clock); // the host's mute and body cap, before the speaker unhides
    if (refused) return void (session.sendText(refused), session.sendPrompt());
    // Speaking gives the player away: `_EXECUTE_INPUT` stage 11 (execute_input) ends sneaking and hiding before the room is told, and the
    // speaker's reply arm clears them again. Rest and meditation stay (driven: SYS-stealth/hidden-entry-clears S-*, valid-arg-clears.json).
    // A slow talker's unheard line never reaches here and clears nothing.
    session.player!.sneaking = false;
    session.player!.hidden = false;
    // The speech echo's reset green (F-179); this fallthrough path (unknown verbs, `a zzz`, `eat`, …) kept
    // the bare `32` until F-205 (all 16 echoes in the daemon's raw session logs are `ESC[0;32m`, e.g. `minor`, 2026-10-22).
    session.sendText(`\x1b[0;32m${speakerEcho(session.player!, `You say "${msg}"`)}`, speakerEchoTag(session.player!, msg)); // SET RESPONSES BRIEF
    const name = givenName(session.player!);
    this.host.broadcastToRoom(session.player!, `\x1b[0;32m${name} says "${msg}"`, true, 0, false, undefined, { ch: "room", who: name }, [session.player!.id]); // ANSI_GREEN
    session.sendPrompt();
  }
}
