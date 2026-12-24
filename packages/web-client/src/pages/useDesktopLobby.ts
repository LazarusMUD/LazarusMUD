import { useEffect, useState } from "react";
import { layoutSize, onLayoutSize, type LayoutSize } from "../layout/layoutSize.js";
import { PHONE_MAX_HEIGHT } from "../layout/phone.js";

/**
 * SYS-platform-beta/lobby-hub-phone (owner pick s801, "B"): the character list's computer layout (characters and the Realm side by
 * side) needs LOBBY_DESK_MIN_WIDTH; narrower or shorter screens, touch or not, get the phone hub (a bar at the bottom: Characters,
 * The Realm, Menu). An iPad held sideways is wide enough for the computer layout. No window (a unit test) = the phone hub.
 * The CSS keys on the page's `lobby-desk` / `lobby-phone` class, never on a width, so this line alone moves the switch.
 */
// cap: owner s801: 1000 px wide or narrower, or under 500 px tall, gets the phone hub (two panes side by side need 1001 px)
export const LOBBY_DESK_MIN_WIDTH = 1001;
export const isDesktopLobby = ({ width, height }: LayoutSize): boolean => width >= LOBBY_DESK_MIN_WIDTH && height >= PHONE_MAX_HEIGHT;

const now = (): boolean => typeof window !== "undefined" && isDesktopLobby(layoutSize());

export function useDesktopLobby(): boolean {
  const [desk, setDesk] = useState(now);
  useEffect(() => {
    const on = () => setDesk(now());
    on();
    return onLayoutSize(on);
  }, []);
  return desk;
}
