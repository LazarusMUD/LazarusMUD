// Moved from SettingsCards.tsx (SYS-platform-beta/settings-cards-split, audit CA-5): the list-shaped fields (invites, monster rules, item lists, cures, stat goals) and the Leave/Train/Rank fields.
import { useId, useMemo, useState, type ReactNode } from "react";
import { Icon } from "../Icon.js";
import { itemListOffers, weaponArmourNames } from "@lazarus/automation/automation/itemUse";
import { offerable } from "@lazarus/automation/automation/useLearn";
import { isCurrencyName } from "@lazarus/automation/model/currency";
import { healItemCap } from "@lazarus/automation/automation/profile";
import { acceptNames, trainAfterLevels } from "../../automation/profile.js";
import { type TravelSettings } from "@lazarus/automation/nav/travel";
import { type Travel } from "../../nav/useTravel.js";
import { givenName } from "@lazarus/automation/model/party";
import { type Rank } from "../../companions/companions.js";
import { useRanks } from "../../companions/useRanks.js";
import { STAT_KEYS, type StatGoal, type StatKey } from "@lazarus/automation/nav/stats";
import { statNames } from "@lazarus/automation/nav/kindNames";
import { placeMarker, MONSTER_CHOICES, backstabBox, monsterChoice, withBackstab, withMonsterChoice, type MonsterChoice, type HpMarker, type ManaMarker, type SettingsContext } from "@lazarus/automation/nav/settingsModel";
import { Check, Num } from "./atoms.js";
import { MARK_NAMES, MarkNumber, markName } from "./MarkerBar.js";

/** Levels to Train Before a Trip: under Training on a loop, and under Trainer Trips in a party (party trips use it on any run). */
export function TrainAfterNum({ s, ctx, set, off }: { s: TravelSettings; ctx: SettingsContext; set: (c: Partial<TravelSettings>) => void; off: boolean }) {
  return (
    // cap: source packages/engine/src/data/sysopOptions.ts:24 XTRALVL 0..16, so the server's levelBank is 1..17; the card's max is the server's levelBank
    <Num label="Levels to Train Before a Trip" disabled={off} min={1} max={ctx.levelBank ?? 3} value={trainAfterLevels(s.trainAfter, ctx.levelBank)}
      hint={`At ${ctx.levelBank ?? 3} untrained levels, experience stops`}
      onChange={(v) => set({ trainAfter: v })} />
  );
}

/**
 * Leave the Fight (owner pick U47 S2): the HP mark, and the mana mark for a character with a pool, as two numbers. The bars keep the
 * order (`placeMarker`): a typed number moves the neighbouring marks it would cross, and the card says which.
 */
export function LeaveFields({ s, ctx, set }: { s: TravelSettings; ctx: SettingsContext; set: (c: Partial<TravelSettings>) => void }) {
  const [said, setSaid] = useState("");
  const pool = ctx.pool === "kai" ? "Kai" : "Mana";
  const commit = (f: "runBelow" | "runManaBelow") => (n: number) => {
    const c = placeMarker(f, n, s);
    if (Object.keys(c).length === 0) return;
    // Heal items stay above the leave mark (U47 audit fix): a higher leave mark lifts Use Heal Items Below with it.
    const items = f === "runBelow" && c.runBelow !== undefined ? healItemCap(s.healItemBelow, c.runBelow) : s.healItemBelow;
    set(items !== s.healItemBelow ? { ...c, healItemBelow: items } : c);
    const moved = Object.keys(c).filter((k) => k !== f).map((k) => (k in MARK_NAMES ? markName(k as HpMarker | ManaMarker, ctx.pool === "kai" ? "kai" : "mana") : k));
    if (items !== s.healItemBelow) moved.push("Use Heal Items Below");
    setSaid(moved.length > 0 ? `Also moved ${moved.join(" and ")}` : "");
  };
  return (
    <>
      <div className="automation-settings marker-numbers">
        <MarkNumber label="HP Below" value={s.runBelow} hint="0 = never" commit={commit("runBelow")} />
        {ctx.pool && <MarkNumber label={`${pool} Below`} value={s.runManaBelow} hint="0 = never" commit={commit("runManaBelow")} />}
      </div>
      <p className="hint" aria-live="polite">{said}</p>
    </>
  );
}

