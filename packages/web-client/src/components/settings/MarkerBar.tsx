// Moved from SettingsCards.tsx (SYS-platform-beta/settings-cards-split, audit CA-5): the draggable HP/mana marker bar, its mark tables and the exact-value field.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { healListSet } from "@lazarus/automation/automation/healList";
import { type TravelSettings } from "@lazarus/automation/nav/travel";
import { HP_ORDER, MANA_ORDER, clampMarker, placeMarker, hpZones, spellsFor, type HpMarker, type ManaMarker, type SettingsContext } from "@lazarus/automation/nav/settingsModel";

export type Marks = Pick<TravelSettings, HpMarker | ManaMarker>;

interface MarkDef { f: HpMarker | ManaMarker; tone: "run" | "fight" | "rest" | "until" | "pool"; name: string; above: boolean; mean?: string }

/** The four HP lines in order, each with what it means in plain words (automation-healing-redesign, owner s620 candidate C). */
const HP_MARKS: MarkDef[] = [
  { f: "fightHealBelow", tone: "fight", name: "Heal in a Fight Below", above: false },
  { f: "restBelow", tone: "rest", name: "Rest Below", above: true, mean: "After a fight" },
  { f: "restUntil", tone: "until", name: "Rest Until", above: false },
];

/** Mana's lines in order (automation-run-low-mana adds the run line under the recovery pair). */
const MANA_MARKS: MarkDef[] = [
  { f: "manaBelow", tone: "pool", name: "Recover Below", above: false },
  { f: "manaUntil", tone: "until", name: "Recover Until", above: true },
];

/**
 * The names a moved or stopped mark is called by, the leave marks included (they sit in Leave the Fight, not on the bars, so their
 * name says the card first: owner pick U47 wording b). A Kai user reads "Kai Below".
 */
export const MARK_NAMES: Record<HpMarker | ManaMarker, string> = {
  runBelow: "Leave the Fight's HP Below", fightHealBelow: "Heal in a Fight Below", restBelow: "Rest Below", restUntil: "Rest Until",
  runManaBelow: "Leave the Fight's Mana Below", manaBelow: "Recover Below", manaUntil: "Recover Until",
};

export function markName(f: HpMarker | ManaMarker, pool: "mana" | "kai" = "mana"): string {
  return f === "runManaBelow" && pool === "kai" ? "Leave the Fight's Kai Below" : MARK_NAMES[f];
}

const STEP: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 };

/**
 * One bar with draggable markers: HP's run (red) ≤ rest below (yellow) < rest until (green), or mana's below < until. Markers
 * sit above and below the rail by turns so neighbours never cover each other. Arrow keys move one (Shift: 5), Page Up/Down
 * ten, Home/End to the ends; each marker is kept in order (`clampMarker`). 0 reads "never". Exact numbers below the bar
 * (`placeMarker`: a typed number is kept and moves its neighbours).
 */
