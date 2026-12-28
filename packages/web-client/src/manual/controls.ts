import { ACTION_BARS_LAZARUS } from "./lazarus.js";
import type { ManualBlock, ManualSection } from "./types.js";
import { said } from "../copy/gameText.js";

/**
 * Manual section 3, "Controls" (SYS-platform-beta/client-manual). Every claim is traced; sections1to3.test.ts pins the
 * ones that can drift.
 * - Command line (Enter sends, Up / Down walk back through earlier commands, the last 100 kept, Tab finishes a name the game
 *   showed: components/tabComplete.ts, "Disconnected" while the
 *   connection is down, focus on a computer, not on a phone): components/CommandInput.tsx; pages/CharacterView.tsx
 *   (`autoFocus={!phone && active}`, `focusInput`, `onClickCapture`).
 * - Raw terminal input (its hint: typing goes straight to the game, for full-screen editors): components/SettingsMenu.tsx.
 * - Buttons show what they send on hover (title "Sends: …"): modules/room.tsx, modules/controls.tsx.
 * - Exits on a computer (ux-compass-merge): all ten directions, lit only for the exits the room text listed, dimmed ones still
 *   sent, a door's or a passage's words on its button, other exits as buttons under it, bottom row's right end at first:
 *   modules/controls.tsx `CompassModule`, `PAD`; layout/registry.ts `DEFAULT_LAYOUT`.
 * - Phone: Movement (the pad) on the Move tab, exit chips (direction alone, full words on hover) in the
 *   Actions row: modules/controls.tsx `PadModule`, `PhoneActionsRow`; modules/room.tsx `ExitsModule`; layout/phone.ts
 *   `PHONE_PLACEMENT`.
 *   Lazarus (v15-phone-thumb-bar, owner pick B s722): the row is two rows, exits and the Bar key above, one bar's keys below:
 *   interface/ActionBars.tsx `PhoneThumbBar`; layout/PhoneScreen.tsx `THUMB_ROWS`. Player text waits for the 1.5 ship gate (the
 *   manual describes Original until then, as for the Shop button).
 * - Action bar (groups, which buttons show when, dimmed with a reason, Spells group with a pick for who,
 *   the gear "Arrange the actions", Settings → Actions): modules/controls.tsx `ActionButtons`; actions/catalog.ts `ACTIONS`;
 *   actions/filter.ts `visibleActions`; components/SettingsMenu.tsx.
 * - Actions editor (Built-in Actions, Characters, Your Actions, Spells, switches, Edit, ×, up / down, drag, Add Action…, label 24 and
 *   command 120 characters, {target}, Reset to the default buttons, Done, saved for each character, follows you to other
 *   devices): components/ActionsEditor.tsx; actions/layout.ts `LABEL_MAX`, `COMMAND_MAX`, `layoutOf`;
 *   storage/serverSettings.ts `actions` part.
 * - Key bindings (Settings → Keyboard Shortcuts, computer only; the Keyboard Shortcuts dialog; the defaults; what cannot be bound; NumLock;
 *   {target}; follow you to other devices): pages/CharacterView.tsx (`onOpenControls={phone ? undefined : …}`),
 *   components/ControlsDialog.tsx, keybinds/bindings.ts `DEFAULT_BINDINGS`, `TARGET_TOKEN`, `resolveCommand`, keybinds/keys.ts
 *   `refuseCombo`, `numpadTypes`, keybinds/useKeybinds.ts (bindings stand aside inside a dialog and while another field is
 *   being typed in); storage/serverSettings.ts `keybinds` part.
 * - Queued moves: the client sends each press at once (pages/CharacterView.tsx `sendCommand`); the engine holds commands that
 *   arrive while a delay runs and runs them in order (engine net/server.ts `handleCommand`, the delay tick), warns and refuses
 *   past a limit (engine net/session.ts `enqueueCommand`, `queueWarnText`, `queueFullText`). The limits are not written here.
 * - Travel and Auto-combat tell why they cannot start when the server turned automation off: serverOptions.ts
 *   `automationBlock`, `AUTOMATION_OFF`; hover title in pages/CharacterView.tsx.
 */
