import type { ManualSection } from "./types.js";
import { GAME_OPTIONS_LAZARUS } from "./lazarus.js";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";

/**
 * Section 9 of the client manual (SYS-platform-beta/client-manual). Every claim, and the code that does it:
 * - what the server keeps for you, and its names for the parts: storage/serverSettings.ts `PARTS` (scope per part) and
 *   `PART_LABELS` (the words the player sees in the "too large" notice). Character parts: profile, runner, paths, travel,
 *   actions, danger, found, quest, death, gear, yields, prices. Account parts: loops, keybinds, ranks, onboarding, mapStyle,
 *   interface, actionMode, vellum (vellum-prefs-server-sync: the interface choice, Action Mode, the book's Pages, Damage in the
 *   Margin and what its Place page shows).
 * - a new device takes the server's copy; a change this device made and the server has not confirmed is sent:
 *   serverSettings.ts header comment + `SettingsSync.start`. A change goes after a short pause: `SEND_DELAY_MS`.
 * - a part the server will not keep (too large) stays on this device and a message is added: `refusedNoticeText` (shown in
 *   the Notices list, `notices.add` in serverSettings.ts).
 * - this-device-only: skin (skins/storage.ts `skinKey`, browser storage per account), app icon (brand/appIcon.ts `ICON_KEY`),
 *   Show avatars (avatar/shown.tsx `avatarsKey`), screen layout (layout/saved.ts `layoutKey`). None of them is in `PARTS`.
 * - Copy from chips, their title text, Undo and "Copied from X.": components/SettingsCards.tsx `PresetBar`;
 *   what is copied: nav/useTravel.ts `copyFrom` (nav/travelStore.ts `copiedProfile`), sources `copySources` (the account's other characters).
 * - Menu button and its Settings row (a phone's menu is a panel): components/GameMenu.tsx, layout/PhoneScreen.tsx; the panel: components/SettingsMenu.tsx.
 * - Signed-in devices card, its rows and buttons: components/AccountPanel.tsx ("Signed-in devices"); the label is the browser
 *   and system: engine net/accountSettings.ts `deviceLabel`; the Sign out replies: engine net/server.ts `revokeDevice`,
 *   `signOutOthers`. "Sign out everywhere else" shows only when there is another device (`others > 0`). Either hangs up a
 *   character in the game on that device (engine `hangUpRevoked`, SYS-platform-beta/auth-live-sessions-on-revoke).
 * - Interface: Original / Lazarus (v15-opt-in-switch; offered to every player since v15-ship-open, s748): the Settings row
 *   components/SettingsMenu.tsx (`aria-label="Interface"`); Lazarus the default since owner 2026-12-17 (interface/mode.ts `DEFAULT_INTERFACE`); kept on the
 *   server per account (`interfaceKey`, the `interface` part), apart from the theme (skins/storage.ts `skinKey`). What Lazarus adds: Action Bars
 *   in the Actions panel's place (interface/ActionBars.tsx), the book (interface/vellum/, vellum-retire-15; its own colours: skins/vellum/vellumSkin.ts), screens such as the Pack and the Stat Sheet (interface/PackScreen.tsx, StatSheet.tsx), the Verb Ring
 *   on a name (interface/VerbRing.tsx). Its own manual text shows only while it is in use (`ManualContext.lazarus`).
 */
export const SETTINGS_AND_DEVICES: ManualSection = {
  id: "settings-and-devices",
  title: "Settings and Devices",
  summary: "What follows you from device to device, what stays put, copying settings, and signing devices out.",
  blocks: (ctx) => [
    { kind: "p", text: "You can play the same account on a phone and a computer. This part says what goes with you." },
    { kind: "h", text: "What Follows You" },
    { kind: "p", text: "The server keeps these, so they are there when you sign in on another device. These belong to one character:" },
    {
      kind: "list",
      items: [
        "Automation settings",
        "Loop runner settings",
        "Saved paths",
        "Travel settings and pins",
        "Actions and Action Bars",
        "Danger rooms",
        "Secret exits you found",
        "Quest steps Travel has seen you reach",
        "Door keys you have seen monsters drop",
        "Your death marker and the gear you wore",
        "Loop run results",
        "Shop prices from appraising or selling, used to value loot",
      ],
    },
    { kind: "p", text: "These belong to your whole account:" },
    { kind: "list", items: ["Saved loops", "Keyboard shortcuts", "Group ranks", "Whether you saw the tour", "Whether the large map is Flat or Angled", "Your interface, Original or Lazarus", "Action Mode", "The book's Pages, Margin, the height of its chat, and the picture or map on its Place page"] },
    { kind: "h", text: "What Stays on One Device" },
    { kind: "p", text: "These are saved in each device's browser. Set them again on each device:" },
    { kind: "list", items: ["Your theme", "The app icon", ...(AVATARS_AVAILABLE ? ["Show Avatars (when the server has avatars)"] : []), ctx.lazarus ? "Your screen layout" : "Your screen layout from Edit Layout (on a computer)"] },
    ...(AVATARS_AVAILABLE ? [{ kind: "see", id: "avatars", text: "Avatars" } as const] : []),
    { kind: "h", text: "Original or Lazarus" },
    { kind: "p", text: "The client has two interfaces. Lazarus is the one you start with. It lays the screen out as an open book, with Action Bars in place of the Actions panel. It opens screens such as the Pack and the Stat Sheet. It shows a Verb Ring when you click a name." },
    { kind: "p", text: "To switch, open the menu, then Settings, and choose Original or Lazarus for Interface, under Look. You can switch back at any time. Your theme stays as it is for Original. The book has its own colours." },
    { kind: "p", text: "While you use Lazarus, this manual adds the parts that only Lazarus has." },
    { kind: "h", text: "When a Setting Is Too Large" },
    { kind: "p", text: "If a part is too large for the server to keep, it stays on this device and a message under Notices tells you. Delete paths, loops, Actions, or keyboard shortcuts you no longer use to make it fit." },
    { kind: "see", id: "messages", text: "Notices and Support" },
    { kind: "h", text: "Copying Settings Between Characters" },
    { kind: "p", text: "Open the menu, then Settings, then Automation. Copy From shows only when another of your characters has settings." },
    { kind: "devices", phone: "Copy From is a row above the cards with their names.", desktop: "Copy From… at the top of the window opens a list of their names." },
    { kind: "p", text: "Press a name to copy that character's settings, monster rules, and item list to this one. The copy leaves out spells this character can't cast and replaces what this character had. Press Undo to put it back; it stays until you change a setting." },
    { kind: "see", id: "auto-combat", text: "Auto-Combat" },
    { kind: "h", text: "Signed-In Devices" },
    { kind: "p", text: "Open Account on the character list (on a phone, in its Menu). The Signed-In Devices card lists every device signed in to your account. Yours says This device." },
    { kind: "p", text: "A device where you ticked Keep Me Signed In on This Device shows a line such as Kept signed in until Dec 22. After that day it asks for your password again. Using the device moves the date later, but never past 90 days from when you last typed your password." },
    { kind: "p", text: "Press Sign Out beside a device to sign it out, or Sign Out Everywhere Else for all the others. A character in the game on that device is disconnected." },
    { kind: "p", text: "Sign Out Everywhere Else also ends Keep Me Signed In on this device. You stay signed in for now; tick it again the next time you sign in." },
    ...(ctx.lazarus ? GAME_OPTIONS_LAZARUS : []),
    { kind: "see", id: "account", text: "Your Account" },
  ],
};
