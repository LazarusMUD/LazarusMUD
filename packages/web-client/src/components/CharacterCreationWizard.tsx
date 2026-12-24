import { Icon } from "./Icon.js";
import { Wordmark } from "../brand/Wordmark.js";
import { PRODUCT_NAME } from "../brand/systemName.js";
import { useSkin } from "../skins/index.js";
import { createContext, useContext, useState, useCallback, useMemo, useRef, useEffect, useLayoutEffect, type ReactNode } from "react";
import type { WorldKindNames } from "@lazarus/protocol/messages";
import { roleParagraphs } from "@lazarus/automation/model/originals";
import { armourName, armourRenamed, magicName, magicRenamed, statNames, statShort, weaponName, weaponRenamed } from "@lazarus/automation/nav/kindNames";
import { useServerAvatars } from "../avatar/shown.js";
import { Avatar, AvatarPicksControls, pickFields, type AvatarLook, type AvatarPicks } from "../avatar/Avatar.js";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";

export interface CreationStartData {
  type: "creationStart";
  accountName: string;
  /** The server shows avatars; a creation socket has no other source for it (SYS-platform-beta/avatars-wizard-flag). */
  avatars?: boolean;
  races: Array<{
    id: number;
    name: string;
    description: string;
    baseStats: { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
    maxStats: { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
    statPointPool: number;
    hpPerLevel: number;
    expModifier: number;
    /** The race's help page, word for word (SYS-platform-beta/creation-race-abilities); absent from an older server or a data set with no page. */
    abilities?: string[];
    /** The footnote an asterisked ability points to ("*..."), shown with the list in the detail panel. */
    abilitiesNote?: string;
    /** The help page's lore, paragraphs split by a blank line; the detail panel shows it in place of `description`. */
    lore?: string;
  }>;
  classes: Array<{
    id: number;
    name: string;
    description: string;
    hpPerLevel: number;
    /** Absent from an older server: then the card shows `hpPerLevel` alone. */
    maxHpPerLevel?: number;
    combatMultiplier: number;
    expModifier: number;
    castingType: number;
    spellMultiplier: number;
    weaponType: number;
    armourType: number;
    available?: boolean; // F-114: false => withheld from the current slice (render disabled)
    /** The class help page's Abilities items and lore, word for word; absent from an older server. */
    abilities?: string[];
    lore?: string;
  }>;
  appearance: {
    hairLength: string[];
    hairColor: string[];
    eyeColor: string[];
  };
  /** The world's stat, magic and armour words (SYS-platform-beta/world-kind-names-client); absent from an older server = vanilla's. */
  kindNames?: WorldKindNames;
  /** The form's starting answers (the account's permanent record); absent from an older server. */
  defaults?: { givenName: string; familyName: string; hairLength: string; hairColor: string; eyeColor: string };
}

export interface CreationSubmitPayload {
  type: "creationSubmit";
  raceId: number;
  classId: number;
  lawful: boolean;
  givenName: string;
  familyName: string;
  gender: number;
  stats: { str: number; int: number; wil: number; agi: number; hea: number; chr: number };
  hairLength: string;
  hairColor: string;
  eyeColor: string;
  /** The avatar's cosmetic pick, a client cosmetic (SYS-platform-beta/avatar-cosmetics-format); absent = the race's beard. */
  beard?: string;
}

/** The server's live name verdict (SYS-character-creation/name-guidance); it echoes the names it judged. */
export interface NameCheckResult {
  type: "nameCheckResult";
  givenName: string;
  familyName: string;
  ok: boolean;
  given?: NameRefusal;
  family?: NameRefusal;
  fullName?: string;
}

/** The vanilla refusal text, and our plain-words hint where it doesn't say why (D-002). */
export interface NameRefusal {
  error: string;
  hint?: string;
}

interface Props {
  data: CreationStartData;
  error: string | null;
  onSubmit: (payload: CreationSubmitPayload) => void;
  /** Leave the wizard for the character picker (closes the socket). */
  onBack?: () => void;
  /** Ask the server for its name verdict (debounced here). */
  onNameCheck?: (givenName: string, familyName: string) => void;
  nameCheck?: NameCheckResult | null;
}

/** Shown before anyone types: the server's rules (creation.ts validateName; D-009 floor of 3). */
const GIVEN_RULE = "3-10 letters · Unique · Not a command";
const FAMILY_RULE = "3-18 letters";
// cap: engineering name check debounce
const NAME_CHECK_DEBOUNCE_MS = 300;

type WizardStep = "race" | "class" | "lawful" | "stats";
type StatKey = "str" | "int" | "wil" | "agi" | "hea" | "chr";

const STEPS: { key: WizardStep; label: string }[] = [
  { key: "race", label: "Race" },
  { key: "class", label: "Class" },
  { key: "lawful", label: "Alignment" },
  { key: "stats", label: "Customise" },
];

const STAT_ORDER: StatKey[] = ["str", "int", "wil", "agi", "hea", "chr"];
/** The world's words for stats and magic and armour kinds, for every step (the wizard's `data.kindNames`; none = vanilla's). */
export const KindNamesContext = createContext<WorldKindNames | undefined>(undefined);
/** The stat words: long for rows, short for the race card's six-cell strip (owner s413, option D). */
function useStatWords(): { long: Record<StatKey, string>; short: (k: StatKey) => string } {
  const k = useContext(KindNamesContext);
  return useMemo(() => ({ long: statNames(k), short: (key: StatKey) => statShort(k, key) }), [k]);
}

/*
 * Class facts in the game's own words (a world that renames a magic, armour or weapon kind has its word shown: kindNames): the class help topics' lines for hit points per level, magic,
 * combat, weapons, armour and the experience percentage, and the race topics' experience bonus. The mapping from the class record was checked against
 * every class's help text (s332): HP/Level runs from hpPerLevel to hpPerLevel + maxHpPerLevel, Combat 3-7 is Poor to
 * Excellent, Magic is the school and the spell level (Bardic and Kai alone), and class EXP is 100 plus the modifier.
 */
export const COMBAT_WORDS: Record<number, string> = { 3: "Poor", 4: "Fair", 5: "Average", 6: "Good", 7: "Excellent" };
/** The help's "Weapons" words: 1-H is the any-one-handed-weapon phrase, Staff is the staff-and-dagger-only phrase. */
export const WEAPON_LABELS: Record<number, string> = { 4: "One-handed", 7: "Blunt", 8: "Any", 9: "Staff" };
/** The help's "Armour" words: Leather is the up-to-studded phrase, Scale is the up-to-scale phrase. */
export const ARMOUR_LABELS: Record<number, string> = { 1: "Robes", 2: "Ninja", 6: "Leather", 7: "Chain", 8: "Scale", 9: "Any" };

/** A school that prints its spell level after its word ("Mage-3"); Bardic and Kai print the word alone. */
const LEVELLED_SCHOOLS = new Set([1, 2, 3]);

/** The card's Magic word: the help pages' phrasing for a kind the world keeps, the world's word for one it renames. */
export function magicLabel(castingType: number, level: number, k?: WorldKindNames): string {
  if (!magicRenamed(k, castingType)) {
    if (castingType === 4) return "Bardic";
    const school = magicName(undefined, castingType);
    if (!school) return `Type ${castingType}`;
    return LEVELLED_SCHOOLS.has(castingType) ? `${school}-${level}` : school;
  }
  const word = magicName(k, castingType)!;
  return LEVELLED_SCHOOLS.has(castingType) ? `${word}-${level}` : word;
}

/** The card's Armour word: the help pages' phrasing (ARMOUR_LABELS) for a kind the world keeps, the world's word for one it renames. */
export function armourLabel(armourType: number, k?: WorldKindNames): string {
  if (armourRenamed(k, armourType)) return armourName(k, armourType)!;
  return ARMOUR_LABELS[armourType] ?? armourName(undefined, armourType) ?? `Type ${armourType}`;
}

/**
 * The card's Weapons word (SYS-platform-beta/client-weapon-kind-names): the help pages' phrasing (WEAPON_LABELS) for a kind the
 * world keeps, the world's word (kindNames.weapons) for one it renames.
 */
export function weaponLabel(weaponType: number, k?: WorldKindNames): string {
  if (weaponRenamed(k, weaponType)) return weaponName(k, weaponType)!;
  return WEAPON_LABELS[weaponType] ?? weaponName(undefined, weaponType) ?? `Type ${weaponType}`;
}

export function hpLabel(cls: { hpPerLevel: number; maxHpPerLevel?: number }): string {
  return cls.maxHpPerLevel ? `${cls.hpPerLevel}-${cls.hpPerLevel + cls.maxHpPerLevel}` : `${cls.hpPerLevel}`;
}

export const classExp = (mod: number): string => `${100 + mod}%`;
export const raceExp = (mod: number): string => `${mod >= 0 ? "+" : ""}${mod}%`;
const signed = (n: number): string => `${n > 0 ? "+" : ""}${n}`;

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

function costOfNextPoint(base: number, current: number): number {
  const above = current - base;
  return Math.floor(above / 10) + 1;
}

function costOfNextN(base: number, current: number, n: number): number {
  let total = 0;
  for (let i = 0; i < n; i++) {
    const above = (current + i) - base;
    total += Math.floor(above / 10) + 1;
  }
  return total;
}

/** Where a stat sits in its race's range; the skin colours each tier (screens.css). */
function statTier(value: number, rangeMin: number, rangeMax: number): string {
  const span = rangeMax - rangeMin;
  if (span === 0) return "flat";
  const ratio = (value - rangeMin) / span;
  if (ratio >= 0.7) return "high";
  if (ratio >= 0.4) return "mid";
  if (ratio >= 0.2) return "low";
  return "min";
}

export function CharacterCreationWizard({ data, error, onSubmit, onBack, onNameCheck, nameCheck = null }: Props) {
  const contextAvatars = useServerAvatars();
  const serverAvatars = AVATARS_AVAILABLE && (data.avatars ?? contextAvatars); // parked, owner s869
  const [step, setStep] = useState<WizardStep>("race");
  const [selectedRaceId, setSelectedRaceId] = useState<number | null>(null);
  const [selectedClassId, setSelectedClassId] = useState<number | null>(null);
  const [lawful, setLawful] = useState<boolean | null>(null);
  const [givenName, setGivenName] = useState(data.defaults?.givenName ?? data.accountName);
  const [familyName, setFamilyName] = useState(data.defaults?.familyName ?? "");
  const [gender, setGender] = useState(0);
  const [stats, setStats] = useState<Record<StatKey, number> | null>(null);
  // The world's own lists from the server (appearance-words-editable); no fixed word here: an empty list sends "", which the
  // engine reads as the list's first word (player/appearance.ts).
  const [hairLength, setHairLength] = useState(data.defaults?.hairLength ?? data.appearance.hairLength[0] ?? "");
  const [hairColor, setHairColor] = useState(data.defaults?.hairColor ?? data.appearance.hairColor[0] ?? "");
  const [eyeColor, setEyeColor] = useState(data.defaults?.eyeColor ?? data.appearance.eyeColor[0] ?? "");
  // The avatar's cosmetic pick; "" = the race's beard (SYS-platform-beta/avatar-cosmetics-format).
  const [picks, setPicks] = useState<AvatarPicks>({ beard: "" });

  const selectedRace = useMemo(
    () => data.races.find((r) => r.id === selectedRaceId) ?? null,
    [data.races, selectedRaceId],
  );

  const selectedClass = useMemo(
    () => data.classes.find((c) => c.id === selectedClassId) ?? null,
    [data.classes, selectedClassId],
  );


  const selectRace = useCallback((raceId: number) => {
    setSelectedRaceId(raceId);
    const race = data.races.find((r) => r.id === raceId);
    if (race) {
      const s: Record<StatKey, number> = {} as Record<StatKey, number>;
      for (const key of STAT_ORDER) s[key] = race.baseStats[key];
      setStats(s);
    }
  }, [data.races]);

  const totalCpSpent = useMemo(() => {
    if (!selectedRace || !stats) return 0;
    let total = 0;
    for (const key of STAT_ORDER) {
      total += cpCostForStat(selectedRace.baseStats[key], stats[key]);
    }
    return total;
  }, [stats, selectedRace]);

  const cpLeft = (selectedRace?.statPointPool ?? 0) - totalCpSpent;

  const adjustStat = useCallback((key: StatKey, delta: number) => {
    if (!selectedRace || !stats) return;
    setStats((prev) => {
      if (!prev) return prev;
      const cur = prev[key];
      const newVal = cur + delta;
      if (newVal < selectedRace.baseStats[key] || newVal > selectedRace.maxStats[key]) return prev;
      if (delta > 0) {
        const cost = costOfNextN(selectedRace.baseStats[key], cur, delta);
        const otherCost = totalCpSpent - cpCostForStat(selectedRace.baseStats[key], cur);
        if (selectedRace.statPointPool - otherCost - cpCostForStat(selectedRace.baseStats[key], cur) - cost + cpCostForStat(selectedRace.baseStats[key], cur) < 0) {
          const newCost = cpCostForStat(selectedRace.baseStats[key], newVal);
          if (selectedRace.statPointPool - otherCost - newCost < 0) return prev;
        }
      }
      const otherCost = totalCpSpent - cpCostForStat(selectedRace.baseStats[key], cur);
      const newCost = cpCostForStat(selectedRace.baseStats[key], newVal);
      if (selectedRace.statPointPool - otherCost - newCost < 0) return prev;
      return { ...prev, [key]: newVal };
    });
  }, [selectedRace, stats, totalCpSpent]);

  const handleSubmit = useCallback(() => {
    if (!selectedRace || !selectedClass || lawful === null || !stats) return;
    if (givenName.trim().length === 0) return;
    onSubmit({
      type: "creationSubmit",
      raceId: selectedRace.id,
      classId: selectedClass.id,
      lawful,
      givenName: givenName.trim(),
      familyName: familyName.trim(),
      gender,
      stats: { ...stats },
      hairLength,
      hairColor,
      eyeColor,
      ...pickFields(picks),
    });
  }, [selectedRace, selectedClass, lawful, stats, givenName, familyName, gender, hairLength, hairColor, eyeColor, picks, onSubmit]);

  // Live name check: only on the step with the name fields, after a pause in typing.
  const sentGiven = givenName.trim();
  const sentFamily = familyName.trim();
  useEffect(() => {
    if (step !== "stats" || !onNameCheck) return;
    const t = setTimeout(() => onNameCheck(sentGiven, sentFamily), NAME_CHECK_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [step, sentGiven, sentFamily, onNameCheck]);
  // An answer about other names than the ones now typed is stale.
  const verdict = nameCheck && nameCheck.givenName === sentGiven && nameCheck.familyName === sentFamily ? nameCheck : null;
  const namesOk = onNameCheck ? verdict?.ok === true : sentGiven.length > 0;

  const stepIndex = STEPS.findIndex((s) => s.key === step);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Each step starts at the top with keyboard focus on its heading (ux-wizard-step-focus), so keyboard and screen reader
  // users begin at the step. A step that focuses its own first field (Customize's name box) keeps that focus.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    body.scrollTo(0, 0);
    if (body.contains(document.activeElement)) return;
    body.querySelector<HTMLElement>(".creation-step-content h2")?.focus({ preventScroll: true });
  }, [step]);

  const textBrand = useSkin().brandMark === "text"; // the book's Skin (U s805): the product name in the book's type, as its brand line
  return (
    <KindNamesContext.Provider value={data.kindNames}>
    <div className="creation-wizard">
      <div className="creation-wizard-header">
        <div className="creation-wizard-header-row">
        <h1 className={textBrand ? "brand" : undefined}>{textBrand ? <span className="system-name">{PRODUCT_NAME}</span> : <Wordmark width={150} />}</h1>
        {onBack && (
          <button type="button" className="btn btn-secondary creation-back-to-picker" onClick={onBack}>
            Back to Characters
          </button>
        )}
        <div className="creation-step-indicator">
          {STEPS.map((s, i) => (
            <div
              key={s.key}
              className={`creation-step ${i === stepIndex ? "active" : ""} ${i < stepIndex ? "completed" : ""}`}
            >
              <span className="creation-step-num">{i + 1}</span>
              <span className="creation-step-label">{s.label}</span>
            </div>
          ))}
        </div>
        </div>
      </div>

      {error && (
        <div className="creation-error"><div className="creation-wizard-col">{error}</div></div>
      )}

      <div className="creation-wizard-body" ref={bodyRef}>
        <div className="creation-wizard-col">
        {serverAvatars && selectedRace && (
          <WizardAvatar
            look={{ race: selectedRace.name, className: selectedClass?.name ?? "", hairLength, hairColor, eyeColor, gender: gender === 1 ? "female" : "male", ...pickFields(picks) }}
            name={`${givenName.trim()} ${familyName.trim()}`.trim()}
            picks={step === "stats" ? { picks, setPicks } : null}
          />
        )}
        {step === "race" && (
          <RaceStep
            races={data.races}
            selectedId={selectedRaceId}
            onSelect={selectRace}
            gender={gender}
            onGenderChange={setGender}
            onNext={() => selectedRaceId !== null && setStep("class")}
          />
        )}
        {step === "class" && (
          <ClassStep
            classes={data.classes}
            selectedId={selectedClassId}
            onSelect={setSelectedClassId}
            onNext={() => selectedClassId !== null && setStep("lawful")}
            onBack={() => setStep("race")}
          />
        )}
        {step === "lawful" && (
          <LawfulStep
            onChoose={(val) => { setLawful(val); setStep("stats"); }}
            onBack={() => setStep("class")}
          />
        )}
        {step === "stats" && selectedRace && stats && (
          <StatsStep
            race={selectedRace}
            className={selectedClass?.name ?? ""}
            stats={stats}
            cpLeft={cpLeft}
            givenName={givenName}
            familyName={familyName}
            gender={gender}
            hairLength={hairLength}
            hairColor={hairColor}
            eyeColor={eyeColor}
            appearance={data.appearance}
            onGivenNameChange={setGivenName}
            onFamilyNameChange={setFamilyName}
            onGenderChange={setGender}
            onAdjustStat={adjustStat}
            onHairLengthChange={setHairLength}
            onHairColorChange={setHairColor}
            onEyeColorChange={setEyeColor}
            onSubmit={handleSubmit}
            onBack={() => setStep("lawful")}
            canSubmit={cpLeft >= 0 && namesOk}
            nameVerdict={verdict}
          />
        )}
        </div>
      </div>
    </div>
    </KindNamesContext.Provider>
  );
}

/**
 * The avatar as the choices stand (owner s291: 48x72 in creation, updating live): race on the first step, then class, gender,
 * hair, eyes and the name's seed; on the last step the cosmetic pick (facial hair). A client cosmetic
 * (SYS-platform-beta/avatar-compositor, avatar-cosmetics-format).
 */
function WizardAvatar({ look, name, picks }: {
  look: AvatarLook;
  name: string;
  picks: { picks: AvatarPicks; setPicks: (p: AvatarPicks) => void } | null;
}) {
  return (
    <div className="creation-avatar">
      <Avatar look={look} name={name} size="large" scale={2} />
      {picks && (
        <div className="creation-avatar-colors">
          <AvatarPicksControls picks={picks.picks} onChange={picks.setPicks} />
        </div>
      )}
    </div>
  );
}

export function RaceStep({ races, selectedId, onSelect, gender, onGenderChange, onNext }: {
  races: CreationStartData["races"];
  selectedId: number | null;
  onSelect: (id: number) => void;
  gender: number;
  onGenderChange: (v: number) => void;
  onNext: () => void;
}) {
  const selected = races.find((r) => r.id === selectedId);
  const statWords = useStatWords();
  const detailRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected && detailRef.current) {
      detailRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selectedId]);

