// Moved from TravelOverlay.tsx (SYS-platform-beta/travel-overlay-split, audit CA-6): the run confirmation's settings rows, its start buttons and the confirmation sheet.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { type Automation } from "../../automation/useAutomation.js";
import { type Travel, type TravelPlan } from "../../nav/useTravel.js";
import { isMapRoom } from "../../interface/travelSlot.js";
import { loopLevelLabel, specialsText, stepsText } from "@lazarus/automation/nav/overlay";
import { skipHint } from "@lazarus/automation/nav/skipBoss";
import { LoopWhyView } from "../LoopMaker.js";
import { lapWhyRooms } from "@lazarus/automation/nav/families";
import { SettingsCards } from "../SettingsCards.js";
import { Icon } from "../Icon.js";
import { DangerPips } from "../DangerPips.js";
import { FewMonstersTag } from "../FewMonstersTag.js";
import { LoopMap } from "../LoopMap.js";
import { type RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import { type OneWayChoice } from "@lazarus/automation/nav/routeJumps";
import { type DangerWho, loopDanger } from "@lazarus/automation/nav/loopDanger";
import { attackSpellsInUse } from "@lazarus/automation/automation/profile";
import { coinsTaken } from "@lazarus/automation/nav/settingsModel";
import { gearNames, buyText, fetchText, lapFetchText, lapBuyText, lapGearText, titleCase, oneWayStart, lethalOffer, lightPrice, darkStart } from "./travelText.js";
import { OneWayBanner, JumpBanner, CastBanner, LethalBanner, WayRoundBox, NoWayOutBanner, AboveLevelBanner, DarkBanner } from "./TravelBanners.js";

import type { Destination } from "@lazarus/automation/nav/destinations";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { isOwnLoop, type OwnRow } from "../../nav/mySaves.js";

export type Pick = { kind: "destination"; entry: Destination; /** The recorded one-way path this trip leads to the start of. */ path?: string } | { kind: "loop"; entry: LoopEntry };

/** The confirm sheet's labelled settings: what the run does about rest, running, laps, attacks, spells and loot. */
export function settingsRows(s: Travel["settings"], loop: boolean, lootCount: number, book: Travel["spellbook"] = null): [string, string][] {
  const rows: [string, string][] = [
    ["Rest", s.restBelow > 0 ? `below ${s.restBelow}% until ${s.restUntil}%` : "never"],
    ["Leave", s.runBelow > 0 ? `below ${s.runBelow}%` : "never"],
  ];
  if (loop) rows.push(["Laps", s.laps > 0 ? `${s.laps} lap${s.laps === 1 ? "" : "s"}` : "until stopped"]);
  if (loop && s.trainOnLevel) rows.push(["Training", "when you can level"]);
  rows.push(["When Attacked", s.attacked === "all" ? "fights everything" : s.attacked === "fight" ? "fights back" : "walks away"]);
  rows.push(["Stealth", s.stealth ? (s.backstab ? `on, backstabs${s.backstabWeapon.trim() ? ` with ${s.backstabWeapon.trim()}` : ""}` : "on") : "off"]);
  if (s.fightWeapon.trim()) rows.push(["Weapon", s.fightWeapon.trim()]);
  rows.push(["Spell Healing", s.healSpells
    ? `on${s.healList.length > 0 ? ", by your list" : s.fightHealBelow > 0 ? `, in a fight below ${s.fightHealBelow}%` : ", not in a fight"}${s.healKeep > 0 ? `, keeps mana for ${s.healKeep} heal${s.healKeep === 1 ? "" : "s"}` : ""}`
    : "off"]);
  if (s.buffs.length > 0) {
    const when = s.buffsMode === "off" ? ", paused" : s.buffsMode === "between" ? ", between fights only" : "";
    rows.push(["Buffs", `${s.buffs.map((b) => b.spell).join(", ")}${when}${s.buffManaBelow > 0 ? `, wait below ${s.buffManaBelow}% mana` : ""}`]);
  }
  const attacks = attackSpellsInUse(s, book);
  if (attacks.length > 0) rows.push(["Attack Spells", attacks.join(", then ")]);
  if (s.roomSpell.trim()) rows.push(["Room Spell", `${s.roomSpell.trim()} on ${s.roomMin}+ monsters`]);
  if (loop) rows.push(["Loot", `${coinsTaken(s.leaveCoins)}${lootCount > 0 ? ` and ${lootCount} listed item${lootCount === 1 ? "" : "s"}` : ""} up to ${s.pickupLimit}% carried, then ${s.overLimit === "stop" ? "stops the run" : "leaves the rest"}`]);
  return rows;
}

/** First letter up: a list item shown as its own line ("Opens or bashes a door"). */
export const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/**
 * The run confirmation (SYS-platform-beta/ux-loop-confirm-layout, canvas *-LoopConfirm): wider than a phone, two columns. Left:
 * the title and its line, tiles for the steps (and laps), Monsters Expected beside On the Way, How It Plays with Change
 * Settings…, then the loop's "why". Right: the map (`LoopMap`). A footer holds the stop note, Cancel and Start. A phone gets
 * one column, the map last. A place has one tile and no map.
 */
export function Confirm({ pick, maxHp, dangerWho, travel, automation, graph, character, ownRow, justSaved = false, onRename, onDelete, onCancel, onStarted }: {
  pick: Pick; maxHp: number; dangerWho: DangerWho; travel: Travel; automation: Automation; graph: RoomGraph | null; character: string;
  onCancel: () => void; onStarted: () => void;
  /** The saved place's or loop's own row (`nav/mySaves.ts`), for Rename and Delete: they act on its recorded path too. */
  ownRow: OwnRow | null; justSaved?: boolean; onRename: (row: OwnRow, name: string) => void; onDelete: (row: OwnRow) => void;
}) {
  const headRef = useRef<HTMLHeadingElement>(null);
  const editId = useId();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const plan = useMemo(() => travel.plan(pick), [travel.plan, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  // The pick is planned from what is carried: read it again, once per pick.
  useEffect(() => travel.checkPack(), [pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = travel.settings;
  const p: TravelPlan | null = typeof plan === "string" ? null : plan;

  // Focus lands on the heading, not on Start: the Enter that opened this screen would otherwise press Start.
  useEffect(() => {
    headRef.current?.focus();
  }, []);
  // offline-checkbox-missing: the sheet asks the server again when it opens, so the chip's autopilot line is current.
  const { refresh } = travel.offline;
  useEffect(() => {
    refresh();
  }, [refresh]);

  // A running path ends in `travel.start`, once the plan is taken (map-go-leaves-path-running).
  const begin = (plan: TravelPlan, opts?: StartAnswers) => {
    const said = isMapRoom(plan.entry) ? { ...opts, remember: false } : opts;
    const why = said ? travel.start(plan, said) : travel.start(plan);
    if (why) setError(why);
    else onStarted();
  };
  const [renaming, setRenaming] = useState<string | null>(null);
  /** Choose Bosses: the loop whose list is open (closed until pressed; another loop's card starts closed). */
  const [choosing, setChoosing] = useState<string | null>(null);
  const choicesId = useId();
  const saved = pick.kind === "loop" && isOwnLoop(pick.entry) ? travel.loops.find((l) => l.id === pick.entry.id) ?? pick.entry : null;
  const place = pick.kind === "destination" ? ownRow?.place : undefined;
  const entry = saved ?? (place ? { ...pick.entry, name: place.name } : pick.entry);
  const isLoop = pick.kind === "loop";
  // Skip the Boss (owner s759 pick c): a loop with a boss has the box, ticked by default (`nav/skipBoss.ts`).
  // The hint says what it does about every boss the lap passes (skip-boss-own-room): around its own room, through it, or Leave on Sight.
  const skip = pick.kind === "loop" ? (p?.kind === "loop" ? p.boss : undefined) ?? travel.bossSkip(pick.entry) : null;
  const skipOn = travel.skipBoss(entry.id);
  // Choose Bosses (loop-choose-bosses, owner s847): only a loop with two or more bosses has the list, and only while the box is ticked.
  const bossChoices = skip && pick.kind === "loop" ? travel.bossChoices(pick.entry) : null;
  const choosingNow = skipOn && choosing === entry.id;
  /** The loop on the lap the plan walks (Skip the Boss leaves rooms out); the whole loop when there is no plan. */
  const lapEntry = pick.kind === "loop" ? (p?.kind === "loop" ? p.entry : pick.entry) : null;
  const level = isLoop ? loopLevelLabel(pick.entry) : null;
  const steps = p ? Math.round(p.route.cost) : 0;
  const specials = p ? [...(p.kind === "loop" && p.lapGear ? [lapGearText(p.lapGear)] : []), ...(p.buy ? [buyText(p.buy)] : []), ...(p.fetch ?? []).map((f) => fetchText(f)), ...(p.kind === "loop" && p.lapBuy ? [lapBuyText(p.lapBuy)] : []), ...(p.kind === "loop" ? (p.lapFetch ?? []).map(lapFetchText) : []), ...specialsText(p.specials)] : [];
  const why = saved ? saved.why : lapEntry?.source === "starter" ? lapEntry.why : undefined;
  // A listed loop's room rows aren't in nav.json: built here from its steps and the spawn table (nav/families.ts).
  const table = travel.catalog?.spawnTable;
  const lapSteps = lapEntry?.steps ?? null;
  const whyRooms = useMemo(
    () => (why && !why.rooms && lapSteps && graph && table ? lapWhyRooms(lapSteps, why.request.within ?? [], graph, table) : undefined),
    [why, lapSteps, graph, table],
  );
  // The laps are a tile, so the settings list leaves them out.
  const rows = settingsRows(s, isLoop, travel.loot.length, travel.spellbook).filter(([label]) => !(isLoop && label === "Laps"));
  const map = lapEntry && p && graph ? (
    <LoopMap graph={graph} character={character} here={travel.here} lap={lapEntry.steps} walk={p.route.steps} area={entry.area || undefined} />
  ) : null;

  return (
    <div className={`travel-confirm${map ? " has-map" : ""}`}>
      <div className="confirm-body">
        <div className="confirm-main">
          <div className="confirm-title">
            {renaming === null ? <h3 ref={headRef} tabIndex={-1}>{entry.name}</h3> : (
              <form className="loop-rename" onSubmit={(e) => { e.preventDefault(); if (ownRow) onRename(ownRow, renaming); setRenaming(null); }}>
                <input type="text" aria-label={isLoop ? "Loop Name" : "Place Name"} value={renaming} autoFocus spellCheck={false} onChange={(e) => setRenaming(e.target.value)} />
                <button type="submit" className="tbtn primary">Rename</button>
                <button type="button" className="tbtn" onClick={() => setRenaming(null)}>Cancel</button>
              </form>
            )}
            <p className="hint meta">{[entry.area, level && `level ${level}`].filter(Boolean).join(" · ")}
              {lapEntry && <DangerPips label danger={loopDanger(travel.catalog?.spawnTable, lapEntry.steps, maxHp, dangerWho)} />}{isLoop && <FewMonstersTag loop={pick.entry} />}</p>
          </div>
          {(saved || place) && (
            <>
              {justSaved && <p className="hint" role="status">Saved to <b><i>{isLoop ? "My Loops" : "My Places"}</i></b></p>}
              {saved?.source === "recorded" && (
                <p className="hint">Walks your recorded path</p>
              )}
              {renaming === null && ownRow && <div className="travel-quick">
                <button type="button" className="tbtn" onClick={() => setRenaming(entry.name)}>Rename</button>
                <button type="button" className="tbtn" onClick={() => onDelete(ownRow)}>{isLoop ? "Delete Loop" : "Delete Place"}</button>
              </div>}
            </>
          )}
          {pick.kind === "destination" && pick.path && (
            <p className="hint">{pick.path} starts here · press <b><i>Run</i></b> on it there</p>
          )}
          {skip && (
            <div className="skip-boss-row">
              <label className="travel-check skip-boss">
                <input type="checkbox" checked={skipOn} onChange={(e) => travel.setSkipBoss(entry.id, e.target.checked)} /> Skip the Boss
                <span className="hint"> {skipHint(skip)}</span>
              </label>
              {bossChoices && (
                <button type="button" className="tbtn choose-bosses" disabled={!skipOn} aria-expanded={choosingNow} aria-controls={choicesId}
                  onClick={() => setChoosing(choosingNow ? null : entry.id)}>Choose Bosses</button>
              )}
            </div>
          )}
          {bossChoices && choosingNow && (
            <fieldset className="boss-choices" id={choicesId}>
              <legend>Bosses to Fight</legend>
              <ul>
                {bossChoices.map((b) => (
                  <li key={b.name}>
                    <label className="travel-check">
                      <input type="checkbox" checked={b.fight} disabled={b.ruled} onChange={(e) => travel.setBossFight(entry.id, b.name, e.target.checked)} />
                      <span>{titleCase(b.name)}{b.ruled && <span className="hint"> Set by your monster rule</span>}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          {typeof plan === "string" && <p className="error" role="alert">{plan}</p>}
          {p?.oneWay && <OneWayBanner oneWay={p.oneWay} maxHp={maxHp} />}
          {p?.jump && !p.oneWay && <JumpBanner jump={p.jump} loop={p.kind === "loop"} />}
          {p?.cast && !p.oneWay && !p.jump && <CastBanner cast={p.cast} />}
          {p?.lethal && <LethalBanner rooms={p.lethal} offered={lethalOffer(p)} />}
          {p?.wayRound && (
            <WayRoundBox on={travel.settings.aroundDeadly} onChange={travel.setAroundDeadly} />
          )}
          {p?.dark && <DarkBanner dark={p.dark} />}
          {p?.fetch?.filter((f) => f.noWayOut).map((f) => <NoWayOutBanner key={`${f.room}|${f.item}`} fetch={f} marks={s} />)}
          {p && <AboveLevelBanner fetches={[...(p.fetch ?? []), ...(p.kind === "loop" ? p.lapFetch ?? [] : [])]} />}
          {p && (
            <ul className="confirm-tiles">
              {p.kind === "loop" ? (
                <>
                  <li><b>{stepsText(p.route.steps.length)}</b> <span>to reach the loop</span></li>
                  <li><b>{stepsText(p.entry.steps.length)}</b> <span>each lap</span></li>
                  <li className="laps"><b>{s.laps > 0 ? `${s.laps} lap${s.laps === 1 ? "" : "s"}` : "Until Stopped"}</b> <span>number of laps</span></li>
                </>
              ) : (
                <li><b>{stepsText(steps)}</b> <span>to get there</span></li>
              )}
            </ul>
          )}
          {(isLoop || specials.length > 0) && (
            <div className="confirm-pair">
              {lapEntry && (
                <section className="confirm-monsters">
                  <h4>Monsters Expected</h4>
                  {lapEntry.monsters.length > 0
                    ? <ul className="confirm-chips">{lapEntry.monsters.map((m) => <li key={m}>{m}</li>)}</ul>
                    : <p className="hint">None listed.</p>}
                </section>
              )}
              <section className="confirm-otw">
                <h4>On the Way</h4>
                {specials.length > 0
                  ? <ul>{specials.map((w) => <li key={w}>{cap(w)}</li>)}</ul>
                  : <p className="hint">No special steps</p>}
              </section>
            </div>
          )}
          {p?.kind === "loop" && p.openSide && (
            <p className="hint">Can't enter yet: partial loop</p>
          )}
          {p?.kind === "loop" && p.lapBlocks.length > 0 && (
            <p className="hint">Goes around exits you can't pass: {p.lapBlocks.join(", ")}</p>
          )}
          <section className="confirm-plays">
            <div className="confirm-plays-head">
              <h4>How It Plays</h4>
              <button type="button" className="tbtn" aria-expanded={editing} aria-controls={editId} onClick={() => setEditing((v) => !v)}>
                Edit Settings…
              </button>
            </div>
            <dl className="settings-list">
              {rows.map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          </section>
          {editing && (
            <div id={editId} className="travel-settings travel-settings-edit">
              <SettingsCards travel={travel} automation={automation} loop={isLoop} />
            </div>
          )}
          {why && <LoopWhyView why={why} rooms={whyRooms} monsters={false} sight={travel.traveller.sight} lamp={travel.traveller.lamp} />}
        </div>
        {map && <aside className="confirm-map">{map}</aside>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="card-btns confirm-foot">
        <p className="hint confirm-note">To stop: <b><i>{isLoop ? "Stop Loop" : "Stop Trip"}</i></b> on the status line</p>
        <button type="button" className="tbtn" onClick={onCancel}>
          Cancel
        </button>
        <StartButtons plan={p} loop={isLoop} begin={begin} />
      </div>
    </div>
  );
}

/** What the player said yes to by the button that starts a plan: `Travel.start`'s answers. */
type StartAnswers = { oneWay?: OneWayChoice; deadlyOk?: true };

/**
 * The buttons that start a plan. One with no safe way (`TravelPlan.noSafeWay`) shows the deadly rooms beside its other warning, so
 * whichever button starts it answers both.
 */
export function StartButtons({ plan: p, loop, begin }: { plan: TravelPlan | null; loop: boolean; begin: (plan: TravelPlan, opts?: StartAnswers) => void }) {
  const go = (plan: TravelPlan, oneWay?: OneWayChoice) => {
    const said: StartAnswers = { ...(oneWay ? { oneWay } : {}), ...(plan.noSafeWay ? { deadlyOk: true } : {}) };
    begin(plan, Object.keys(said).length ? said : undefined);
  };
  if (p?.oneWay) return <OneWayButtons oneWay={p.oneWay} onChoose={(c) => go(oneWayStart(p, c), c)} />;
  if (p?.dark && !p.jump && !p.cast) return <DarkButtons dark={p.dark} onChoose={(c) => (c === "light" ? go(darkStart(p), "light") : go(p))} />;
  if (p && (p.jump || p.cast || p.noSafeWay)) {
    return (
      <button type="button" className="tbtn primary oneway-risk" onClick={() => go(p, p.jump ? "jump" : p.cast ? "cast" : undefined)}>
        Go Anyway
      </button>
    );
  }
  return (
    <button type="button" className="tbtn primary" disabled={!p} onClick={() => p && go(p)}>
      <Icon name="play" /> {loop ? "Start Loop" : "Start Run"}
    </button>
  );
}

/** The footer's buttons (Cancel stays the caller's); a plan with `oneWay` swaps Start for the two choices. */
export function OneWayButtons({ oneWay, onChoose }: { oneWay: NonNullable<TravelPlan["oneWay"]>; onChoose: (c: "drop" | "gear") => void }) {
  const gear = oneWay.gear;
  return (
    <>
      {/* A purse that can't pay shows no buy (the owner's pick, look B's can't-afford row); the banner says why. */}
      {gear && !gear.short && (
        <button type="button" className="tbtn oneway-buy" onClick={() => onChoose("gear")}>
          {/* nav-two-gear-buy-first: two items to buy read "Buy Both First", and the small line names them. */}
          <span>{gear.then ? "Buy Both First" : `Buy ${titleCase(gear.item)} First`}</span>
          <small>{gear.then ? `${gearNames(gear)}, ${Math.ceil(gear.copper / 100)} gold, keeps the way back open` : `${Math.ceil(gear.copper / 100)} gold, keeps the way back open`}</small>
        </button>
      )}
      <button type="button" className="tbtn primary oneway-risk" onClick={() => onChoose("drop")}>
        Go Anyway
      </button>
    </>
  );
}

/** The footer's buttons for a way that needs a light (Cancel stays the caller's): buy it first, or go another way. */
export function DarkButtons({ dark, onChoose }: { dark: NonNullable<TravelPlan["dark"]>; onChoose: (c: "light" | "other") => void }) {
  return (
    <>
      {!dark.short && (
        <button type="button" className={`tbtn oneway-buy${dark.only ? " primary" : ""}`} onClick={() => onChoose("light")}>
          <span>Buy a Light First</span>
          <small>{`${titleCase(dark.item)}, ${lightPrice(dark.copper)}`}</small>
        </button>
      )}
      {!dark.only && (
        <button type="button" className="tbtn primary" onClick={() => onChoose("other")}>
          Go Another Way
        </button>
      )}
    </>
  );
}
