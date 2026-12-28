/**
 * The spotlight tour (client-onboarding, owner s324): steps that point at the real controls. A step whose control is
 * not on screen (avatars off, one character, a phone) is left out, so the tour never points at nothing.
 *
 * Both interfaces give the same steps on each device (vellum-tour-steps). Where Lazarus (the book) keeps a control somewhere
 * else, the step carries a `book` entry with the book's own control. On a phone the book keeps Help and the character buttons
 * inside Menu, so those steps point at Menu and say where the control is (main s809). The book draws no avatar yet
 * (avatar-pack-installer), so the avatar step finds nothing there and is left out, as it is with avatars off.
 */

/** Where a control is: a CSS selector, narrowed to the elements whose text starts with `text`. */
export interface Anchor {
  css: string;
  text?: string;
}

export interface TourStep {
  id: string;
  anchor: Anchor;
  title: string;
  text: string;
  /** The client manual section that says more (SYS-platform-beta/client-manual). */
  manual?: string;
}

interface StepPick {
  anchor: Anchor;
  text: string;
  /** Lazarus (the book): its own control for this step, and its own text where the book keeps the control somewhere else. */
  book?: { anchor: Anchor; text?: string };
}

interface StepDef {
  id: string;
  title: string;
  /** The client manual section that says more; its link shows once the section is written. */
  manual?: string;
  /** Per layout; absent = the step is not part of that layout. */
  desktop?: StepPick;
  phone?: StepPick;
}

/** The book's Menu button on a phone ("…" in the head). */
const BOOK_PHONE_MENU = ".vl-stage .ph-menu > button";

export const STEP_DEFS: readonly StepDef[] = [
  {
    id: "actions",
    manual: "controls",
    title: "Action Bar",
    desktop: { anchor: { css: '[data-module="actions"]' }, text: "Your commands and spells. Press one to send it.", book: { anchor: { css: ".vl-stage .lz-bars" } } },
    phone: { anchor: { css: '[data-module="actions"]' }, text: "Your commands and spells. Tap one to send it.", book: { anchor: { css: ".vlp-keys" } } },
  },
  {
    id: "menu",
    manual: "the-screen",
    title: "Menu",
    phone: {
      anchor: { css: ".ph-menu > button" },
      text: "Travel, Auto-Combat, Settings, and more. The ? button is Help.",
      book: { anchor: { css: BOOK_PHONE_MENU }, text: "Travel, Auto-Combat, Settings, and more." },
    },
  },
  {
    id: "travel",
    manual: "map-and-travel",
    title: "Travel",
    desktop: { anchor: { css: "button.tbtn", text: "Travel" }, text: "Walks you to a room, or repeats a loop." },
  },
  {
    id: "autocombat",
    manual: "auto-combat",
    title: "Auto-Combat",
    desktop: { anchor: { css: ".tbtn[aria-pressed]:not(.char-chip)" }, text: "Fights for you. Press again to stop." },
  },
  {
    id: "map",
    manual: "map-and-travel",
    title: "Map",
    desktop: { anchor: { css: '[data-module="map"]' }, text: "The rooms around you.", book: { anchor: { css: '.vl-ttab[data-leaf="map"]' }, text: "The Map tab shows the rooms around you." } },
    phone: { anchor: { css: ".ph-tabs" }, text: "These tabs open the map and who is here.", book: { anchor: { css: ".vlp-tabs" } } },
  },
  {
    // ux-compass-merge: the desktop's Exits compass. The phone's Move tab is under the "map" step's tabs.
    id: "exits",
    manual: "controls",
    title: "Exits",
    desktop: { anchor: { css: '[data-module="compass"]' }, text: "Lit buttons are the ways out. Press one to walk.", book: { anchor: { css: ".vl-exits" } } },
  },
  {
    id: "avatar",
    manual: "avatars",
    title: "Avatar",
    // avatars-server-toggle: on the avatar itself, so the step is left out while the server or the player has avatars off.
    desktop: { anchor: { css: '[data-module="character"] .c-avatar' }, text: "Settings can hide avatars." },
  },
  {
    id: "here",
    manual: "the-screen",
    title: "Here",
    desktop: { anchor: { css: '[data-module="here"]' }, text: "Who is in the room with you.", book: { anchor: { css: '[data-tour="here"]' } } },
  },
  {
    id: "chips",
    manual: "party",
    title: "Your Characters",
    desktop: {
      anchor: { css: ".char-chips" },
      text: "Press one to switch. Or Alt and a number (Mac: Option).",
      book: { anchor: { css: ".vl-stage .tb-chars" }, text: "Switch here. Or Alt and a number (Mac: Option)." },
    },
    phone: {
      anchor: { css: ".char-chips" },
      text: "Tap one to switch.",
      // the mark is on the menu only while there is more than one character to switch to (GameMenu `chars`)
      book: { anchor: { css: ".vl-stage .ph-menu[data-chars] > button" }, text: "Switch at the top of Menu." },
    },
  },
  {
    id: "settings",
    manual: "settings-and-devices",
    title: "Menu",
    desktop: {
      anchor: { css: 'button[aria-label="Menu"], button[aria-label="Close Menu"]' },
      text: "Settings, Message Sysop, Report a Bug, and this tour.",
    },
  },
  {
    id: "help",
    manual: "words",
    title: "Help",
    desktop: { anchor: { css: 'button[aria-label="Help"]' }, text: "Search the game's help and the manual, or take this tour again." },
    phone: {
      anchor: { css: 'button[aria-label="Help"]' },
      text: "Search the game's help and the manual, or take this tour again.",
      book: { anchor: { css: BOOK_PHONE_MENU }, text: "In Menu: the game's help and the manual. Menu has this tour too." },
    },
  },
];

/** The steps for this layout whose control is on screen; `book` = Lazarus, which takes a step's `book` control where it has one. */
export function tourSteps(phone: boolean, present: (anchor: Anchor) => boolean, defs: readonly StepDef[] = STEP_DEFS, book = false): TourStep[] {
  const out: TourStep[] = [];
  for (const d of defs) {
    const pick = phone ? d.phone : d.desktop;
    if (!pick) continue;
    const anchor = (book && pick.book?.anchor) || pick.anchor;
    const text = (book && pick.book?.text) || pick.text;
    if (present(anchor)) out.push({ id: d.id, anchor, title: d.title, text, ...(d.manual ? { manual: d.manual } : {}) });
  }
  return out;
}