export const CONTROLS: ManualSection = {
  id: "controls",
  title: "Controls",
  summary: "The command line, the action bar, the movement pad, keyboard shortcuts, and how moves queue.",
  blocks: (ctx) => [
    { kind: "h", text: "Typing Commands" },
    { kind: "p", text: "Type a command in the command line and press Enter. The Up and Down arrows step back through the last 100 different commands you sent. The game's Help lists the commands." },
    { kind: "p", text: "On a keyboard, Tab finishes a name you start after a command; it never finishes the command itself. It knows what you carry or wear, what is on the floor, and who is here. When more than one name fits, press Tab again for the next, Shift+Tab for the one before." },
    { kind: "devices", phone: "Tap the command line to type.", desktop: "Click anywhere in the game text to type again." },
    { kind: "p", text: "The command line says Disconnected while the connection is down." },
    { kind: "p", text: "Raw Terminal Input, a switch in Settings, types straight into the game, for full-screen editors." },
    { kind: "p", text: "Chime When Away and Pop-Up When Away in Settings work while this tab is hidden. They let you know about a tell, low health, or an inactivity warning. Both start off. Pop-Up When Away is there only when your browser can show notifications, and it asks your browser first." },

    { kind: "h", text: "Buttons and the Movement Pad" },
    { kind: "p", text: "Most buttons send a command you could type. On a computer, hover over a button to see it." },
    ctx.lazarus
      // controls-fact-lazarus-exits: the book's compass is on the Place leaf (VellumBook.tsx, ExitsRose: ten directions only, owner s779);
      // upright, the phone's exits are their own row above the bar's keys (ActionBars.tsx PhoneThumbBar, lz-thumb-head).
      ? { kind: "devices", phone: "Held upright, the room's exits sit in a row above your bar's keys. Held sideways, the exits are at the foot of the right strip. You can also swipe on the command line.", desktop: "Exits, on the Place leaf, is a compass with Up and Down." }
      : { kind: "devices", phone: "The Movement panel on the Move tab has NW, N, NE, W, E, SW, S, SE, Up, and Down. You can also swipe on the command line.", desktop: "The Exits panel has NW, N, NE, W, E, SW, S, SE, Up, and Down. An exit with no direction gets its own button under the pad." },
    { kind: "p", text: "Exits the room lists are lit. A dimmed button still works, and the game answers as if you had typed the move." },
    // vellum-gap-phone-move-pad (owner s810): the exits line in the game text takes taps (stream/tapExits.ts).
    { kind: "p", text: "In the game text, each way on the room's exits line has a dotted underline. Tap or click one to go that way. Only the latest exits line for the room you are in works like this." },
    { kind: "see", id: "the-screen", text: "The Screen: swipes and tabs" },

    // Owner pick A (s749, manual-lazarus-pick): under Lazarus the Actions panel and its gear are not on screen, so Action Bars
    // takes these two sections' place.
    ...(ctx.lazarus ? ACTION_BARS_LAZARUS : [
      { kind: "h", text: "The Action Bar" },
      { kind: "p", text: "Press a button in the Actions panel to send its command. The room and your character decide which buttons show:" },
      { kind: "list", items: [
        "Look, Inventory, Stats, Who, Rest, and Search are always there.",
        "Attack shows only when a monster is here.",
        "Get Coins shows only when coins are on the floor.",
        "Deposit All is always on the bar. In a bank it deposits every coin you carry, as one `deposit` for the total in copper, or a few when the total is too large for one. Anywhere else, or with no coins, it is greyed out.",
        "Backstab, Sneak, and Hide show only when your character can sneak, from class, race, gear, or a spell.",
      ] },
      { kind: "p", text: "Your spells follow once the game has listed them. Press one to cast it. If it needs a target, choose who. Press Me to be the target." },

      { kind: "h", text: "Arranging the Action Bar" },
      { kind: "p", text: "Press the gear at the end of the buttons. The Actions window has these parts:" },
      { kind: "list", items: [
        "Built-in Actions: switch each one on or off, or move it up, down, or by drag.",
        "Characters: the Next Character and Step Back buttons. Next Character needs two or more characters playing.",
        "Step Back is off until you turn it on here. It stops a trip and goes back one room at once, even in a fight, once you have moved from your first room. If a move is on its way, yours or the trip's, it waits for it to land first. It tells you when it finds no way back, and, like Travel, it can ask first when the only way back is deadly.",
        "Your Actions: press Add Action…, give it a label and one command, then press Add Action. A label can have up to 24 characters and a command up to 120.",
        "Spells: switch the group, or single spells, on or off.",
      ] },
      { kind: "p", text: "Press Edit to change one of your actions. Press the X button to remove it." },
      { kind: "p", text: "In a command, {target} stands for the monster you are fighting. If you aren't fighting, it is the first monster here that may attack you. If none may, it is the first monster here. For example, bs {target} backstabs it." },
      { kind: "p", text: "Press Reset to Defaults to undo your changes, and Done to close the window." },
      { kind: "p", text: "Your actions are saved for each character and follow you to other devices." },
    ] satisfies ManualBlock[]),

    { kind: "h", text: "Keyboard Shortcuts" },
    { kind: "devices", phone: "Keyboard shortcuts are for a computer only.", desktop: "Open the menu, then Settings, and press Keyboard Shortcuts." },
    { kind: "p", text: "A keyboard shortcut sends one command when you press a key. These number pad keys move you at first:" },
    { kind: "list", items: [
      "Num 8: north. Num 2: south. Num 4: west. Num 6: east.",
      "Num 7: northwest. Num 9: northeast. Num 1: southwest. Num 3: southeast.",
      "Num −: up. Num +: down.",
    ] },
    { kind: "p", text: "To change a key, press its button, then press the new key. Escape gives up. To change a command, type in its box." },
    { kind: "p", text: "Press Add Shortcut for a new row and the X button to remove one. Reset to Defaults puts the number pad back. {target} works here too." },
    { kind: "p", text: "A shortcut does nothing while a window is open or while you type in another box." },
    { kind: "p", text: "Some keys can't be used:" },
    { kind: "list", items: [
      "Enter, Tab, and Escape stay with the command line.",
      "Cmd or Ctrl with W, T, N, Q, C, V, X, A, or Z, and F11 and F12, belong to the browser.",
      "Letters, digits, and other typing keys need Option, Alt, Ctrl, or Cmd held with them.",
    ] },
    // controls-fact-action-mode: Lazarus on a computer only (SettingsMenu.tsx toggle, mode.ts `useActionMode`, CharacterView `!phone`);
    // the bar keys are bars.ts `actionKey` (first two bars below, Enter opens the line), the line closes on send or Escape
    // (CommandInput.tsx), and plain keys may be bound except the bar keys (keybinds/keys.ts `refuseCombo`).
    ...(ctx.lazarus ? [
      { kind: "p", text: "In Action Mode, a shortcut can be a plain letter or key with nothing held. It works while the command line is closed. 1 to 0, -, and = stay with your bars." },
    ] satisfies ManualBlock[] : []),
    { kind: "p", text: "Number pad keys work while NumLock is off. A Mac has no NumLock, so they always work." },
    { kind: "p", text: "Your keyboard shortcuts are saved for your account and follow you to other devices." },
    ...(ctx.lazarus ? [
      { kind: "h", text: "Action Mode" },
      { kind: "devices", phone: "Action Mode is for a computer only.", desktop: "Action Mode lets you play from the keyboard without opening the command line. Turn it on in Settings." },
      { kind: "p", text: "While it is on, the command line stays closed. The keys 1 to 0, -, and = press the keys on your first bar, in order. Hold Shift for your second bar. Each key shows the key that presses it." },
      { kind: "p", text: "Press Enter to open the command line and type. Sending the line, or pressing Escape, closes it again." },
    ] satisfies ManualBlock[] : []),
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },

    { kind: "h", text: "How Queued Moves Work" },
    { kind: "p", text: "You can press move buttons faster than your character can walk. The game holds them and runs them in order." },
    { kind: "p", text: `If too many wait, the game says ${said("slowDown", "to slow down")}.` },
    { kind: "p", text: `If more arrive, the game drops each one and says ${said("typingIgnored", "so")}.` },
    { kind: "p", text: "Send a dropped command again once the others have run. Travel, loops, and auto-combat follow the same rules." },
    ctx.server === null
      ? { kind: "p", text: "A sysop can turn Travel and auto-combat off. Their buttons are then dimmed. Hover over one to see why." }
      : ctx.server.automation
        ? { kind: "p", text: "Travel and auto-combat are on for this server." }
        : { kind: "p", text: "Travel and auto-combat are turned off on this server." },
    { kind: "see", id: "map-and-travel", text: "Map and Travel" },
    { kind: "see", id: "paths-and-loops", text: "Paths and Loops" },
    { kind: "see", id: "auto-combat", text: "Auto-Combat" },
  ],
};
