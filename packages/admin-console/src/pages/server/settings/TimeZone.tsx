// Server › Settings › General: Time zone (SYS-platform-beta/console-time-zone, owner s433). One zone for the whole
// server: every console time shows in it, for every sysop, and the game's clock runs on it (the nightly cleanup time,
// time-of-day monsters; SYS-platform-beta/server-zone-wall-clock). Unset = the server's own zone.
import { useEffect, useState } from "react";
import { cliAs, errText } from "../../../lib/api";
import { isStr, opt, shape } from "../../../lib/reply";
import { applyZone, refreshZone, useShared } from "../../../lib/store";
import { fmtClock } from "../../../lib/format";
import { isZone, zoneNames } from "../../../lib/zone";
import { Button, Card, Field, TextInput, toast, type HelpEntry } from "../../../kit";

export const help = {
  timeZone: {
    guide: "console-time-zone",
    what: <>
      <p>Every date and time in this console shows in this time zone, including logs, events, reports, players and backups.</p>
      <p>It is one setting for the whole server, so every sysop sees the same times.</p>
      <p>A date and time you type, such as an event's start, is a time in this zone.</p>
      <p>The game runs on this time zone too, and the nightly cleanup runs at its time in this zone.</p>
      <p>Monsters that only come out at certain hours follow it as well.</p>
      <p>Players never see the zone's name.</p>
    </>,
    blank: <p>The console and the game use the time zone of the computer the server runs on. In Docker that is often UTC, so set it here.</p>,
    trouble: <p>If the zone you want is not in the list, type the name of a city in it, like Europe/Berlin.</p>,
  },
} satisfies Record<string, HelpEntry>;

/** The card's state line. */
export function zoneState(info: { saved: string; server: string; unknown?: boolean } | null, zone: string, clock: string): string {
  if (!info) return "Loading…";
  if (info.unknown) return `The game server is not answering, so the saved time zone is unknown. Times show in ${zone} for now.`;
  return info.saved
    ? `Console times show in ${info.saved}. It is ${clock} there now.`
    : `Not set. Console times show in the server's own time zone, ${info.server}. It is ${clock} there now.`;
}

export function TimeZone() {
  const info = useShared((s) => s.zoneInfo);
  const zone = useShared((s) => s.zone);
  const [typed, setTyped] = useState("");
  const [names] = useState(zoneNames);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { void refreshZone(); }, []);
  // The box follows the saved zone only when it changes (a save, another sysop's save). A read that answers with the same
  // zone after the sysop typed must not put it back over their text (console-timezone-webkit-flake, s677). Set during render,
  // not in an effect: an effect runs after the paint, so text typed once the new zone showed was overwritten a moment later
  // under load (console-timezone-flake-recurs, s761).
  const [shown, setShown] = useState<string | null>(null);
  if (info && info.saved !== shown) { setShown(info.saved); setTyped(info.saved); }
  const save = async (value: string) => {
    // the server checks it too; this only saves a round trip for a typo
    if (value && !isZone(value)) { toast(`"${value}" is not a time zone. Pick one from the list, like America/New_York.`, true); return; }
    try {
      const r = await cliAs(shape({ zone: opt(isStr) }), "time-zone", value || "clear");
      if (info) applyZone({ ...info, saved: r.zone ?? "", zone: r.zone || info.server, unknown: undefined });
      void refreshZone();
      toast(r.zone ? `Console times now show in ${r.zone}.` : "Console times now show in the server's own time zone.");
    } catch (e) { toast(errText(e), true); }
  };
  return (
    <Card loading={!info} title="Time Zone" help={help.timeZone} about="the time zone" id="tz-card" hint="The time zone the game and this console run on.">
      <p className="small muted" data-testid="tz-state">{zoneState(info, zone, fmtClock(now))}</p>
      <Field label="Time Zone" htmlFor="tz-name" hint="Type to search, then pick one. Leave it empty to use the server's own time zone.">
        <div className="actions">
          <TextInput id="tz-name" list="tz-names" value={typed} autoComplete="off" spellCheck={false} placeholder={info?.server || "America/New_York"}
            onChange={(e) => setTyped(e.target.value)} />
          <datalist id="tz-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
          <Button onClick={() => void save(typed.trim())}>Save Time Zone</Button>
        </div>
      </Field>
    </Card>
  );
}
