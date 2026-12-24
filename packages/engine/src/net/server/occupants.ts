/**
 * The settle pass: each player's room, online and party panels, after a command and at each tick's end.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import type { OnlineMessage } from "@lazarus/protocol/messages";
import { metrics } from "@lazarus/protocol/metrics";
import { partyView } from "../../commands/party.js";
import { classTitleOf, whoEntries } from "../../commands/who.js";
import type { Subsystem } from "../../loop.js";
import { playCounts } from "../../platform/playCounts.js";
import { roomKey } from "../../types/templates.js";
import type { Session } from "../session.js";
import { recordScopeMiss, SAMPLE_EVERY, SHADOW_ALWAYS } from "../settleScope.js";
import { SettleSweep } from "../settleSweep.js";
import type { GameServer } from "../server.js";

/** The GameServer members OccupantsSync reaches (state stays on GameServer). */
export type OccupantsSyncHost = Pick<GameServer,
  | "gameData"
  | "playerSessions"
  | "syncOccupants"
  | "world"
>;

export class OccupantsSync {
  constructor(private readonly host: OccupantsSyncHost) {}

  /**
   * Re-send each in-game player's `occupants` view if it changed (client-ui-spec §6.4). A room
   * broadcast's prompt can run before the world mutation it announces (a mover's "just left" goes
   * out before its room changes), so the view is also synced once the world has settled: after
   * each command and at the end of each tick. Only changes are sent.
   */
  syncOccupants(after?: { actor: Session; line: string }): void {
    // SYS-platform-beta/who-autorefresh: the Adventurers list rides the same settle points (enter, leave,
    // hang-up, death, a level's new title all show up here without a hook at each site).
    // SYS-platform-beta/perf-party-online-scope: after a command the list is rebuilt only when the roster changed; a title or
    // reputation word a command changed shows at the tick-end sweep (<= 1 s, a panel refresh, ADR-0021).
    if (!after || this.onlineCache?.stamp !== this.host.world.rosterStamp) {
      const players = whoEntries(this.host.world.allPlayers(), classTitleOf(this.host.gameData)).map(({ word, name, title, bot }) => ({ word, name, title, ...(bot ? { bot } : {}) }));
      this.onlineCache = { stamp: this.host.world.rosterStamp, players, key: JSON.stringify(players) };
    }
    const { players: online, key: onlineKey } = this.onlineCache!;
    if (playCounts.enabled) this.countVisits(after?.actor);
    // SYS-platform-beta/perf-settle-scope (settleScope.ts): after a command, only the panels whose view may have changed.
    const touched = this.host.world.takeTouchedRooms();
    let scope: Set<Session> | null = null;
    if (after) {
      scope = new Set([after.actor]);
      for (const r of touched) for (const id of r.players) {
        const s = this.host.playerSessions.get(id);
        if (s) scope.add(s);
      }
      for (const [, s] of this.host.playerSessions) if (s.framed) scope.add(s);
    }
    // PERF-1: one room index + light/see-hidden memo for the whole sweep; a few sessions read their rooms one by one.
    const sweep = new SettleSweep(this.host.world, this.host.gameData, scope && scope.size <= 8 ? "rooms" : "world");
    const shadow = scope !== null && (SHADOW_ALWAYS || ++this.scopeSweeps % SAMPLE_EVERY === 0);
    let checked = 0;
    for (const [, s] of this.host.playerSessions) {
      if (!scope || scope.has(s)) s.syncOccupants(sweep);
      else if (shadow) {
        checked++;
        if (s.occupantsStale(sweep)) {
          metrics.count("panel_scope_miss", 1);
          recordScopeMiss({ player: s.player?.name ?? "?", room: s.player ? roomKey(s.player.room) : "?", line: after!.line });
          s.syncOccupants(sweep);
        }
      }
      // A listener's prompt left its other panels for here (load-crowd-listener-prompt-sync). A listener got a frame, so it is
      // in an after-command scope and its occupants settled just above.
      s.flushPanels();
      s.syncOnline(online, onlineKey);
      // SYS-platform-beta/client-group-panel: members' H%/M% move on the tick, joins and leaves on a command; both settle here.
      // perf-party-online-scope: after a command only the scoped sessions (invite/join/disband reach players in the actor's
      // room); anyone else's party panel catches up at the tick-end sweep.
      if (s.player && (!scope || scope.has(s))) s.syncParty(partyView(this.host.world, this.host.gameData, s.player));
      // Queued lines and delayed moves finish on the tick; this runs last in it (createOccupantsSubsystem).
      s.syncDone();
    }
    if (checked && !SHADOW_ALWAYS) metrics.count("panel_scope_checked", checked);
    for (const [, s] of this.host.playerSessions) s.framed = false;
  }
  private scopeSweeps = 0;

  /**
   * SYS-platform-beta/editor-telemetry-map (design §19.1): a person's character seen in a room other than the one it was last
   * seen in made a visit. Read at the settle points (each tick's end: everyone; after a command: its actor), so every way in
   * counts (walk, teleport, text exit, quest move, respawn) without a hook in each move path.
   */
  private countVisits(actor: Session | undefined): void {
    const look = (s: Session): void => {
      const p = s.player;
      if (!p || s.bot || p.bot) return;
      const last = this.visitSeen.get(p);
      if (last && last.map === p.room.map && last.x === p.room.x && last.y === p.room.y && last.z === p.room.z) return;
      this.visitSeen.set(p, { map: p.room.map, x: p.room.x, y: p.room.y, z: p.room.z });
      playCounts.visit(p.room);
    };
    if (actor) look(actor);
    else for (const [, s] of this.host.playerSessions) look(s);
  }
  private visitSeen = new WeakMap<object, { map: number; x: number; y: number; z: number }>();
  private onlineCache: { stamp: number; players: OnlineMessage["players"]; key: string } | null = null;

  /** Registered last, so it sees the tick's final state. */
  createOccupantsSubsystem(): Subsystem {
    return { name: "occupants", cadence: 1, update: () => this.host.syncOccupants() };
  }
}
