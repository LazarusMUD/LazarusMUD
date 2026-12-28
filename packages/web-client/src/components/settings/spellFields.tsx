// Moved from SettingsCards.tsx (SYS-platform-beta/settings-cards-split, audit CA-5): the room and attack spell ladders, My Heals, Keep Mana and Buffs.
import { useRef, useState } from "react";
import { Icon } from "../Icon.js";
import { attackSpellsInUse, SPELL_STOP_TIERS, type SpellStopTier } from "@lazarus/automation/automation/profile";
import { reachesMembers, sortHealList, suggestHealList } from "@lazarus/automation/automation/healList";
import { woundTierWords } from "@lazarus/automation/model/woundTiers";
import { roomKeepCap } from "../../automation/profile.js";
import { type Automation } from "../../automation/useAutomation.js";
import { buffOffers, buffWaitCard, isBuffCandidate, type BuffWait } from "@lazarus/automation/automation/buffs";
import { type KnownSpell } from "@lazarus/automation/model/stream/game-state";
import { type TravelSettings } from "@lazarus/automation/nav/travel";
import { type Travel } from "../../nav/useTravel.js";
import { spellsFor } from "@lazarus/automation/nav/settingsModel";
import { Num } from "./atoms.js";

/**
 * The room spell and its ladder stops (`SYS-platform-beta/automation-room-spell-ladder`, Layout A, owner s679): from how
 * many monsters, keep casting while at least N are left, and landed casts per fight (greyed for a silent spell, pick 2a).
 */
export function RoomSpellFields({ travel, set, pool = "Mana", floorHere = false }: { travel: Travel; set: (c: Partial<TravelSettings>) => void; pool?: "Mana" | "Kai"; floorHere?: boolean }) {
  const s = travel.settings;
  const book = travel.spellbook ?? [];
  const rooms = spellsFor.room(book);
  return (
    <div className="automation-settings">
      <label>
        Spell
        <select aria-label="Room Spell" value={s.roomSpell} onChange={(e) => set({ roomSpell: e.target.value })}>
          <option value="">None</option>
          {s.roomSpell && !rooms.some((b) => b.short === s.roomSpell) && <option value={s.roomSpell}>{s.roomSpell} (not in your spellbook)</option>}
          {rooms.map((b) => <option key={b.short} value={b.short}>{b.name} ({b.mana} mana)</option>)}
        </select>
        <small>Not near outside players or monsters you skip</small>
      </label>
      {/* cap: source NROOMMONS 15, the game holds at most 15 active monsters in a room */}
      {s.roomSpell && <Num label="Room Spell From" hint="monsters" min={1} max={15} value={s.roomMin} onChange={(v) => set({ roomMin: v, roomKeep: roomKeepCap(s.roomKeep, v) })} />}
      {/* cap: source NROOMMONS 15, as Room Spell From (automation-room-spell-ladder) */}
      {s.roomSpell && <Num label="Keep Casting While at Least" hint="monsters are left (0 = to the last one)" max={15} value={s.roomKeep} onChange={(v) => set({ roomKeep: roomKeepCap(v, s.roomMin) })} />}
      {s.roomSpell && (() => {
        // Owner pick 2a (s679): a room spell that prints nothing when it lands can't be counted, so its cap is greyed.
        const silent = rooms.find((b) => b.short === s.roomSpell)?.castLine === null;
        return (
          <>
            {/* cap: budget 99 casts per fight, a typing bound; 0 = no limit is the real no-limit */}
            <Num label="Room Spell Casts per Fight" hint="0 = no limit" max={99} value={s.roomCasts} disabled={silent} onChange={(v) => set({ roomCasts: v })} />
            {silent && <small className="settings-note">This spell&apos;s casts can&apos;t be counted</small>}
          </>
        );
      })()}
      {/* The floor belongs to Attack Spells; with none known that card is hidden, so it sits here. */}
      {floorHere && <Num label={`Keep ${pool} Above %`} hint="Then your weapon" value={s.attackManaFloor} onChange={(v) => set({ attackManaFloor: v })} />}
    </div>
  );
}

