import type { WorldKindNames } from "@lazarus/protocol/messages";
import { statNames } from "@lazarus/automation/nav/kindNames";
import { useId, useState, useCallback, useMemo } from "react";
import { Avatar, type AvatarLook } from "../avatar/Avatar.js";
import { gameLine } from "../copy/gameText.js";
import { Icon } from "./Icon.js";
import { useServerAvatars } from "../avatar/shown.js";
import { useSkin } from "../skins/index.js";
import { VellumStatEditor } from "../interface/vellum/VellumStatEditor.js";

interface StatRange {
  current: number;
  /** Floor the editor may not go below (racial base in creation; current stat in train). */
  min: number;
  /** Racial base — the anchor CP-cost tiers count from. Equals `min` in creation. */
  base: number;
  max: number;
}

export interface StatEditorData {
  mode: "creation" | "train";
  givenName: string;
  familyName: string;
  gender: number;
  race: string;
  class: string;
  cpLeft: number;
  /** Train mode: the last name stays editable (the engine's `familyRules`, SYS-character-creation/train-stats-last-name). */
  familyRules?: { blankAllowed: boolean; minLength: number };
  stats: {
    str: StatRange;
    int: StatRange;
    wil: StatRange;
    agi: StatRange;
    hea: StatRange;
    chr: StatRange;
  };
  appearance: {
    hairLength: string[];
    hairColor: string[];
    eyeColor: string[];
    /** The saved looks the form opens on (train; the engine's `current`, SYS-character-creation/train-stats-looks). */
    current?: { hairLength: string; hairColor: string; eyeColor: string };
  };
}

interface Props {
  data: StatEditorData;
  onSubmit: (submission: StatEditorSubmission) => void;
  /** Train mode: leave without saving (vanilla's QUIT; the client sends `statEditorQuit`). */
  onQuit?: () => void;
  /**
   * The character's avatar look (the engine's `self`), drawn on the train screen with the hair and eyes as currently picked
   * (SYS-platform-beta/avatar-train-stats). Absent or null = no avatar.
   */
  look?: AvatarLook | null;
  /** The world's stat words (serverOptions.kindNames, SYS-platform-beta/world-kind-names-client); none = vanilla's. */
  kindNames?: WorldKindNames;
}

