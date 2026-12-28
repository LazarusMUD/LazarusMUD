import { useState } from "react";
import { useUnderAlerts } from "../layout/useUnderAlerts.js";
import type { OwnTab } from "../nav/mySaves.js";
import { LeaveButton, LeaveCard } from "./LeaveDialog.js";

/**
 * After Save Path: the path's name, where it went, and the box to rename it (SYS-platform-beta/client-my-paths-section). It stands where
 * `LostAskCard` does, with no scrim, and takes no focus: the game goes on under it. One line of text and one row of buttons, so it
 * fits the short game text of Original on a phone with the Map tab open.
 */
export function SavedPathCard({ name, tab, onSaveEnd, onRename, onDone, onShow }: {
  name: string;
  /** The Travel section it went to. */
  tab: OwnTab;
  /** A one-way walk: saves its last room as a place of its own, and says what came of it. */
  onSaveEnd?: () => string;
  onRename: (name: string) => void; onDone: () => void; onShow: () => void;
}) {
  const ref = useUnderAlerts<HTMLDivElement>();
  // The box can be empty while a new name is typed; the path keeps its last name until there is one.
  const [typed, setTyped] = useState(name);
  const [endSaid, setEndSaid] = useState<string | null>(null);
  return (
    <div ref={ref} className="lost-ask saved-path" role="dialog" aria-label="Path Saved" aria-live="polite">
      <LeaveCard title="Path Saved" buttons={<>
        <LeaveButton main onClick={onDone}>Done</LeaveButton>
        <LeaveButton onClick={onShow}>Show in Travel</LeaveButton>
        {onSaveEnd && !endSaid && <LeaveButton onClick={() => setEndSaid(onSaveEnd())}>Save Last Room</LeaveButton>}
      </>}>
        <p role="status">{endSaid ?? <>Saved to <b><i>{tab === "loops" ? "My Loops" : "My Places"}</i></b> in Travel</>}</p>
        <label className="saved-path-name">Name
          <input type="text" value={typed} spellCheck={false} onChange={(e) => { setTyped(e.target.value); onRename(e.target.value); }}
            onKeyDown={(e) => { if (e.key === "Enter") onDone(); }} />
        </label>
      </LeaveCard>
    </div>
  );
}
