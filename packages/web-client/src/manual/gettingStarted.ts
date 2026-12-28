import type { ManualSection } from "./types.js";
import { gameLine } from "../copy/gameText.js";
import { REALM_LABEL, REALM_WIDE_WHO_LABEL } from "../pages/realmLabels.js";

/**
 * Manual section 1, "Getting started" (SYS-platform-beta/client-manual). Every claim is traced to the code that does it;
 * sections1to3.test.ts pins the ones that can drift.
 * - Sign in / Create account buttons, Account name (max 20), Password (at least 12 when creating), Invite code only when the
 *   server asks, Email only when the server offers it, the privacy tick, "Forgot password?": pages/LoginPage.tsx `LoginPage`,
 *   `ForgotPassword`, `SignupEmailFields` (the server's answer is `fetchSignupInfo`: inviteRequired, emailOffered, emailRequired).
 * - The recovery code is shown once: components/RecoveryCodeNotice.tsx.
 * - The rates line under the logo on sign-in and the character list ("Exp", "Coin drops", a changed "Item drops" / "Monster spawns" /
 *   "Health and mana regeneration", PvP): components/ServerRates.tsx,
 *   serverOptions.ts `ratesLine`. The values are live, so none is written here.
 * - Reconnect works about 12 hours after a drop (engine net/server.ts SESSION_TTL_MS, renewed every TOKEN_RENEW_MS while
 *   connected), reload signs back in, closing the tab signs out unless kept: pages/LoginPage.tsx footnote; the "Connection
 *   lost" card with Reconnect and Sign out: pages/CharacterView.tsx.
 * - "Keep me signed in on this device" (SYS-platform-beta/account-stay-signed-in): the LoginPage box (ticked by default,
 *   auth/keptSignIn.ts); 30 days from its last sign-in (the password sign-in, then each sign-in on its own: engine net/server/auth.ts `rotateDeviceLogin`) and a 90-day cap: engine platform/deviceLogin.ts KEEP_IDLE_MS, KEEP_CAP_MS;
 *   Sign out ends it (hooks/useGameConnection.ts `signOut` -> `forgetKept`).
 * - Reconnects by itself (hooks/liveness.ts `resumePace`, `slowDelay` (10 s for 2 minutes, then 30 s) under the card (I16, client-visible-outage-needs-click), `RESUME_FAST_JITTER_MS`, `RESUME_SPAN_MS` (40 s of tries before the card, ws-page-retry-by-time), `RESTART_BACKOFF_MS`, `RESUME_TRY_DEADLINE_MS`, which `triesDeadline` puts on a press of Reconnect too (s556); engine `stop()` 1012; behind the edge, C3 `link up:false` holds the socket and resumes on it);
 *   a link that stops answering closes the command line, and lost commands are named: hooks/linkWatch.ts;
 *   drivers carry on (stream/lines.ts `startLinesAt`, SYS-platform-beta/ws-resume-keeps-automation); text the drop missed comes
 *   back first (stream/replayPoint.ts, engine session.ts `replayAfter`, REPLAY_KEEP; SYS-platform-beta/ws-resume-replay-gap).
 *   The grace is the sysop's RECONNECT option, 30 s by default (engine data/sysopOptions.ts `RECONNECT_GRACE_TICKS`).
 *   A resume past the grace is a fresh entry (engine `graceEnded`): the page drops the old fight, party and room contents and
 *   the drivers carry on (stream/streamCore.ts `freshEntry`, SYS-platform-beta/resume-fresh-entry-stale-state).
 * - Wrong passwords elsewhere: auth/deviceKey.ts, engine platform/deviceKey.ts and `accountLocked` (A2); the recovery code is
 *   never held by the account-wide lock (`authBlocked(..., false)`).
 * - Character list rows (Slot N, Empty, Create character, Enter the Realm, Switch to this character, In the Realm, Last seen,
 *   Delete character…, the name check, the suicide password note, Account (with Sign Out: components/AccountPanel.tsx), Message Sysop…, The Realm views (computer Who tab: realmLabels.ts `REALM_WIDE_WHO_LABEL`),
 *   Help): pages/LobbyScreen.tsx `renderRow`, `REALM_VIEWS`, `LobbyScreen`.
 * - Creation steps Race, Class, Alignment, Customise, their buttons, the name rules, Male / Female: components/CharacterCreationWizard.tsx
 *   `STEPS`, `GIVEN_RULE`, `FAMILY_RULE`.
 * - Leave the Realm: pages/CharacterView.tsx `leaveRealm` (sends the game's own quit); components/LeaveDialog.tsx
 *   `LeaveProgress` (progress, Try again, Switch to, Sign out anyway); companions/companions.ts `leaveRows` texts.
 * - Home Screen: index.html (manifest, apple-touch-icon, standalone), public/manifests/*.json (display standalone),
 *   components/SettingsMenu.tsx (App icon), components/GameMenu.tsx (Update), brand/appIcon.ts `ICON_SCHEMES`, `DEFAULT_ICON`.
 * - Settings sits behind the menu button: components/GameMenu.tsx (phone: a panel, layout/PhoneScreen.tsx).
 * - If the connection drops, nothing hands over (owner s477): Autopilot starts only on its button (engine net/server.ts
 *   `handleOffline`; offline-intentional-only): the full text is in map-and-travel.
 */
