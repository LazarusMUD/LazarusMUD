import { useEffect, useId, useMemo, useRef, useState } from "react";
import { BOSS_EXP, DEFAULT_BUDGET, OVER_BAND, defaultBand, servicesFor, summaryFor, type Generated, type LoopWhy } from "@lazarus/automation/nav/generate";
import { seesIn } from "@lazarus/automation/nav/gates";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import type { Traveller } from "@lazarus/automation/nav/route";
import type { Travel } from "../nav/useTravel.js";
import { DangerPips } from "./DangerPips.js";
import { type DangerWho, loopDanger } from "@lazarus/automation/nav/loopDanger";

/**
 * Make a loop (`SYS-platform-beta/nav-loop-generator`, spec `mmud/docs/systems/client-navigation.md` §16, §18): a level
 * band, an optional monster or area to hunt near, an optional area and a lap length in; up to three loops out, best
 * first, each with why it picked its rooms, monsters and gates. Saved, one is an ordinary loop in the Loops list. Built
 * from the game's own data only (owner s455).
 */

// Defined beside the generator, so the headless runner's planned pick (SYS-platform-beta/bots-session-path) uses the same.
export { DEFAULT_BUDGET, defaultBand } from "@lazarus/automation/nav/generate";

export function LoopMaker({ travel, level, maxHp = 0, dangerWho, onSaved, onCancel }: {
  travel: Travel; level: number; maxHp?: number; dangerWho?: DangerWho; onSaved: (entry: LoopEntry) => void; onCancel: () => void;
}) {
  const headRef = useRef<HTMLHeadingElement>(null);
  const nameId = useId();
  const band = defaultBand(level);
  const [min, setMin] = useState(String(band.min));
  const [max, setMax] = useState(String(band.max));
  const [area, setArea] = useState("");
  const [seed, setSeed] = useState("");
  const [similar, setSimilar] = useState(false);
  const seedList = useId();
  const [budget, setBudget] = useState(String(DEFAULT_BUDGET));
  const [result, setResult] = useState<Generated[] | { why: string } | null>(null);
  const [shown, setShown] = useState(0);
  const [name, setName] = useState("");
  const [full, setFull] = useState<string | null>(null);

  useEffect(() => {
    headRef.current?.focus();
  }, []);

  const areas = useMemo(() => [...(travel.catalog?.spawnTable?.areas ?? [])].sort((a, b) => a.localeCompare(b)), [travel.catalog]);
  // Suggestions for Hunt Near: every area, and every monster that has a level (shopkeepers and the like have none).
  const seeds = useMemo(() => {
    const t = travel.catalog?.spawnTable;
    if (!t) return [];
    const mons = t.monsters.filter((m) => m.charm > 0 && m.charm < 99).map((m) => m.name);
    return [...new Set([...t.areas, ...mons])].sort((a, b) => a.localeCompare(b));
  }, [travel.catalog]);
  const options = result && !("why" in result) ? result : null;
  const pick = options?.[shown] ?? null;

  const run = () => {
    const r = travel.generate({
      min: Number(min), max: Number(max), area, budget: Math.max(4, Number(budget) || DEFAULT_BUDGET),
      ...(seed.trim() ? { seed: seed.trim(), similar } : {}),
    });
    setResult(r);
    setShown(0);
    setName("");
  };

  return (
    <div className="travel-confirm loop-maker">
      <h3 ref={headRef} tabIndex={-1}>Make a Loop</h3>
      <p className="hint">Builds a loop for your levels</p>
      <form
        className="loop-maker-form"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <label>Levels
          <span className="pair">
            {/* cap: budget typing bound of 999: the game has no level cap (a level is a 16-bit field) and the data's levels sit far below it; owner may raise */}
            <input type="number" inputMode="numeric" min={1} max={999} aria-label="Lowest Level" value={min} onChange={(e) => setMin(e.target.value)} />
            <span aria-hidden="true">–</span>
            {/* cap: budget typing bound of 999: the game has no level cap (a level is a 16-bit field) and the data's levels sit far below it; owner may raise */}
            <input type="number" inputMode="numeric" min={1} max={999} aria-label="Highest Level" value={max} onChange={(e) => setMax(e.target.value)} />
          </span>
        </label>
        <label>Hunt Near
          <input type="text" list={seedList} value={seed} placeholder="Monster or area" spellCheck={false}
            autoCapitalize="none" onChange={(e) => setSeed(e.target.value)} />
          <datalist id={seedList}>{seeds.map((x) => <option key={x} value={x} />)}</datalist>
        </label>
        <label className="travel-check">
          <input type="checkbox" checked={similar} onChange={(e) => setSimilar(e.target.checked)} /> Also Monsters Like It
        </label>
        <label>Area
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">Any Area</option>
            {areas.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label>Lap of at Most
          <span className="pair">
            {/* cap: budget a lap of 4 to 500 steps: below 4 no lap exists, and the planner (headless/planner.ts) caches answers of up to 500 steps; owner may raise */}
            <input type="number" inputMode="numeric" min={4} max={500} aria-label="Lap Length in Steps" value={budget} onChange={(e) => setBudget(e.target.value)} />
            steps
          </span>
        </label>
        <button type="submit" className="tbtn primary">{result ? "Make Another Loop" : "Make Loop"}</button>
      </form>

      {full && <p className="error" role="alert">{full}</p>}
      {result && "why" in result && <p className="error" role="alert">{result.why}</p>}
      {pick && options && (
        <section aria-label="New Loop" className="loop-maker-result">
          <p>
            <strong>Option {shown + 1} of {options.length}</strong>{pick.area && ` · ${pick.area}`} · {pick.steps.length} steps around
            <DangerPips label danger={loopDanger(travel.catalog?.spawnTable, pick.steps, maxHp, dangerWho)} />
          </p>
          <LoopWhyView why={pick.why} open who={travel.traveller} />
          <label className="loop-maker-name" htmlFor={nameId}>Name</label>
          <input id={nameId} type="text" value={name} placeholder={`${pick.area || "Generated"} loop, levels ${pick.level.min}–${pick.level.max}`}
            onChange={(e) => setName(e.target.value)} spellCheck={false} />
        </section>
      )}
      <div className="card-btns">
        <button type="button" className="tbtn" onClick={onCancel}>Cancel</button>
        {options && options.length > 1 && (
          <button type="button" className="tbtn" onClick={() => { setShown((shown + 1) % options.length); setName(""); }}>Show Another Loop</button>
        )}
        <button type="button" className="tbtn primary" disabled={!pick} onClick={() => {
          if (!pick) return;
          const saved = travel.saveLoop(pick, name);
          if (typeof saved === "string") setFull(saved);
          else onSaved(saved);
        }}>Add to Loops</button>
      </div>
    </div>
  );
}

/** Why a generated loop is what it is: the summary, then the rooms, the monsters, the gates and the services. */
/**
 * The Why these rooms rows, one per name and reason (nav-why-wording): a lap through 40 sewer rooms with one spawn
 * set reads as one row with its count, in lap order of the first.
 */
type WhyRoom = NonNullable<LoopWhy["rooms"]>[number];
export function whyRows(rooms: readonly WhyRoom[]): (WhyRoom & { count: number })[] {
  const rows = new Map<string, WhyRoom & { count: number }>();
  for (const r of rooms) {
    const id = `${r.fits}\u0000${r.name}\u0000${r.why}`;
    const had = rows.get(id);
    if (had) had.count++;
    else rows.set(id, { ...r, count: 1 });
  }
  return [...rows.values()];
}

/**
 * A listed loop's note on how it was made (nav/families.ts; owner s571-s574). Player text: natural sentences
 * (writing-guide.md §2 rule 2, §3).
 */
export const FAMILY_HINT = "Rooms that share the same monsters";

/** The loop card's note for a lap with rooms too dark to see in (`LoopWhy.dark`). */
export const DARK_NOTE = "Dark: bring a light";

/** The light a lamp gives: what `lampOf` finds. */
type Lamp = { item: string; light: number };

/**
 * The note for a lap with dark rooms, judged for this character (`SYS-platform-beta/nav-loop-dark-note-sight`): none when
 * lasting sight alone sees in its darkest room; a different note when the lamp they carry does; the plain note when they
 * can't see in it, or when their sight, or the loop's darkest room, isn't known (an older loop, no `self` push yet).
 */
export function darkNote(why: Pick<LoopWhy, "dark" | "darkest">, sight?: number, lamp?: Lamp): string | null {
  if (!why.dark) return null;
  if (why.darkest === undefined || sight === undefined) return DARK_NOTE;
  if (seesIn(why.darkest, sight)) return null;
  return lamp && seesIn(why.darkest, sight, lamp.light) ? `Dark: light your ${lamp.item}` : DARK_NOTE;
}

/** `monsters`: false on the run confirmation, whose Monsters Expected chips already list them. */
/**
 * `rooms`: a catalogue loop's rows, built by the caller (`lapWhyRooms`, nav/families.ts), since nav.json leaves them out.
 */
export function LoopWhyView({ why, rooms, open = false, monsters = true, who = {} }: {
  why: LoopWhy; rooms?: readonly WhyRoom[]; open?: boolean; monsters?: boolean; who?: Pick<Traveller, "sight" | "lamp" | "evil" | "evilBands">;
}) {
  const list = rooms ?? why.rooms ?? [];
  const dark = darkNote(why, who.sight, who.lamp);
  return (
    <div className="loop-why">
      <p>{summaryFor(why, who)}</p>
      {dark ? <p className="loop-dark">{dark}</p> : null}
      <details open={open}>
        <summary>Why These Rooms ({list.filter((r) => r.fits).length} fit, {list.filter((r) => !r.fits).length} on the way)</summary>
        <ul>{whyRows(list).map((r) => (
          <li key={r.key} className={r.fits ? "" : "dim"}><b>{r.name}</b>{r.count > 1 ? ` (${r.count} rooms)` : ""}: {r.why}</li>
        ))}</ul>
        {why.family ? <p className="hint">{FAMILY_HINT}</p> : <p className="hint">
          Fits levels {why.request.min}–{why.request.max} · No boss rooms
        </p>}
      </details>
      {monsters && <details open={open}>
        <summary>Monsters Expected ({why.monsters.length})</summary>
        <ul>{why.monsters.map((m) => (
          <li key={m.name}>{m.name}{m.level === null ? " · no level" : ` · level about ${m.level}`} · in {m.rooms} room{m.rooms === 1 ? "" : "s"}</li>
        ))}</ul>
      </details>}
      <details open={open}>
        <summary>Gates on the Way ({why.gates.length})</summary>
        {why.gates.length === 0
          ? <p className="hint">None</p>
          : <ul>{why.gates.map((g, i) => <li key={i}><b>{g.from}</b>, {g.command}: {g.what}</li>)}</ul>}
      </details>
      <details open={open}>
        <summary>Bank, Temple, Trainer</summary>
        <ul>{servicesFor(why.services, who).map((s) => (
          <li key={s.kind}>{s.kind[0].toUpperCase() + s.kind.slice(1)}: {s.steps === null ? "none nearby" : `${s.name} · ${s.steps} step${s.steps === 1 ? "" : "s"}`}</li>
        ))}</ul>
      </details>
    </div>
  );
}
