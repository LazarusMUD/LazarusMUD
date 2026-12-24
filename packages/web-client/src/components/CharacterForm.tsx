import type { WorldKindNames } from "@lazarus/protocol/messages";
import { statName } from "@lazarus/automation/nav/kindNames";
import type { StatKey } from "@lazarus/automation/nav/stats";
import { useState, useMemo, useCallback } from "react";
import { Icon } from "./Icon.js";
import { FormFieldValues, FormMode, cpCost, totalCpBudget } from "../stream/form-detector.js";
import { sameWord, type AppearanceLists } from "../stream/form-scriber.js";

interface CharacterFormProps {
  mode: FormMode;
  initialValues: FormFieldValues;
  onSubmit: (values: FormFieldValues) => void;
  onCancel: () => void;
  /** The world's appearance lists from the server (none known yet = only the form's current words). */
  appearance: AppearanceLists;
  /** The world's stat words (serverOptions.kindNames, SYS-platform-beta/world-kind-names-client); none = vanilla's. */
  kindNames?: WorldKindNames;
}

/** The world's words, with the form's current word first when the list lacks it (so the select can show it). */
function choices(list: readonly string[], current: string): readonly string[] {
  return list.some((w) => sameWord(w, current)) ? list : [current, ...list];
}
/** The list's spelling of the form's current word. */
function asListed(list: readonly string[], current: string): string {
  return list.find((w) => sameWord(w, current)) ?? current;
}

/** The form's stat fields in the stat sheet's order, each with its stat (the form calls Charm `cha`). */
const STAT_FIELDS: { key: keyof FormFieldValues["stats"]; stat: StatKey }[] = [
  { key: "str", stat: "str" },
  { key: "int", stat: "int" },
  { key: "wil", stat: "wil" },
  { key: "agi", stat: "agi" },
  { key: "hea", stat: "hea" },
  { key: "cha", stat: "chr" },
];