export const GETTING_STARTED: ManualSection = {
  id: "getting-started",
  title: "Getting Started",
  summary: "Sign in, make a character, enter and leave the Realm, reconnect, and add the app to your Home Screen.",
  blocks: () => [
    { kind: "h", text: "Signing In" },
    { kind: "p", text: "The sign-in page has two buttons at the top, Sign In and Create Account. An account name can be up to 20 characters." },
    { kind: "p", text: "Create Account needs a password of at least 12 characters and a tick on the privacy notice. The game refuses common passwords and passwords that contain the account name." },
    { kind: "p", text: "Some servers ask for an invite code or an email address. If you give an address, the server sends it a 6-digit code to type on the next screen. Press Edit Email Address… to fix a wrong address, or Sign Up Without Email when email is optional." },
    { kind: "p", text: "Keep Me Signed In on This Device starts ticked. Untick it on a computer that other people use." },
    { kind: "p", text: "A line under the logo shows this server's Exp and Coin drop rates and its PvP rule, and also Item drops, Monster spawns, or Health and mana regeneration when the server changes them. Read it before you play." },
    { kind: "p", text: "After you create an account, the client shows your recovery code once, so write it down. If you forget your password, press Forgot Password? and use the code, or reset by email if the server offers it. If you lose the code too, ask the sysop." },
    { kind: "p", text: "If someone tries many wrong passwords on your account, the account is held: sign-in may ask a browser it doesn't know for a quick check, or ask it to wait. The hold never stops a browser you've signed in with before, or the recovery code." },
    { kind: "see", id: "account", text: "Your Account: email, password, recovery code" },
    { kind: "see", id: "words", text: "Words: the Security check, the Realm, the sysop" },

    { kind: "h", text: "The Character List" },
    { kind: "p", text: "After you sign in, the list shows one row for each character slot. A row that says In the Realm is a character playing now, and an empty slot has a Create Character button." },
    { kind: "p", text: `On a computer, The Realm sits beside your characters and shows how many people are in the Realm now. Its ${REALM_WIDE_WHO_LABEL} tab lists who is playing, with ${REALM_LABEL.topten} under the list, and ${REALM_LABEL.gangs} has its own tab. A character in the top ten shows its place, such as 4th on the Heroes list. Help, Account, and Message Sysop… are along the top.` },
    { kind: "p", text: `On a phone, a tablet, or a narrow window, the bar at the bottom has Characters, The Realm, and Menu. The Realm shows how many people are in the Realm now, with ${REALM_LABEL.who}, ${REALM_LABEL.topten}, and ${REALM_LABEL.gangs} as tabs. Help, Account, and Message Sysop… are in Menu.` },
    // HelpPage.tsx (client-help-unified): one search over the game's help (helpindex), this manual and the FAQ with class advice
    // (help/search.ts `faq`, `advice`); each row tagged by TAG_LABEL (Game, Client, FAQ)
    { kind: "p", text: "Help has one search box that looks through the game's own help, this manual, and the common questions. Each result says where it comes from: Game, Client, or FAQ." },

    { kind: "h", text: "Making a Character" },
    { kind: "p", text: "Press Create Character on an empty slot to open the creation screen, which has four steps: Race, Class, Alignment, and Customise." },
    { kind: "p", text: "On Race, choose Male or Female and a race, then press Choose a Class. On Class, choose a class, then press Choose an Alignment. Each race and class card lists its Abilities." },
    { kind: "p", text: "On Alignment, press Yes or No to say whether this character is lawful. Once the character is created, you can't change the answer." },
    { kind: "p", text: "On Customise, enter a Given Name and a Family Name:" },
    { kind: "list", items: [
      "The Given Name is 3 to 10 letters, A to Z, must be unique, and can't be a game command.",
      "The Family Name is 3 to 18 letters, A to Z.",
    ] },
    { kind: "p", text: "Press Create Character when you're done, or Back to Characters to return to the list." },

    { kind: "h", text: "Entering the Realm" },
    { kind: "p", text: "Press Enter the Realm on a character's row. If that character is already playing in this window, the button says Switch Character." },
    { kind: "see", id: "the-screen", text: "The Screen: what you see once you're in" },
    { kind: "see", id: "party", text: "Party and Companions: Playing Several Characters" },

    { kind: "h", text: "Leaving the Realm" },
    { kind: "p", text: "Press Leave the Realm, which is in Menu on a phone. The game counts down before it lets you go. If an attack stops the countdown, press Try Again, or Switch to the character." },
    { kind: "p", text: `A character who is ${gameLine("mortallyWounded", "bleeding at 0 HP or below")} can't leave. Leave before you sign out, because a character still in the Realm is not safe.` },
    { kind: "p", text: "If other characters of yours are in the Realm, the client asks whether to Leave With this character or Leave With All of them." },
    { kind: "see", id: "death", text: "When a Character Dies" },

    { kind: "h", text: "Deleting a Character" },
    { kind: "p", text: "Press Delete… at the end of a character's row, then type the character's name to confirm. You can't delete a character that is in the Realm, and deleting can't be undone." },
    { kind: "p", text: "The Suicide Password box is for the password you set in the game with set suicide, so leave it empty if you set none." },

    { kind: "h", text: "If the Connection Drops" },
    { kind: "p", text: "When the connection drops, the game reconnects by itself, usually within a second or two. If it takes more than 4 seconds, Reconnecting… shows over the game. Once back, the game shows any text you missed and says if your last commands may not have reached it. If the server stops answering, the command line closes and Reconnecting… shows until it answers." },
    { kind: "p", text: "The server holds your character for 30 seconds, unless your sysop changed that. If you come back later, or the server restarted, your character was logged out and enters the Realm again. A notice above the game says so, and Close hides it." },
    { kind: "p", text: "Being logged out ends any fight your character was in, but auto-combat, a loop, or a trip that was running carries on." },
    { kind: "p", text: "While the connection is silent, auto-combat, loops, and trips send nothing and wait, then carry on once the game is back." },
    { kind: "p", text: "When the server restarts, the game shows The world is restarting… and you stay where you were. A command you type meanwhile is not sent, and the game says so." },
    { kind: "p", text: "If the game can't get back in, a Connection Lost card covers it. While the page is open in front of you, the game tries every 10 seconds for the card's first 2 minutes, then every half minute, and gets back in once the connection returns. Press Reconnect to try at once, or Back to Characters to return to your character list, still signed in. Your character is held the same way as after any dropped connection." },
    { kind: "p", text: "Phones and browsers can pause the game when you look away, and it reconnects when you return." },
    { kind: "p", text: "A dropped connection doesn't hand your run over to the server. To keep a run going while you're away, use Autopilot." },
    { kind: "see", id: "map-and-travel", text: "Map and Travel: Autopilot" },
    { kind: "p", text: "Reloading the page signs you back in without your password, for about 12 hours after the connection drops. If you were playing, you go straight back into the Realm." },
    { kind: "p", text: "If the page can't reach the server as it loads, it says Game Unreachable. While the page is open in front of you, it tries again every 10 seconds, later every half minute, and shows your characters once it gets through. Press Reconnect to try at once." },
    { kind: "p", text: "With Keep Me Signed In on This Device ticked, the device signs you in on its own for 30 days after it last signed you in. After 90 days it asks for your password again." },
    { kind: "p", text: "Without that box, closing the tab signs you out. Sign Out on the Account page signs you out and also ends Keep Me Signed In on This Device." },

    { kind: "h", text: "Adding the App to Your Home Screen" },
    { kind: "p", text: "Use your browser's own option to add this page to your Home Screen, where it opens as its own app." },
    { kind: "p", text: "Choose the icon first: open the menu, then Settings, then App Icon. There are seven: Arcane (the default), Ironclad, Oxblood, Frost, Verdant, Void, and Ember. To change an icon already on your Home Screen, remove the app and add it again." },
    { kind: "p", text: "When a newer version is ready, a banner offers Update, and the menu has an Update row too." },
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },
  ],
};
