import { useEffect, useState } from "react";
import type { DownWait } from "@lazarus/automation/automation/droppedMembers";
import { pollMs } from "@lazarus/automation/model/gameClock";
import { useUnderAlerts } from "../layout/useUnderAlerts.js";
import { LeaveButton, LeaveCard } from "./LeaveDialog.js";

/** The alert due now (`StreamCore.inactiveAlert`), asked once a second: it comes by time alone, with nothing changing. */
export function useInactiveAlert(due: () => DownWait | null): DownWait | null {
  const [alert, setAlert] = useState<DownWait | null>(null);
  useEffect(() => {
    const look = () => setAlert((cur) => {
      const next = due();
      return cur && next && cur.who === next.who ? cur : next;
    });
    look();
    const t = setInterval(look, pollMs(1000));
    return () => clearInterval(t);
  }, [due]);
  return alert;
}

/**
 * The inactivity sign-out is near while this character waits for a knocked-out member, or lies knocked out itself
 * (SYS-platform-beta/long-wait-hung-up-inactive). The button sends an empty line, as pressing Enter does; the client never sends
 * it unasked. It stands where `LostAskCard` does, with no scrim: the game goes on, and any typed line clears it too.
 */
export function StillThereCard({ wait, onStay }: { wait: DownWait; onStay: () => void }) {
  const ref = useUnderAlerts<HTMLDivElement>();
  return (
    <div ref={ref} className="lost-ask" role="dialog" aria-label="Still There?" aria-live="polite">
      <LeaveCard title="Still There?" buttons={<LeaveButton main onClick={onStay}>Continue Waiting</LeaveButton>}>
        <p>{wait.who === null ? "You are still knocked down." : `${wait.who} is still knocked down.`} You will be logged out soon for inactivity.</p>
      </LeaveCard>
    </div>
  );
}
