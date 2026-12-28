import type { ReactNode } from "react";
import { doorVerbs, printedDoors } from "./doorButtons.js";
import "./doorsStrip.css";

/** Whether the strip draws anything (a phone's quiet status line still shows when it does). */
export const doorsStripShows = (exits: readonly string[]): boolean => printedDoors(exits).length > 0;

/** The status line with the Doors strip at its end (Lazarus only; CharacterView's and the fixture's status slot). */
export function StatusWithDoors({ status, exits, send, phone = false }: { status: ReactNode; exits: readonly string[]; send: (line: string) => void; phone?: boolean }) {
  return (
    <div className={`lz-sl-doors${phone ? " phone" : ""}`}>
      {/* The phone's foot hangs from the bottom edge: a door under the run line would lift its Stop as a run passes the room (s842). */}
      {!phone && status}
      <DoorsStrip exits={exits} send={send} phone={phone} />
      {phone && status}
    </div>
  );
}

/**
 * Doors (owner s729 pick A): each door the exits line printed, the door as printed, then its buttons; at the end of the status line
 * under the command line (on the phone, a line of its own above it). Lazarus only (StatusWithDoors); nothing when the line printed no door.
 * The buttons keep the focus in the command line.
 */
export function DoorsStrip({ exits, send, phone = false }: { exits: readonly string[]; send: (line: string) => void; phone?: boolean }) {
  const doors = printedDoors(exits);
  if (doors.length === 0) return null;
  return (
    <div className={`lz-doors${phone ? " phone" : ""}`} role="group" aria-label="Doors">
      {doors.map((d) => (
        <div key={d.dir} className="lz-door" data-dir={d.dir}>
          {/* Desktop: the pad's direction and the printed noun ("S door"), the printed line as its title; the phone has room for it. */}
          <span className="lz-door-name" title={phone ? undefined : d.exit}>{phone ? d.exit : d.short}</span>
          <span className="lz-door-verbs">
            {doorVerbs(d).map((v) => (
              <button key={v.id} type="button" className="tbtn" data-verb={v.id} title={`Sends: ${v.line}`}
                onMouseDown={(e) => e.preventDefault()} onClick={() => send(v.line)}>
                {v.label}
              </button>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}
