import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon.js";
import type { Automation } from "../automation/useAutomation.js";
import type { Travel } from "../nav/useTravel.js";
import type { SavedPlace } from "../nav/savedPlaces.js";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { brokenStep, type SavedPath } from "@lazarus/automation/automation/paths";
import { ownRowKey, renameOwn, type OwnRow, type OwnTab } from "../nav/mySaves.js";
import { useEscapeLayer } from "./escapeLayer.js";
import { LeaveButton, LeaveCard } from "./LeaveDialog.js";
import { ManualLink } from "./ManualLink.js";
import { NameForm } from "./NameForm.js";

/**
 * What the player made, at the top of its tab (`SYS-platform-beta/client-my-paths-section`, owner 2026-12-22), one row each
 * (`nav/mySaves.ts`): My Places on Destinations (saved rooms, one-way recordings) with Save This Place, My Loops on Loops with
 * Make a Loop, and Record a Path on both. `onStarted` fires when a run or a recording begins, so the overlay can get out of the way.
 */
export function PathsPanel({ tab, rows, hidden, savedRow, automation: a, travel, placeRow, loopRow, onRunRow, onDelete, onStarted, onSaved, onManual, onMakeLoop }: {
  tab: OwnTab;
  rows: readonly OwnRow[];
  /** Own rows the search leaves out: said, never silent. */
  hidden: number;
  /** The row just saved, marked until Travel closes. */
  savedRow: string | null;
  automation: Automation; travel: Travel;
  /** A saved place's list row, as the other places draw theirs. */
  placeRow: (p: SavedPlace) => ReactNode;
  /** A loop's list row, as the built-in loops draw theirs. */
  loopRow: (l: LoopEntry) => ReactNode;
  /** Run, or a tap on a one-way recording: opens its card, or starts it; returns why it can't. */
  onRunRow: (row: OwnRow) => string | null;
  onDelete: (row: OwnRow) => void;
  /** Save This Place saved this row. */
  onSaved: (id: string) => void;
  onStarted: () => void; onManual?: (id: string) => void;
  /** Opens Make a loop (`SYS-platform-beta/nav-loop-builder`): a loop built from the game's data, beside Record. */
  onMakeLoop?: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** Save This Place: the room it was pressed in, while its name is typed. */
  const [saving, setSaving] = useState<string | null>(null);
  const title = tab === "places" ? "My Places" : "My Loops";
  const listRef = useRef<HTMLElement>(null);
  const act = (why: string | null) => (why ? setError(why) : onStarted());
  /** The pressed button goes away, so the row's Run takes the focus it had. */
  const focusRun = (id: string) => requestAnimationFrame(() => focusOwnRun(listRef.current, id));

  const add = (row: OwnRow, path: SavedPath) => {
    const r = travel.addPathLoop(path);
    setError(typeof r === "string" ? r : null);
    setAdded(typeof r === "string" ? null : `${r.name} now makes bank and training trips`);
    if (typeof r !== "string") focusRun(row.id);
  };

  const startSaving = () => {
    const no = travel.here ? travel.cantSavePlace(travel.here) : "Look around first";
    setError(no);
    if (!no) setSaving(travel.here);
  };
  const save = (room: string, name: string) => {
    const r = travel.savePlace(room, name);
    setSaving(null);
    setError(typeof r === "string" ? r : null);
    if (typeof r === "string") return;
    onSaved(r.id);
    focusRun(r.id);
  };

  return (
    <section className="paths-panel" aria-label={title} ref={listRef}>
      <div className="travel-part">
        <h3>{title}</h3>
        {tab === "places" && (
          <button type="button" className="tbtn" onClick={startSaving}>
            <Icon name="plus" size={15} /> Save This Place
          </button>
        )}
        <button type="button" className="tbtn" onClick={() => act(a.startRecording())}>
          Record a Path
        </button>
        {onMakeLoop && (
          <button type="button" className="tbtn" onClick={onMakeLoop} title="Builds a loop for your levels">
            <Icon name="plus" size={15} /> Make a Loop…
          </button>
        )}
      </div>
      {saving !== null && <NameForm label="Place Name" name={travel.roomName(saving)} verb="Save" onDone={(name) => save(saving, name)} onCancel={() => setSaving(null)} />}
      {error && <p className="error" role="alert">{error}</p>}
      {added && !error && <p className="hint" role="status">{added}</p>}
      {rows.length > 0 && (
        <ul className="travel-list">
          {rows.map((row) => {
            const { path, loop, place } = row;
            const broken = path ? brokenStep(path) : -1;
            return (
              <li key={row.id} className="own-row" data-row={ownRowKey(row)}>
                {renaming === row.id ? (
                  <NameForm label={`Name of ${row.name}`} name={row.name} verb="Rename" onCancel={() => { setRenaming(null); focusRun(row.id); }}
                    onDone={(name) => { renameOwn({ travel, automation: a }, row, name); setRenaming(null); focusRun(row.id); }} />
                ) : (
                  <>
                    {place ? placeRow(place) : loop ? loopRow(loop) : path && !path.loop ? (
                      <div className="own-main">
                        <button type="button" className={`travel-row${savedRow === row.id ? " marked saved" : ""}`} onClick={() => setError(onRunRow(row))}>
                          {pathCells(path, savedRow === row.id)}
                        </button>
                      </div>
                    ) : path && (
                      <div className={`travel-row own-path${savedRow === row.id ? " marked" : ""}`}>
                        {pathCells(path, savedRow === row.id)}
                      </div>
                    )}
                    {broken >= 0 && (
                      <p className="hint own-broken"><Icon name="warn" size={14} /> {`Step ${broken + 1} has no command · Record it again`}</p>
                    )}
                    <div className="own-btns">
                      <button type="button" className="tbtn primary own-run" aria-label={`Run ${row.name}`} onClick={() => setError(onRunRow(row))}>
                        Run
                      </button>
                      {path?.loop && !loop && (
                        <button type="button" className="tbtn" aria-label={`Add Bank and Training Trips to ${row.name}`}
                          title="Also shops and pays tolls"
                          onClick={() => add(row, path)}>
                          Add Bank and Training Trips
                        </button>
                      )}
                      <button type="button" className="tbtn" aria-label={`Rename ${row.name}`} onClick={() => setRenaming(row.id)}>
                        Rename
                      </button>
                      <button type="button" className="tbtn" aria-label={`Delete ${row.name}`} onClick={() => onDelete(row)}>
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {hidden > 0 && <p className="hint">{hidden} hidden by your search</p>}
      {rows.length === 0 && hidden === 0 && (
        <p className="hint">{tab === "places"
          ? <><b><i>Save This Place</i></b> keeps the room you're in</>
          : <><b><i>Record a Path</i></b>, then walk it back to where you began</>}</p>
      )}
      {tab === "loops" && rows.some((r) => !r.loop) && (
        <p className="hint paths-hint">
          <b><i>Add Bank and Training Trips</i></b> to bank, shop, train, and pay tolls{" "}
          <ManualLink id="paths-and-loops" onOpen={onManual} />
        </p>
      )}
    </section>
  );
}

/** A recording's row: its kind, name and length. */
const pathCells = (path: SavedPath, isNew: boolean): ReactNode => (
  <>
    <span className="ico" title={path.loop ? "loop" : "one way"}><Icon name={path.loop ? "loop" : "right"} /></span>
    <span className="name">{path.name}{isNew && <span className="loop-badge">New</span>}</span>
    <span className="area">{path.loop ? "Recorded" : "Recorded · One Way"}</span>
    <span className="steps">{path.steps.length} {path.steps.length === 1 ? "step" : "steps"}</span>
  </>
);

/** Puts the keyboard on an own row's Run; never presses it. */
export function focusOwnRun(within: ParentNode | null, id: string): void {
  const row = [...(within?.querySelectorAll<HTMLElement>(".own-row") ?? [])].find((el) => el.dataset.row?.endsWith(`:${id}`));
  row?.querySelector<HTMLElement>(".own-run")?.focus();
}

/** Everything a delete takes, one line each: a path is one character's, its loop and a saved place the whole account's. */
export function deleteLines(row: OwnRow, character: string): string[] {
  const lines: string[] = [];
  if (row.place) lines.push("The place, for all your characters");
  if (row.path) lines.push(`The path ${character || "this character"} recorded`);
  if (row.loop) lines.push("The loop, for all your characters");
  return lines;
}

/** The question before anything the player made is deleted. The keyboard starts on Cancel. */
export function DeleteOwnAsk({ row, character, onDelete, onCancel }: { row: OwnRow; character: string; onDelete: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEscapeLayer(onCancel, { ref });
  useEffect(() => {
    [...(ref.current?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Cancel")?.focus();
  }, []);
  return (
    <div ref={ref} className="term-overlay controls-overlay" role="alertdialog" aria-modal="true" aria-label={`Delete ${row.name}?`} onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <LeaveCard title={`Delete ${row.name}?`} buttons={<><LeaveButton main onClick={onDelete}>Delete</LeaveButton><LeaveButton onClick={onCancel}>Cancel</LeaveButton></>}>
        <p>This deletes:</p>
        <ul className="delete-list">{deleteLines(row, character).map((l) => <li key={l}>{l}</li>)}</ul>
        {row.loop?.source === "recorded" && !row.path && <p>Another character's recorded path stays.</p>}
        <p>You cannot undo this.</p>
      </LeaveCard>
    </div>
  );
}
