import type { ManualBlock, ManualSection } from "./types.js";

/**
 * Manual section 2, "The screen" (SYS-platform-beta/client-manual). Every claim is traced; sections1to3.test.ts pins the
 * ones that can drift.
 * - Panel names and where each sits by default, which zones each allows, which stay out of the bottom row, the Party panel
 *   only while in a party, the debug panel left out: layout/registry.ts `MODULES`, `DEFAULT_LAYOUT`, `effectiveLayout`.
 * - The Party panel's buff tags (party-panel, look E: name row, +N, full list on hover/tap): modules/social.tsx `MemberBuffs`,
 *   partyBuffs.ts `buffTags`, `fitCount`. Which spell a shared line came from (party-buff-names-from-casts): nav/buffSources.ts
 *   `BuffSourceLearner` (the cast lines), automation/buffReport.ts (the member's report), partyBuffs.ts `claimedTag` (the check).
 * - Character (name, Level race class, Hits, the pool bar for casters, Exp with time to the next level), Target ("No target",
 *   condition, health bar): modules/character.tsx `CharacterModule`, `TargetModule`.
 * - Exits (a button per exit, "No exits seen yet"), Here (players first, a monster is a button that sends `a <name>`,
 *   players are not buttons, "fighting", "Nobody else here"), On the Ground (items, "Pick Up All", "Wear All", "Nothing here"),
 *   Map (a tap opens the large map, aria-label "Open the map"): modules/room.tsx `ExitsModule`, `HereModule`, `GroundModule`,
 *   `MapModule`; components/Minimap.tsx.
 * - Online ("No one online yet"), Party (percentages only; Following; invited), Session (Time Played, Exp per Hour, Kills,
 *   Wealth, the dash for the first 10 s, coins picked up and party shares: received added, given taken off): modules/social.tsx.
 * - Pack (item count, wealth, Encumbrance, a type-i-for-the-pack hint), Movement (phone), Exits on a computer (`CompassModule`), Actions, the Spells group (a separate group of
 *   buttons in Actions, not a panel): modules/controls.tsx `PackModule`, `PadModule`, `ActionButtons`; actions/layout.ts.
 * - Layout editor: menu → Settings → Edit Layout (desktop only, hint text), grip / Collapse / Expand / Hide buttons, keyboard moves,
 *   hidden-panel chips, Reset layout confirm, Done, refused zones: components/SettingsMenu.tsx, components/GameMenu.tsx, pages/CharacterView.tsx
 *   (`onUnlockLayout={phone || ...}`), layout/LayoutEditor.tsx `EditBar`, `EditableZones`, layout/ModuleFrame.tsx,
 *   layout/saved.ts (`restoreModule` returns a panel to the end of its default zone; storage is per account in this browser).
 * - Layout and skin are not among the settings the server keeps for you: storage/serverSettings.ts `PARTS`.
 * - Skins Ironbound (default), ANSI Revival, Modern HUD: skins/index.ts `SKINS`, `DEFAULT_SKIN`; components/SettingsMenu.tsx;
 *   skins/SkinProvider.tsx (saved per account).
 * - Chat (SYS-platform-beta/client-chat-pane, chat-fixed-channel-tabs): chat/chatLog.ts (`visibleTabs`: All, then
 *   `CHANNEL_TABS` from the start, Room first and the rest alphabetical, Gang only while `self.gang` is set; `openPerson`
 *   / `personName` and ChatPane.tsx `PersonAsk`: the strip's +; `CHANNEL_CHIP` tags in All; `sendCommandFor`: `.text`, gos, auc, bg,
 *   `'text`, `/Name text`; `sendBlocked`/`sendHint`: Broadcast needs a channel (a plain hint line), Sysop read only (no box); `addLine`: own lines and an on-screen tab
 *   or All never count, muted tabs never count; `viewTab`: only opening the tab clears it; `toggleMute`: lines leave All;
 *   `closePerson`: lines stay in All; `CHAT_MAX_LINES`; `reportText`); chat/ChatPane.tsx (Report on hover or a tapped line,
 *   Hide, the corner grip, the title bar drag, Close, Mute / Unmute, ×); chat/chatWindow.ts (`defaultGeo` at most a quarter
 *   of the screen, `auto` follows the browser until moved; place saved per account in this browser); ChatPane.tsx `stripMore`
 *   (one line of tabs, an arrow and a new-lines dot at each end); chat/useChat.ts (kept per character in this browser;
 *   `CHAT_SESSION_GAP` 30 minutes: `loadSession` / the reconnect check clear lines, counts and person tabs, `freshChat`
 *   keeps mutes; Clear = `freshChat`; Save = ChatPane.tsx `SaveButton`, interface/saveText.ts `chatText`, off on an empty tab);
 * - Save Game Text (SYS-platform-beta/mudplay-save-text-to-file): components/GameMenu.tsx row, pages/CharacterView.tsx `saveGameText`,
 *   stream/writeLog.ts `text` (the terminal's kept writes), interface/saveText.ts `plainGameText` (no colours, as the screen shows it);
 *   pages/CharacterView.tsx (the Chat chip on both layouts, Report opens Message Sysop as Report a
 *   player); components/SettingsMenu.tsx ("Show Chat" switch); engine net/protocol.ts `ChatTag` (the line's channel only).
 * - Phone: layout/phone.ts `PHONE_MAX_WIDTH`, `PHONE_MAX_HEIGHT`, `isPhoneViewport`, `PHONE_TABS`, `PHONE_PLACEMENT`;
 *   layout/PhoneScreen.tsx (strip, Menu, tabs, sheet, keyboard hides the rest, sideways layout); modules/character.tsx
 *   `CharacterStrip`; layout/swipe.ts `swipeDirection`, `SWIPE_MIN`, `PHONE_COMMAND_HINT`.
 */