  return (
    <div className="creation-step-content">
      {/* SYS-platform-beta/wizard-gender-both-steps: picked here (the avatar preview draws it), editable again on Customize. */}
      <div className="creation-step-head">
        <h2 tabIndex={-1}>Choose Your Race</h2>
        <GenderToggle gender={gender} onChange={onGenderChange} />
      </div>
      <div className="race-grid" ref={gridRef}>
        {races.map((race) => (
          <WizardCard
            key={race.id}
            kind="race"
            name={race.name}
            exp={raceExp(race.expModifier)}
            selected={race.id === selectedId}
            onSelect={() => onSelect(race.id)}
            description={race.description}
          >
            <div className="wz-statrow">
              {STAT_ORDER.map((key) => (
                <div key={key}>{statWords.short(key)}<b>{race.baseStats[key]}</b></div>
              ))}
            </div>
            <dl className="wz-ledger">
              <dt>Points</dt><dd className="wz-num">{race.statPointPool} CP</dd>
              {race.hpPerLevel !== 0 && <><dt>HP/Level</dt><dd className="wz-num">{signed(race.hpPerLevel)}</dd></>}
              <AbilitiesEntry abilities={race.abilities} />
            </dl>
          </WizardCard>
        ))}
      </div>

      {selected && (
        <div className="race-detail" ref={detailRef}>
          <div className="detail-header">
            <h3>{selected.name}</h3>
            <button
              key={selectedId}
              className="btn-scroll-top"
              onClick={() => gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
              title="Back to Grid"
              aria-label="Back to Grid"
            ><Icon name="up" size={16} /></button>
          </div>
          <DetailAbilities abilities={selected.abilities} note={selected.abilitiesNote} />
          <DetailText className="race-detail-desc" lore={selected.lore} description={selected.description} />
          <div className="race-detail-stats">
            {STAT_ORDER.map((key) => (
              <div key={key} className="race-detail-stat-row">
                <span className="race-detail-stat-name">{statWords.long[key]}</span>
                <div className="race-detail-stat-bar-wrap">
                  <div
                    className="race-detail-stat-bar max"
                    style={{ width: `${(selected.maxStats[key] / 150) * 100}%` }}
                  />
                  <div
                    className="race-detail-stat-bar base"
                    style={{ width: `${(selected.baseStats[key] / 150) * 100}%` }}
                  />
                </div>
                <span className="race-detail-stat-nums">
                  {selected.baseStats[key]}&ndash;{selected.maxStats[key]}
                </span>
              </div>
            ))}
          </div>
          <div className="race-detail-footer">
            <span>CP: {selected.statPointPool}</span>
            <span>Exp: {raceExp(selected.expModifier)}</span>
            <span>HP/Level: {signed(selected.hpPerLevel)}</span>
          </div>
        </div>
      )}

      <div className="creation-wizard-footer">
        <div />
        <button className="btn" onClick={onNext} disabled={selectedId === null}>
          Choose a Class
        </button>
      </div>
    </div>
  );
}

export function ClassStep({ classes, selectedId, onSelect, onNext, onBack }: {
  classes: CreationStartData["classes"];
  selectedId: number | null;
  onSelect: (id: number) => void;
  onNext: () => void;
  onBack: () => void;
}) {
  // F-114: never resolve to a withheld class, even if selectedId is somehow stale.
  const selected = classes.find((c) => c.id === selectedId && c.available !== false);
  const kindNames = useContext(KindNamesContext);
  const detailRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected && detailRef.current) {
      detailRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selectedId]);

  return (
    <div className="creation-step-content">
      <h2 tabIndex={-1}>Choose Your Class</h2>
      <div className="class-grid" ref={gridRef}>
        {classes.map((cls) => {
          const unavailable = cls.available === false; // F-114: withheld from this slice
          return (
          <WizardCard
            key={cls.id}
            kind="class"
            name={cls.name}
            soon={unavailable}
            exp={classExp(cls.expModifier)}
            selected={cls.id === selectedId}
            onSelect={() => { if (!unavailable) onSelect(cls.id); }}
            description={cls.description}
          >
            <dl className="wz-ledger">
              <dt>HP/Level</dt><dd className="wz-num">{hpLabel(cls)}</dd>
              <dt>Magic</dt><dd>{magicLabel(cls.castingType, cls.spellMultiplier, kindNames)}</dd>
              <dt>Weapons</dt><dd>{weaponLabel(cls.weaponType, kindNames)}</dd>
              <dt>Armour</dt><dd>{armourLabel(cls.armourType, kindNames)}</dd>
              <AbilitiesEntry abilities={cls.abilities} />
            </dl>
          </WizardCard>
          );
        })}
      </div>

      {selected && (
        <div className="class-detail" ref={detailRef}>
          <div className="detail-header">
            <h3>{selected.name}</h3>
            <button
              key={selectedId}
              className="btn-scroll-top"
              onClick={() => gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
              title="Back to Grid"
              aria-label="Back to Grid"
            ><Icon name="up" size={16} /></button>
          </div>
          <DetailAbilities abilities={selected.abilities} />
          <DetailText className="class-detail-desc" lore={selected.lore} description={selected.description} />
          <div className="class-detail-stats">
            <div className="class-detail-stat"><span>HP/Level</span><span>{hpLabel(selected)}</span></div>
            <div className="class-detail-stat"><span>Magic</span><span>{magicLabel(selected.castingType, selected.spellMultiplier, kindNames)}</span></div>
            <div className="class-detail-stat"><span>Combat</span><span>{COMBAT_WORDS[selected.combatMultiplier] ?? selected.combatMultiplier}</span></div>
            <div className="class-detail-stat"><span>Weapons</span><span>{weaponLabel(selected.weaponType, kindNames)}</span></div>
            <div className="class-detail-stat"><span>Armour</span><span>{armourLabel(selected.armourType, kindNames)}</span></div>
            <div className="class-detail-stat"><span>Exp</span><span>{classExp(selected.expModifier)}</span></div>
          </div>
          {/* calc_exp_needed scales by 100 plus the class and race percents together. */}
          <p className="class-detail-note">Exp needed per level. Your race adds to it.</p>
        </div>
      )}

      <div className="creation-wizard-footer">
        <button className="btn btn-secondary" onClick={onBack}>Back to Races</button>
        <button className="btn" onClick={onNext} disabled={!selected}>
          Choose an Alignment
        </button>
      </div>
    </div>
  );
}