export function MarkerBar({ kind, s: stored, ctx, set: save, pool = "mana" }: { kind: "hp" | "mana"; s: TravelSettings; ctx?: SettingsContext; set: (c: Partial<TravelSettings>) => void; pool?: "mana" | "kai" }) {
  // The fight line only exists for a character that knows a heal with heals on; hidden, it reads 0 so it never limits the others.
  // automation-heal-list-one-limit (owner s735): with a heal list, the list is the one limit, so the fight line is hidden too.
  const showFight = stored.healSpells && !healListSet(stored) && spellsFor.heal(ctx?.spellbook ?? []).length > 0;
  const s: TravelSettings = kind === "hp" && !showFight ? { ...stored, fightHealBelow: 0 } : stored;
  // A hidden fight line still moves with its neighbours (run ≤ fight ≤ rest), so the order holds once a heal is learnt.
  const set = (c: Partial<TravelSettings>) => {
    const f = stored.fightHealBelow;
    if (kind !== "hp" || showFight || !(f > 0)) return save(c);
    const run = c.runBelow ?? stored.runBelow;
    const rest = c.restBelow ?? stored.restBelow;
    const fit = Math.min(Math.max(f, run), rest > 0 ? rest : c.restUntil ?? stored.restUntil);
    save(fit !== f ? { ...c, fightHealBelow: fit } : c);
  };
  const marks = (kind === "hp" ? HP_MARKS.filter((m) => m.f !== "fightHealBelow" || showFight) : MANA_MARKS);
  const unit = kind === "hp" ? "HP" : pool;
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef<HpMarker | ManaMarker | null>(null);
  const [draft, setDraft] = useState<Partial<Marks> | null>(null);
  const [said, setSaid] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const say = (text: string) => {
    if (timer.current) clearTimeout(timer.current);
    setSaid(text);
    if (text) timer.current = setTimeout(() => setSaid(""), 4000);
  };
  const nameOf = (f: HpMarker | ManaMarker) => markName(f, pool);
  /** Why a marker stopped: the shown line next to it on the side it was pushed toward (the order stays Leave the Fight, Heal in a Fight Below, Rest Below, Rest Until). */
  const refuse = (f: HpMarker | ManaMarker, wanted: number, cur: TravelSettings) => {
    const under = wanted < cur[f];
    const order = (kind === "mana" ? MANA_ORDER : HP_ORDER).filter((k) => k === f || ((k !== "fightHealBelow" || showFight) && (k === "restUntil" || k === "manaUntil" || cur[k] > 0)));
    const i = order.indexOf(f);
    const nb = order[i + (under ? -1 : 1)];
    if (nb) say(`${nameOf(f)} can't go ${under ? "under" : "over"} ${nameOf(nb)} (${cur[nb]}%)`);
  };
  const v: TravelSettings = { ...s, ...draft };
  const pct = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return r.width > 0 ? ((clientX - r.left) / r.width) * 100 : 0;
  };
  const wantedOf = (to: number) => Math.max(0, Math.min(100, Math.round(Number.isFinite(to) ? to : 0)));
  const move = (f: HpMarker | ManaMarker, to: number) => {
    const cur: TravelSettings = { ...s, ...draft };
    const n = clampMarker(f, to, cur);
    if (n !== wantedOf(to) && n !== cur[f]) refuse(f, to, cur);
    setDraft((d) => ({ ...d, [f]: n }));
  };
  const end = () => {
    if (dragging.current && draft && Object.keys(draft).length) set(draft);
    dragging.current = null;
    setDraft(null);
  };
  const key = (f: HpMarker | ManaMarker) => (e: KeyboardEvent) => {
    const by = STEP[e.key];
    let to: number | null = by !== undefined ? v[f] + by * (e.shiftKey && Math.abs(by) === 1 ? 5 : 1) : null;
    if (e.key === "Home") to = 0;
    if (e.key === "End") to = 100;
    if (to === null) return;
    e.preventDefault();
    const n = clampMarker(f, to, v);
    if (n !== wantedOf(to)) refuse(f, to, v);
    if (n !== v[f]) set({ [f]: n });
  };
  const zones = kind === "hp" ? hpZones(v) : null;
  const never = (f: HpMarker | ManaMarker) => v[f] === 0 && f !== "restUntil" && f !== "manaUntil";
  const text = (f: HpMarker | ManaMarker) => (never(f) ? "never" : `${v[f]}%`);
  const commit = (f: HpMarker | ManaMarker) => (n: number) => {
    const c = placeMarker(f, n, s);
    if (Object.keys(c).length === 0) return;
    set(c);
    const moved = Object.keys(c).filter((k) => k !== f).map((k) => nameOf(k as HpMarker | ManaMarker));
    say(moved.length > 0 ? `Also moved ${moved.join(" and ")}` : "");
  };
  return (
    <div className={`marker-bar marker-bar-${kind}`}>
      <div className="marker-track" ref={track}>
        <div className="marker-rail" />
        {zones && showFight && <div className="marker-zone zone-fight" style={{ left: "0%", width: `${v.fightHealBelow}%` }} />}
        {zones && <div className="marker-zone zone-rest" style={{ left: `${zones.rest[0]}%`, width: `${zones.rest[1]}%` }} />}
        {!zones && v.manaBelow > 0 && <div className="marker-zone zone-pool" style={{ left: `${v.manaBelow}%`, width: `${Math.max(0, v.manaUntil - v.manaBelow)}%` }} />}
        {marks.map((m) => (
          <div key={m.f} role="slider" tabIndex={0}
            className={`marker-thumb tone-${m.tone}${m.above ? " above" : " below"}${never(m.f) ? " never" : ""}`}
            style={{ left: `${v[m.f]}%` }}
            aria-label={`${kind === "hp" ? "HP" : "Mana"} Marker: ${m.name}`}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={v[m.f]} aria-valuetext={never(m.f) ? "never" : `${v[m.f]}%`}
            onKeyDown={key(m.f)}
            onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture?.(e.pointerId);
              e.currentTarget.focus({ preventScroll: true });
              dragging.current = m.f;
              setDraft({});
            }}
            onPointerMove={(e) => dragging.current === m.f && move(m.f, pct(e.clientX))}
            onPointerUp={end}
            onPointerCancel={end}>
            {text(m.f)}
          </div>
        ))}
      </div>
      <p className={`marker-refuse${said ? " on" : ""}`} aria-live="polite">{said}</p>
      <div className="marker-legend">
        {kind === "hp" ? (
          <>
            {showFight && <span><i className="tone-fight" />heals in a fight</span>}
            <span><i className="tone-rest" />rests back up</span>
            <span><i className="tone-until" />until</span>
          </>
        ) : (
          <>
            <span><i className="tone-pool" />recovers {pool}</span>
          </>
        )}
        <span>0 = never</span>
      </div>
      {kind === "hp" ? (
        <ul className="marker-lines">
          {marks.map((m) => (
            <li key={m.f}>
              <span className="line-name"><i className={`line-chip tone-${m.tone}`} />{m.name}</span>
              <span className="line-mean">{m.mean}</span>
              <span className="line-val">
                <MarkNumber label={`${m.name} HP %`} value={s[m.f]} hint="" commit={commit(m.f)} bare />
                {ctx?.maxHp ? <small className="line-hp">{Math.round((ctx.maxHp * s[m.f]) / 100)} HP</small> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="automation-settings marker-numbers">
          {marks.map((m) => (
            <MarkNumber key={m.f} label={`${m.name} ${unit === "HP" ? "HP" : unit === "kai" ? "Kai" : "mana"} %`} value={s[m.f]}
              hint={m.f === "manaBelow" ? "" : ""}
              commit={commit(m.f)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** An exact value for a marker: typed freely, saved as typed when it is left (Enter or blur); the neighbours move to keep the order. */
export function MarkNumber({ label, value, hint, commit, bare = false }: { label: string; value: number; hint: string; commit: (n: number) => void; bare?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const done = () => {
    if (draft !== null) commit(Math.floor(Number(draft) || 0));
    setDraft(null);
  };
  const input = (
    // cap: budget a percent, 0 to 100, of HP or mana
    <input type="number" inputMode="numeric" min={0} max={100} value={draft ?? value} aria-label={bare ? label : undefined}
      onChange={(e) => setDraft(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} />
  );
  if (bare) return input;
  return (
    <label>
      {label}
      {input}
      {hint && <small>{hint}</small>}
    </label>
  );
}
