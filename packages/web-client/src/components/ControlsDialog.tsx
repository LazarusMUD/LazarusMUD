import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import { Icon } from "./Icon.js";
import { bareAttack, DEFAULT_BINDINGS, TARGET_TOKEN, type Binding } from "../keybinds/bindings.js";
import { comboFromEvent, comboLabel, heldKeys, isMac, isModifierOnly, isPlainCombo, refuseCombo } from "../keybinds/keys.js";

interface ControlsDialogProps {
  bindings: Binding[];
  onChange: (next: Binding[]) => void;
  onClose: () => void;
  /** Action Mode is on (v15-bar-action-mode-k4): plain letters may be bound; they fire while the command line is closed. */
  actionMode?: boolean;
  /** Drawn as a place inside the one Settings window (v15-settings-one-window): no overlay, title or Done of its own. */
  bare?: boolean;
}

/**
 * Settings → Keyboard Shortcuts (client-requests-2026-10-22 item 6): rebind keys to one command line each.
 * Changes apply and save at once. The game's bindings are off while this is open, so pressing a
 * bound key here captures it rather than sending it. It covers the whole window: the terminal pane is
 * too short for the list.
 */
export function ControlsDialog({ bindings, onChange, onClose, actionMode = false, bare = false }: ControlsDialogProps) {
  const titleId = useId();
  const [capturing, setCapturing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!bare) doneRef.current?.focus();
  }, [bare]);

  const setRow = (i: number, row: Binding) => onChange(bindings.map((b, j) => (j === i ? row : b)));

  const capture = (i: number, e: KeyboardEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isModifierOnly(e)) return;
    if (e.key === "Escape") {
      setCapturing(null);
      setError(null);
      return;
    }
    const combo = comboFromEvent(e);
    const refused = refuseCombo(combo, actionMode);
    if (refused) {
      setError(`${comboLabel(combo)}: ${refused}`);
      return;
    }
    const owner = bindings.findIndex((b, j) => j !== i && b.key === combo);
    if (owner >= 0) {
      setError(`${comboLabel(combo)} already sends "${bindings[owner].command}"`);
      return;
    }
    setRow(i, { ...bindings[i], key: combo });
    setCapturing(null);
    setError(null);
  };

  const body = (
    <>
        <p className="hint">
          {actionMode ? "Letters work while the command line is closed" : `Letters and digits need ${heldKeys()}`}
          {!isMac() && " · Number pad needs NumLock off"}
        </p>
        <div className="rows">
          <table>
            <thead>
              <tr>
                <th scope="col">Key</th>
                <th scope="col">Command</th>
                <th scope="col" aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {bindings.map((b, i) => (
                <tr key={i}>
                  <td>
                    <button
                      type="button"
                      className={`tbtn key${capturing === i ? " capturing" : ""}`}
                      aria-label={`Key for ${b.command || "new shortcut"}`}
                      onClick={() => {
                        setCapturing(i);
                        setError(null);
                      }}
                      onKeyDown={capturing === i ? (e) => capture(i, e) : undefined}
                      onBlur={() => capturing === i && setCapturing(null)}
                    >
                      {capturing === i ? "Press a key…" : b.key ? comboLabel(b.key) : "Set Key"}
                    </button>
                  </td>
                  <td>
                    <input
                      type="text"
                      aria-label={`Command for ${b.key ? comboLabel(b.key) : "new shortcut"}`}
                      value={b.command}
                      spellCheck={false}
                      onChange={(e) => setRow(i, { ...b, command: e.target.value })}
                    />
                    {!actionMode && b.key && isPlainCombo(b.key) && (
                      <span className="hint" role="note">Action Mode only</span>
                    )}
                    {bareAttack(b.command) && (
                      <span className="hint" role="note">
                        Attacks your last target · Add <code>{TARGET_TOKEN}</code> for a new one
                      </span>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="tbtn"
                      aria-label={`Remove ${b.key ? comboLabel(b.key) : "new shortcut"}`}
                      onClick={() => onChange(bindings.filter((_, j) => j !== i))}
                    >
                      <Icon name="x" size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="hint">
          <code>{TARGET_TOKEN}</code>: the monster you fight, or the first one here
        </p>
    </>
  );
  const btns = (
    <>
      <button type="button" className="tbtn" onClick={() => onChange([...bindings, { key: "", command: "" }])}>
        Add Shortcut
      </button>
      <button type="button" className="tbtn" onClick={() => { onChange([...DEFAULT_BINDINGS]); setError(null); }}>
        Reset to Defaults
      </button>
    </>
  );
  const escRef = useRef<HTMLDivElement>(null);
  useEscapeLayer(onClose, { ref: escRef, open: !bare && capturing === null }); // Esc closes it wherever focus is, unless a key is being captured (escapeLayer.ts)
  if (bare) {
    return (
      <div className="controls sw-embed" onKeyDown={(e) => capturing !== null && e.key === "Escape" && e.stopPropagation()}>
        {body}
        <div className="card-btns">{btns}</div>
      </div>
    );
  }
  return (
    <div
      className="term-overlay controls-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={escRef}
    >
      <div className="card controls">
        <p id={titleId}>Keyboard Shortcuts</p>
        {body}
        <div className="card-btns">
          {btns}
          <button ref={doneRef} type="button" className="tbtn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
