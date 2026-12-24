// The ? at the end of the header's chips (cold read s420: the chips and the menu's numbers were explained nowhere).
// It lives under pages/ so help.test.tsx checks its guide anchor like every other popup.
import type { HelpEntry } from "../kit";

export const help = {
  topBar: {
    guide: "top-bar",
    guideLabel: "the top bar",
    what: <>
      <p>The chips in the top bar show the server at a glance, and pressing one opens its page.</p>
      <p>The first chip is the game server: Running, Starting, or Stopped. Next come its version, such as 0.1.7, and how many players are online.</p>
      <p>Some chips show only when they matter:</p>
      <ul>
        <li>The rates chip, when experience, coins, item drops, monster spawns, or health and mana regeneration is not ×1.</li>
        <li>An update chip, when a new version is ready.</li>
        <li>A restart or stop chip, counting down a planned one.</li>
        <li>Watchdog paused, while you have the game server stopped.</li>
      </ul>
      <p>On a phone the bar is shorter: the first chip adds the number online, and the labels are short, such as Update, Restart 4m 42s, and Paused. Press a chip for the rest.</p>
      <p>A number beside a menu item counts what waits for you there: beside Reports, the bug reports and player requests you have not closed.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;
