import type { ManualSection } from "./types.js";

/**
 * Section 12 of the client manual (SYS-platform-beta/client-manual). Every claim, and the code that does it:
 * - Notices button: shown in the top bar only once something has arrived; unread count; opening marks it read; newest
 *   first with the time; Clear notices; at most `NOTICES_MAX` kept; kept in memory for this tab, a reload starts empty; no
 *   pop-up: components/NoticesButton.tsx, announcements/announcements.ts.
 * - What lands there: sysop broadcasts (stream/useStreamTap.ts `announce`; the terminal also draws a "Broadcast" block,
 *   announcements.ts `framedAnnouncement`); answers to requests and bug reports (announcements/requestNotice.ts `takeRequestFrame`;
 *   cleared on every character of the account: engine net/server/accountHelpers.ts `answersSeen`); settings the server would not keep (storage/serverSettings.ts `refusedNoticeText`); saved
 *   bug reports sent on reconnect (pages/CharacterView.tsx, hooks/bugOutbox.ts `sentNoticeText`).
 * - Event notices (SYS-platform-beta/event-shown-once, owner s821): the engine marks them `kind: "event"` (net/server/events.ts
 *   `tickEvents`, `sendRunningEvents`); stream/streamCore.ts keeps them out of the notices and Chat, so only the terminal's
 *   framed block shows them. The event's name chip and its tap card: components/ServerBadge.tsx.
 * - Message Sysop: character list button and an in-game menu row (components/GameMenu.tsx); the unread-reply badge and the menu button's dot;
 *   fields What is it about? / Message / How to reach you; Send; My requests list: components/ContactSysop.tsx,
 *   pages/LobbyScreen.tsx, pages/CharacterView.tsx, layout/PhoneScreen.tsx. Limits: hooks/accountFormat.ts
 *   `REQUEST_TEXT_MAX`, `REQUEST_CONTACT_MAX`; kinds: `REQUEST_KINDS`; engine net/accountSettings.ts has the same limits.
 * - Report a bug: menu row (components/GameMenu.tsx), on even when not connected; saved in this browser while the game is down
 *   (hooks/bugOutbox.ts: `OUTBOX_MAX` reports per account, sent on reconnect, `sentNoticeText`; pages/CharacterView.tsx); textarea limit `BUG_REPORT_MAX`; what rides along (skin,
 *   window size, browser, build, last `RECENT_LINES` lines of game text, and the drivers' state: components/bugReportAutomation.ts,
 *   engine `automationPart`, names scrubbed, SYS-platform-beta/bug-report-automation-state); other players' words and names kept
 *   `BUG_SPEECH_KEEP_DAYS` then emptied, never in the forwarded copy (engine platform/bugReports.ts `formatIssue`); closes by itself after a good send; stays open
 *   after a failure: components/BugReportModal.tsx. Message Sysop sends on a short socket when the game socket is down (hooks/accountApi.ts `sendRequestShortSocket`).
 *   A bug report appears in My requests as "Bug Report": `kindLabel`.
 * - Update banner: update/UpdateBanner.tsx (text, never reloads by itself), update/version.ts (`POLL_MS`, `CHECK_EVENT`; asked on entering the game by pages/CharacterView.tsx and on the character list coming up by pages/TerminalPage.tsx
 *   fired when the game socket connects; checks only while the page is visible; a live build that cannot be read never
 *   prompts, `isStale`). Menu > Update (only while an update is ready, `useUpdateAvailable`) and its hint: components/GameMenu.tsx.
 * - Maintenance strip: components/MaintenanceStrip.tsx (words: serverOptions.ts `maintenanceStrip`); stacked under the
 *   update banner by components/TopNotices.tsx.
 */