const CHAT_BODY: readonly ManualBlock[] = [
    { kind: "list", items: [
      "All: every tab's lines.",
      "Room: what is said in your room, and yells you hear.",
      "Auction, Broadcast, Gossip, and Sysop. Broadcast is your channel.",
      "Gang: shown while you are in a gang.",
      "A tab for each person you telepath, or who telepaths you. Press its X button to close it, and its lines stay in All.",
      "To telepath someone new, press the + button at the end of the tabs, type their name, and press Open.",
    ] },
    { kind: "p", text: "Type in the box under the lines and press Enter. The box sends the same commands you could type yourself:" },
    { kind: "list", items: [
      "All and Room say it to the room.",
      "Gossip uses `gos`, Auction uses `auc`, and Gang uses `bg`.",
      "Broadcast talks on your channel, so join one first: type `join` and a number from 1 to 255.",
      "A person's tab telepaths that person.",
      "Sysop is only for reading.",
    ] },
    { kind: "p", text: "A message can be up to 500 characters. From 400 on, a number by the box counts down what is left, and past 500 it turns red and the box won't send until you shorten the message. The command line counts the same way." },
    { kind: "devices", phone: "The time, such as 21:41, shows at the left of the first line in each minute. It is the time on your device.", desktop: "The time, such as 21:41, shows at the left of the first line in each minute. It is the time on your computer. Point at a line to see its seconds." },
    { kind: "p", text: "A number on a tab counts its new lines. Mute stops the count and takes the tab's lines out of All." },
    { kind: "p", text: "Each tab keeps its latest 500 lines for each character in this browser, and if you come back more than 30 minutes after you last played, the pane starts empty. To empty it yourself, press Clear. The game text keeps every line." },
    { kind: "p", text: "Save puts the tab on screen in a text file, each line with its time." },
    { kind: "devices", phone: "To report a line to the sysop, tap it, then press Report.", desktop: "To report a line to the sysop, point at it, then press Report." },
    { kind: "p", text: "Message Sysop opens as Report a Player with the line filled in, so add what happened and press Send." },
    { kind: "h", text: "Ignore a Player" },
    { kind: "devices", phone: "To stop seeing what a player types, tap one of their lines, then press Ignore. Stop Ignoring, in the same place, brings their words back.", desktop: "To stop seeing what a player types, point at one of their lines, then press Ignore. Stop Ignoring, in the same place, brings their words back." },
    { kind: "p", text: "Settings has the whole list, under Ignored Players. Type a name there to add it, or press Remove to take it off. You can use it with Show Chat off too." },
    { kind: "p", text: "Ignoring covers everything they type to you or near you, from any of their characters. You still see what their character does, and they aren't told. If words still don't show after you remove a name, another name on your list belongs to the same player." },
    { kind: "p", text: "The game's own command, `forget` and a name, is different. It blocks that one character's telepaths and their party and gang invites, and it ends when you leave the game. Ignore hides words only, invites still reach you, and the list is kept for your account." },
    { kind: "p", text: "To turn the pane off, open the menu, choose Settings, and clear Show Chat." },
    { kind: "see", id: "messages", text: "Notices and Support" },
];

