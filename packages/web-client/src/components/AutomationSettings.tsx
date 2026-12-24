import { useEffect, useId, useRef } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import type { Automation } from "../automation/useAutomation.js";
import type { Travel } from "../nav/useTravel.js";
import { useViewport } from "../layout/useViewport.js";
import { SettingsCards, SettingsPanes } from "./SettingsCards.js";

/** Who the settings are for, in the header ("Avtest Twoa · Level 6 Cleric"); absent before the stat lines arrive. */
export interface AutomationWho {
  name: string;
  level: number;
  className: string;
}

/**
 * Settings → Automation (`SYS-platform-beta/client-automation-settings-ui`, request E5 in
 * `mmud/docs/ideas/automation-party-requests-2026-10-24.md`): the loop and travel settings cards, given their own home so
 * the Travel overlay's "My paths" tab holds only the saved paths. The run confirmation keeps its own "Change settings".
 * Wider than a phone it is the two-pane window (`SettingsPanes`, ux-automation-sidebar); a phone keeps the cards, and says
 * whose settings they are under the title as the computer's subtitle does (phone-automation-who-line).
 */
export function AutomationSettings({ travel, automation, who, onClose }: {
  travel: Travel; automation: Automation; who?: AutomationWho | null; onClose: () => void;
}) {
  const titleId = useId();
  const { phone } = useViewport();
  const doneRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    doneRef.current?.focus();
  }, []);
  const escRef = useRef<HTMLDivElement>(null);
  useEscapeLayer(onClose, { ref: escRef }); // Esc closes it wherever focus is (escapeLayer.ts)
  return (
    <div
      className="term-overlay controls-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={escRef}
    >
      {phone ? (
        <div className="card controls automation-settings">
          <p id={titleId}>Automation</p>
          <p className="hint">{whoLine(who)}</p>
          <div className="rows">
            <SettingsCards travel={travel} automation={automation} loop />
          </div>
          <div className="card-btns">
            <button ref={doneRef} type="button" className="tbtn primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="card controls automation-settings automation-panes">
          <SettingsPanes travel={travel} automation={automation} titleId={titleId} subtitle={whoLine(who)} doneRef={doneRef} onDone={onClose} />
        </div>
      )}
    </div>
  );
}

/** "Avtest Twoa · Level 6 Cleric · Saves as you go" (canvas); just the last sentence before the stat lines. */
export function whoLine(who?: AutomationWho | null): string {
  const parts = who && who.name ? [who.name, who.level > 0 && who.className ? `Level ${who.level} ${who.className}` : null] : [];
  return [...parts.filter(Boolean), "Saves as you go"].join(" · ");
}