export function LawfulStep({ onChoose, onBack }: {
  onChoose: (lawful: boolean) => void;
  onBack: () => void;
}) {
  const text = roleParagraphs("lawfulText");
  const question = roleParagraphs("lawfulQuestion")?.join(" ") ?? "Should this character be lawful?";
  return (
    <div className="creation-step-content">
      <div className="lawful-card">
        <h2 tabIndex={-1}>Lawful Alignment</h2>
        <div className="lawful-text">
          {/* The world's own page when it has one, else our own words for the same facts (ADR-0040; the wizard is ours, D-002). */}
          {text ? text.map((p, i) => <p key={i}>{p}</p>) : <><p>
            Decide whether to make this character lawful. As a lawful character, you
            can&apos;t start anything that earns evil points. In exchange, another player who
            attacks or robs you gets three times the usual evil points. You can still
            attack anyone who has a bad reputation.
          </p>
          <p>
            Lawful is only for players who want to keep out of fights with other players.
            Choosing it for another purpose, such as making a character that only stores
            items, is against the rules.
          </p>
          <p className="lawful-warning">
            Think it over first. A lawful character stays lawful for good. If you change
            your mind later, you have to make a new character.
          </p></>}
        </div>
        <p className="lawful-question" id="lawful-question">{question}</p>
        {/* A group named by the question, so a screen reader reads the lawful question with Yes and No. */}
        <div className="lawful-buttons" role="group" aria-labelledby="lawful-question">
          <button className="btn btn-secondary lawful-btn-yes" onClick={() => onChoose(true)}>
            Yes
          </button>
          <button className="btn lawful-btn-no" onClick={() => onChoose(false)}>
            No
          </button>
        </div>
        <div className="creation-wizard-footer">
          <button className="btn btn-secondary" onClick={onBack}>Back to Classes</button>
          <div />
        </div>
      </div>
    </div>
  );
}

