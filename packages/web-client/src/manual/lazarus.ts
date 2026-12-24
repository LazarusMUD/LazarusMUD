import type { ManualBlock } from "./types.js";

/**
 * SYS-platform-beta/v15-manual-help-target-bar-sets: the manual's text for the Lazarus interface's own features, shown only while
 * that interface is (`ManualContext.lazarus`). Under Lazarus, Controls swaps its two Actions-panel sections for these, and The Screen
 * names Action Bars, the Pack screen and the phone's two rows of keys (owner pick A, s749). Every claim,
 * and the code that does it:
 * - Action Bars hold the keys (the book has no Actions panel, vellum-copy-edit s807); a slot sends one line; the one switch "Locked · Edit Bars" / "Lock Bars", locked by
 *   default (a click only sends): interface/ActionBars.tsx (the head switch), style guide §6 "Action Bars", "Locked · Edit Bars".
 * - Pages (v15-bar-pages-codes, owner pick (d) s730): up to `MAX_PAGES` (4) a bar; the label "2/3" between an up and a down chevron,
 *   up = the page before, down = the next, round the ends; turning sends nothing; Add Page / Remove Page in a bar's tools (unlocked,
 *   press the bar's name), Remove Page takes the page shown and only when it is empty: interface/bars.ts `turnPage`, `addPage`,
 *   `removePage`, `MAX_PAGES`; ActionBars.tsx `PageChevrons`, the bar tools ("Only an empty page can be removed"). The phone's thumb
 *   row shows the chevrons beside a paged bar's keys: ActionBars.tsx `keysRow`.
 * - Bar Sets (v15-bar-sets-pages slice 2, owner picks s733): up to `MAX_SETS` (4); New Set = two empty bars, Copy Set = a copy of
 *   the set shown, both shown at once; Rename 1..`SET_NAME_MAX` (20) characters, unique ignoring case ("Another set has that
 *   name"); Remove Set never the last: bars.ts `addSet`, `renameSet`, `removeSet`; interface/BarSets.tsx `SetsRow` (Settings,
 *   Action Bars, always). Switching: desktop `SetMenu` (the set's name in the Action Bars head, two or more sets), phone
 *   `PhoneBarSets` (under More, two or more sets); switching sends nothing (`showSet`). The Bar Set key: slotKinds.ts ("This Bar Set
 *   is shown" greyed on its own set).
 * - Share codes (v15-bar-pages-codes): Copy Share Code in a bar's tools copies every page of that bar (SharePaste.tsx `CopyCode`,
 *   shareCode.ts `allPages`); Paste Share Code only in Settings, Action Bars (ActionBars.tsx `editor &&`); the preview shows every key
 *   and its lines before anything is added; Add Keys as "A new bar", "A new Bar Set" or "More pages on <bar>"; nothing is sent:
 *   SharePaste.tsx, shareCode.ts `addFromCode`. A Travel key's name from a code is dropped (security review s730): `readSlot`.
 * - The Party view's controls (v15-party-verbs; party-tab-no-menu, owner pick `card` s847, no menu): interface/PartyVerbs.tsx
 *   `partyControls`, placed by modules/social.tsx `LazarusParty`. Your own card first, with your rank in a party (Front / Middle /
 *   Back, marked from the party push's own rank; `frontrank` / `midrank` / `backrank`) and Leave Party (a follower, `leave`) or
 *   Disband Party (a leader, `disband party`), which asks once (`LeaveParty`). Invite to Party under the members: players here outside
 *   the party (`invite <name>`), more than nine fold to eight and Show All (`InvitePlayers`). The game's replies and refusals print
 *   as typed. Before a party: the Here ring's "Invite to Party" (interface/ringVerbs.ts `ringPartyLine`).
 * - The Party view shows in a party, with invitees of your own, or an invite waiting (PartyVerbs.tsx `partyShown`); Cancel Invite
 *   on an invitee's row (`uninvite <name>`); a waiting invite's row (game line) with Join (`join <name>`): invitesWaiting.ts (cleared on joining
 *   anyone, an inviter dropped once gone from the online list). `uninvite` tells only the leader (vanilla), so the line stays.
 * - Help Target (v15-help-target, owner pick E s732): interface/helpTarget.ts. Candidates are joined members only
 *   (`helpCandidates`); picked by a tap/click (or Enter) on their party row, Place card or chat strip entry (vellum-party-card-ring, owner s820:
 *   interface/partyMemberTarget.tsx, one rule for all; a hold or right-click opens their ring: Look, Telepath, Give, Help Target) or "Help Target" on their ring in Here,
 *   "Clear Help Target" on the current one (VerbRing.tsx); cleared when they leave the party and when you leave the Realm (kept in
 *   memory only). A Spell key whose spell can go on another player and never on a monster casts on them (slotKinds.ts
 *   `helpsOthers`); away, the key dims "<Name> isn't here" and sends nothing, never casting on you. The key names them under its label.
 * - Words under a key are a Spell key's only (ActionBars.tsx `keyLive`, controls-fact-greyed-key-reason); a click on any greyed key shows its card.
 * - Changing a key: unlocked, a press picks it up with Edit, Clear Slot and Cancel (ActionBars.tsx `lz-bars-pick`); Edit opens the KeyEditor
 *   (controls-fact-change-key).
 * - Key Icons (v15-spell-icons, owner picks M P S V X s753): interface/spellIcons/ (glyphs.tsx colours and marks, slotIcon.ts: the
 *   short name under, the ring while `st` prints the spell's line), the Key Editor (KeyEditor.tsx, v15-slot-editor-redesign: list,
 *   card, Target, `castsOnWords` under the name), Show Names and Spells On You (ActionBars.tsx), the phone's hold (`usePeek`).
 * - Action Bar v2 P3 (v15-bar-polish-v2, owner s758): the key card (hoverCard.ts, KeyCard.tsx), Spells on you (buffChips.ts,
 *   BuffStrip.tsx under the Character bars and the phone strip), drag to fill (dragFill.ts; Spell Book rows, carried Pack items).
 * - Game Options (v15-player-options, owner picks 1A-4A s739): interface/settingsPlaces.ts (the "Game Options" place),
 *   GameOptionsPlace.tsx (rows, the `set` word under each label, disabled with no value until the game prints it), SettingsWindow.tsx
 *   (`profile` once per opening), gameOptions.ts `setCommandFor` (the `set` line; rates 1..255) and `gameOptionsFromLine` (rows follow
 *   PROFILE and the SET replies). The rates are how many reach you every 3 s (gameOptions.ts header, chat.ts:56/176).
 */