const STATUS_LINE: readonly ManualBlock[] = [
    { kind: "h", text: "The Status Line" },
    { kind: "p", text: "The line under the command line says what your run, recording, or Auto-Combat is doing, with buttons while a run is going or stopped, or while you record a path. Items that don't fit go behind +N More, which shows them all." },
    { kind: "devices", phone: "On a phone the line shows only while there is something to say, with its buttons on a row of their own under it.", desktop: "With nothing going on, the line says No run." },
];

const SWIPES: readonly ManualBlock[] = [
    { kind: "h", text: "Swipes" },
    { kind: "p", text: "On a phone, swipe on the command line to move. Its hint reads Command, or swipe here to move. In Lazarus it reads Type, or swipe to move." },
    { kind: "list", items: [
      "One finger chooses one of eight directions. Swipe up for north, right for east, and so on, including the diagonals.",
      "Two fingers swiping up send up, and swiping down send down.",
      "A swipe shorter than 32 pixels is a tap, which opens the keyboard.",
    ] },
    // phone-table-lines-scroll-sideways, owner pick s812: stream/tableSqueeze.ts, stream/tableType.ts.
    { kind: "p", text: "On a phone held upright, a wide table in the game text, such as your stats or a shop's list, closes up the space between its columns to fit the screen. If it still does not fit, it is shown in smaller type." },
    { kind: "see", id: "controls", text: "Controls" },
];