export interface StatEditorSubmission {
  type: "statEditorSubmit";
  givenName: string;
  familyName: string;
  gender: number;
  stats: { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
  hairLength: string;
  hairColor: string;
  eyeColor: string;
}

type StatKey = "str" | "int" | "wil" | "agi" | "hea" | "chr";

/**
 * The train editor's last-name field refusal, vanilla's `ljnvfy` texts (read from the login set by role
 * our own wording when the world sent none) plus the D-009 floor worded as the engine words it. An inner space is not refused: vanilla's field takes it and the SAVE keeps the old name (live s457), as the
 * engine does. SYS-character-creation/train-stats-last-name.
 */
export function familyFieldError(typed: string, rules: { blankAllowed: boolean; minLength: number }): string | undefined {
  const name = typed.trim();
  if (name.length === 0) return rules.blankAllowed ? undefined : gameLine("familyBlank", "Enter a last name.");
  const letters = name.replace(/\s+/g, "");
  if (letters.length > 18) return gameLine("familyTooLong", "A family name takes at most 18 letters.");
  if (!/^[A-Za-z]+$/.test(letters)) return gameLine("nameAlpha", "Use letters only in a name.");
  if (letters.length < rules.minLength) return `Your family name must be at least ${rules.minLength} characters long!`;
  return undefined;
}


const STAT_ORDER: StatKey[] = ["str", "int", "wil", "agi", "hea", "chr"];

function cpCostForStat(base: number, target: number): number {
  if (target <= base) return 0;
  const above = target - base;
  let cost = 0;
  let remaining = above;
  let tier = 1;
  while (remaining > 0) {
    const inTier = Math.min(10, remaining);
    cost += inTier * tier;
    remaining -= inTier;
    tier++;
  }
  return cost;
}

/**
 * CP spent on this stat right now: the ladder cost of moving from its ORIGINAL value
 * (range.current) up to `val`, with tiers anchored at the racial base. In creation
 * base === current so this is the full cost from base; in train mode it is only the
 * incremental spend above the stat the player walked in with.
 */
function spendOn(range: StatRange, val: number): number {
  return cpCostForStat(range.base, val) - cpCostForStat(range.base, range.current);
}

function costOfNextPoint(base: number, current: number): number {
  const above = current - base;
  return Math.floor(above / 10) + 1;
}

export function StatEditor({ data, onSubmit, onQuit, look, kindNames }: Props) {
  const STAT_LABELS = useMemo(() => statNames(kindNames), [kindNames]);
  // every field id hangs off this, so the visible label names its field and two editors on one page never share an id
  const fid = useId();
  const isCreation = data.mode === "creation";
  const familyEditable = isCreation || !!data.familyRules;
  const serverAvatars = useServerAvatars();
  const book = useSkin().id === "vellum";

  const [givenName, setGivenName] = useState(data.givenName);
  const [familyName, setFamilyName] = useState(data.familyName);
  const [gender, setGender] = useState(data.gender);
  const [stats, setStats] = useState(() => {
    const s: Record<StatKey, number> = {} as Record<StatKey, number>;
    for (const key of STAT_ORDER) {
      s[key] = data.stats[key].current;
    }
    return s;
  });
  // The saved looks when the engine sends them (train), else the first word of each list (SYS-character-creation/train-stats-looks).
  const startOn = (words: string[], saved: string | undefined, fallback: string) =>
    saved && words.includes(saved) ? saved : (words[0] ?? fallback);
  const [hairLength, setHairLength] = useState(() => startOn(data.appearance.hairLength, data.appearance.current?.hairLength, "none"));
  const [hairColor, setHairColor] = useState(() => startOn(data.appearance.hairColor, data.appearance.current?.hairColor, "black"));
  const [eyeColor, setEyeColor] = useState(() => startOn(data.appearance.eyeColor, data.appearance.current?.eyeColor, "black"));

  const totalCpSpent = useMemo(() => {
    let total = 0;
    for (const key of STAT_ORDER) {
      total += spendOn(data.stats[key], stats[key]);
    }
    return total;
  }, [stats, data.stats]);

  const cpLeft = data.cpLeft - totalCpSpent;
  const familyError = data.familyRules ? familyFieldError(familyName, data.familyRules) : undefined;

  const adjustStat = useCallback((key: StatKey, delta: number) => {
    setStats((prev) => {
      const cur = prev[key];
      const range = data.stats[key];
      const newVal = cur + delta;
      if (newVal < range.min || newVal > range.max) return prev;

      if (delta > 0) {
        if (data.cpLeft - (totalCpSpent - spendOn(range, cur) + spendOn(range, newVal)) < 0) return prev;
      }

      return { ...prev, [key]: newVal };
    });
  }, [data.stats, data.cpLeft, totalCpSpent]);

  const setStatDirect = useCallback((key: StatKey, value: number) => {
    setStats((prev) => {
      const range = data.stats[key];
      const clamped = Math.max(range.min, Math.min(range.max, value));
      const otherCost = totalCpSpent - spendOn(range, prev[key]);
      const newCost = spendOn(range, clamped);
      if (data.cpLeft - otherCost - newCost < 0) {
        let best = clamped;
        while (best > range.min && data.cpLeft - otherCost - spendOn(range, best) < 0) {
          best--;
        }
        return { ...prev, [key]: best };
      }
      return { ...prev, [key]: clamped };
    });
  }, [data.stats, data.cpLeft, totalCpSpent]);

  const handleSubmit = useCallback(() => {
    if (givenName.trim().length === 0 || familyError) return;
    onSubmit({
      type: "statEditorSubmit",
      givenName: givenName.trim(),
      familyName: familyName.trim(),
      gender,
      stats: { ...stats },
      hairLength,
      hairColor,
      eyeColor,
    });
  }, [givenName, familyName, familyError, gender, stats, hairLength, hairColor, eyeColor, onSubmit]);

  // The book draws its own spread from the same state (SYS-platform-beta/vellum-stat-editor); Original's markup is below.
  if (book)
    return (
      <VellumStatEditor
        title={isCreation ? "Character Creation" : "Train Stats"}
        save={isCreation ? "Save Character" : "Train Stats"}
        cpLeft={cpLeft}
        given={{ value: givenName, set: setGivenName, locked: !isCreation }}
        family={{ value: familyName, set: setFamilyName, locked: !familyEditable, error: familyError }}
        race={data.race}
        klass={data.class}
        gender={{ value: gender, set: setGender, locked: !isCreation }}
        stats={STAT_ORDER.map((key) => {
          const range = data.stats[key];
          const val = stats[key];
          return { key, label: STAT_LABELS[key], min: range.min, max: range.max, val, spent: spendOn(range, val),
            canLess: val > range.min, canMore: val < range.max && cpLeft >= costOfNextPoint(range.base, val),
            step: (d: number) => adjustStat(key, d), set: (v: number) => setStatDirect(key, v) };
        })}
        looks={[
          { label: "Hair Length", value: hairLength, set: setHairLength, words: data.appearance.hairLength },
          { label: "Hair Colour", value: hairColor, set: setHairColor, words: data.appearance.hairColor },
          { label: "Eye Colour", value: eyeColor, set: setEyeColor, words: data.appearance.eyeColor },
        ]}
        avatar={serverAvatars && !isCreation && look
          ? <Avatar look={{ ...look, hairLength, hairColor, eyeColor }} name={`${data.givenName} ${data.familyName}`.trim()} size="large" scale={2} />
          : null}
        canSave={!(cpLeft < 0 || givenName.trim().length === 0 || !!familyError)}
        onSave={handleSubmit}
        onQuit={!isCreation ? onQuit : undefined}
      />
    );

  return (
    <div className="stat-editor-overlay">
      <div className="stat-editor">
        <div className="stat-editor-header">
          <h2>{isCreation ? "Character Creation" : "Train Stats"}</h2>
          <div className="stat-editor-cp">
            <span className="cp-label">CP Left:</span>
            <span className={`cp-value ${cpLeft < 0 ? "cp-over" : ""}`}>{cpLeft}</span>
          </div>
        </div>

        <div className="stat-editor-body">
          <div className="stat-editor-left">
            {/* Identity */}
            <div className="stat-editor-section">
              <div className="stat-editor-field">
                <label htmlFor={`${fid}-given`}>Given Name</label>
                <input
                  type="text"
                  value={givenName}
                  onChange={(e) => setGivenName(e.target.value)}
                  // cap: source packages/engine/src/net/creation.ts:63 MAX_GIVEN_NAME 10, the game's given-name length (DLL)
                  maxLength={10}
                  disabled={!isCreation}
                  id={`${fid}-given`}
                  autoFocus
                />
              </div>
              <div className="stat-editor-field">
                <label htmlFor={`${fid}-family`}>Family Name</label>
                <input
                  type="text"
                  value={familyName}
                  onChange={(e) => setFamilyName(e.target.value)}
                  // cap: source packages/engine/src/net/creation.ts:64 MAX_FAMILY_NAME 18, the game's family-name length (DLL)
                  maxLength={18}
                  disabled={!familyEditable}
                  id={`${fid}-family`}
                  aria-invalid={familyError ? true : undefined}
                  aria-describedby={familyError ? "stat-editor-family-error" : undefined}
                />
                {familyError && <p id="stat-editor-family-error" className="form-error" role="alert">{familyError}</p>}
              </div>
              <div className="stat-editor-row-pair">
                <div className="stat-editor-field">
                  <label htmlFor={`${fid}-race`}>Race</label>
                  <input type="text" value={data.race} disabled id={`${fid}-race`} />
                </div>
                <div className="stat-editor-field">
                  <label htmlFor={`${fid}-class`}>Class</label>
                  <input type="text" value={data.class} disabled id={`${fid}-class`} />
                </div>
              </div>
              <div className="stat-editor-field">
                <label id={`${fid}-gender`}>Gender</label>
                <div className="stat-editor-toggle" role="group" aria-labelledby={`${fid}-gender`}>
                  <button
                    className={`toggle-btn ${gender === 0 ? "active" : ""}`}
                    onClick={() => setGender(0)}
                    disabled={!isCreation}
                  >Male</button>
                  <button
                    className={`toggle-btn ${gender === 1 ? "active" : ""}`}
                    onClick={() => setGender(1)}
                    disabled={!isCreation}
                  >Female</button>
                </div>
              </div>
            </div>

            {/* Stats */}
            <div className="stat-editor-section">
              {STAT_ORDER.map((key) => {
                const range = data.stats[key];
                const val = stats[key];
                const nextCost = costOfNextPoint(range.base, val);
                const canIncrease = val < range.max && cpLeft >= nextCost;
                // In train the floor is the stat walked in with, so "−" only takes back points placed this visit.
                const canDecrease = val > range.min;

                return (
                  <div className="stat-row-editor" key={key}>
                    <span className="stat-name" id={`${fid}-${key}`}>{STAT_LABELS[key]}</span>
                    <span className="stat-range">({range.min}–{range.max})</span>
                    <div className="stat-controls">
                      <button
                        className="stat-btn"
                        onClick={() => adjustStat(key, -1)}
                        disabled={!canDecrease}
                        aria-label={`One point less on ${STAT_LABELS[key]}`}
                      ><Icon name="minus" size={16} /></button>
                      <input
                        className="stat-val-input"
                        aria-labelledby={`${fid}-${key}`}
                        type="number"
                        min={range.min}
                        max={range.max}
                        value={val}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          if (!isNaN(parsed)) setStatDirect(key, parsed);
                        }}
                      />
                      <button
                        className="stat-btn"
                        onClick={() => adjustStat(key, 1)}
                        disabled={!canIncrease}
                        aria-label={`One point more on ${STAT_LABELS[key]}`}
                      ><Icon name="plus" size={16} /></button>
                    </div>
                    <span className="stat-cost">{spendOn(range, val)} CP</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="stat-editor-right">
            {/* Appearance */}
            <div className="stat-editor-section">
              <h3>Appearance</h3>
              {serverAvatars && !isCreation && look && (
                // the avatar follows the picks below before they are saved, as the creation wizard's does
                <div className="stat-editor-avatar">
                  <Avatar look={{ ...look, hairLength, hairColor, eyeColor }} name={`${data.givenName} ${data.familyName}`.trim()} size="large" scale={2} />
                </div>
              )}
              <div className="stat-editor-field">
                <label htmlFor={`${fid}-hairLength`}>Hair Length</label>
                <select id={`${fid}-hairLength`} value={hairLength} onChange={(e) => setHairLength(e.target.value)}>
                  {data.appearance.hairLength.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div className="stat-editor-field">
                <label htmlFor={`${fid}-hairColor`}>Hair Colour</label>
                <select id={`${fid}-hairColor`} value={hairColor} onChange={(e) => setHairColor(e.target.value)}>
                  {data.appearance.hairColor.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div className="stat-editor-field">
                <label htmlFor={`${fid}-eyeColor`}>Eye Colour</label>
                <select id={`${fid}-eyeColor`} value={eyeColor} onChange={(e) => setEyeColor(e.target.value)}>
                  {data.appearance.eyeColor.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* CP Cost Chart */}
            <div className="stat-editor-section">
              <h3>Point Costs</h3>
              <div className="cp-chart">
                <div>First 10 above base: 1 CP each</div>
                <div>Next 10: 2 CP each</div>
                <div>Every 10 after: 1 CP more each</div>
                <div className="cp-chart-spacer" />
                <div>+10: 10 CP total</div>
                <div>+20: 30 CP total</div>
                <div>+30: 60 CP total</div>
                <div>+40: 100 CP total</div>
                <div>+50: 150 CP total</div>
              </div>
            </div>
          </div>
        </div>

        <div className="stat-editor-footer">
          <button
            className="btn stat-editor-save"
            onClick={handleSubmit}
            disabled={cpLeft < 0 || givenName.trim().length === 0 || !!familyError}
          >
            {isCreation ? "Save Character" : "Train Stats"}
          </button>
          {!isCreation && onQuit && (
            <button className="btn btn-secondary stat-editor-quit" onClick={onQuit}>Cancel</button>
          )}
        </div>
      </div>
    </div>
  );
}
