/**
 * Lines to players and rooms, and the command context that carries them to a command.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import { hearsChat } from "../../commands/chatRules.js";
import type { ChatTag } from "@lazarus/protocol/messages";
import { type CommandResidue, takeResidue, tellListeners } from "../../commands/colors.js";
import type { CommandContext } from "../../commands/dispatch.js";
import { type DiscordPostResult, postDiscordGossip } from "../../commands/gossipRelay.js";
import { statSheetOf } from "../../commands/status.js";
import { rowToPlayer } from "../../data/database.js";
import { avatarsOn } from "../../platform/avatarsFolder.js";
import { hearsRoomLine } from "../../player/prefs.js";
import type { Player } from "../../types/player.js";
import { stopUsersExit } from "../lifecycle.js";
import { othersLook } from "../selfView.js";
import type { Session } from "../session.js";
import type { GameServer } from "../server.js";

/** The GameServer members RoomText reaches (state stays on GameServer). */
export type RoomTextHost = Pick<GameServer,
  | "announcementId"
  | "broadcastToRoom"
  | "clock"
  | "cmds"
  | "commandContext"
  | "dispatcher"
  | "gameData"
  | "heardActing"
  | "playerDb"
  | "playerSessions"
  | "prfCarry"
  | "rng"
  | "sendStatEditor"
  | "sendToPlayer"
  | "sendToRoom"
  | "sessions"
  | "syncOccupants"
  | "world"
>;

export class RoomText {
  constructor(private readonly host: RoomTextHost) {}

  /**
   * An operator line to every player in the game, as vanilla's SYSOP SPEAK (cmd_sysop "speak": the text, no
   * colour, then the prompt), tagged as an announcement (SYS-platform-beta/admin-announcements).
   */
  broadcastLine(text: string, kind?: "event"): number {
    let n = 0;
    const id = ++this.host.announcementId;
    for (const s of this.host.sessions.values()) {
      if (!s.player) continue;
      s.sendAnnouncement(text, id, kind);
      s.sendPrompt();
      n++;
    }
    return n;
  }

  /** addon-discord-gossip D1: a Discord message into the game's gossip (the console channel's `gossip-post`; commands/gossipRelay.ts). */
  postDiscordGossip(who: string, text: string, from?: string): DiscordPostResult {
    return postDiscordGossip(this.host.world.gossipRelay, {
      players: () => this.host.world.allPlayers(),
      sendToPlayer: (pid, t, chat) => this.host.sendToPlayer(pid, t, chat),
      sendToPlayerNoPrompt: (pid, t, chat) => this.host.playerSessions.get(pid)?.sendText(t, chat),
    }, who, text, from);
  }

  sendToRoom(coords: { map: number; x: number; y: number; z: number }, text: string): void {
    const room = this.host.world.getRoom(coords);
    if (!room) return;
    const listeners = [...room.players].map((id) => this.host.playerSessions.get(id)).filter((s): s is Session => !!s);
    // A listener's panels catch up at the next sweep (load-crowd-listener-prompt-sync); the line and prompt go out now.
    tellListeners(this.host.prfCarry, listeners, (session) => {
      session.sendText(text);
      session.sendPrompt(undefined, true);
    });
  }

  /** `_TELL_ROOM` of a bare colour (F-262, world/spawnAnnouncer.ts): no visible text, each occupant's prompt again. */
  promptRoom(coords: { map: number; x: number; y: number; z: number }, except?: Player): void {
    const room = this.host.world.getRoom(coords);
    if (!room) return;
    const listeners = [...room.players].filter((id) => id !== except?.id).map((id) => this.host.playerSessions.get(id)).filter((s): s is Session => !!s);
    tellListeners(this.host.prfCarry, listeners, (s) => s.sendPrompt(undefined, true));
  }