/**
 * SYS-platform-beta/vellum-copy-edit (U s803): under Lazarus the screen is the book (vellum-retire-15), so this chapter describes
 * it and no line names a panel, the layout editor or a theme as on screen. Every claim, and the code that does it:
 * - The book on a computer and on a phone, upright or sideways: interface/vellum/VellumProvider.tsx `useVellumBook`, phoneBook.ts
 *   `phoneShape`, pages/CharacterView.tsx (book / phone book / GameScreen branches).
 * - Left page top to bottom: running head (name, race and class, Online count, the head buttons), game text with its margin, Hits
 *   and the pool, Target, Spells on You, Exp line with the time played (or the loop's exp/hr) opening This Session, command line,
 *   status line with Travel, Auto-Combat (and Buffs), one action bar at the foot: VellumBook.tsx (left page), BookCues.tsx. Exit keys
 *   under the command line on a touch screen only (primary pointer coarse) while Place is shut or Chat enlarged: vellum.ts
 *   `exitKeysShown`, layout/useCoarsePointer.ts (vellum-exitkeys-touch-only, owner s821).
 * - Right page: the head (room name on Place, else the leaf's name; Close while a screen is open), the leaf, the Exits compass
 *   (8 points, Up, Down; lit = listed, a dim point still sends) on the Place leaf beside Here and On the Ground (`Leaf` `rose`), Chat
 *   docked under the leaf (Show Chat, `BookSplit`), Enlarge Chat / Show Picture: VellumBook.tsx (right page), ExitsRose.tsx, rose.ts.
 * - Tabs Place, Character, Shop, Spell Book (with spells), Map, Party (`partyShown`); Manual and Settings in the menu; Spell Book's mark for new
 *   spells: vellum.ts (leaf list), VellumBook.tsx. Leaves: VellumPlace.tsx (Picture / Map switch, Here, On the Ground, Last Rooms
 *   from the second room, party cards), CharacterLeaf.tsx (Character: Equipped, Carried, Coins, Keys, Stat Sheet, Encumbrance, Exp), VellumLeaves.tsx (Shop: Buy,
 *   Sell, Appraise, Shopkeeper Said), TrainingLeaf.tsx (Shop in a training hall: Training, Train, Train Stats, Trainer Said), VellumMap.tsx + mapLeaf.ts (the whole map as Original draws it, Map Key, Your Trail of the last 12 rooms).
 * - Margin marks (signpost = room title, speech = a voice line, sword = combat engaged / off) and the damage figures:
 *   VellumMargin.tsx, margin.ts; Pages (Light / Slate / Dark, "How the pages look.") and Margin (Off / Marks / Marks and Damage, Marks by default;
 *   Off drops the column, vellum-margin-off) in the Settings window's Look under Interface: SettingsMenu.tsx, vellum.ts `marginOf`. Themes do not apply to the book: skins/vellum/vellumSkin.ts.
 * - Phone book: head (room name, OnlineCount, NoticesButton via topBar.tsx `phoneBookMenu`, menu), Exp line ends with SessionCue, tabs Place … Party then Chat (Show Chat; a dot for new lines), a leaf slides up over the
 *   text with the newest lines above it, Close or the tab again puts it away, the attack cue on a leaf (vellum-phone-attack-cue);
 *   Manual and Settings in the menu; foot: Hits, Target, Spells on You, Exp, command line, status line, then exits and the bar keys
 *   with the Bar key; keyboard up hides tabs and keys and closes a leaf except Chat: VellumPhone.tsx, phoneBook.ts,
 *   interface/ActionBars.tsx `PhoneThumbBar`, thumbBar.ts.
 * - Held sideways (vellum-phone-landscape, owner s811 pick 3): VellumPhone.tsx `sideways` (tabs strip with icons and the menu, the
 *   text, the keys strip with Online, Notices, Hits/Mana, keys and exits; Exp over the command line, the room name at its end; a
 *   held tab shows its name, `useHeldName`); vellum.css `data-phone="landscape"` (safe-area margins on the strips).
 */
