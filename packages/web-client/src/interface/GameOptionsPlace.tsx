import { useEffect, useRef, useState } from "react";
import {
  GAME_OPTION_GROUPS, setCommandFor, shownOptions, type GameOption, type GameOptionId, type GameOptionState,
} from "./gameOptions.js";

export interface GameOptionsProps {
  /** What the game last printed (`useGameOptions`): an option it has not printed yet shows no value. */
  state: GameOptionState;
  /** Sends a line as if typed; the game's reply prints and the row follows it. */
  send(line: string): void;
}

/**
 * SYS-platform-beta/v15-player-options (S2; owner picks s739 1A 2A 3A 4A): the Game Options place. Rows grouped Chat, Combat,
 * Items, Game Text; each label in plain words with the game's `set` word under it, a rate under its switch. A row the game has
 * not printed is disabled with no value, never a guessed default. A change sends the game's own `set` line (`setCommandFor`);
 * the control shows only what the game's reply says.
 */
export function GameOptions({ state, send }: GameOptionsProps) {
  const shown = shownOptions(state);
  const change = (id: GameOptionId, value: string) => {
    const line = setCommandFor(id, value);
    if (line) send(line);
  };
  return (
    <div className="game-options">
      {GAME_OPTION_GROUPS.map((g) => {
        const rows = shown.filter((o) => o.group === g && o.kind !== "rate");
        if (rows.length === 0) return null;
        return (
          <section key={g} className="go-group" aria-label={g}>
            <h3>{g}</h3>
            <div className="automation-settings go-rows">
              {rows.map((o) => (
                <div key={o.id} className="go-row">
                  <OptionControl o={o} value={state[o.id]} onChange={(v) => change(o.id, v)} />
                  {o.rate && (() => {
                    const r = shown.find((x) => x.id === o.rate);
                    return r ? <RateControl o={r} value={state[r.id]} onChange={(v) => change(r.id, v)} /> : null;
                  })()}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const Word = ({ o }: { o: GameOption }) => <small><code>set {o.word}</code></small>;

function OptionControl({ o, value, onChange }: { o: GameOption; value: string | undefined; onChange: (v: string) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const known = value !== undefined;
  useEffect(() => {
    if (box.current) box.current.indeterminate = !known;
  }, [known]);
  if (o.kind === "switch") {
    return (
      <div className="go-switch">
        <label className="travel-check">
          <input ref={box} type="checkbox" checked={value === "on"} disabled={!known} aria-label={o.label}
            onChange={(e) => onChange(e.target.checked ? "on" : "off")} />
          <span>{o.label}</span>
        </label>
        <Word o={o} />
      </div>
    );
  }
  return (
    <label>
      {o.label}
      <select aria-label={o.label} value={value ?? ""} disabled={!known} onChange={(e) => onChange(e.target.value)}>
        {!known && <option value="" />}
        {o.choices?.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
      <Word o={o} />
    </label>
  );
}

/** A rate (1-255) sends once typed in full: on Enter or leaving the field, not on each key. */
function RateControl({ o, value, onChange }: { o: GameOption; value: string | undefined; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onChange(draft);
    setDraft(null);
  };
  return (
    <label className="go-rate">
      {o.label}
      {/* cap: source packages/engine/src/commands/prefs.ts maxSetter keeps a byte (over 255 reads 255); the floor is 1, since off is the switch above */}
      <input type="number" inputMode="numeric" min={1} max={255} aria-label={o.label} disabled={value === undefined}
        value={draft ?? value ?? ""} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
      <Word o={o} />
    </label>
  );
}