  commandContext(session: Session, args: string, residue?: CommandResidue): CommandContext {
    // The inline `_CHECK_KILL_USER` / knock-down hooks (a script cast's damage) for every path; the dispatch
    // path overrides them with the holder its post-command check shares.
    const hp = { before: session.player?.hp ?? 0, dead: false };
    // The dispatch's residue rides the first send through this context, whoever it reaches (colors.ts).
    const r = (t: string): string => (residue ? takeResidue({ residue }) + t : t);
    return {
      residue,
      prfCarry: this.host.prfCarry,
      checkKillUser: () => this.host.cmds.killIfDead(session, hp),
      dropsToGround: () => this.host.cmds.announceDropsToGround(session, hp),
      stopUsersExit: () => stopUsersExit(session),
      player: session.player!,
      world: this.host.world,
      rng: this.host.rng,
      clock: this.host.clock,
      gameData: this.host.gameData,
      send: (t, chat, attack) => session.sendText(r(t), chat, attack),
      sendToRoom: (t, excludeSelf, level, sightOnly, also, chat, acted) =>
        this.host.broadcastToRoom(session.player!, r(t), excludeSelf, level, sightOnly, also, chat, acted),
      sendToRoomAt: (coords, t) => this.host.sendToRoom(coords, r(t)), // F-121
      sendToPlayer: (pid, t, chat, attack) => this.host.sendToPlayer(pid, r(t), chat, attack),
      sendToPlayerNoPrompt: (pid, t, chat, attack) => this.host.playerSessions.get(pid)?.sendText(r(t), chat, attack),
      heardActing: (pid, acted) => this.host.heardActing(pid, acted),
      interruptPlayer: (pid, t, attack) => this.interruptPlayer(pid, r(t), attack),
      contextFor: (pid) => {
        const s = this.host.playerSessions.get(pid);
        return s?.player ? this.host.commandContext(s, "") : undefined;
      },
      roomViewed: () => {
        session.occupants?.viewed(session.player!);
        session.roomViewed();
      },
      lookedAt: (target) => { if (avatarsOn()) session.send({ type: "lookAt", name: target.name.trim(), look: othersLook(target, this.host.gameData) }); },
      statusShown: (view) => session.send({ type: "statSheet", ...statSheetOf(view) }),
      shopShown: (frame) => session.send(frame),
      bankShown: (frame) => session.send(frame),
      spellsShown: (frame) => session.send(frame),
      args,
      openStatEditor: () => this.host.sendStatEditor(session),
      sendPrompt: () => session.sendPrompt(),
      saveNow: (p, durable) => (durable ? this.host.playerDb?.savePlayerNow(p) : this.host.playerDb?.savePlayer(p)), // SYS-persistence/event-saves
      savedCharacters: this.host.playerDb ? { all: () => this.host.playerDb!.loadRowsInExpChainOrder().map(rowToPlayer), save: (p) => this.host.playerDb!.saveGangFields(p) } : undefined,
      askDisband: (question) => {
        session.sendPartial(question);
        session.disbandPending = true; // SUBST_DISBAND (commands/gang.ts answerDisband)
      },
    };
  }

  /**
   * The entry's room display (`ljngame_sttrou` `display_room_desc(usrnum, verbose, 0, -1, 0)`): the room as LOOK
   * shows it, with no looking-around line to the room (live s170: a player in the entry room sees only the game-wide
   * entered-the-Realm line). SYS-quit-reroll-disconnect/entry-room-silent.
   */
  execLook(session: Session): void {
    if (!session.player) return;
    this.host.dispatcher.dispatch("look", {
      player: session.player,
      world: this.host.world,
      rng: this.host.rng,
      gameData: this.host.gameData,
      send: (t) => session.sendText(t),
      sendToRoom: () => {},
      sendToRoomAt: (coords, t) => this.host.sendToRoom(coords, t), // F-121
      sendToPlayer: (pid, t) => this.host.sendToPlayer(pid, t),
      sendToPlayerNoPrompt: (pid, t) => this.host.playerSessions.get(pid)?.sendText(t),
      heardActing: (pid: number, acted: readonly number[]) => this.host.heardActing(pid, acted),
      contextFor: (pid) => {
        const s = this.host.playerSessions.get(pid);
        return s?.player ? this.host.commandContext(s, "") : undefined;
      },
      roomViewed: () => {
        session.occupants?.viewed(session.player!);
        session.roomViewed();
      },
      lookedAt: (target) => { if (avatarsOn()) session.send({ type: "lookAt", name: target.name.trim(), look: othersLook(target, this.host.gameData) }); },
      statusShown: (view) => session.send({ type: "statSheet", ...statSheetOf(view) }),
      shopShown: (frame) => session.send(frame),
      bankShown: (frame) => session.send(frame),
      spellsShown: (frame) => session.send(frame),
    });
  }