function bookBlocks(): ManualBlock[] {
  return [
    { kind: "h", text: "The Book" },
    { kind: "p", text: "In the Lazarus interface the screen is an open book. The game text is on the left page with the command line under it. The right page shows one leaf at a time, such as your room or your character, chosen by the tabs on its edge." },
    { kind: "p", text: "To keep a copy of the game text, open the menu and choose Save Game Text, which saves it as a text file without its colours." },
    { kind: "see", id: "controls", text: "Controls" },

    { kind: "h", text: "The Left Page" },
    { kind: "p", text: "From the top:" },
    { kind: "list", items: [
      "The running head: your name, race, and class. At its end are the number of players online (press it for the list), Notices, Characters, Help, the menu, and Leave the Realm.",
      "The game text, with a narrow margin beside it unless you turn the margin off.",
      "Hits, and your casting pool if you have one.",
      "Your target, or No target when you have none, with your Help Target beside it if you have one.",
      "Spells on You.",
      "Your Exp and level. At the end is your time played, or your exp per hour while a loop runs. Press it to see This Session.",
      "The command line.",
      "On a touch screen, the room's exits as keys, while the Place tab and its compass are out of sight.",
      "The status line, with Travel… and Auto-Combat beside it, and a Buffs button when you have a spell to keep up.",
      "One action bar.",
    ] },
    { kind: "p", text: "The margin marks some lines: a signpost for each room the game shows, a speech mark for someone speaking, and a sword where a fight starts or stops." },

    { kind: "h", text: "The Right Page" },
    { kind: "p", text: "The leaf's name is at the top, or the room's name on Place. Under the leaf is Chat, while Show Chat is on." },
    { kind: "list", items: [
      "Place: a picture of the room or a map of it, switched with Picture and Map. Under it are Here, On the Ground, and the Exits compass, then your party and the last rooms you walked through. In a shop, a bank, or a trainer's room, a small round token sits beside the room's name.",
      "Character: what you wear, what you carry, your coins and keys, your Stat Sheet, Encumbrance, and Exp.",
      "Shop: what the shop sells, with Buy, Sell, and Appraise (Buy and Sell ask before they go through), and what the shopkeeper last said. In a training hall it shows Training: your level, Exp, CP, and coins, the price of your next level, Train (it asks before it goes through), Train Stats, and what the trainer last said. It also says when the hall does not train your class or level.",
      "Spell Book: your spells, each with Cast, which asks who when the spell can go on another player. The tab shows only if you have spells, and it is marked when you learn a new one.",
      "Map: a map of the rooms around you, which opens a large map when you press it. The Map Key says what each mark means, and Your Trail lists your last 12 rooms.",
      "Party: your party. The tab shows while you are in one, have invited someone, or have an invite waiting.",
    ] },
    { kind: "p", text: "The Manual and Settings are in the menu." },
    { kind: "p", text: "Exits is a compass with Up and Down, on the Place leaf. A direction is lit when the room lists that exit, and a dim one still sends the move for the game to answer." },
    { kind: "p", text: "A key that opens a screen, such as the Pack, shows it on the right page until you press Close." },
    { kind: "see", id: "party", text: "Party and Companions" },
    { kind: "see", id: "map-and-travel", text: "Map and Travel" },
    { kind: "see", id: "controls", text: "Controls: Action Bars" },

    { kind: "h", text: "Chat" },
    { kind: "p", text: "Chat copies the game's chat into tabs. The game text still shows every line." },
    { kind: "devices", phone: "Press the Chat tab. Press Close, or the tab again, to put it away.", desktop: "Chat sits under the leaf. Press Enlarge Chat to give it the whole leaf, and Show Picture or any tab to give the leaf back." },
    ...CHAT_BODY,

    ...STATUS_LINE,

    { kind: "h", text: "Light and Dark" },
    { kind: "p", text: "The book has its own colours, which themes don't change. In Settings, under Look:" },
    { kind: "list", items: [
      "Pages: how the pages look. Light, Slate or Dark.",
      "Margin: Off, Marks, or Marks and Damage. Off gives the game text the whole width, and Marks is the default.",
      "Marks and Damage repeats each damage and healing figure beside its line, with healing in green and damage to you in red.",
    ] },
    { kind: "p", text: "Themes apply to the Original interface." },
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },

    { kind: "h", text: "The Book on a Phone" },
    { kind: "p", text: "On a phone held upright the book is one page, shown when the window is narrower than 768 pixels, or shorter than 500 pixels." },
    { kind: "list", items: [
      "At the top: the room name, the number of players online (press it for the list), Notices, and the menu. Help, Settings, Manual, Characters, Travel, Auto-Combat, and Leave the Realm are in the menu.",
      "Under it, the tabs: Place, Character, Shop, Spell Book, Map, and Party, as on a computer. Chat comes last while Show Chat is on. A dot on it means new lines.",
      "Then the game text.",
      "At the bottom: Hits, your target, Spells on You, Exp, the command line, and the status line. The time played at the end of Exp opens This Session. Under them is a row of keys: the room's exits, then your bars' keys. Press the Bar key to show the next bar.",
    ] },
    { kind: "p", text: "Press a tab to slide its leaf up over the game text, with the newest lines still in view above it, and press Close or the tab again to put it away. If a monster attacks you while a leaf is open, the leaf gets a red edge and shows the game's line." },
    { kind: "p", text: "While the on-screen keyboard is open, the tabs and the keys put themselves away, and an open leaf closes unless it is Chat." },

    { kind: "h", text: "A Phone Held Sideways" },
    { kind: "p", text: "Held sideways, the book puts the game text in the middle, at its full width, with a strip down each side. On a small phone the lines wrap a little sooner." },
    { kind: "list", items: [
      "Left: the tabs as pictures, with the menu at the bottom. Hold a finger on a tab to see its name.",
      "Right: the number of players online, Notices, Hits, then your bars' keys, then the room's exits. Press the Bar key to show the next bar.",
      "At the bottom: Exp, your target, Spells on You, and the command line, with the room name at its end.",
    ] },
    { kind: "p", text: "A tab's leaf opens beside the tabs, over the left of the game text. While the on-screen keyboard is open, only the game text, the command line, and an open Chat leaf show." },

    ...SWIPES,
  ];
}

