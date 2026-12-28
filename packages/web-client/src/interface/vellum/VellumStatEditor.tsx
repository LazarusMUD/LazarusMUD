import type { ReactNode } from "react";
import { Icon } from "../../components/Icon.js";
import { Stamp } from "./VellumDialogs.js";

/**
 * The stat editor in the book (SYS-platform-beta/vellum-stat-editor, owner s806): creation's stats step and `train stats` as an
 * open spread. On a computer the left page holds the names and the six stats as ledger rows, the right page Appearance and
 * Point Costs; on a phone it is one column with CP Left held at the top and the stamps at the foot. The state, the limits and
 * every word are StatEditor's (components/StatEditor.tsx): this file only draws them.
 */
interface Field { value: string; set: (v: string) => void; locked: boolean; error?: string }
interface StatRow {
  key: string; label: string; min: number; max: number; val: number; spent: number;
  canLess: boolean; canMore: boolean; step: (delta: number) => void; set: (value: number) => void;
}
interface Look { label: string; value: string; set: (v: string) => void; words: string[] }

export interface VellumStatEditorProps {
  title: string;
  save: string;
  cpLeft: number;
  given: Field;
  family: Field;
  race: string;
  klass: string;
  gender: { value: number; set: (g: number) => void; locked: boolean };
  stats: StatRow[];
  looks: Look[];
  avatar: ReactNode;
  canSave: boolean;
  onSave: () => void;
  onQuit?: () => void;
}

export function VellumStatEditor(p: VellumStatEditorProps) {
  return (
    <div className="vse-desk" data-scroll="">
      <div className="vse" role="group" aria-label={p.title}>
        <header className="vse-head">
          <h2>{p.title}</h2>
          <p className="vse-cp">
            <span>CP Left:</span>
            <b className={p.cpLeft < 0 ? "vse-over" : undefined}>{p.cpLeft}</b>
          </p>
        </header>

        {/* one scroller for both leaves on a phone, so the head and the stamps stay clear of the scroll fade; no box of its own on a computer */}
        <div className="vse-leaves">
        <section className="vse-page vse-left">
          <div className="vse-who">
            <label className="vse-field">
              <span>Given Name</span>
              {/* cap: source packages/engine/src/net/creation.ts:63 MAX_GIVEN_NAME 10, the game's given-name length (DLL) */}
              <input type="text" value={p.given.value} onChange={(e) => p.given.set(e.target.value)} maxLength={10} disabled={p.given.locked} autoFocus />
            </label>
            <label className="vse-field">
              <span>Family Name</span>
              {/* cap: source packages/engine/src/net/creation.ts:64 MAX_FAMILY_NAME 18, the game's family-name length (DLL) */}
              <input type="text" value={p.family.value} onChange={(e) => p.family.set(e.target.value)} maxLength={18} disabled={p.family.locked}
                aria-invalid={p.family.error ? true : undefined} aria-describedby={p.family.error ? "stat-editor-family-error" : undefined} />
              {p.family.error && <em id="stat-editor-family-error" className="vse-error" role="alert">{p.family.error}</em>}
            </label>
            <label className="vse-field vse-half">
              <span>Race</span>
              <input type="text" value={p.race} disabled />
            </label>
            <label className="vse-field vse-half">
              <span>Class</span>
              <input type="text" value={p.klass} disabled />
            </label>
            <div className="vse-field" role="group" aria-label="Gender">
              <span>Gender</span>
              <div className="vse-pair">
                {["Male", "Female"].map((word, g) => (
                  <Stamp key={word} main={p.gender.value === g} aria-pressed={p.gender.value === g} onClick={() => p.gender.set(g)} disabled={p.gender.locked}>{word}</Stamp>
                ))}
              </div>
            </div>
          </div>

          <ul className="vse-stats">
            {p.stats.map((s) => (
              <li key={s.key}>
                <span className="vse-stat">{s.label} <small>({s.min}–{s.max})</small></span>
                <span className="vse-step">
                  <Stamp className="vse-pm" onClick={() => s.step(-1)} disabled={!s.canLess} aria-label={`One point less on ${s.label}`}><Icon name="minus" size={16} /></Stamp>
                  <input
                    type="number"
                    aria-label={s.label}
                    min={s.min}
                    max={s.max}
                    value={s.val}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const parsed = parseInt(e.target.value, 10);
                      if (!isNaN(parsed)) s.set(parsed);
                    }}
                  />
                  <Stamp className="vse-pm" onClick={() => s.step(1)} disabled={!s.canMore} aria-label={`One point more on ${s.label}`}><Icon name="plus" size={16} /></Stamp>
                </span>
                <span className="vse-cost">{s.spent} CP</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="vse-page vse-right">
          <h3 className="vse-rub">Appearance</h3>
          <div className="vse-looks">
            {p.avatar && <div className="vse-avatar">{p.avatar}</div>}
            <div className="vse-lookfields">
              {p.looks.map((l) => (
                <label className="vse-field" key={l.label}>
                  <span>{l.label}</span>
                  <select value={l.value} onChange={(e) => l.set(e.target.value)}>
                    {l.words.map((v) => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <h3 className="vse-rub">Point Costs</h3>
          <div className="vse-costs">
            <p>First 10 above base: 1 CP each</p>
            <p>Next 10: 2 CP each</p>
            <p>Every 10 after: 1 CP more each</p>
            <ul>
              {[[10, 10], [20, 30], [30, 60], [40, 100], [50, 150]].map(([up, cp]) => (
                <li key={up}><span>+{up}:</span> <b>{cp} CP total</b></li>
              ))}
            </ul>
          </div>
        </section>
        </div>

        <footer className="vse-foot">
          {p.onQuit && <Stamp className="stat-editor-quit" onClick={p.onQuit}>Cancel</Stamp>}
          <Stamp main className="stat-editor-save" onClick={p.onSave} disabled={!p.canSave}>{p.save}</Stamp>
        </footer>
      </div>
    </div>
  );
}
