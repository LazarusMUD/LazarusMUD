import type { ReactNode } from "react";

/**
 * SYS-platform-beta/vellum-character-tab-look (owner pick D): one line drawing a body slot, by the Pack screen's slot areas
 * (PackScreen.tsx `slotArea`). By slot, never by item: nothing here guesses what an item looks like. 24 viewBox, currentColor.
 */
const SLOT_ART: Record<string, ReactNode> = {
  head: <><path d="M5 14a7 7 0 0 1 14 0v6h-4.5v-6h-5v6H5z" /><path d="M12 3.5V11M5 14h4.5M14.5 14H19" /></>,
  neck: <><path d="M5.5 3.5c0 6.5 2.8 9.5 6.5 9.5s6.5-3 6.5-9.5" /><path d="M12 13l3 3.5-3 4-3-4z" /></>,
  ears: <><path d="M14.5 5.8a5 5 0 1 1-5 0" /><path d="M12 3v2.5M12 15.2v1.6M12 16.8l2 4h-4z" /></>,
  arms: <><path d="M8 3.5l8.5 1L15.5 20l-6 .5z" /><path d="M8.4 8.2l7.8.6M9.2 15.8l6.6-.3" /></>,
  torso: <><path d="M8 3.5c1.2 2.4 6.8 2.4 8 0l4.2 2.8L18 11v9H6v-9L3.8 6.3z" /><path d="M12 8.5V20M6.5 12.5c2 1.6 3.8 1.6 5.5.3 1.7 1.3 3.5 1.3 5.5-.3" /></>,
  back: <><path d="M9 3.5h6l4.5 16.5c-4-1.8-11-1.8-15 0z" /><path d="M9 3.5c.5 2.6 5.5 2.6 6 0M10.3 8.5L9.3 18.5M13.7 8.5l1 10" /></>,
  hands: <><path d="M8 20.5v-5.5L5.3 11.3l1.7-1.2L9 12V5.5h2V11h.8V4.3h2V11h.8V5.5h2V15l-1.6 5.5z" /><path d="M8 17.5h7.8" /></>,
  waist: <><path d="M2.5 9.5h19v5.5h-19z" /><rect x="9" y="7.5" width="6" height="9.5" rx="1" /><path d="M12 12.2h4" /></>,
  wrist: <><ellipse cx="12" cy="9" rx="7.5" ry="3.2" /><path d="M4.5 9v6c0 1.8 3.4 3.2 7.5 3.2s7.5-1.4 7.5-3.2V9" /><path d="M8 13.3v3.5M12 13.8v3.6M16 13.3v3.5" /></>,
  fing: <><circle cx="12" cy="15" r="5.7" /><circle cx="12" cy="15" r="3.7" /><path d="M9 6.2L10.5 3.5h3L15 6.2l-3 3.1z" /></>,
  legs: <><path d="M6.5 3.5h11L18.5 20.5h-4.3L12 10l-2.2 10.5H5.5z" /><path d="M6.3 7h11.4M6 14.5h4.6M13.4 14.5H18" /></>,
  feet: <><path d="M8 3.5h6.5V13l5 3.3c.8.5 1 1.5 1 3.2H6.5V13z" /><path d="M6.5 17h13.6M8 6.5h6.5" /></>,
  wpn: <><path d="M20.5 3.5l-.7 4L10.5 16.8l-3.3-3.3L16.5 4.2z" /><path d="M5.2 11.5l7.3 7.3M8 16l-4.5 4.5" /></>,
  off: <><path d="M12 3l7.5 2.5v6c0 4.5-3.2 7.7-7.5 9.7-4.3-2-7.5-5.2-7.5-9.7v-6z" /><path d="M12 3v18M4.7 10.5h14.6" /></>,
  ready: <><path d="M8 9h8v9H8zM7 20.5h10M9 9V7.3h6V9M10 7.3a2 2.5 0 0 1 4 0" /><path d="M12 11.3c1.8 2 1.5 4.2 0 4.7-1.5-.5-1.8-2.7 0-4.7z" /></>,
  worn: <><circle cx="12" cy="12" r="8.5" /><path d="M12 6.5l1.6 3.9 3.9 1.6-3.9 1.6L12 17.5l-1.6-3.9L6.5 12l3.9-1.6z" /></>,
};

/** A slot with no drawing of its own (Worn, or one the world adds) takes the star. */
export function SlotArt({ area }: { area: string | null }) {
  return <svg className="vl-ch-art" viewBox="0 0 24 24" aria-hidden="true">{SLOT_ART[area ?? "worn"] ?? SLOT_ART.worn}</svg>;
}
