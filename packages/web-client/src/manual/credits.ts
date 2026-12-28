import type { ManualSection } from "./types.js";

/**
 * vellum-art-plates (main s779: the tab tiles ship with their credit): the client's third-party art and fonts, credited where a
 * player can read them. Sources: public/vellum/CREDITS.md (tabs, keys, name marks, Place goods; CC BY 3.0), skins/vellum/fonts/FONTS.md (SIL OFL 1.1),
 * brand/glyph/LICENSE-afterglyph.txt (MIT). A new third-party asset adds its line here in the same change; credits.test.ts
 * fails when a CREDITS.md drawing is missing here.
 */
const CC_BY = "They are under the Creative Commons Attribution 3.0 license (creativecommons.org/licenses/by/3.0).";

export const CREDITS: ManualSection = {
  id: "credits",
  title: "Credits",
  summary: "Who made the pictures, fonts and animated banner the client uses.",
  blocks: () => [
    { kind: "p", text: "The pictures and fonts below are the Lazarus look's. The Original look uses none of them." },
    { kind: "h", text: "Book Tab Pictures" },
    // public/vellum/CREDITS.md: icons/pewter, icons/chalk (tab-*)
    { kind: "p", text: `The pictures on the book's tabs are based on icons by Lorc and Delapouite from game-icons.net. ${CC_BY} They were repainted as tiles, with new colours and shading.` },
    { kind: "list", items: [
      "Place: position-marker by Delapouite",
      "Character: abdominal-armor by Delapouite",
      "Shop: shop by Delapouite",
      "Spell Book: spell-book by Lorc",
      "Map: treasure-map by Lorc",
      "Party: team-idea by Delapouite",
      "Manual: help by Delapouite",
      "Settings: cog by Lorc",
      "Chat: chat-bubble by Delapouite",
    ] },
    { kind: "h", text: "Key Icons" },
    // public/vellum/CREDITS.md: icons/<set>/key-*
    { kind: "p", text: `The pictures on Action Bar keys are based on icons by Lorc, Delapouite, Zeromancer and Carl Olsen from game-icons.net. ${CC_BY} They were painted on coloured grounds, with new colours and shading.` },
    { kind: "list", items: [
      "By Lorc: crossed-swords, bolt-spell-cast, thor-hammer, angel-wings, checked-shield, sunbeams, ringing-bell, bubbling-flask, campfire, semi-closed-eye, magnifying-glass",
      "By Lorc: grab, droplets, snowflake-2, focused-lightning, drop, padlock, crystal-ball, vortex, claw-slashes, potion-ball, swap-bag",
      "By Lorc: quill-ink, scroll-unfurled, open-book, strong, locked-chest, plain-dagger, footprint, hood, return-arrow",
      "By Delapouite: two-coins, trail, character, shop",
      "By Zeromancer: heart-plus",
      "By Carl Olsen: flame",
    ] },
    { kind: "h", text: "Name Marks" },
    // public/vellum/CREDITS.md: icons/<set>/tok-*
    { kind: "p", text: `The small shields and rounds beside names in the book are based on icons by Lorc and Delapouite from game-icons.net. ${CC_BY} They were painted on shields and rounds, with new colours and shading.` },
    { kind: "list", items: [
      "By Lorc: broadsword, holy-symbol, daggers, crystal-wand, fleur-de-lys, paw-print, trefoil-lily",
      "By Delapouite: lyre",
    ] },
    { kind: "h", text: "Place Pictures" },
    // public/vellum/CREDITS.md: plates/
    { kind: "p", text: `The Place leaf's picture of where you stand was drawn for LazarusMUD. The goods in three of them are redrawn from icons on game-icons.net. ${CC_BY}` },
    { kind: "list", items: [
      "Shop: closed-barbute, light-helm, metal-boot by Delapouite; horned-helm, visored-helm, mail-shirt, gauntlet, mailed-fist by Lorc; armored-pants by Irongamer; round-shield by Willdabeast",
      "Bank: scales by Lorc",
      "Trainer: broadsword by Lorc; flanged-mace by Delapouite; round-shield by Willdabeast",
    ] },
    { kind: "h", text: "Fonts" },
    // skins/vellum/fonts/FONTS.md
    { kind: "p", text: "The book uses three fonts under the SIL Open Font License 1.1 (openfontlicense.org):" },
    { kind: "list", items: ["Grenze by The Grenze Project Authors", "Vollkorn by The Vollkorn Project Authors", "IBM Plex Mono by IBM Corp."] },
    { kind: "h", text: "Animated Banner" },
    // brand/glyph/LICENSE-afterglyph.txt
    { kind: "p", text: "The animated banner uses afterglyph by winchxyz, under the MIT license." },
  ],
};