function titleCase(s: string): string {
  return s.replace(/(^|[\s-])(\S)/g, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

export function CharacterForm({ mode, initialValues, onSubmit, onCancel, appearance, kindNames }: CharacterFormProps) {
  const STAT_LABELS = STAT_FIELDS.map((f) => ({ key: f.key, label: statName(kindNames, f.stat) }));
  const [givenName, setGivenName] = useState(initialValues.givenName);
  const [familyName, setFamilyName] = useState(initialValues.familyName);
  const [stats, setStats] = useState(() => {
    const s: Record<string, number> = {};
    for (const { key } of STAT_LABELS) {
      s[key] = initialValues.stats[key].current;
    }
    return s;
  });
  const [hairLength, setHairLength] = useState(() => asListed(appearance.hairLength, initialValues.hairLength));
  const [hairColour, setHairColour] = useState(() => asListed(appearance.hairColor, initialValues.hairColour));
  const [eyeColour, setEyeColour] = useState(() => asListed(appearance.eyeColor, initialValues.eyeColour));

  const budget = useMemo(() => totalCpBudget(initialValues), [initialValues]);

  const cpSpent = useMemo(() => {
    let spent = 0;
    for (const { key } of STAT_LABELS) {
      spent += cpCost(stats[key] - initialValues.stats[key].min);
    }
    return spent;
  }, [stats, initialValues]);

  const cpRemaining = budget - cpSpent;

  const setStat = useCallback((key: string, value: number) => {
    setStats(prev => ({ ...prev, [key]: value }));
  }, []);

  const handleStatChange = useCallback((key: string, delta: number) => {
    setStats(prev => {
      const stat = initialValues.stats[key as keyof FormFieldValues["stats"]];
      const next = Math.max(stat.min, Math.min(stat.max, prev[key] + delta));
      const newSpent = cpSpent - cpCost(prev[key] - stat.min) + cpCost(next - stat.min);
      if (newSpent > budget) return prev;
      return { ...prev, [key]: next };
    });
  }, [initialValues, cpSpent, budget]);

  // Vanilla name rules (oracle capture 2026-10-04): given 1-10 letters, family 1-18 letters (blank
  // family refused, WCCMMUD.RLN BLANK_LASTNAME_ALLOWED=0); a 1-letter name is accepted; no minimum of 2.
  const nameValid = givenName.length >= 1 && givenName.length <= 10
    && familyName.length >= 1 && familyName.length <= 18
    && /^[a-zA-Z]+$/.test(givenName) && /^[a-zA-Z]+$/.test(familyName);

  const canSave = nameValid && cpRemaining >= 0;

  const handleSubmit = () => {
    if (!canSave) return;
    const result: FormFieldValues = {
      givenName: givenName.trim(),
      familyName: familyName.trim(),
      race: initialValues.race,
      className: initialValues.className,
      stats: {} as FormFieldValues["stats"],
      hairLength,
      hairColour,
      eyeColour,
      cpLeft: cpRemaining,
    };
    for (const { key } of STAT_LABELS) {
      result.stats[key] = {
        min: initialValues.stats[key].min,
        max: initialValues.stats[key].max,
        current: stats[key],
      };
    }
    onSubmit(result);
  };

  const isTraining = mode === "training";

  return (
    <div className="char-form-overlay">
      <div className="char-form">
        <div className="char-form-header">
          <h2>{isTraining ? "Train Stats" : "Character Creation"}</h2>
          <div className="char-form-cp">
            <span className={`char-form-cp-value ${cpRemaining < 0 ? "char-form-cp-over" : ""}`}>
              {cpRemaining}
            </span>
            <span className="char-form-cp-label">CP Remaining</span>
          </div>
        </div>

        <div className="char-form-body">
          <div className="char-form-section">
            <h3>Identity</h3>
            <div className="char-form-field">
              <label>Given Name</label>
              {isTraining ? (
                <span className="char-form-readonly">{initialValues.givenName}</span>
              ) : (
                <input
                  type="text"
                  value={givenName}
                  onChange={e => setGivenName(e.target.value.replace(/[^a-zA-Z]/g, ""))}
                  // cap: source packages/engine/src/net/creation.ts:63 MAX_GIVEN_NAME 10, the game's given-name length (DLL)
                  maxLength={10}
                  spellCheck={false}
                  autoComplete="off"
                />
              )}
            </div>
            <div className="char-form-field">
              <label>Family Name</label>
              <input
                type="text"
                value={familyName}
                onChange={e => setFamilyName(e.target.value.replace(/[^a-zA-Z]/g, ""))}
                // cap: source packages/engine/src/net/creation.ts:64 MAX_FAMILY_NAME 18, the game's family-name length (DLL)
                maxLength={18}
                spellCheck={false}
                autoComplete="off"
              />
            </div>
            <div className="char-form-field">
              <label>Race</label>
              <span className="char-form-readonly">{initialValues.race}</span>
            </div>
            <div className="char-form-field">
              <label>Class</label>
              <span className="char-form-readonly">{initialValues.className}</span>
            </div>
          </div>

          <div className="char-form-section">
            <h3>Stats</h3>
            <div className="char-form-cost-hint">
              First 10 above base: 1 CP each · Next 10: 2 CP · Every 10 after: 1 CP more
            </div>
            {STAT_LABELS.map(({ key, label }) => {
              const stat = initialValues.stats[key];
              const current = stats[key];
              const cost = cpCost(current - stat.min);
              return (
                <div key={key} className="char-form-stat">
                  <label>{label}</label>
                  <div className="char-form-stat-controls">
                    <button
                      className="char-form-stat-btn"
                      onClick={() => handleStatChange(key, -1)}
                      disabled={current <= stat.min}
                      aria-label={`One point less on ${label}`}
                    >
                      <Icon name="minus" size={16} />
                    </button>
                    <input
                      type="number"
                      className="char-form-stat-input"
                      value={current}
                      onChange={e => {
                        const v = parseInt(e.target.value);
                        if (!isNaN(v)) setStat(key, Math.max(stat.min, Math.min(stat.max, v)));
                      }}
                      min={stat.min}
                      max={stat.max}
                    />
                    <button
                      className="char-form-stat-btn"
                      onClick={() => handleStatChange(key, 1)}
                      disabled={current >= stat.max || cpRemaining <= 0}
                      aria-label={`One point more on ${label}`}
                    >
                      <Icon name="plus" size={16} />
                    </button>
                    <span className="char-form-stat-range">
                      {stat.min}–{stat.max}
                    </span>
                    <span className="char-form-stat-cost">{cost} CP</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="char-form-section">
            <h3>Appearance</h3>
            <div className="char-form-field">
              <label>Hair Length</label>
              <select value={hairLength} onChange={e => setHairLength(e.target.value)}>
                {choices(appearance.hairLength, initialValues.hairLength).map(h => (
                  <option key={h} value={h}>{titleCase(h)}</option>
                ))}
              </select>
            </div>
            <div className="char-form-field">
              <label>Hair Colour</label>
              <select value={hairColour} onChange={e => setHairColour(e.target.value)}>
                {choices(appearance.hairColor, initialValues.hairColour).map(h => (
                  <option key={h} value={h}>{titleCase(h)}</option>
                ))}
              </select>
            </div>
            <div className="char-form-field">
              <label>Eye Colour</label>
              <select value={eyeColour} onChange={e => setEyeColour(e.target.value)}>
                {choices(appearance.eyeColor, initialValues.eyeColour).map(h => (
                  <option key={h} value={h}>{titleCase(h)}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="char-form-footer">
          <button className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn" onClick={handleSubmit} disabled={!canSave}>
            Save Character
          </button>
        </div>
      </div>
    </div>
  );
}