export const MESSAGES: ManualSection = {
  id: "messages",
  title: "Notices and Support",
  summary: "Notices from the sysop, messaging the sysop, bug reports, the new-version banner, and the maintenance strip.",
  blocks: (ctx) => [
    { kind: "h", text: "Notices" },
    { kind: "p", text: (ctx.lazarus ? "The Notices button appears in the running head (on a phone held sideways, first in the strip on the right) once" : "The Notices button appears in the top bar once") + " something has arrived. A number on it counts the notices you haven't read. Open it to read them, newest first, each with the time it came, and press Clear Notices to empty the list. Replies you clear are cleared for all your characters in the game." },
    { kind: "p", text: "Four kinds of notice arrive there:" },
    { kind: "list", items: [
      "Broadcasts from the sysop to everyone in the Realm.",
      "Replies to your requests and bug reports, and word when the sysop closes or reopens one.",
      "A warning when the server couldn't keep one of your settings.",
      "Word that bug reports saved while the game was down have been sent.",
    ] },
    { kind: "p", text: "Events, such as double experience, are announced in the game text, not in Notices: when one starts, as it nears its end, and when it ends. If you come in while one runs, you're told about it once." },
    { kind: "p", text: "While an event runs, its name shows above the game text. Press the name to read the whole event and its rates." },
    { kind: "p", text: "The list keeps the latest 20 notices until you reload the page." },
    { kind: "h", text: "Message Sysop" },
    { kind: "p", text: "The sysop runs this server. Use Message Sysop… for help with your account, a lost password, a player, or anything else. It works even when the game is disconnected." },
    { kind: "devices", phone: "In the game, open the menu and press Message Sysop…. On the character list, open Menu at the bottom and press Message Sysop….", desktop: "In the game, open the menu and press Message Sysop…. On the character list, press Message Sysop… at the top." },
    { kind: "p", text: "Under What Is It About?, choose a topic: Account Help, I Lost My Password and My Recovery Code, Report a Player, or Other." },
    { kind: "p", text: "Write your message in up to 2000 characters. How to Reach You is optional, takes up to 100 characters, and only the sysop sees it." },
    { kind: "p", text: "Press Send. My Requests lists your requests, open ones first, and the closed ones fold under Closed with the sysop's replies. In the game, a number on the Message Sysop… row counts the replies you haven't read, and a dot on the menu button shows one is waiting." },
    { kind: "h", text: "Report a Bug" },
    { kind: "devices", phone: "Open the menu and press Report a Bug.", desktop: "Open the menu and press Report a Bug." },
    { kind: "p", text: "Say what happened and what you expected, in up to 4000 characters, then press Send Bug Report. If it can be neither sent nor saved, the window stays open so you keep your text." },
    { kind: "p", text: "The report includes your theme, the window size, the browser, the client version, and the last 100 lines of game text. It also says what Auto-combat, Travel, and Automation were doing. The game adds your character and the room you were in, with how much light you had. The game text can hold other players' words and names. The server removes them from the report after 30 days, and leaves them out of any copy it passes on." },
    { kind: "p", text: "If the game isn't connected, the report is saved in this browser and sent when it reconnects, and a notice tells you. Up to 5 saved reports are kept; a sixth replaces the oldest." },
    { kind: "p", text: "Your reports show under Message Sysop… as Bug Report, and the answer arrives in Notices." },
    { kind: "h", text: "The New-Version Banner" },
    { kind: "p", text: "When the server has a newer version of the client, a banner says: A new version is ready. Press Update in it to load the new version; the menu's Update row does the same." },
    { kind: "p", text: "The client checks when the page opens, when you connect, when the character list comes up, when you come back to the tab, and every 5 minutes while the tab is in view. It never reloads by itself." },
    { kind: "h", text: "The Maintenance Strip" },
    { kind: "p", text: "When the sysop closes the game for maintenance, a strip across the top of the page warns you first, for example: The game closes for maintenance in 5 minutes. Once the game is down, the strip says so. Either may carry a few words from the sysop." },
    { kind: "see", id: "getting-started", text: "Getting Started" },
  ],
};