/** In the Controls section under Lazarus, in place of "The Action Bar" and "Arranging the Action Bar" (owner pick A, s749). */
export const ACTION_BARS_LAZARUS: readonly ManualBlock[] = [
  { kind: "h", text: "Action Bars" },
  { kind: "p", text: "In the Lazarus interface, your Action Bars hold the keys you press to play. Each key sends what you set it up to send. Most send one line; a Sequence, or a Game Action such as Deposit All, can send more." },
  { kind: "p", text: "The bars start locked, so a click only sends. Press Locked · Edit Bars to unlock them. When you finish, press Lock Bars." },
  { kind: "p", text: "A Game Action key does one of the game's everyday jobs, such as Get Coins or Deposit All. In a key's line, {target} stands for the monster you are fighting. If you aren't fighting, it is the first monster here that may attack you, or else the first monster here." },
  { kind: "h", text: "Key Icons" },
  // controls-fact-key-icon-colours (owner: fix the manual): the book draws six inks; bind and song, guard and kai, cold and sight
  // share one (skins/vellum/surfaces.css --fx-*), so each colour names every kind it covers.
  { kind: "p", text: "Each key shows an icon, with its short name under it. A spell's icon is coloured by what it does. Green heals, and teal cures. Red harms. Gold protects, and Kai is gold too. Blue is cold or sight. Purple holds, curses, or is a song." },
  { kind: "p", text: "With Show Names on, a word under a spell key's name says who it casts on: Self, Party, Room, or a name such as Brannoc. Choose means it asks each time. A spell aimed at the monster you're attacking has no word." },
  { kind: "p", text: "A ring around a key means its spell is on someone now. The tag on its corner says who: You, the first letter of a party member's name, or one dot for each party member, filled for those who have it. A party of more than six shows how many have it instead, such as 3/8. You only see a spell on others when their client shares their spells with the party. With the bars unlocked, Spells On You turns the ring off and on." },
  { kind: "p", text: "A key you can't use now is greyed. A spell key shows the reason under it, such as not enough mana. When the game refuses a spell key you pressed, its words show under that key until your next command. A small card by the key shows the whole line. With the bars locked, click or tap a greyed key to see its whole reason." },
  { kind: "p", text: "With the bars locked, hover over a key, or hold it on a phone, to see its card. The card shows the key's full name. A spell key's card also shows its cost and its Target. When you can use the key, the card shows what it sends, and when a keyboard key fires it, the card names that key too. A spell's Target names who it goes on: You, a player, or the monster." },
  { kind: "p", text: "Under your Hits and mana, Spells on you names each spell the game says is on you now. It does not matter who cast it. An item's effect shows its full name. Rest the pointer on one, or tap it on a phone, to see its full name and the line st prints for it." },
  { kind: "p", text: "Drag a spell from the Spell Book, or an item from your Pack, onto a key to put it there. This works even with the bars locked. On a phone, hold the row, then slide it onto a key. Dropping onto a key that already holds something replaces it, and Undo puts it back until the bars change again or that screen closes." },
  { kind: "p", text: "To make a key, unlock the bars and press an empty slot. Choose from the list's tabs: Spells, Items from your pack, Actions, Screens, Travel for places and loops, or Bar Sets. Or use Typed Line to type a line, or Sequence for several lines. The key is saved as soon as you choose." },
  { kind: "p", text: "The key's label and icon fill in from what you picked. Change either if you like; yours stays when you pick something else. To change a key later, unlock the bars, press the key, then press Edit." },
  { kind: "p", text: "A spell key has a Target. A heal can go on your Help Target, on you, on a player you name, or ask each time you press it. An attack spell goes on the monster you're attacking, or asks. When a key asks, a short list opens above it: click a name. On a desktop you can also press the number shown beside it." },
  { kind: "p", text: "With the bars unlocked, Show Names turns the short names off and on." },
  { kind: "h", text: "Pages" },
  { kind: "p", text: "A bar can hold up to 4 pages of keys. On a bar with more than one page, the bar's name button shows the page you see and how many there are, such as 2/3, in place of the name." },
  { kind: "p", text: "The up chevron shows the page before, and the down chevron shows the next one. Turning a page sends nothing to the game." },
  { kind: "p", text: "To add a page, unlock the bars, press the bar's name, and press Add Page. Remove Page removes the page you see, but only when it is empty." },
  { kind: "h", text: "Bar Sets" },
  { kind: "p", text: "A Bar Set is a named group of bars. You can have up to 4, such as one for playing alone and one for a party." },
  { kind: "p", text: "Make sets in Settings, Action Bars. New Set starts with two empty bars, and Copy Set copies the set you see." },
  { kind: "p", text: "Rename gives a set a name of up to 20 characters. Two sets can't share a name. Remove Set deletes a set and every key on it. You can't remove your last set." },
  { kind: "devices", phone: "With two or more sets, a Bar Sets list shows under More. Tap a set to show it.", desktop: "With two or more sets, the Action Bars show the current set's name at the top. Click it to choose another." },
  { kind: "p", text: "Switching sets sends nothing to the game. A Bar Set key switches to the set it names. It is greyed while you are on that set." },
  { kind: "h", text: "Share Codes" },
  { kind: "p", text: "A share code is a bar's keys written as text. Send it to a friend, and they can add your bar to theirs." },
  { kind: "p", text: "To copy one, unlock the bars, press the bar's name, and press Copy Share Code. The code holds every page of that bar." },
  { kind: "p", text: "To use one, open Settings, Action Bars, and press Paste Share Code. You see every key and the lines it sends before anything is added." },
  { kind: "p", text: "Choose where the keys go: a new bar, a new Bar Set, or more pages on one of your bars. Then press Add Keys. Nothing is sent to the game." },
  { kind: "see", id: "party", text: "Party and Companions" },
];

