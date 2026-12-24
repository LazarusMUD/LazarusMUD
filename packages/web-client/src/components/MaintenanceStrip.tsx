import { useEffect, useState } from "react";
import { maintenanceStrip } from "@lazarus/automation/model/serverOptions";
import { useServerFacts } from "./ServerRates.js";

/**
 * SYS-platform-beta/maintenance-notice-other-pages + SYS-platform-beta/maintenance-countdown: one solid band across the top of
 * every page (look A, owner's pick) while the game is closed for maintenance, or a timed close is pending. It stacks under the
 * "new version" banner inside TopNotices, in the page flow, and does nothing when tapped. The countdown runs here between
 * the server's answers (UI only: the server closes on its own clock) and stops at "now" until the next answer.
 */
export function MaintenanceStrip() {
  const facts = useServerFacts();
  const [answered, setAnswered] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  // Each facts answer is a fresh object: that is the moment the countdown restarts from.
  useEffect(() => { const t = Date.now(); setAnswered(t); setNow(t); }, [facts]);
  const counting = !!facts && !facts.maintenance && !!facts.maintenanceClosing;
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [counting]);
  const strip = maintenanceStrip(facts, (now - answered) / 1000);
  if (!strip) return null;
  const at = strip.lead.indexOf(strip.bold);
  return (
    <div className={`maintenance-strip ${strip.kind}`} role="status">
      <span>
        {strip.lead.slice(0, at)}<strong>{strip.bold}</strong>{strip.lead.slice(at + strip.bold.length)}
        {strip.text && <> <span className="maintenance-text">{strip.text}</span></>}
      </span>
    </div>
  );
}
