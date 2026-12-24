import { whoColor, type CompanionAlert } from "../companions/companions.js";
import { Icon } from "./Icon.js";

export interface ShownAlert extends CompanionAlert {
  id: number;
  /** The view that raised it. */
  key: number;
  /** Its given name. */
  name: string;
  slot?: number;
}

/**
 * Alerts from the characters you aren't watching (companions.md §4: low HP, death, stuck, separated, can't reach you),
 * over the active view, each in its character's colour with Switch and Close. Switching answers that character's alerts.
 */
export function CompanionAlerts({ alerts, onSwitch, onDismiss, notices = [] }: {
  alerts: readonly ShownAlert[];
  onSwitch: (key: number) => void;
  onDismiss: (id: number) => void;
  /**
   * One-time page notices above the alerts, each with Close: the tab-sleep warning (`hooks/keepAwake.ts`), a resume after
   * the grace ran out (SYS-platform-beta/resume-after-grace-notice).
   */
  notices?: readonly { key: string; text: string; onDismiss: () => void }[];
}) {
  return (
    <div className="companion-alerts" role="status" aria-live="polite">
      {notices.map((n) => (
        <div key={n.key} className="companion-alert" data-kind="notice">
          <span className="companion-alert-text">{n.text}</span>
          <button type="button" className="tbtn primary" onClick={n.onDismiss}>
            Close
          </button>
        </div>
      ))}
      {alerts.map((a) => (
        <div key={a.id} className="companion-alert" data-kind={a.kind} style={{ borderColor: whoColor(a.slot) }}>
          <span className="companion-alert-text">{a.text}</span>
          <button type="button" className="tbtn primary" onClick={() => onSwitch(a.key)}>
            Switch to {a.name}
          </button>
          <button type="button" className="tbtn" onClick={() => onDismiss(a.id)} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
