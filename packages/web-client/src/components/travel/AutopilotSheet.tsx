// Moved from TravelOverlay.tsx (SYS-platform-beta/travel-overlay-split, audit CA-6): the autopilot sheet, its word on an empty bank and the push tick.
import { allowanceText, unavailableText } from "@lazarus/automation/nav/offline";
import { useEscapeLayer } from "../escapeLayer.js";
import { HOME_SCREEN_HINT, PUSH_UNSUPPORTED_HINT, PUSH_WAITING_HINT } from "../../nav/offlinePush.js";
import { createPortal } from "react-dom";
import { useEffect, useRef } from "react";
import { type Travel } from "../../nav/useTravel.js";

/** The status line's word on a greyed Autopilot when the bank is empty (the server refuses a `go` with no time). */
export const NO_AUTOPILOT_TIME = "No Autopilot time · Earn it by playing";

/**
 * The autopilot sheet (owner s477): time left, what to do if a player attacks, Tell me when it ends, then Start autopilot.
 * The server takes the run at once; the tab goes back to the character list (useGameConnection, `started`).
 */
export function AutopilotSheet({ travel, name, onClose }: { travel: Travel; name: string; onClose: () => void }) {
  const { status, note, going, openSheet } = travel.offline;
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    openSheet();
    headRef.current?.focus();
  }, [openSheet]);
  useEscapeLayer(onClose); // the topmost layer closes on Esc (escapeLayer.ts)
  // The run stopped while the sheet was open (a death, a block): nothing left to hand over.
  const running = !!travel.status?.running;
  return createPortal(
    <div className="term-overlay controls-overlay" role="dialog" aria-label="Autopilot" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card leave-card autopilot-card">
        <h3 ref={headRef} tabIndex={-1}>Autopilot: {name}</h3>
        <p>{AUTOPILOT_SHEET_TEXT}</p>
        {status?.allowed ? (
          <>
            <p>Autopilot time: {status.unlimited ? "no limit" : allowanceText(status).replace(/ of Autopilot time$/, "")}</p>
            <label className="travel-check">
              If a Player Attacks:{" "}
              <select value={travel.offline.onAttack} onChange={(e) => travel.offline.setOnAttack(e.target.value === "fight" ? "fight" : "run")}>
                <option value="run">Run (walk back and leave the game)</option>
                <option value="fight">Fight Back</option>
              </select>
            </label>
            <OfflinePushTick push={travel.offlinePush} />
          </>
        ) : (
          <p className="hint">{unavailableText(status)}</p>
        )}
        {!running && <p className="hint">Run stopped · Start it again first</p>}
        {note && <p className="error" role="alert">{note}</p>}
        <div className="card-btns">
          <button type="button" className="tbtn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="tbtn primary" disabled={!travel.offline.canGo || going} onClick={() => travel.offline.go()}>
            {going ? "Starting…" : "Start Autopilot"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** What autopilot does, in the sheet (owner s477: never "offline" or "leave" on the control). */
const AUTOPILOT_SHEET_TEXT =
  "The server plays this run. Choose this character to take over.";

/**
 * SYS-platform-beta/offline-push: "Tell me when it ends" on this device, in the autopilot sheet. Never hidden without a word
 * (offline-push-tick-missing, s440).
 */
export function OfflinePushTick({ push }: { push: Travel["offlinePush"] }) {
  if (push.support === "home-screen") return <span className="hint">{HOME_SCREEN_HINT}</span>;
  if (push.support !== "ok") return <span className="hint">{PUSH_UNSUPPORTED_HINT}</span>;
  if (!push.ready) return <span className="hint">{PUSH_WAITING_HINT}</span>;
  return (
    <>
      <label className="travel-check">
        <input type="checkbox" checked={push.on} disabled={push.busy} onChange={(e) => push.set(e.target.checked)} /> Tell me when it ends
      </label>
      {push.note && <span className="hint">{push.note}</span>}
    </>
  );
}