export const THE_SCREEN: ManualSection = {
  id: "the-screen",
  title: "The Screen",
  summary: "What is on the screen around the game text, chat, the status line, and the phone screen.",
  blocks: (ctx) => (ctx.lazarus ? bookBlocks() : [
    { kind: "h", text: "The Game Text" },
    { kind: "p", text: "The game text is in the middle, with panels around it and the command line under it." },
    { kind: "p", text: "To keep a copy, open the menu and choose Save Game Text, which saves it as a text file without its colours." },
    { kind: "see", id: "controls", text: "Controls" },

    { kind: "h", text: "The Panels" },
    { kind: "p", text: "Panels only show what the game has told your character." },
    { kind: "list", items: [
      "Character: your name, level, race, and class, with bars for Hits, your casting pool if you have one, and Exp, where a full Exp bar means you have levels to train.",
      "Target: the monster you are fighting and its health, or No target when you aren't fighting.",
      "Exits: a button for every direction, lit for the exits the room lists.",
      "Here: who is in the room, players first. Press a monster's name to attack it. Players aren't buttons.",
      "Online: the players in the Realm. With more than 12 online, a search field narrows the list. A name marked BOT is a character the server plays.",
      "Pack: your items, your wealth, and an Encumbrance bar.",
      "On the Ground: the items and coins in the room. Pick Up All takes what is on the floor, and after a death it can also offer Wear All.",
      "Map: the rooms around you. Press it to open a large map.",
      "Party: your party. It shows only while you are in one.",
      "Session: Time Played, Exp per Hour, Kills, and Wealth since you came in. Wealth is the coins you picked up or your party shared with you, less what you shared out. Exp per Hour shows a dash for the first 10 seconds. While a loop or a Path is on, a This Loop block adds the same two figures for that run alone. Starting a new loop or Path zeroes it, Resume keeps it, and Reset zeroes it by hand. In a party, a member on the web client zeroes it too when its leader starts a new loop. If its column is too short for it, Session moves into a tab beside Online. That tab opens on whichever of the two you chose last on this device.",
      "Movement: on a phone, buttons to walk in every direction.",
      "Actions: buttons for commands, and a group of buttons for your spells.",
    ] },
    { kind: "p", text: "The Party panel shows each member's health (H) and magic (M) as percentages. A member's row also shows their rank and the short names of the spells on them. Hover over or tap the names to see the full list." },
    { kind: "see", id: "party", text: "Party and Companions" },
    { kind: "see", id: "map-and-travel", text: "Map and Travel" },
    { kind: "see", id: "death", text: "When a Character Dies" },
    { kind: "see", id: "controls", text: "Controls: Movement, Exits, and Actions" },

    { kind: "h", text: "Chat" },
    { kind: "p", text: "Chat copies the game's chat into tabs. The game text still shows every line." },
    { kind: "devices", phone: "Press the Chat button at the right end of the command line. Held sideways, it sits at the bottom right of the game text. Press Close to put the drawer away.", desktop: "The Chat window floats over the game text. Drag its title to move it and its corner to resize it. Press Hide to put it away, and the small Chat button to bring it back." },
    ...CHAT_BODY,

    { kind: "h", text: "Where Panels Start" },
    { kind: "p", text: "On a computer, the panels start in three places:" },
    { kind: "list", items: [
      "Left column: Character, Target, Online, Session, Party.",
      "Right column: Map, Here, On the Ground.",
      "Bottom row: Actions, Pack, Exits.",
    ] },

    ...STATUS_LINE,

    { kind: "h", text: "The Layout Editor" },
    { kind: "devices", phone: "The phone screen is fixed. There is no layout editor.", desktop: "Open the menu, choose Settings, and press Edit Layout to move, collapse, or hide panels. The game carries on meanwhile." },
    { kind: "p", text: "While you edit the layout, a bar at the top says: Drag a panel by its handle." },
    { kind: "list", items: [
      "Drag a panel by its handle to move it. With a keyboard, press Space to pick it up, use the arrow keys, and press Space to drop it.",
      "Press the collapse button to shrink a panel to its title. Press the expand button to open it again.",
      "Press the hide button to hide a panel, and its button in the top bar to bring it back.",
    ] },
    { kind: "p", text: "Actions can only sit in the bottom row. Character, Target, Party, Online, Session, Map, Here, and On the Ground can only sit in a side column. Exits and Pack can go anywhere." },
    { kind: "p", text: "Press Reset Layout and confirm to put every panel back where it started. Press Done when you're finished." },
    { kind: "p", text: "Your layout is saved in this browser only." },

    { kind: "h", text: "Themes" },
    { kind: "p", text: "A theme changes how the screen looks, not where things are. Open the menu, choose Settings, and select one under Theme. It changes at once." },
    { kind: "list", items: [
      "Ironbound: forged iron, tallow light, and brass. This is the default.",
      "ANSI Revival: VGA text mode, as the BBS saw it.",
      "Modern HUD: unit frames and a hotbar around the log.",
    ] },
    { kind: "p", text: "Your theme is saved in this browser only." },
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },

    { kind: "h", text: "The Phone Screen" },
    { kind: "p", text: "The phone screen shows when the window is narrower than 768 pixels, or shorter than 500 pixels, with the same panels and themes." },
    { kind: "list", items: [
      "Top bar: the room name, the ? button for Help, and the menu button.",
      "Strip under the top bar: Hits, and your casting pool if you have one. It then shows your target, an Attack button, or your Exp bar. Under them is your level, race, and class, with your Exp at the end. Press the Exp to see how long each next level will take.",
      "From the top: game text, then the command line. The status line shows next while a run, recording, or Auto-Combat has something to say. At the bottom is the Actions row: the room's exits, then Sneak and Hide, then your other actions.",
      "Five tabs at the bottom: Move, Map, Here, Pack, and More.",
    ] },
    { kind: "p", text: "Press a tab to open its panels in a sheet, and press it again to close it." },
    { kind: "list", items: [
      "Move: Movement.",
      "Map: Map.",
      "Here: the Here panel and On the Ground.",
      "Pack: Pack.",
      "More: Online, Session, and Party (while you are in a party).",
    ] },
    { kind: "p", text: "While the on-screen keyboard is open, the Actions row and the tabs put themselves away. The status line stays under the command line. Held sideways, only the game text and the command line show." },

    ...SWIPES,
  ]),
};
