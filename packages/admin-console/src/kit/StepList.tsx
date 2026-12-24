import { STEP_MARK, stepPercent, type Step } from "../lib/server-backups";
import { Icon, type IconName } from "./Icon";

/** Each state's icon; the colour is its class (console.css `.step-list`). An unknown state shows its own word with the waiting look. */
const LOOK: Record<string, IconName> = { waiting: "ring", running: "half", done: "check", failed: "x", skipped: "minus" };

/**
 * The steps of a run (update, restore, host restart, make a world live), each state in a column of its own: icon, colour
 * and word, apart from the step's name and detail (SYS-platform-beta/console-update-step-status-look, owner s830).
 * `local` rewrites the times inside a detail to the console's zone.
 */
export function StepList({ steps, local = (t) => t }: { steps: readonly Step[]; local?: (t: string) => string }) {
  return (
    <ol className="step-list small">
      {steps.map((s, i) => {
        const look = LOOK[s.state];
        return (
          <li key={i} className={look ? s.state : "waiting"} aria-current={s.state === "running" ? "step" : undefined}>
            <span className="step-state"><Icon name={look ?? "ring"} size={14} /> {`${STEP_MARK[s.state] ?? s.state}${stepPercent(s)}`}</span>{" "}
            <span className="step-text"><span className="step-name">{s.name}</span>{s.detail && <>{" "}<span className="step-detail">{local(s.detail)}</span></>}</span>
          </li>
        );
      })}
    </ol>
  );
}
