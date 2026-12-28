import type { ReactNode } from "react";
import type { IconSet } from "./types.js";

/**
 * Icon shapes from mockup v2, one per catalog `icon` id plus the character sigil. The three
 * launch skins share the shapes and differ in stroke; a skin may also ship its own set.
 */
const PATHS: Readonly<Record<string, ReactNode>> = {
  look: <><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></>,
  inventory: <><path d="M8 7V6a4 4 0 0 1 8 0v1" /><path d="M5 8h14l-1.2 11.2A2 2 0 0 1 15.8 21H8.2a2 2 0 0 1-2-1.8z" /></>,
  stats: <><path d="M6 3h9l3 3v15H6z" /><path d="M9 10h6M9 14h6M9 18h3" /></>,
  who: <><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.8-3.4 3.2-5 6-5s5.2 1.6 6 5" /><path d="M16 5.5a3 3 0 0 1 0 5.6M18 14c1.6.7 2.6 2.3 3 5" /></>,
  rest: <path d="M20 15A8 8 0 1 1 9 4a6.5 6.5 0 0 0 11 11z" />,
  search: <><path d="M4 20l6-6" /><circle cx="14" cy="10" r="5" /><path d="M14 7.5v5M11.5 10h5" /></>,
  attack: <><path d="M14.5 4H20v5.5L10 19.5 4.5 14z" /><path d="M4 20l3-3M7.5 13.5l3 3" /></>,
  backstab: <><path d="M19 5L9 15M15 5h4v4" /><path d="M9 15l-3.5 1 1-3.5" /><path d="M4 20l2.5-2.5" /></>,
  sneak: <><path d="M7 18c0-2 1-3 2.5-3S12 16 12 18M12 14c0-2 1-3 2.5-3S17 12 17 14" /><circle cx="7" cy="10" r="1" /><circle cx="17" cy="7" r="1" /></>,
  hide: <><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" /><path d="M4 4l16 16" /></>,
  stepback: <path d="M19 12H5m6-6-6 6 6 6" />,
  /** Shop (v15-shop-button): an awning over a shopfront with a door. */
  shop: <><path d="M4 9l1.5-5h13L20 9z" /><path d="M5.5 9v11h13V9" /><path d="M10 20v-5h4v5" /></>,
  coins: <><ellipse cx="12" cy="7" rx="6" ry="2.5" /><path d="M6 7v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V7" /><path d="M6 11v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-4" /></>,
  /** The action bar's gear (Arrange the Actions): a hub in a ring with eight teeth. */
  gear: <><circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="6.3" /><path d="M12 2.8v2.9M12 18.3v2.9M2.8 12h2.9M18.3 12h2.9M5.5 5.5l2 2M16.5 16.5l2 2M5.5 18.5l2-2M16.5 7.5l2-2" /></>,
  /** Layout editor frame controls (§7.1): drag handle, collapse, expand, hide. */
  grip: <><circle cx="9" cy="6" r="1.3" /><circle cx="15" cy="6" r="1.3" /><circle cx="9" cy="12" r="1.3" /><circle cx="15" cy="12" r="1.3" /><circle cx="9" cy="18" r="1.3" /><circle cx="15" cy="18" r="1.3" /></>,
  collapse: <path d="M6 9l6 6 6-6" />,
  expand: <path d="M9 6l6 6-6 6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  /** The terminal's Scroll to Bottom chevron (client-backscroll-indicator): a double chevron pointing down. */
  latest: <path d="M6 7l6 6 6-6M6 13l6 6 6-6" />,
  /** The character sigil: a plain crest, the same for every class (the client derives nothing from class). */
  sigil: <><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M12 8l1.2 2.6 2.8.3-2.1 1.9.6 2.8L12 14.2 9.5 15.6l.6-2.8L8 10.9l2.8-.3z" /></>,
};

export interface IconStroke {
  width: number;
  cap: "round" | "square";
  join: "round" | "miter";
}

/** Builds an icon set from the shared shapes. Stroke follows `currentColor`. */
export function iconSet({ width, cap, join }: IconStroke): IconSet {
  return Object.fromEntries(
    Object.entries(PATHS).map(([id, body]) => [
      id,
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={width}
        strokeLinecap={cap}
        strokeLinejoin={join}
        aria-hidden="true"
      >
        {body}
      </svg>,
    ]),
  );
}
