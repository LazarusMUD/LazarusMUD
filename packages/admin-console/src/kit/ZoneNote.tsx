// SYS-platform-beta/console-time-zone: "Times in Europe/Berlin." beside a place where times are typed or read in bulk. The
// zone's name opens the setting (Server › Settings › General, Time zone card).
import { go } from "../app/router";
import { useShared } from "../lib/store";

export function ZoneNote({ lead = "Times in" }: { lead?: string }) {
  const zone = useShared((s) => s.zone);
  return (
    <p className="muted small zone-note">
      {lead}{" "}
      <button type="button" className="logs-link" title="Change the console's time zone" onClick={() => go("/server/settings/general", "tz-card")}>{zone}</button>.
    </p>
  );
}
