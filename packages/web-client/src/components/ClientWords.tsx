/**
 * SYS-platform-beta/client-copy-terms (s332, from the s329 cold read): the client's own words, defined once. The game's help
 * text is vanilla (ADR-0021); this list is the client's, so it lives in the client manual's Words section (s345). Every definition was
 * traced to the code that does it:
 * - the Realm / Leave the Realm: LeaveDialog.tsx (leaving quits the game's own way; signing out leaves a character standing
 *   for the RECONNECT option's ticks).
 * - character list: LobbyScreen.tsx (the signed-in screen, its Account and Message Sysop buttons).
 * - Security check: engine platform/turnstile.ts `failsOpen` (sign-in, recover, resume pass in an outage; sign-up and the
 *   reset mail wait).
 * - path, loop, run, lap, route, this world: automation/paths.ts, runner.ts, nav/loops.ts (`repairWalk`), nav/route.ts,
 *   useTravel.ts `planRoute` (s332 trace pass).
 * - Reconnect: pages/characterView/ConnectionScreens.tsx "Connection Lost" card; engine net/server.ts SESSION_TTL_MS, renewed on each resume and
 *   every TOKEN_RENEW_MS while connected. Keep me signed in: auth/keptSignIn.ts, engine platform/deviceLogin.ts.
 * - Chat, Broadcast channel: chat/ChatPane.tsx, chat/chatLog.ts (`sendBlocked`, the Broadcast tab), SettingsMenu.tsx
 *   "Show Chat"; JOIN 1..255 is engine commands/chat.ts `joinChannel` (SYS-platform-beta/client-chat-pane).
 */
import { WithCommands } from "./CommandText.js";


export const CLIENT_WORDS: readonly { word: string; text: string }[] = [
  { word: "The Realm", text: "The game world where your characters play. Enter the Realm puts a character in it." },
  {
    word: "Leave the Realm",
    text: "Ends play for this character and returns you to the character list. The character is saved. Do this before you sign out.",
  },
  {
    word: "Sign Out",
    text: "Ends your session on this device, and Keep Me Signed In with it. It is on the Account page. A character you leave in the Realm when you sign out stays there for 30 seconds by default and can still be attacked. Closing the tab leaves a character the same way but does not sign you out: with Keep Me Signed In ticked, your next visit signs you in.",
  },
  { word: "Character List", text: "The screen you see after you sign in. It lists your characters." },
  { word: "Sysop", text: "The person who runs this game server. To reach them, press Message Sysop… in the character list's menu." },
  { word: "Broadcast", text: "A message the sysop sends to everyone in the Realm. The Notices button keeps them." },
  { word: "Chat", text: "The game's chat, copied into tabs. The game text still shows every line. Settings can turn it off." },
  {
    word: "Broadcast Channel",
    text: "A numbered channel that players talk on. To join one, type `join` and a number from 1 to 255. Chat's Broadcast tab shows it. It is not a sysop Broadcast.",
  },
  {
    word: "Security Check",
    text: "A Cloudflare test that you are a person, not a program. If the check itself is down, you can still sign in. You cannot make an account or get a reset mail until it works again.",
  },
  {
    word: "Reconnect",
    text: "Signs this tab back in after a dropped connection, without your password. It works for about 12 hours after the connection drops. Signing out ends it.",
  },
  {
    word: "Keep Me Signed In",
    text: "A box on the sign-in page. Ticked, this device signs you in on its own for 30 days after it last signed you in, and asks for your password again after 90 days. Sign out ends it.",
  },
  { word: "Path", text: "A saved list of moves. You record one by walking." },
  { word: "Loop", text: "A path that ends in the room where it starts, so it can go around again. Travel's Loops list also holds loops that Make a Loop builds." },
  { word: "Run", text: "The client walking a path, a loop, or a Travel trip for you until it finishes or something stops it." },
  { word: "Lap", text: "One trip all the way around a loop. A run can stop after a set number of laps." },
  { word: "Route", text: "The shortest walk from your room to a place or to a loop's start. No route means Travel can't find a way there from here. It says why." },
  { word: "This World", text: "The rooms in this server's game data. A loop recorded somewhere else may need changes to fit them." },
];

/** The glossary list: the manual's Words section (SYS-platform-beta/client-manual section 13). */
export function WordList() {
  return (
    <dl className="help-words-list">
      {CLIENT_WORDS.map((w) => (
        <div key={w.word} className="help-word">
          <dt>{w.word}</dt>
          <dd><WithCommands text={w.text} /></dd>
        </div>
      ))}
    </dl>
  );
}
