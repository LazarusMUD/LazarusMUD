import type { ManualSection } from "./types.js";
import { said } from "../copy/gameText.js";

/**
 * Section 8 of the client manual (SYS-platform-beta/client-manual). Every claim, and the code that does it:
 * - The server first (owner s380): avatars appear only when the server has the Avatars switch on and an avatar pack installed;
 *   the client reads `characters.avatars` and `serverOptions.avatars` (avatar/shown.tsx `ServerAvatarsContext`, `useAvatarsOn`),
 *   and a missing field is off. Off: no picture anywhere and no Show Avatars switch in Settings (components/SettingsMenu.tsx).
 * - The switch: Settings, Look, "Show Avatars", off until turned on, kept in this browser per account and not synced to
 *   other devices: components/SettingsMenu.tsx, avatar/shown.tsx (`loadAvatarsShown`, `avatarsKey`; header comment). The Settings
 *   hint and the tour's Avatar step both say off by default: onboarding/tour.ts.
 * - Where they show when on: the Character panel and the phone strip (modules/character.tsx `CharacterModule`, `CharacterStrip`),
 *   each player under Here (modules/room.tsx `HereModule`, `OtherAvatar`), the card after look <player> (avatar/LookCard.tsx,
 *   closes on the × button, on a move (`card.room !== room`) or after `LOOK_CARD_MS`, 20 seconds).
 * - Off: the Character panel shows its icon in place of the picture (modules/character.tsx), Here and the look card show
 *   nothing (room.tsx, LookCard.tsx), and the terminal text is the whole look.
 * - What the picture is drawn from: avatar/look.ts `AvatarLook` (race, class, hair length and colour, eye colour, gender, beard,
 *   worn gear), avatar/gear.ts (`GearLook`: slot, piece, material, colours; a character wearing nothing is drawn in underwear only),
 *   avatar/Avatar.tsx. Another player's picture is what looking at them shows, or a silhouette when the game shows only the shadowy-figure line or a text block: avatar/Avatar.tsx `OtherAvatar`, `Silhouette`; modules/room.tsx comment.
 * - The creation wizard's Customise step (CharacterCreationWizard.tsx `WizardAvatar`, step "stats") offers the same pick.
 * - Original only: your own picture opens "Avatar Look": one choice, Facial Hair (Race Default, None, Stubble, Moustache, Short Beard, Long
 *   beard) and Done; Escape or a press outside closes it; the pick is saved with the character on the server: modules/character.tsx
 *   `PanelAvatar`, avatar/Avatar.tsx `AvatarPicksControls`, `BEARD_LABEL`; CharacterView.tsx `setAvatarPicks` (the avatarCosmetics
 *   message). The clothing colour picks were dropped (look.ts `AvatarPicks` comment).
 * - The character list, the creation wizard and the stat editor draw it whenever the server has avatars: pages/LobbyScreen.tsx (`look &&`),
 *   components/CharacterCreationWizard.tsx, components/StatEditor.tsx; avatar/shown.tsx header comment.
 * - It is cosmetic: avatar/Avatar.tsx header comment (ADR-0021); no command is sent when it is turned on or off.
 */
export const AVATARS: ManualSection = {
  id: "avatars",
  title: "Avatars",
  summary: "The small pictures of characters, what they show, and how to turn them on or off.",
  blocks: (ctx) => [
    { kind: "p", text: "An avatar is a small picture of a character, drawn by the client. It changes nothing in the game." },
    { kind: "p", text: "Avatars appear only when the server has turned them on. If it has not, you see no pictures, and Settings has no Show Avatars switch." },
    { kind: "h", text: "What They Show" },
    { kind: "p", text: "The picture shows your character's race, class, hair, eyes, gender, facial hair, and the gear you wear. A character who wears nothing is drawn in underwear." },
    { kind: "p", text: `Another player's picture shows only what the game shows when you look at them. If the game hides how they look, for example with only ${said("shadowyFigure", "a figure with no details")}, you see a plain silhouette.` },
    { kind: "h", text: "Where They Appear" },
    { kind: "list", items: [
      ...(ctx.lazarus
        ? ["Each other player has a small picture next to their name in Here, on the Place leaf."]
        : ["Your own picture is in the Character panel on a computer, and in the character strip on a phone.", "Each other player has a small picture next to their name in the Here panel."]),
      "When you look at a player, a larger card shows them at the top right of the terminal. It closes with its X button, when you leave the room, or after 20 seconds.",
    ] },
    { kind: "p", text: "The character list and the character creation screens show them whenever the server has avatars, even with Show Avatars off." },
    { kind: "h", text: "Facial Hair" },
    { kind: "p", text: "Facial Hair offers Race Default, None, Stubble, Moustache, Short Beard, and Long Beard. You choose it on the Customise step when you make a character." },
    // avatars-fact-own-picture-lazarus: Lazarus draws no picture of your own, so only Original names the in-game way in
    // (PanelAvatar; the Lazarus way in is SYS-platform-beta/lazarus-avatar-look-entry).
    ...(ctx.lazarus ? [] : [{ kind: "p" as const, text: "In the game, press your own picture to change it. Press Done when you have chosen." }]),
    { kind: "p", text: "The choice is saved with your character, so your other devices show it too." },
    { kind: "h", text: "Turning Them on or Off" },
    { kind: "p", text: "When the server has avatars, they are off until you turn them on. Leaving them off gives the game more room on a small screen." },
    // avatars-fact-menu-glyph: the menu button's glyph differs (three dots on a Lazarus phone with a leaf open: GameMenu.tsx
    // MenuGlyph `more`), so the text names the menu, as the other chapters do.
    // avatars-fact-settings-place: the switch is Show Avatars under Look (the Look group in Original, the Look tab in Lazarus:
    // SettingsMenu.tsx group("Look"), interface/settingsPlaces.ts PLACES).
    { kind: "p", text: "Open the menu, then Settings, and go to Look. Tick Show Avatars to turn them on. Untick it to turn them off. It takes effect at once." },
    { kind: "p", text: "In the game, with them off, you see only what the game text says. This choice stays on the device you made it on, for every character on your account." },
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },
  ],
};