/** The rank sent on every join (companions/useRanks.ts): the same stored choice as the character's Rank in the Characters list. */
export function JoinRank({ account, name }: { account: string | null; name: string }) {
  const [ranks, setRank] = useRanks(account);
  const key = givenName(name).toLowerCase();
  if (!key) return null;
  return (
    <div className="automation-settings">
      <label className="wide">
        Rank When You Join
        <select value={ranks[key] ?? "mid"} onChange={(e) => setRank(key, e.target.value as Rank)}>
          <option value="front">Front</option>
          <option value="mid">Middle</option>
          <option value="back">Back</option>
        </select>
        <small>For any party you join</small>
      </label>
    </div>
  );
}

/**
 * party-auto-accept-invite-list, party-join-immediately: the players whose invite is joined, one row each with its Join
 * Immediately switch and Remove. Several names typed at once (commas or spaces, `acceptNames`) are all added.
 */
export function InviteList({ from, now, onChange }: { from: readonly string[]; now: readonly string[]; onChange: (from: string[], now: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const [said, setSaid] = useState("");
  const add = () => {
    const names = acceptNames(draft);
    if (names.length === 0) return setSaid("First name, letters only");
    setDraft("");
    setSaid("");
    const next = [...from, ...names.filter((n) => !from.includes(n))];
    if (next.length > from.length) onChange(next, [...now]);
  };
  return (
    <fieldset className="attack-spells">
      <legend>Accept Invites From</legend>
      <p className="hint">Joins when you're free · <b><i>Join Immediately</i></b>: even in a fight, and your run stops</p>
      {from.length > 0 && (
        <ul className="attack-spell-list invite-list">
          {from.map((n) => (
            <li key={n}>
              <span className="invite-name">{n}</span>
              <label className="travel-check">
                <input type="checkbox" checked={now.includes(n)} aria-label={`Join ${n} Immediately`}
                  onChange={(e) => onChange([...from], e.target.checked ? [...now, n] : now.filter((x) => x !== n))} />
                <span>Join Immediately</span>
              </label>
              <button type="button" className="tbtn" aria-label={`Remove ${n}`} onClick={() => onChange(from.filter((x) => x !== n), now.filter((x) => x !== n))}><Icon name="x" size={16} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="attack-spell-add">
        <input type="text" aria-label="Player Name" placeholder="Player Name" value={draft} spellCheck={false} autoComplete="off"
          onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <button type="button" className="tbtn" onClick={add}>Add Player</button>
      </div>
      {said && <p className="hint" role="status">{said}</p>}
    </fieldset>
  );
}

/**
 * Per monster name: attack it (first, in turn or last), avoid its room for a while, leave the moment it shows, or leave it be
 * (owner picks 1a / 2d / 3g, SYS-platform-beta/automation-monster-priority-flee). One menu per row; a Backstab box on Attack rows
 * while Backstab While Sneaking is on, ticked by default.
 */
export function MonsterRules({ travel }: { travel: Travel }) {
  const [name, setName] = useState("");
  const [choice, setChoice] = useState<MonsterChoice>("attack");
  const s = travel.settings;
  const monsters = Object.entries(travel.monsters).sort(([a], [b]) => a.localeCompare(b));
  const choose = (n: string, c: MonsterChoice | null) => {
    const next = withMonsterChoice(travel.monsters, s, n, c);
    travel.setMonsterRules(next.monsters, next.settings);
  };
  const add = () => {
    const n = name.trim().toLowerCase();
    if (!n) return;
    choose(n, choice);
    setName("");
  };
  const options = MONSTER_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>);
  return (
    <>
      <p className="hint">Unlisted hostile monsters are fought, except on a trip: <b><i>Attacked on the Way</i></b> decides</p>
      <ul className="travel-monsters">
        {monsters.map(([n, r]) => {
          const c = monsterChoice(n, r, s);
          const box = backstabBox(travel.context, s, n, c);
          return (
            <li key={n}>
              <span className="name">{n}</span>
              <select aria-label={`Rule for ${n}`} value={c} onChange={(e) => choose(n, e.target.value as MonsterChoice)}>{options}</select>
              {box.shown && (
                <label className="travel-check">
                  <input type="checkbox" checked={box.ticked} aria-label={`Backstab ${n}`} onChange={(e) => travel.setSettings(withBackstab(s, n, e.target.checked))} />
                  Backstab
                </label>
              )}
              <button type="button" className="tbtn" aria-label={`Remove ${n}`} onClick={() => choose(n, null)}><Icon name="x" size={16} /></button>
            </li>
          );
        })}
      </ul>
      <div className="card-btns">
        <input type="text" aria-label="Monster Name" placeholder="Monster name" value={name} spellCheck={false}
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <select aria-label="Rule for the New Monster" value={choice} onChange={(e) => setChoice(e.target.value as MonsterChoice)}>{options}</select>
        <button type="button" className="tbtn" onClick={add}>Add Monster</button>
      </div>
    </>
  );
}

/** An item row's shop marks: label, and what the box is for. */
const LOOT_MARKS = [
  ["sellOver", "Sell Over", (n: string) => `Sell ${n} held past this many (empty for never)`],
  ["restockTo", "Restock To", (n: string) => `Buy ${n} back up to this many (empty for never)`],
  ["restockAt", "Restock At", (n: string) => `Go to buy ${n} with this many left or fewer (empty for any under Restock To)`],
] as const;

/**
 * The items loops and following party members pick up, with a most-to-carry each (nav-loot-pickup, nav-loot-limits), and
 * a loop's shop marks Sell Over, Restock To and Restock At (automation-item-economy, owner pick 1 = a: on each row; a phone puts
 * them under the name).
 */
export function ItemList({ travel }: { travel: Travel }) {
  const [item, setItem] = useState("");
  const listId = useId();
  const itemNames = useMemo(() => [...new Set((travel.catalog?.items ?? []).map((i) => i.name.toLowerCase()))].sort(), [travel.catalog]);
  const addItem = () => {
    const n = item.trim().toLowerCase();
    if (!n || travel.loot.includes(n)) return setItem("");
    travel.setLoot([...travel.loot, n].sort());
    setItem("");
  };
  return (
    <>
      <h5>Items to Pick Up</h5>
      <p className="hint">Loops, or following a leader{travel.loot.length > 0 && <> · <b><i>Sell</i></b> and <b><i>Restock</i></b>: loops only</>}</p>
      <ul className="travel-monsters travel-items">
        {travel.loot.map((n) => (
          <li key={n}>
            <span className="name">{n}</span>
            <label className="travel-limit">
              max
              {/* cap: budget per-item carry has no upper bound; 0 means do not carry */}
              <input type="number" inputMode="numeric" min={0} aria-label={`Most ${n} to carry (empty for no limit)`} value={travel.lootLimits[n] ?? ""}
                onChange={(e) => {
                  const v = e.target.value.trim();
                  const k = Number(v);
                  travel.setLootLimit(n, v === "" || !Number.isInteger(k) || k < 0 ? null : k);
                }} />
            </label>
            <span className="travel-marks">
              {LOOT_MARKS.map(([mark, label, aria]) => (
                <label key={mark} className="travel-limit">
                  {label}
                  {/* cap: budget per-item shop marks have no upper bound, as max; 0 = sell every one, buy none back, or go to buy when none are left */}
                  <input type="number" inputMode="numeric" min={0} value={travel.lootTrade[n]?.[mark] ?? ""}
                    aria-label={aria(n)}
                    onChange={(e) => {
                      const v = e.target.value.trim();
                      const k = Number(v);
                      travel.setLootTrade(n, mark, v === "" || !Number.isInteger(k) || k < 0 ? null : k);
                    }} />
                </label>
              ))}
            </span>
            <button type="button" className="tbtn" aria-label={`Remove ${n}`} onClick={() => travel.setLoot(travel.loot.filter((x) => x !== n))}><Icon name="x" size={16} /></button>
          </li>
        ))}
      </ul>
      <div className="card-btns">
        <input type="text" aria-label="Item Name" placeholder="Item name" list={listId} value={item} spellCheck={false}
          onChange={(e) => setItem(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addItem()} />
        <datalist id={listId}>{itemNames.map((n) => <option key={n} value={n} />)}</datalist>
        <button type="button" className="tbtn" onClick={addItem}>Add Item</button>
      </div>
    </>
  );
}

/**
 * The Cures part (U47 pick 2 D, owner s739): Cure Party Members (a member's poison; held and blind with the next switch), Cure
 * Held and Blind (you and members; opt-in, off = the s648 wait; owner pick 1A, s686), Cure in Fights Too (`fightCure`, every
 * cure, you and members; pick 5c). Your own poison has no switch: a spell with Heal With Spells on, or a Cure Item (combat.ts
 * selfCure, cureItem).
 */
export function CureFields({ s, set, cureSpells, memberCures = false }: { s: TravelSettings; set: (c: Partial<TravelSettings>) => void; cureSpells: boolean; memberCures?: boolean }) {
  return (
    <>
      {memberCures && (
        <>
          <Check checked={s.partyCure} onChange={(v) => set({ partyCure: v })} label="Cure Party Members" />
          <p className="hint">Needs <b><i>Heal With Spells</i></b></p>
        </>
      )}
      <Check checked={s.cureHeldBlind} onChange={(v) => set({ cureHeldBlind: v })} label="Cure Held and Blind" />
      <p className="hint">
        {s.cureHeldBlind
          ? <>You and members, by spell or <b><i>Cure Items</i></b></>
          : "Off: waits until it wears off"}
      </p>
      {(cureSpells || memberCures || s.cureItems.length > 0 || s.cureHeldBlind) && (
        <>
          <Check checked={s.fightCure} onChange={(v) => set({ fightCure: v })} label="Cure in Fights Too" />
          <p className="hint">{cureSpells ? "After your heal, one spell a round" : "You and members"}</p>
        </>
      )}
    </>
  );
}

/**
 * Heal Items and Cure Items (`SYS-platform-beta/automation-item-use`, owner picks H-A + C-A, s684): an ordered list of the
 * game's own item names, filled from what the character carries (nobody types a name). The runner types `use <first one you carry>`; an item
 * not carried now is skipped, not removed. `children` sit under the list (Heal Items' HP mark).
 */
export function ItemUseList({ kind, travel, value, onChange, children }: { kind: "heal" | "cure"; travel: Travel; value: readonly string[]; onChange: (v: string[]) => void; children?: ReactNode }) {
  const [adding, setAdding] = useState("");
  const title = kind === "heal" ? "Heal Items" : "Cure Items";
  // No weapons or armour, by item type (owner s685), but those the character has used (rule L-A, look "Mixed In", owner s688:
  // no mark). A listed item stays listed either way; its ✕ takes it off the list, and it stays offered.
  const gear = useMemo(() => weaponArmourNames(travel.catalog?.items), [travel.catalog]);
  const learned = travel.learnedItems;
  const offer = useMemo(() => itemListOffers(travel.carried.items, value, isCurrencyName).filter(offerable(gear, learned ?? [])), [travel.carried.items, value, gear, learned]);
  const have = (n: string) => !travel.carried.seen || travel.carried.items.some((c) => c.name.toLowerCase() === n.toLowerCase());
  const move = (i: number, by: number) => {
    const next = [...value];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    onChange(next);
  };
  const add = () => {
    const pick = adding && offer.includes(adding) ? adding : offer[0];
    if (pick) onChange([...value, pick]);
    setAdding("");
  };
  return (
    <fieldset className="attack-spells">
      <legend>{title}</legend>
      <p className="hint">
        {kind === "heal"
          ? "In fights, the first one you carry, one a round"
          : "The first one that cures you, when no spell can"}
      </p>
      {value.length > 0 && (
        <ol className="attack-spell-list">
          {value.map((n, i) => (
            <li key={n}>
              <span>{have(n) ? n : `${n} (not carried)`}</span>
              <button type="button" className="tbtn" aria-label={`Move ${n} Up`} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
              <button type="button" className="tbtn" aria-label={`Move ${n} Down`} disabled={i === value.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={16} /></button>
              <button type="button" className="tbtn" aria-label={`Remove ${n}`} onClick={() => onChange(value.filter((_, j) => j !== i))}><Icon name="x" size={16} /></button>
            </li>
          ))}
        </ol>
      )}
      {offer.length > 0 ? (
        <div className="attack-spell-add">
          <select aria-label={`${title.slice(0, -1)} to Add`} value={adding && offer.includes(adding) ? adding : offer[0]} onChange={(e) => setAdding(e.target.value)}>
            {offer.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <button type="button" className="tbtn" onClick={add}>Add Item</button>
        </div>
      ) : (
        travel.carried.seen && <p className="hint">Nothing else to add</p>
      )}
      {value.length > 0 && children}
    </fieldset>
  );
}

/**
 * the spend-points-in-this-order label (nav/stats.ts): after each level is trained the runner opens
 * `train stats` and raises the first stat toward its target, then the next with what is left. Target 0 = the race's cap.
 */
export function StatGoalFields({ travel }: { travel: Travel }) {
  const s = travel.settings;
  const goals = s.statGoals;
  const set = (next: StatGoal[]) => travel.setSettings({ ...s, statGoals: next });
  const free = STAT_KEYS.filter((k) => !goals.some((g) => g.stat === k));
  const STAT_LABELS = statNames(travel.context.kindNames); // SYS-platform-beta/world-kind-names-client
  const move = (i: number, by: number) => {
    const next = [...goals];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    set(next);
  };
  return (
    <fieldset className="travel-statgoals">
      <legend>Spend CP On</legend>
      {goals.length === 0 && <small>None: points are saved</small>}
      {goals.map((g, i) => (
        <div key={g.stat} className="travel-statgoal">
          <span>{i + 1}. {STAT_LABELS[g.stat]}</span>
          <label>
            up to{" "}
            {/* cap: source packages/engine/src/types/templates.ts:21 maxStats; the highest race maximum in the game data is 150 */}
            <input type="number" min={0} max={150} value={g.target}
              onChange={(e) => set(goals.map((o, j) => (j === i ? { ...o, target: Math.max(0, Math.floor(Number(e.target.value) || 0)) } : o)))} />
          </label>
          <button type="button" disabled={i === 0} aria-label={`Move ${STAT_LABELS[g.stat]} Up`} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
          <button type="button" disabled={i === goals.length - 1} aria-label={`Move ${STAT_LABELS[g.stat]} Down`} onClick={() => move(i, 1)}><Icon name="down" size={16} /></button>
          <button type="button" aria-label={`Remove ${STAT_LABELS[g.stat]}`} onClick={() => set(goals.filter((_, j) => j !== i))}><Icon name="x" size={16} /></button>
        </div>
      ))}
      {free.length > 0 && (
        <select value="" onChange={(e) => e.target.value && set([...goals, { stat: e.target.value as StatKey, target: 0 }])}>
          <option value="">Add a Stat…</option>
          {free.map((k) => <option key={k} value={k}>{STAT_LABELS[k]}</option>)}
        </select>
      )}
      <small>First to last · 0 = your race's highest</small>
    </fieldset>
  );
}