/** Inserted near the top of the Party section in the Lazarus interface. */
export const PARTY_LAZARUS: readonly ManualBlock[] = [
  { kind: "h", text: "The Party View" },
  { kind: "p", text: "In the Lazarus interface, your own card comes first in the Party view. It holds your rank and the button to leave or disband. Each button types the game's own command for you, so the game answers as usual." },
  { kind: "list", items: [
    "Front, Middle, Back: your rank, with yours marked. Each sends `frontrank`, `midrank`, or `backrank`.",
    "Leave Party, when you follow a leader. It asks once, then sends `leave`.",
    "Disband Party, when you lead. It asks once, then sends `disband party`.",
    "Invite to Party, under the members: the players in your room who aren't in your party. A player you have invited, or who has invited you, isn't listed here. Press a name to invite that player. Zed's sends `invite Zed`. With more than 8 names, press Show All to see every one.",
  ] },
  { kind: "devices", phone: "Hold another member's card for Look, Telepath, Give and Help Target. Look sends `look Zed` at once. Telepath puts `/Zed` on the command line for you to finish and send.", desktop: "Right-click another member's card for Look, Telepath, Give and Help Target. Look sends `look Zed` at once. Telepath puts `/Zed` on the command line for you to finish and send." },
  { kind: "p", text: "Before you are in a party, open a player's name in Here and choose Invite to Party." },
  { kind: "p", text: "The Party view also shows once you have invited someone, before anyone joins. Each player you invited has Cancel Invite on their row. It sends `uninvite Zed`." },
  { kind: "p", text: "When a player invites you, the Party view shows \"Zed invited you\" with a Join button. Join sends `join Zed`." },
  { kind: "p", text: "That line disappears when you join any party or when Zed leaves the Realm. The game doesn't tell you when an invite is cancelled, so it stays until then." },
  { kind: "h", text: "Help Target" },
  { kind: "p", text: "Your Help Target is the party member your Spell keys help." },
  { kind: "devices", phone: "Tap a party member to set them as your Help Target. Their row in the Party view, their card under Place and their name above Chat all work. An outline marks your Help Target. Their card under Place also shows their class and status.", desktop: "Click a party member to make them your Help Target. Their row in the Party view, their card under Place and their name above Chat all work. Hover over them to see whether they're your Help Target. With the keyboard, Enter or Space sets them, and the Menu key or Shift+F10 opens their other choices." },
  { kind: "p", text: "You can also open their name in Here and choose Help Target. Choose Clear Help Target there to stop." },
  { kind: "p", text: "A Spell key whose Target is Help Target then casts on them. A heal's key starts that way. Attack spells and curses aim as they did before." },
  { kind: "p", text: "The key shows your Help Target's name under its label. Once they are away from your room for a second, the key is greyed and sends nothing. A press in that second is held, and goes if they arrive in time. It never casts on you instead." },
  { kind: "p", text: "The Help Target clears when they leave the party, and when you leave the Realm." },
];

/** Appended to Settings and Devices in the Lazarus interface (v15-player-options). */
export const GAME_OPTIONS_LAZARUS: readonly ManualBlock[] = [
  { kind: "h", text: "Game Options" },
  { kind: "p", text: "In the Lazarus interface, Settings has a Game Options tab (a row on a phone). It holds the game's own `set` choices, such as Hear Gossip or Let Players Page You. Each row shows the `set` word it uses." },
  { kind: "p", text: "Opening the tab types `profile` for you. The game prints your options and the tab fills in from them. A row stays greyed until the game has printed its value." },
  { kind: "p", text: "A change types the game's own line, such as `set gossip off`. The game answers as usual, and the row follows its answer." },
  { kind: "p", text: "A Most … Every 3 Seconds number caps how many of those messages reach you in 3 seconds, from 1 to 255." },
  { kind: "p", text: "Rarer choices, such as `set statline`, are still typed." },
];
