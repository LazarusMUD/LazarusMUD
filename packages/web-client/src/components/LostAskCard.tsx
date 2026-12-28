import type { LostAsk } from "@lazarus/automation/automation/droppedMembers";
import { useUnderAlerts } from "../layout/useUnderAlerts.js";
import { LeaveButton, LeaveCard } from "./LeaveDialog.js";

/**
 * The run's question about a lost member who is far off or past a deadly room (ADR-0032 amendment, owner s849;
 * SYS-platform-beta/follower-left-behind-other-causes). It stands in the game text's own box, under the alert strip, with no
 * scrim and no Escape: the game goes on under it, and the input line and the movement buttons are outside that box.
 * With no known way there is nothing to go back by, so only Go On Without is offered.
 */
export function LostAskCard({ ask, onAnswer }: { ask: LostAsk; onAnswer: (goBack: boolean) => void }) {
  const ref = useUnderAlerts<HTMLDivElement>();
  const { who, steps, deadly } = ask;
  return (
    <div ref={ref} className="lost-ask" role="dialog" aria-label={`${who} Was Left Behind`} aria-live="polite">
      <LeaveCard title={`${who} Was Left Behind`} buttons={<>
        {steps !== null && <LeaveButton main onClick={() => onAnswer(true)}>Go Back</LeaveButton>}
        <LeaveButton main={steps === null} onClick={() => onAnswer(false)}>Go On Without</LeaveButton>
      </>}>
        <p>{steps === null ? `There is no known way back to ${who}.` : `The way back to ${who} is ${steps} ${steps === 1 ? "step" : "steps"}.${deadly ? " It goes through a deadly room." : ""}`}</p>
      </LeaveCard>
    </div>
  );
}