function StatsStep({ race, className, stats, cpLeft, givenName, familyName, gender,
  hairLength, hairColor, eyeColor, appearance,
  onGivenNameChange, onFamilyNameChange, onGenderChange,
  onAdjustStat,
  onHairLengthChange, onHairColorChange, onEyeColorChange,
  onSubmit, onBack, canSubmit, nameVerdict = null }: {
  race: CreationStartData["races"][0];
  className: string;
  stats: Record<StatKey, number>;
  cpLeft: number;
  givenName: string;
  familyName: string;
  gender: number;
  hairLength: string;
  hairColor: string;
  eyeColor: string;
  appearance: CreationStartData["appearance"];
  onGivenNameChange: (v: string) => void;
  onFamilyNameChange: (v: string) => void;
  onGenderChange: (v: number) => void;
  onAdjustStat: (key: StatKey, delta: number) => void;
  onHairLengthChange: (v: string) => void;
  onHairColorChange: (v: string) => void;
  onEyeColorChange: (v: string) => void;
  onSubmit: () => void;
  onBack: () => void;
  canSubmit: boolean;
  nameVerdict?: NameCheckResult | null;
}) {
  const statWords = useStatWords();
  const givenRefusal = nameVerdict?.given ?? null;
  const familyRefusal = nameVerdict?.family ?? null;
  return (
    <div className="creation-step-content">
      <div className="stats-header">
        <h2 tabIndex={-1}>Customise Character</h2>
      </div>

      <div className="stats-body">
        <div className="stats-left">
          <div className="stat-editor-section">
            <div className="wz-names">
            <div className="stat-editor-field">
              <label htmlFor="given-name">Given Name</label>
              <input
                id="given-name"
                type="text"
                value={givenName}
                onChange={(e) => onGivenNameChange(e.target.value)}
                // cap: source packages/engine/src/net/creation.ts:63 MAX_GIVEN_NAME 10, the game's given-name length (DLL)
                maxLength={10}
                autoFocus
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={givenRefusal ? true : undefined}
                aria-describedby="given-name-help"
              />
              <NameHelp id="given-name-help" rule={GIVEN_RULE} refusal={givenRefusal} />
            </div>
            <div className="stat-editor-field">
              <label htmlFor="family-name">Family Name</label>
              <input
                id="family-name"
                type="text"
                value={familyName}
                onChange={(e) => onFamilyNameChange(e.target.value)}
                // cap: source packages/engine/src/net/creation.ts:64 MAX_FAMILY_NAME 18, the game's family-name length (DLL)
                maxLength={18}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={familyRefusal ? true : undefined}
                aria-describedby="family-name-help"
              />
              <NameHelp id="family-name-help" rule={FAMILY_RULE} refusal={familyRefusal} />
            </div>
            </div>
            {nameVerdict?.ok && nameVerdict.fullName && (
              <p className="name-preview" aria-live="polite">You'll appear as: <strong>{nameVerdict.fullName}</strong></p>
            )}
            {/* Race and class read as text (owner s413); changing them means Back (race resets the stat ranges). */}
            <div className="wz-build">
              <dl className="wz-build-facts">
                <div><dt>Race</dt><dd>{race.name}</dd></div>
                <div><dt>Class</dt><dd>{className}</dd></div>
              </dl>
              <GenderToggle gender={gender} onChange={onGenderChange} />
            </div>
          </div>

          <div className="stat-editor-section">
            <div className="stat-editor-cp-bar">
              <span className="cp-label">Character Points</span>
              <span className={`cp-value ${cpLeft < 0 ? "cp-over" : cpLeft === 0 ? "cp-zero" : ""}`}>{cpLeft} CP remaining</span>
            </div>
            {STAT_ORDER.map((key) => {
              const base = race.baseStats[key];
              const max = race.maxStats[key];
              const val = stats[key];
              const nextCost = costOfNextPoint(base, val);
              const canIncrease = val < max && cpLeft >= nextCost;
              const canDecrease = val > base;
              const canIncrease5 = val + 5 <= max && cpLeft >= costOfNextN(base, val, 5);
              const canDecrease5 = val - 5 >= base;
              const ratio = max > base ? (val - base) / (max - base) : 0;

              return (
                <div className="stat-row-editor" key={key}>
                  <span className="stat-name">{statWords.long[key]}</span>
                  <span className="stat-range">({base}&ndash;{max})</span>
                  <div className="stat-controls">
                    <button
                      className="stat-btn stat-btn-5"
                      onClick={() => onAdjustStat(key, -5)}
                      disabled={!canDecrease5}
                      title="-5"
                    >&minus;5</button>
                    <button
                      className="stat-btn"
                      onClick={() => onAdjustStat(key, -1)}
                      disabled={!canDecrease}
                      title="-1"
                      aria-label={`One point less on ${statWords.long[key]}`}
                    ><Icon name="minus" size={16} /></button>
                    <span
                      className="stat-val-display"
                      data-tier={statTier(val, base, max)}
                    >{val}</span>
                    <button
                      className="stat-btn"
                      onClick={() => onAdjustStat(key, 1)}
                      disabled={!canIncrease}
                      title={`+1 (${nextCost} CP)`}
                      aria-label={`One point more on ${statWords.long[key]}`}
                    ><Icon name="plus" size={16} /></button>
                    <button
                      className="stat-btn stat-btn-5"
                      onClick={() => onAdjustStat(key, 5)}
                      disabled={!canIncrease5}
                      title="+5"
                    >+5</button>
                  </div>
                  <div className="stat-bar-mini">
                    <div className="stat-bar-mini-fill" style={{ width: `${ratio * 100}%` }} />
                  </div>
                  <span className="stat-cost">{cpCostForStat(base, val)} CP</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="stats-right">
          <div className="stat-editor-section">
            <h3>Appearance</h3>
            <div className="stat-editor-field">
              <label>Hair Length</label>
              <select value={hairLength} onChange={(e) => onHairLengthChange(e.target.value)}>
                {appearance.hairLength.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
            <div className="stat-editor-field">
              <label>Hair Colour</label>
              <select value={hairColor} onChange={(e) => onHairColorChange(e.target.value)}>
                {appearance.hairColor.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
            <div className="stat-editor-field">
              <label>Eye Colour</label>
              <select value={eyeColor} onChange={(e) => onEyeColorChange(e.target.value)}>
                {appearance.eyeColor.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="stat-editor-section">
            <h3>Point Costs</h3>
            {/* _STAT_AMOUNT_USED (leveling.ts cpCostForStat): 1 CP a point for the first 10 above the base, then 1 more per 10. */}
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

      <div className="creation-wizard-footer">
        <button className="btn btn-secondary" onClick={onBack}>Back to Alignment</button>
        <button className="btn" onClick={onSubmit} disabled={!canSubmit}>
          Create Character
        </button>
      </div>
    </div>
  );
}

/**
 * Gender, a compact two-way choice (SYS-platform-beta/wizard-gender-both-steps): the race step and Customize both edit the
 * one value, so a change of mind needs no Back. Words as before (Male / Female).
 */
function GenderToggle({ gender, onChange }: { gender: number; onChange: (v: number) => void }) {
  return (
    <div className="wz-gender">
      <span className="wz-gender-label" id="wz-gender-label">Gender</span>
      {/* A radio group: one Tab stop (the chosen one), arrow keys move the choice. */}
      <div className="stat-editor-toggle" role="radiogroup" aria-labelledby="wz-gender-label" onKeyDown={(e) => {
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const next = (gender + step + 2) % 2;
        onChange(next);
        e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
      }}>
        {(["Male", "Female"] as const).map((word, v) => (
          <button
            key={word}
            type="button"
            role="radio"
            aria-checked={gender === v}
            tabIndex={gender === v ? 0 : -1}
            className={`toggle-btn ${gender === v ? "active" : ""}`}
            onClick={() => onChange(v)}
          >{word}</button>
        ))}
      </div>
    </div>
  );
}

/**
 * The Abilities entry of a card's ledger (SYS-platform-beta/creation-race-abilities, owner s433): the words of the race's or
 * class's help page, as vanilla's `? <name>` prints them, never clamped. Nothing when the server sent none.
 */
function AbilitiesEntry({ abilities }: { abilities?: string[] }) {
  if (!abilities || abilities.length === 0) return null;
  return <><dt>Abilities</dt><dd className="wz-abil">{abilities.join(", ")}</dd></>;
}

/** The detail panel's Abilities line, with the page's footnote for an asterisked item. */
function DetailAbilities({ abilities, note }: { abilities?: string[]; note?: string }) {
  if (!abilities || abilities.length === 0) return null;
  return (
    <dl className="wz-ledger wz-detail-abil">
      <dt>Abilities</dt>
      <dd className="wz-abil">
        {abilities.join(", ")}
        {note && <span className="wz-abil-note">{note}</span>}
      </dd>
    </dl>
  );
}

/** The detail panel's text: the help page's lore word for word (one paragraph per blank-line block), else our summary. */
function DetailText({ className, lore, description }: { className: string; lore?: string; description: string }) {
  if (!lore) return <p className={className}>{description}</p>;
  return <>{lore.split(/\n\s*\n/).map((para, i) => <p key={i} className={className}>{para}</p>)}</>;
}

/**
 * A race or class card, option D (SYS-platform-beta/wizard-cards-d, owner s413): a title band with the seal, the name and
 * the Exp cost, then the facts, then the description clamped to 3 lines with More. The whole card picks: one button whose
 * hit area covers the card (so More can be its own button, not one nested in another).
 */
function WizardCard({ kind, name, soon = false, exp, selected, onSelect, description, children }: {
  kind: "race" | "class";
  name: string;
  soon?: boolean;
  exp: string;
  selected: boolean;
  onSelect: () => void;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className={`wz-card ${kind}-card${selected ? " selected" : ""}${soon ? " unavailable" : ""}`}>
      <div className="wz-card-band">
        <Seal letter={name.charAt(0)} />
        <button
          type="button"
          className="wz-card-pick"
          aria-pressed={selected}
          disabled={soon}
          onClick={onSelect}
        >
          <span className="wz-card-name">{name}</span>
          {soon && <span className="class-card-soon"> (coming soon)</span>}
        </button>
        <span className="wz-card-exp">Exp {exp}</span>
      </div>
      <div className="wz-card-body">
        {children}
        <ClampedText text={description} />
      </div>
    </div>
  );
}

/** Description, 3 lines; More shows the rest. More appears only when the text is cut. */
function ClampedText({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <div className="wz-desc-wrap">
      <p ref={ref} className={`wz-desc${open ? " open" : ""}`}>{text}</p>
      {(cut || open) && (
        <button type="button" className="wz-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}

/**
 * The band's round seal: the name's first letter, centred by its ink, not its line box. A display face's capitals sit
 * off-centre in a line box (IM Fell's sat high and left), and CSS text-box trim is not in every engine, so the letter's
 * ink bounds are measured (canvas measureText, in the font the SVG draws with) and the baseline placed from them. Before
 * the font loads, the SVG's own central baseline stands in. The slot an avatar fills later (avatar-wizard-class-looks).
 */
function Seal({ letter }: { letter: string }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const textRef = useRef<SVGTextElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ w: number; h: number; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    let alive = true;
    let tries = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const place = () => {
      const svg = svgRef.current;
      const text = textRef.current;
      if (!alive || !svg || !text) return;
      const ink = inkBox(text, letter);
      const { width: w, height: h } = svg.getBoundingClientRect();
      if (!ink || !(w > 0 && h > 0)) return;
      setBox({ w, h, x: w / 2 - (ink.right - ink.left) / 2, y: h / 2 + (ink.ascent - ink.descent) / 2 });
      // The canvas can still be on the fallback face after the page has the real one (WebKit, s413), and no event
      // says when that ends: while its advance differs from the SVG's (the face on screen), measure again shortly.
      const shown = text.getComputedTextLength?.() ?? 0;
      if (shown > 0 && Math.abs(ink.advance - shown) > shown * 0.02 && tries++ < 30) {
        clearTimeout(retry);
        retry = setTimeout(place, 100);
      }
    };
    place();
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    // fonts.ready can resolve before the seal's face has even started loading (WebKit placed VT323's letter by the
    // fallback's metrics, s413): ask for that face by name, and place again once it's in.
    const text = textRef.current;
    if (text && fonts?.load) {
      const cs = getComputedStyle(text);
      fonts.load(`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, letter).then(place).catch(() => {});
    }
    fonts?.ready.then(place).catch(() => {});
    fonts?.addEventListener?.("loadingdone", place);
    // A skin's faces come from a CSS file imported later, so all of the above can settle before the face exists, and
    // WebKit sends no event when it arrives. The probe (the letter in the same font) changes width when it does.
    const probe = probeRef.current;
    const ro = probe && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { tries = 0; place(); }) : null;
    if (probe) ro?.observe(probe);
    return () => {
      alive = false;
      clearTimeout(retry);
      ro?.disconnect();
      fonts?.removeEventListener?.("loadingdone", place);
    };
  }, [letter]);
  return (
    <span className="wz-seal" aria-hidden="true">
      <span ref={probeRef} className="wz-seal-probe">{letter}</span>
      <svg ref={svgRef} viewBox={box ? `0 0 ${box.w} ${box.h}` : undefined}>
        {box ? (
          <text ref={textRef} x={box.x} y={box.y}>{letter}</text>
        ) : (
          <text ref={textRef} x="50%" y="50%" textAnchor="middle" dominantBaseline="central">{letter}</text>
        )}
      </svg>
    </span>
  );
}

/**
 * The glyph's ink extent around its origin, in px, in the element's computed font; null where canvas can't draw.
 * Found by drawing the letter at 4x and scanning its pixels: WebKit's measureText gives the advance, not the ink, for
 * actualBoundingBoxLeft/Right (s413: VT323's L sat 2.5px left in WebKit), so those fields aren't used. A fresh canvas
 * each time: WebKit keeps a context's first font match, so one drawn before the face loaded stays on the fallback.
 */
function inkBox(el: Element, letter: string): { left: number; right: number; ascent: number; descent: number; advance: number } | null {
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return null;
  const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  const cs = getComputedStyle(el);
  const S = 4;
  const size = parseFloat(cs.fontSize) * S;
  if (!(size > 0)) return null;
  const side = Math.ceil(size * 3);
  g.canvas.width = side;
  g.canvas.height = side;
  const ox = size, oy = size * 2;
  g.font = `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
  g.textBaseline = "alphabetic";
  g.fillStyle = "#000";
  g.fillText(letter, ox, oy);
  const d = g.getImageData(0, 0, side, side).data;
  let x0 = side, x1 = -1, y0 = side, y1 = -1;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (d[(y * side + x) * 4 + 3] < 64) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const advance = g.measureText(letter).width / S;
  return { left: (ox - x0) / S, right: (x1 + 1 - ox) / S, ascent: (oy - y0) / S, descent: (y1 + 1 - oy) / S, advance };
}

/** Under a name field: the rule, or the server's vanilla refusal with our plain-words hint (D-002). */
function NameHelp({ id, rule, refusal }: { id: string; rule: string; refusal: NameRefusal | null }) {
  if (!refusal) return <p id={id} className="name-help">{rule}</p>;
  return (
    <div id={id} className="name-help name-help-error" role="alert">
      <p>{refusal.error}</p>
      {refusal.hint && <p className="name-hint">{refusal.hint}</p>}
    </div>
  );
}
