// Server › Settings › General: Play counts (SYS-platform-beta/editor-telemetry-map, editor-experience.md §19.2, main s795k:
// every sysop setting lives in the console). On unless turned off; the game reads it every minute, so it needs no restart.
import { useEffect, useState } from "react";
import { cliAs, errText } from "../../../lib/api";
import { isBool, shape } from "../../../lib/reply";
import { Card, Toggle, toast, type HelpEntry } from "../../../kit";

export const help = {
  playCounts: {
    guide: "play-counts",
    what: <>
      <p>The game counts how your world is played, by the day, for your builders. It counts room visits, monsters killed, player deaths, items picked up and quest steps reached.</p>
      <p>The counts never say who, because no account, character name or IP address is kept.</p>
      <p>Builders see them in the Content editor, where they show where players go, fight and die.</p>
      <p>Turn it off and the game stops counting within a minute. The counts kept so far stay.</p>
    </>,
    blank: <p>It is on until you turn it off.</p>,
  },
} satisfies Record<string, HelpEntry>;

export function PlayCounts() {
  const [on, setOn] = useState<boolean>();
  const [err, setErr] = useState<string>(); // a first read that failed says why instead of keeping grey bars
  useEffect(() => { void cliAs(shape({ on: isBool }), "play-counts").then((r) => setOn(r.on), (e) => setErr(errText(e))); }, []);
  const set = async (v: boolean) => {
    try {
      const r = await cliAs(shape({ on: isBool }), "play-counts", v ? "on" : "off");
      setOn(r.on);
      toast(r.on ? "The game counts play again." : "The game stops counting play within a minute.");
    } catch (e) { toast(errText(e), true); }
  };
  return (
    <Card loading={on === undefined && !err} title="Play Counts" help={help.playCounts} about="play counts" id="play-counts-card" hint="Counts how your world is played, for your builders.">
      {err && on === undefined && <p className="bad">{`Could not read the setting: ${err}`}</p>}
      {on !== undefined && <>
        <Toggle checked={on} onChange={(v) => void set(v)} label="Count How the World Is Played" />
        <p className="small muted">Counts visits, kills, deaths, items picked up and quest steps by the day. They never say who.</p>
      </>}
    </Card>
  );
}
