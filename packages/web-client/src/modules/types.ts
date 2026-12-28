import type { RefObject } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomTracker } from "../stream/room-tracker.js";
import type { PanelView, Zone } from "../layout/registry.js";

/** What every module receives (client-ui-spec §4.3). It sends only catalog commands or a direction. */
export interface ModuleProps {
  state: GameState;
  zone: Zone;
  send(command: string): void;
  roomTracker: RefObject<RoomTracker | null>;
  /** The Stream Tap's lines (debug module only). */
  tap: { lines: string[]; clear(): void };
  /** The signed-in account name, shown until `st` has given the character's. */
  username: string;
  /** Set on the Online frame while it holds more than the list: the tabs, and which is shown (owner s528). */
  panel?: { views: readonly PanelView[]; view: PanelView; setView(v: PanelView): void };
  /** Puts a line on the command line unsent (the Vellum phone's leaves only): Party's Look and Telepath (V's `a-party`). */
  write?(line: string): void;
}
