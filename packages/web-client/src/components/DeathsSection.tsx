import { useState } from "react";
import { Icon } from "./Icon.js";
import { whenText, type DeathEntry } from "@lazarus/automation/model/deaths/deaths";

const FIRST = 20;

export interface DeathsSectionProps {
  /** The character's deaths, newest first; null until the answer to the last open arrives. */
  deaths: readonly DeathEntry[] | null;
  /** Asked each time the section is opened: the list is fetched then, never before. */
  onOpen: () => void;
  /** The clock for "5 min ago"; the page's own by default. */
  now?: number;
  /** Drawn open, its list already asked for (a sheet that opened on it). */
  startOpen?: boolean;
  /** On its own sheet: a title, not a row to open and close. */
  bare?: boolean;
}

/**
 * The Deaths section (SYS-platform-beta/death-history, owner s534; device walk: SYS-platform-beta/death-history-device-check): closed until the player opens it, then the deaths this
 * character survived: what killed it, the room, when. The latest 20, with a button for the rest.
 */
export function DeathsSection({ deaths, onOpen, now, startOpen, bare }: DeathsSectionProps) {
  const [open, setOpen] = useState(startOpen === true);
  const [all, setAll] = useState(false);
  const toggle = () => {
    if (!open) onOpen();
    setOpen(!open);
  };
  const clock = now ?? Date.now();
  const shown = deaths ? (all ? deaths : deaths.slice(0, FIRST)) : [];
  return (
    <section className="deaths" data-open={open ? "" : undefined}>
      {bare ? (
        <h4 className="deaths-title"><Icon name="skull" size={16} /> Death Log</h4>
      ) : (
        <button type="button" className="sv-row deaths-head" aria-expanded={open} onClick={toggle}>
          <span className="sv-label"><Icon name="skull" size={17} className="gm-ico" />Death Log</span>
          <span className="sv-end"><Icon name="chev" size={16} className="deaths-chev" /></span>
        </button>
      )}
      {open && (
        <div className="deaths-body">
          {deaths === null ? (
            <p className="hint">Loading…</p>
          ) : deaths.length === 0 ? (
            <p className="hint">No deaths yet.</p>
          ) : (
            <>
              <ul className="deaths-list">
                {shown.map((d, i) => (
                  <li key={`${d.at}-${i}`} className="deaths-row">
                    <strong className="deaths-cause">{d.cause}</strong>
                    <span className="deaths-where">{d.roomName ?? "A place you couldn't see"}</span>
                    <span className="deaths-when">{whenText(d.at, clock)}</span>
                  </li>
                ))}
              </ul>
              {!all && deaths.length > FIRST && (
                <button type="button" className="tbtn" onClick={() => setAll(true)}>Show More</button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
