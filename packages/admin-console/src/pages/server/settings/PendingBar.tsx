// The Settings help entries and the "not set up" card. The restart for saved settings is the bar at the bottom of every
// page (src/app/RestartBar.tsx, mockup board 1, s423).
import { Card, type HelpEntry } from "../../../kit";
import { useSettings } from "./pending";

export const help = {
  pending: {
    guide: "settings-apply",
    what: <>
      <p>Save keeps a setting, but the game starts using it only after this restart.</p>
      <p>One restart puts every saved change in use at once, from every card.</p>
      <p>The game server: players are saved first and see a short reconnect. Type a delay in minutes to warn them first. Enter 0 to restart right away.</p>
      <p>The tunnel: the game is unreachable for a few seconds.</p>
      <p>This console: players are not affected, and the page reloads by itself.</p>
      <p>A plain restart from Game › Live Ops keeps the old settings, and only this restart puts the saved changes in use.</p>
    </>,
  },
  notConfigured: {
    guide: "settings",
    what: <>
      <p>This console is not connected to an installed game server, so it has no settings to show.</p>
      <p>Open the console that came with your game server to change its settings.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

/** What every sub-page shows first: the "not set up" card on a console with no game server behind it. */
export function SettingsTop() {
  const { data, configured } = useSettings();
  return (
    <>
      {data && !configured && (
        <Card title="Settings" help={help.notConfigured} about="settings" id="su-none">
          <p className="muted">This console has no game server behind it, so there is nothing to set.</p>
        </Card>
      )}
    </>
  );
}
