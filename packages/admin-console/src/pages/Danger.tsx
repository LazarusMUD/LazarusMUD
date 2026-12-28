// Danger zone (old Danger tab): controls that cannot be undone, behind one reveal fold.
import { useState } from "react";
import { useRestartLeft } from "../app/Shell";
import { useLoad } from "../app/useLoad";
import { ActionButton, Actions, Card, Chip, ConfirmTyped, Field, NumberInput, Page, Skeleton, type HelpEntry } from "../kit";
import { cli, cliAs, errText } from "../lib/api";
import { fmtSecs, fmtWhen, plural } from "../lib/format";
import { isBool, isStr, nul, opt, shape } from "../lib/reply";
import { runLive } from "../lib/actions";
import { parseMinutes } from "../lib/server-settings";
import { refreshStatus, useShared } from "../lib/store";
import { resetFailureText } from "../lib/words";
import { toastSay } from "./players/parts";
import "../styles/players.css";

const PARTS = <>
  <p><b><i>Wipe All Characters</i></b> deletes every character now, and each player makes a new character the next time they enter the game. Accounts stay, and so do monsters, boss timers, items on the floor, and shop stock. The game saves some experience from a player's earlier characters for their next character. The wipe leaves that saved experience, so the next character still gets it. The game also carries evil points over from earlier characters (the count of evil deeds that marks a character as evil). The wipe clears those.</p>
  <p><b><i>Reset Monsters at Next Restart</i></b> removes every monster in the world, with what it carries, when the game server next restarts, and the world then fills with monsters the way a new server does. It does not touch boss timers, so a boss killed before the reset still comes back at its usual time.</p>
  <p>Limited items are rare items the game allows only a set number of. When a character is wiped or a monster is removed, the limited items it carried can be found again.</p>
  <p>Only <b><i>Cancel Monster Reset</i></b> calls off a waiting monster reset. Cancelling a restart does not: the monster reset still waits for the next restart.</p>
</>;