  /** `CommandContext.heardActing`: a per-recipient room line showed `acted` in the room (party-sneak-member-seen-acting). */
  heardActing(pid: number, acted: readonly number[]): void {
    const occ = this.host.playerSessions.get(pid)?.occupants;
    if (occ) for (const id of acted) if (id !== pid) occ.heardActing(`p:${id}`);
  }

  broadcastToRoom(
    player: Player,
    text: string,
    excludeSelf?: boolean,
    level = 0,
    sightOnly = false,
    alsoExclude?: number,
    chat?: ChatTag,
    acted?: readonly number[],
  ): void {
    const room = this.host.world.getRoom(player.room);
    if (!room) return;
    const listeners: Session[] = [];
    for (const pid of room.players) {
      if (excludeSelf && pid === player.id) continue;
      if (alsoExclude !== undefined && pid === alsoExclude) continue;
      const s = this.host.playerSessions.get(pid);
      // `_TELL_ROOM` level filter (SET MESSAGES) and TRB_SIGHT (`sightOnly`: the line describes something seen, so a blinded listener,
      // ST_BLIND, is skipped): per recipient, and the actor is a recipient like any other unless excluded (`tell_room`
      // tests only the two except slots, then the room, blindness and message level). No vanilla call site with a level or TRB_SIGHT
      // leaves the actor unexcluded, so every such caller passes excludeSelf (SYS-host-services/tell-room-actor-filter census).
      if (s?.player && !hearsRoomLine(s.player, level, sightOnly)) continue;
      if (s) listeners.push(s);
    }
    // SYS-platform-beta/party-sneak-member-seen-acting (owner s706, fix A; ADR-0021): a line its call site marks as showing
    // players acting (`acted`: the actor, and a target the line prints as present) shows each listener they are here, so a
    // listener whose panel held them back (a quiet sneak-in) lists them at the next settle. Ids only, never the text: a name
    // inside said, emoted or scripted text lists nobody. A site that can't say who acted passes none.
    if (acted?.length) for (const s of listeners) if (s.occupants) for (const id of acted) if (id !== s.player?.id) s.occupants.heardActing(`p:${id}`);
    // load-crowd-listener-prompt-sync: each listener's panel syncs wait for the sweep after the command or at the tick end.
    tellListeners(this.host.prfCarry, listeners, (s) => {
      // a chat tag here means words `player` typed (say, talk)
      if (chat && s.player && !hearsChat(s.player, player)) return;
      s.sendText(text, chat);
      s.sendPrompt(undefined, true);
    });
  }

  /**
   * `set interrupt` (F-267): btuxmt(line + prompt), btucli (the typed line is dropped: the client clears its input), and
   * btuinj(CRSTG), so the host's next pass hands the module an empty line (: the room for a full status line
   * else a prompt). The empty input runs once the current command has finished, as the host's next pass does.
   */
  private interruptPlayer(playerId: number, text: string, attack?: boolean): void {
    const s = this.host.playerSessions.get(playerId);
    if (!s) return;
    s.sendText(text, undefined, attack);
    s.sendPrompt();
    s.clearInput();
    queueMicrotask(() => {
      if (this.host.playerSessions.get(playerId) !== s || !s.player) return;
      this.runEmptyLine(s);
    });
  }

  /** The host hands the module an empty input line: the brief room for a full status line, else the prompt. */
  runEmptyLine(s: Session): void {
    if (!s.player) return;
    if (s.inputHold) s.inputHold.push("");
    else {
      s.inactiveMark = false; // `_EXECUTE_INPUT`, as for a typed line
      this.host.world.touchRoom(s.player.room);
      this.host.cmds.handleCommand(s, "");
      this.host.syncOccupants({ actor: s, line: "" });
    }
  }

  sendToPlayer(playerId: number, text: string, chat?: ChatTag, attack?: boolean): void {
    const s = this.host.playerSessions.get(playerId);
    if (s) {
      s.sendText(text, chat, attack);
      s.sendPrompt();
    }
  }
}
