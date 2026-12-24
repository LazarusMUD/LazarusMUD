import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { InterfaceMode } from "./mode.js";

/**
 * The 1.5 screen frame (SYS-platform-beta/v15-screen-frame-desktop, v15-screen-sheet-phone; owner s699 L1 D;
 * client-style-guide §7.1). One screen at a time (Pack, Stat Sheet, Shop, Spell Book later) opens beside the terminal, never
 * over it. Lazarus only: under Original nothing opens and the layout is today's.
 */
export interface OpenScreen {
  /** Stable id (a later row's screen: "pack", "stats", ...). */
  id: string;
  /** The frame's title, a glossary name. */
  title: string;
  /** Fixed content, or drawn from the live game (a screen that follows its frame: the Pack). */
  body: ReactNode | ((env: ScreenEnv) => ReactNode);
  /** The book's tab that shows this in place of a drawing of its own (the Shop key opens the Shop tab); `body` is then unused. */
  leaf?: "shop";
}

/** What a live screen body draws from: the game state, the player's send (commands show in the terminal), the socket for opt-ins. */
export interface ScreenEnv {
  state: GameState;
  send: (command: string) => void;
  ws: WebSocket | null;
  /** Drawn in the phone sheet (a screen may lay out for the phone: the Pack puts Carried first). */
  phone?: boolean;
  /** Puts a line on the command line without sending it (the Vellum book's leaves: the party's Look and Telepath on every device,
   * Buy on the phone's Shop, which reads `phone`); absent elsewhere. */
  write?: (line: string) => void;
}

export interface ScreenState {
  /** The screen in force; always null under Original. */
  open: OpenScreen | null;
  show: (screen: OpenScreen) => void;
  close: () => void;
}

/** The game socket while connected (null otherwise), for a screen's opt-in frames (the Pack's `packNumbers`). */
export const ScreenSocketContext = createContext<WebSocket | null>(null);
export const useScreenSocket = () => useContext(ScreenSocketContext);

export const ScreenContext = createContext<ScreenState>({ open: null, show: () => {}, close: () => {} });
export const useScreen = () => useContext(ScreenContext);

/** What shows: the opened screen only under Lazarus. */
export const shownScreen = (mode: InterfaceMode, open: OpenScreen | null): OpenScreen | null => (mode === "lazarus" ? open : null);

/** Holds the open screen for one interface; switching to Original closes it (all or nothing, owner s699). */
export function ScreenProvider({ mode, initial = null, children }: { mode: InterfaceMode; initial?: OpenScreen | null; children: ReactNode }) {
  const [open, setOpen] = useState<OpenScreen | null>(initial);
  useEffect(() => {
    if (mode !== "lazarus") setOpen(null);
  }, [mode]);
  const close = useCallback(() => setOpen(null), []);
  const value = useMemo(() => ({ open: shownScreen(mode, open), show: setOpen, close }), [mode, open, close]);
  return <ScreenContext.Provider value={value}>{children}</ScreenContext.Provider>;
}

/** The phone terminal's height while a screen's sheet is open (L1 D phone: the real terminal, newest lines). */
export const PHONE_SCREEN_TERMINAL = 150;