/**
 * The profile's attack spells (`SYS-platform-beta/client-attack-spells`; Layout A, `automation-caster-attack-ladder`, owner s679):
 * an Opener and its landed casts, the Main Spells in order, their casts per monster and the wound stop. Only
 * spells the engine marks as starting a fight are offered (`self` push `attack`). The room spell is its own group.
 */
export function AttackSpellFields({ travel, set, pool = "Mana" }: { travel: Travel; set: (c: Partial<TravelSettings>) => void; pool?: "Mana" | "Kai" }) {
  const s = travel.settings;
  const [adding, setAdding] = useState("");
  const book = travel.spellbook ?? [];
  const known = (short: string) => book.find((b) => b.short.toLowerCase() === short.toLowerCase());
  const list = attackSpellsInUse(s, book);
  const setList = (attackSpells: string[]) => set({ attackSpells, attackSpellsSet: true });
  const offer = book.filter((b) => b.attack === "monster" && !list.some((n) => n.toLowerCase() === b.short.toLowerCase()));
  const openers = book.filter((b) => b.attack === "monster");
  const tierWords = woundTierWords();
  const move = (i: number, by: number) => {
    const next = [...list];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    setList(next);
  };
  const box = useRef<HTMLFieldSetElement>(null);
  const add = () => {
    const pick = adding || offer[0]?.short;
    if (pick) setList([...list, pick]);
    setAdding("");
    // The last one offered: the picker goes, so keep the focus in the dialog (Escape still closes it).
    if (offer.length <= 1) box.current?.focus();
  };
  return (
    <fieldset className="attack-spells" ref={box} tabIndex={-1} aria-label="Attack Spells">
      <p className="hint">Opener, then a Main Spell, then your weapon</p>
      <label>
        Opener
        <select aria-label="Opener" value={s.openerSpell} onChange={(e) => set({ openerSpell: e.target.value })}>
          <option value="">None</option>
          {s.openerSpell && !openers.some((b) => b.short.toLowerCase() === s.openerSpell.toLowerCase()) && <option value={s.openerSpell}>{s.openerSpell} (not in your spellbook)</option>}
          {openers.map((b) => <option key={b.short} value={b.short}>{b.name} ({b.mana} mana)</option>)}
        </select>
        <small>First at each monster</small>
      </label>
      {s.openerSpell && (
        <div className="automation-settings">
          {/* cap: budget 9 opener casts, a typing bound; a cast that does not land does not count */}
          <Num label="Opener Casts" hint="Per monster · Casts that land" min={1} max={9} value={s.openerCasts} onChange={(v) => set({ openerCasts: v })} />
        </div>
      )}
      <h4 className="settings-sub">Main Spells</h4>
      {!s.attackSpellsSet && s.attackSpells.length === 0 && list.length > 0 && <p className="hint">Every spell you know, costliest first</p>}
      {list.length > 0 && (
        <ol className="attack-spell-list">
          {list.map((n, i) => {
            const k = known(n);
            return (
              <li key={n}>
                <span>{k ? `${k.name} (${k.short}, ${k.mana} mana)` : `${n} (not in your spellbook)`}</span>
                <button type="button" className="tbtn" aria-label={`Move ${n} Up`} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
                <button type="button" className="tbtn" aria-label={`Move ${n} Down`} disabled={i === list.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={16} /></button>
                <button type="button" className="tbtn" aria-label={`Remove ${n}`} onClick={() => setList(list.filter((x) => x !== n))}><Icon name="x" size={16} /></button>
              </li>
            );
          })}
        </ol>
      )}
      {offer.length > 0 && (
        <div className="attack-spell-add">
          <select aria-label="Attack Spell to Add" value={adding || offer[0].short} onChange={(e) => setAdding(e.target.value)}>
            {offer.map((b) => <option key={b.short} value={b.short}>{b.name} ({b.mana} mana)</option>)}
          </select>
          <button type="button" className="tbtn" onClick={add}>Add Spell</button>
        </div>
      )}
      <div className="automation-settings">
        {/* cap: budget 99 casts per monster, a typing bound; 0 = no limit is the real no-limit */}
        <Num label="Main Spell Casts per Monster" hint="Casts that land · 0 = no limit" max={99} value={s.attackCasts} onChange={(v) => set({ attackCasts: v })} />
        <Num label={`Keep ${pool} Above %`} hint="Then your weapon" value={s.attackManaFloor} onChange={(v) => set({ attackManaFloor: v })} />
      </div>
      {/* The tier words come from the login set (client-originals-wound-tiers); without them the stop can't fire: no row. */}
      {tierWords && (
        <label>
          Stop Spells When Foe Is
          <select aria-label="Stop Spells When Foe Is" value={s.spellStopTier} onChange={(e) => set({ spellStopTier: Number(e.target.value) as SpellStopTier })}>
            <option value={0}>Off</option>
            {SPELL_STOP_TIERS.map((t) => <option key={t} value={t}>{(tierWords[t] ?? "").replace(/\b\w/g, (c) => c.toUpperCase())} or Worse</option>)}
          </select>
          <small>Then your weapon</small>
        </label>
      )}
    </fieldset>
  );
}

/** A heal's amount and cost for a label: "<spell> (heals 9-20, 6 mana)". */
function healLabel(k: KnownSpell): string {
  const amount = k.heal ? (k.heal.min === k.heal.max ? `heals ${k.heal.min}` : `heals ${k.heal.min}-${k.heal.max}`) : null;
  return `${k.name} (${amount ? `${amount}, ` : ""}${k.mana} mana)`;
}

/** Who a heal reaches, from the spell itself (U47 healing layout A): no player choice. */
function healReach(k: KnownSpell): string {
  if (k.onParty) return "Whole Party";
  return reachesMembers(k) ? "You or a Member" : "You Only";
}

/**
 * My Heals (U47 healing layout A, owner s739; `SYS-platform-beta/client-heal-selection`, automation-heal-list-one-limit): the one
 * heal list for you and party members, each by their own HP. Rows are tried by Below mark, lowest first (`sortHealList`, owner
 * s737); each row has two boxes, In Fights and Resting (between fights), and neither ticked means it never casts. Suggest a
 * List adds the heals you know that aren't listed (`suggestHealList`). Best Heal Available is gone: the carry-over
 * (`withHealListCarry`) turns it into a suggested list once the spellbook is seen.
 */
export function HealFields({ travel }: { travel: Travel }) {
  const s = travel.settings;
  const [adding, setAdding] = useState("");
  const box = useRef<HTMLFieldSetElement>(null);
  const book = travel.spellbook ?? [];
  // Add offers quick heals only (owner s750 pick f): a lasting heal (regeneration) is kept up from Buffs. A row saved before still names it.
  const heals = spellsFor.heal(book);
  const known = (short: string) => book.find((b) => b.heals && b.short.toLowerCase() === short.toLowerCase());
  const list = s.healList;
  // Every edit saves a list sorted by mark, and marks the carry-over done: the list is the one limit from here.
  const save = (healList: typeof list, sort = true) => travel.setSettings({ ...s, healList: sort ? sortHealList(healList, book) : healList, healListSeeded: true });
  const offer = heals.filter((b) => !list.some((e) => e.spell.toLowerCase() === b.short.toLowerCase()));
  const suggested = suggestHealList(s, book);
  const add = () => {
    const pick = adding || offer[0]?.short;
    if (pick) save([...list, { spell: pick, below: 90, inCombat: true, resting: true }]);
    setAdding("");
    if (offer.length <= 1) box.current?.focus();
  };
  const edit = (i: number, c: Partial<(typeof list)[number]>, sort = true) => save(list.map((x, j) => (j === i ? { ...x, ...c } : x)), sort);

  if (travel.spellbook !== null && heals.length === 0 && list.length === 0) return null;
  return (
    <fieldset className="attack-spells" ref={box} tabIndex={-1}>
      <legend>My Heals</legend>
      {list.length > 0 && (
        <ol className="attack-spell-list heal-list">
          {list.map((e, i) => {
            const k = known(e.spell);
            return (
              <li key={e.spell}>
                <span>
                  {k ? healLabel(k) : `${e.spell} (not in your spellbook)`}
                  {k && <>{" "}<small className="heal-reach">{healReach(k)}</small></>}
                </span>
                <label className="travel-limit">
                  Below HP %
                  {/* cap: budget a percent, 1 to 100, of HP */}
                  <input type="number" min={1} max={100} value={e.below} aria-label={`Cast ${e.spell} Below HP %`}
                    onChange={(ev) => edit(i, { below: Math.min(100, Math.max(1, Math.floor(Number(ev.target.value) || 0))) }, false)}
                    onBlur={() => save(list)} />
                </label>
                <label className="travel-check">
                  <input type="checkbox" checked={e.inCombat !== false} aria-label={`Cast ${e.spell} In Fights`}
                    onChange={(ev) => edit(i, { inCombat: ev.target.checked })} /> In Fights
                </label>
                <label className="travel-check">
                  <input type="checkbox" checked={e.resting !== false} aria-label={`Cast ${e.spell} Resting`}
                    onChange={(ev) => edit(i, { resting: ev.target.checked })} /> Resting
                </label>
                <button type="button" className="tbtn" aria-label={`Remove ${e.spell}`} onClick={() => save(list.filter((_, j) => j !== i))}><Icon name="x" size={16} /></button>
              </li>
            );
          })}
        </ol>
      )}
      <p className="hint">
        {list.length > 0
          ? "Lowest mark first"
          : "None: no heals cast"}
      </p>
      {list.length > 0 && <p className="hint">Resting: between fights</p>}
      {(offer.length > 0 || suggested.length > 0) && (
        <div className="attack-spell-add">
          {offer.length > 0 && (
            <>
              <select aria-label="Heal to Add" value={adding || offer[0].short} onChange={(e) => setAdding(e.target.value)}>
                {offer.map((b) => <option key={b.short} value={b.short}>{healLabel(b)}</option>)}
              </select>
              <button type="button" className="tbtn" onClick={add}>Add Heal</button>
            </>
          )}
          {suggested.length > 0 && <button type="button" className="tbtn" onClick={() => save([...list, ...suggested])}>Suggest a List</button>}
        </div>
      )}
    </fieldset>
  );
}

/**
 * Keep Mana for N Heals (automation-healing-redesign, owner s619): moved from the Mana card into Healing (U47 healing layout A).
 * Holds back attack spells, room spells and buffs so the costliest heal can still be cast; heals between fights spend only
 * what is above it.
 */
export function HealKeep({ travel, set, maxMa }: { travel: Travel; set: (c: Partial<TravelSettings>) => void; maxMa: number | null }) {
  const s = travel.settings;
  const heals = spellsFor.heal(travel.spellbook ?? []);
  const costliest = heals.filter((k) => maxMa === null || k.mana <= maxMa).sort((x, y) => y.mana - x.mana)[0];
  if (!costliest) return null;
  const kept = s.healKeep * costliest.mana;
  return (
    <div className="automation-settings keep-mana">
      <label>
        Keep Mana for
        {/* cap: budget keep mana for up to 9 heals; owner may raise */}
        <input type="number" inputMode="numeric" min={0} max={9} value={s.healKeep} aria-label="Keep Mana for Heals"
          onChange={(e) => set({ healKeep: Math.min(9, Math.max(0, Math.floor(Number(e.target.value) || 0))) })} />
        Heals
        <small>
          {s.healKeep === 0
            ? "None kept"
            : `Keeps ${kept} mana: ${s.healKeep} × ${costliest.name}`}
        </small>
      </label>
    </div>
  );
}

/**
 * Buffs kept up (`SYS-platform-beta/client-buffs`): the spellbook's lasting spells that start no fight, cast on yourself between
 * fights unless `st` shows it up (`buff-recast-while-active`), again once it wears off, or every so many seconds (a spell with no
 * wear-off line needs that).
 * A spell that names a player can go on the party members in the room instead (`client-buffs-party`): again when the member's
 * own report says it wore off (`party-buff-reports`), by seconds for a member that doesn't report.
 * `buffsMode` (automation-buffs-toggle) and `buffManaBelow` (automation-spell-mana-priority) sit at the card's top.
 * Light spells are their own kind (`client-illumination-buffs`, owner s315): "Light: <spell>, when too dark", cast at once when the
 * room you stand in is too dark to see, in a fight too (`automation-light-late-recast`).
 * Listed per (spell, target) (owner s645): the same spell on you and on the party, each its own entry; no cap on the entries.
 * While a run goes, a buff that waits says why under its row (`SYS-platform-beta/buff-skip-visible`, `BuffKeeper.waits`).
 */
export function BuffFields({ travel, waits, pool = "Mana" }: { travel: Travel; waits?: readonly BuffWait[]; pool?: "Mana" | "Kai" }) {
  const s = travel.settings;
  const [adding, setAdding] = useState("");
  const book = travel.spellbook ?? [];
  const known = (short: string) => book.find((b) => b.short.toLowerCase() === short.toLowerCase());
  const listed = (short: string) => s.buffs.some((b) => b.spell.toLowerCase() === short.toLowerCase());
  // A spell that lights is offered only as the Light rule (light-timed-buff-migration).
  // Listed per (spell, target), owner s645: a spell kept up on yourself can still be added for the party, and the reverse.
  const offers = buffOffers(book, s.buffs);
  const offer = [
    ...offers.self.map((b) => ({ value: b.short, label: `${b.name} (${b.mana} mana)`, short: b.short })),
    ...offers.members.map((b) => ({ value: `${b.short}@members`, label: `${b.name} (${b.mana} mana), On Party Members Here`, short: b.short })),
  ];
  const lightOffer = book.filter((b) => b.lights && b.attack === null && !listed(b.short));
  const [addingLight, setAddingLight] = useState("");
  const set = (buffs: typeof s.buffs) => travel.setSettings({ ...s, buffs });
  // The same spell is already listed for the other target.
  const twin = (b: (typeof s.buffs)[number]) => s.buffs.some((x) => x !== b && x.kind !== "light" && x.spell.toLowerCase() === b.spell.toLowerCase());
  const addLight = () => {
    const pick = addingLight || lightOffer[0]?.short;
    if (pick) set([...s.buffs, { spell: pick, every: 0, kind: "light" }]);
    setAddingLight("");
    if (lightOffer.length <= 1) box.current?.focus();
  };
  const timed = s.buffs.some((b) => b.kind !== "light");
  const box = useRef<HTMLFieldSetElement>(null);
  const add = () => {
    const pick = offer.find((o) => o.value === (adding || offer[0]?.value));
    if (pick) set([...s.buffs, pick.value.endsWith("@members") ? { spell: pick.short, every: 0, target: "members" as const } : { spell: pick.short, every: 0 }]);
    setAdding("");
    if (offer.length <= 1) box.current?.focus();
  };
  if (travel.spellbook === null || (offer.length === 0 && lightOffer.length === 0 && s.buffs.length === 0)) return null;
  return (
    <fieldset className="attack-spells" ref={box} tabIndex={-1} aria-label="Buffs">
      <p className="hint">Recast when they wear off · On members, between fights</p>
      {!s.buffsSet && timed && <p className="hint">The defensive spells you know</p>}
      <div className="automation-settings">
        <Num label={`Wait Below ${pool} %`} hint="Buffs only" value={s.buffManaBelow} onChange={(v) => travel.setSettings({ ...s, buffManaBelow: v })} />
      </div>
      {timed && (
        <ul className="attack-spell-list">
          {s.buffs.map((b, i) => {
            if (b.kind === "light") return null;
            const k = known(b.spell);
            const members = b.target === "members";
            const silent = (members || k?.wearOff === null) && b.every === 0;
            return (
              <li key={`${b.spell}${members ? "@members" : ""}`}>
                <span>{k ? `${k.name} (${k.short}, ${k.mana} mana)` : `${b.spell} (not in your spellbook)`}</span>
                {(k?.onUser || members) && (
                  <select aria-label={`Cast ${b.spell} On`} value={members ? "members" : "self"}
                    onChange={(e) => set(s.buffs.map((x, j) => (j === i ? (e.target.value === "members" ? { ...x, target: "members" as const } : { spell: x.spell, every: x.every, ...(x.when ? { when: x.when } : {}) }) : x)))}>
                    {/* A spell only another player can take has no self option; a spell already listed for the other target can't switch to it. */}
                    {(!k || isBuffCandidate(k)) && <option value="self" disabled={members && twin(b)}>On You</option>}
                    <option value="members" disabled={!members && twin(b)}>On Party Members Here</option>
                  </select>
                )}
                {/* SYS-platform-beta/automation-rest-time-heal-spells (owner s750 pick b): Always keeps it up; While Resting casts it as a rest starts. */}
                <select aria-label={`Cast ${b.spell} When`} value={b.when ?? "always"}
                  onChange={(e) => set(s.buffs.map((x, j) => (j === i ? (e.target.value === "rest" ? { ...x, when: "rest" as const } : (({ when: _w, ...rest }) => rest)(x)) : x)))}>
                  <option value="always">Always</option>
                  <option value="rest">While Resting</option>
                </select>
                <label>
                  every{" "}
                  {/* cap: budget recast every 0 to 3600 s; a duration counts MEDIUM ticks of ~3 s (engine world/timedEffects.ts, DLL _MEDIUM_UPDATE_CHARACTER); the longest self buff scaled to level 255 is chant, ~1315 ticks ~3945 s, and `st` holds a recast while it is up (s644); owner kept it */}
                  <input type="number" min={0} max={3600} value={b.every} aria-label={`Recast ${b.spell} Every (Seconds)`}
                    onChange={(e) => set(s.buffs.map((x, j) => (j === i ? { ...x, every: Math.min(3600, Math.max(0, Math.floor(Number(e.target.value) || 0))) } : x)))} />
                  {" "}s
                </label>
                <button type="button" className="tbtn" aria-label={`Remove ${b.spell}`} onClick={() => set(s.buffs.filter((_, j) => j !== i))}><Icon name="x" size={16} /></button>
                {waits?.filter((w) => w.spell.toLowerCase() === (k?.short ?? b.spell).toLowerCase() && !!w.members === members).map((w) => (
                  <small key={`${w.why}${"who" in w ? w.who ?? "" : ""}`} className="buff-wait" role="status"> {buffWaitCard(w)}</small>
                ))}
                {b.when === "rest" && <small> As a rest starts</small>}
                {silent && <small>{members
                  ? " Set seconds, or some members get it once a run"
                  : " Set seconds, or it is cast once a run"}</small>}
              </li>
            );
          })}
        </ul>
      )}
      {timed && (
        <div className="automation-settings">
          <label>
            Cast Buffs{" "}
            <select aria-label="When Buffs Are Cast" value={s.buffsMode} onChange={(e) => travel.setSettings({ ...s, buffsMode: e.target.value as typeof s.buffsMode })}>
              <option value="on">Always</option>
              <option value="between">Between Fights</option>
              <option value="off">Never</option>
            </select>
          </label>
        </div>
      )}
      {offer.length > 0 && (
        <div className="attack-spell-add">
          <select aria-label="Buff to Add" value={adding || offer[0].value} onChange={(e) => setAdding(e.target.value)}>
            {offer.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <button type="button" className="tbtn" onClick={add}>Add Buff</button>
        </div>
      )}
      {(lightOffer.length > 0 || s.buffs.some((b) => b.kind === "light")) && (
        <p className="hint">Cast in dark rooms, even in a fight</p>
      )}
      {s.buffs.some((b) => b.kind === "light") && (
        <ul className="attack-spell-list">
          {s.buffs.map((b, i) => {
            if (b.kind !== "light") return null;
            const k = known(b.spell);
            return (
              <li key={b.spell}>
                <span>Light: {k ? `${k.name} (${k.short}, ${k.mana} mana)` : `${b.spell} (not in your spellbook)`}, when too dark</span>
                <button type="button" className="tbtn" aria-label={`Remove ${b.spell}`} onClick={() => set(s.buffs.filter((_, j) => j !== i))}><Icon name="x" size={16} /></button>
              </li>
            );
          })}
        </ul>
      )}
      {lightOffer.length > 0 && (
        <div className="attack-spell-add">
          <select aria-label="Light Spell to Add" value={addingLight || lightOffer[0].short} onChange={(e) => setAddingLight(e.target.value)}>
            {lightOffer.map((b) => <option key={b.short} value={b.short}>{b.name} ({b.mana} mana)</option>)}
          </select>
          <button type="button" className="tbtn" onClick={addLight}>Add Light</button>
        </div>
      )}
    </fieldset>
  );
}