export const help = {
  worldReset: {
    guide: "world-reset",
    what: <>
      <p><b><i>Reset World</i></b> restarts the game server after a countdown and puts the world back as it was on its first start, while accounts, server settings, and your published world stay.</p>
      <p>Players are told at once, then with 10 minutes, 5 minutes, and 1 minute left. Until the countdown ends you can use <b><i>Cancel World Reset</i></b>, and cancelling the restart or starting another one also cancels the reset.</p>
      <p>The game server makes a backup first, and if the backup fails, nothing is reset. To go back, restore that backup on Server › Backups.</p>
      <p>The other controls each clear one part, so take a backup yourself before you use them.</p>
      {PARTS}
    </>,
    trouble: <>
      <p>If a reset fails, the world stays as it was, and the card says why.</p>
      <p>If the world editor's file is damaged:</p>
      <ol>
        <li>Stop the game server on Server › Updates.</li>
        <li>On the server computer, move <code>editor.db</code> out of the <code>db</code> folder and keep it.</li>
        <li>Start the game server, then reset again.</li>
      </ol>
      <p>Your published world stays, and edits you had not published are only in the file you moved.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

/** The line under the card's title, from `world status`. */
export const worldResetState = (r: { resetMonsters?: boolean } | null | undefined): string =>
  r?.resetMonsters ? "A monster reset is waiting for the next restart." : "No monster reset is waiting.";

/** How the last Reset world ended (`world status` lastReset). */
export function lastResetText(r: { at: string; ok: boolean; error?: string }): string {
  return r.ok ? `The world reset on ${fmtWhen(r.at)} worked. To go back, restore the backup made just before it, on Server › Backups.`
    : `The world reset on ${fmtWhen(r.at)} failed. Nothing was reset. ${resetFailureText(r.error ?? "")}`;
}

const isWorldStatus = nul(shape({ resetMonsters: opt(isBool), lastReset: opt(nul(shape({ at: isStr, ok: isBool, error: opt(isStr) }))) }));

function ResetWorld() {
  const [min, setMin] = useState("5");
  const minutes = parseMinutes(min);
  const restart = useRestartLeft();
  if (restart?.reset) {
    return (
      <Actions>
        <ActionButton run={async (say) => { await runLive("World Reset", ["world", "reset", "cancel"], say); void refreshStatus(); }}>Cancel World Reset</ActionButton>
      </Actions>
    );
  }
  return (
    <>
      <Field label="Reset in" htmlFor="wr-min" hint="Whole minutes, up to 1440. 0 resets at once.">
        <NumberInput id="wr-min" min={0} max={1440} /* cap: input restart delay, up to a day */ placeholder="5" after="minutes" value={min} onChange={(e) => setMin(e.target.value)} />
      </Field>
      <Actions>
        <ConfirmTyped label="Reset World" word="reset world" disabled={minutes === null}
          warning={<>
            <p>{minutes ? `The game server restarts in ${plural(minutes, "minute")} and resets the world. Players are told now.` : "The game server restarts now and resets the world."}{restart ? " This replaces the countdown that is running." : ""}</p>
            <p><b>Deleted:</b> every character with its items, coins, and experience, and every gang and bot.</p>
            <p><b>Put back as on the first start:</b> monsters, boss timers, limited items, items on the floor, doors and exits, and shop stock.</p>
            <p><b>Kept:</b> accounts, passwords, email addresses, bans, server settings, bug reports, and your world with every edit.</p>
            <p>The game server makes a backup first, and if the backup fails, nothing is reset.</p>
          </>}
          run={async () => { await runLive("World Reset", ["world", "reset", "in", String(minutes), "--yes"], toastSay); void refreshStatus(); }} />
      </Actions>
    </>
  );
}

function WorldReset() {
  const world = useLoad(() => cliAs(isWorldStatus, "world", "status"));
  const restart = useRestartLeft();
  const last = world.data?.lastReset;
  return (
    <Card title="World Reset" about="world reset" help={help.worldReset} className="dz-card"
      hint="Resets the world, or only its characters or monsters, for every player."
      status={restart?.reset ? <Chip tone="warn">{`In ${fmtSecs(restart.left)}`}</Chip> : undefined}>
      {last && <p className={`small ${last.ok ? "muted" : "bad"}`}>{lastResetText(last)}</p>}
      <ResetWorld />
      {world.first ? <Skeleton lines={1} /> : <p className={`small ${world.error ? "bad" : "muted"}`}>{world.error ?? worldResetState(world.data)}</p>}
      <Actions>
        <ActionButton kind="danger" confirmYes="Wipe All Characters" confirm="Delete every character on this server now, with its items and experience? You cannot undo this. Accounts, monsters, boss timers, items on the floor, and shop stock stay as they are, and so does experience kept from earlier characters."
          run={async (say) => { await runLive("Wipe All Characters", ["wipe", "--all", "--yes"], say); }}>Wipe All Characters</ActionButton>
        <ActionButton confirmYes="Reset Monsters" confirm="Remove every monster, with what it carries, at the next restart? The world then fills with monsters as a new server does, while boss timers, characters, items on the floor, and shop stock stay as they are."
          run={async (say) => {
            try { await cli("world", "reset-monsters"); say("Monster reset set for the next restart.", "ok"); } catch (e) { say(errText(e), "err"); }
            void world.reload();
          }}>Reset Monsters at Next Restart</ActionButton>
        <ActionButton run={async (say) => {
          try { await cli("world", "reset-monsters", "cancel"); say("Monster reset cancelled.", "ok"); } catch (e) { say(errText(e), "err"); }
          void world.reload();
        }}>Cancel Monster Reset</ActionButton>
      </Actions>
    </Card>
  );
}

export default function Danger() {
  return (
    <Page title="Danger Zone" hint="Controls that change the whole server. All but the Cancel buttons ask you to confirm.">
      <details className="dz dz-wrap">
        <summary>Show the Dangerous Controls</summary>
        <WorldReset />
      </details>
    </Page>
  );
}
