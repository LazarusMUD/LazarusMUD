import { useEffect, useState } from "react";
import type { ChatFeed } from "../chat/feed.js";
import { gameOptionsFromLine, type GameOptionState } from "./gameOptions.js";

/**
 * SYS-platform-beta/v15-player-options (S2): what the game last printed about this character's `set` switches, folded from every
 * plain game line (PROFILE rows and SET replies, `gameOptionsFromLine`). Held in memory only, per character: the game is the
 * record, and the Game Options place asks with `profile` when it opens. Another character starts from nothing known.
 */
export function useGameOptions(feed: ChatFeed, character: string): GameOptionState {
  const [held, setHeld] = useState<{ character: string; state: GameOptionState }>({ character, state: {} });
  const state = held.character === character ? held.state : {};
  useEffect(() => feed.subscribe((e) => {
    if (e.kind !== "line") return;
    const got = gameOptionsFromLine(e.text);
    if (got) setHeld((h) => ({ character, state: { ...(h.character === character ? h.state : {}), ...got } }));
  }), [feed, character]);
  return state;
}
