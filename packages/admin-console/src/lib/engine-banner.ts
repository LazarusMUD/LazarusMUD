// SYS-platform-beta/console-instant-reads (R9, owner terms 1 and 4): what the console says while its fast channel to the
// game server is away. Pages keep what they last read; the banner says why it may be out of date.
import type { ContainerView } from "./types";
import type { EngineChannel, PendingRow } from "./store";

export interface EngineBanner { text: string; tone: "warn" | "info"; grey: boolean }

/**
 * `stopping`/`down`: the game server is restarting (or stopped), so the page greys and keeps its last data.
 * `replaced`: another console took the channel; this one falls back to the slower way, pages still work.
 * `refused`: what answers is not this console's game server, or an older one; every call is the slower way, pages still work.
 * `up`, `off` (no channel: every call is the old, slower way) or unknown: nothing to say.
 */
export function engineBanner(engine: EngineChannel | null, c: ContainerView | null): EngineBanner | null {
  if (engine === "replaced") {
    return { text: "The console is open in another window, so this window now updates more slowly.", tone: "info", grey: false };
  }
  if (engine === "refused") {
    return {
      text: "The console has no direct connection to the game server, so pages update more slowly. If the two run different versions, apply the update or restart the console.",
      tone: "info", grey: false,
    };
  }
  if (engine !== "stopping" && engine !== "down") return null;
  if (c?.available && c.exists && c.running === false) {
    return { text: "The game server is stopped, so pages show what they last read.", tone: "warn", grey: true };
  }
  return { text: "Game server restarting, reconnecting…", tone: "warn", grey: true };
}

/** The pending bar's words: the writes the game server accepted and has not finished yet, counted (main s511: no
 *  queue numbers or CLI words; the Queue card has the detail). */
export const pendingText = (rows: PendingRow[]): string =>
  `The game server is applying ${rows.length === 1 ? "a change" : `${rows.length} changes`}. Pages update when it is done.`;
