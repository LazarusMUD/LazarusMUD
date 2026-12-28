import { useEscapeLayer } from "./escapeLayer.js";
import { createPortal } from "react-dom";
import { dropsView, summarize, yieldLine, type DropRow } from "@lazarus/automation/nav/yield";
import type { LoopDrops } from "@lazarus/automation/model/serverOptions";
import { startTransition, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import type { Automation } from "../automation/useAutomation.js";
import type { Destination } from "@lazarus/automation/nav/destinations";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import type { Travel } from "../nav/useTravel.js";
import { approachGoals } from "@lazarus/automation/nav/families";
import { travelDistance } from "../nav/travelView.js";
import { bandOf, destinationRank, fitsLevel, groupDestinations, groupLoopsByArea, loopLevel, loopLevelLabel, loopRank, loopShortName, matchesDestination, matchesLoop, loopStepsLines, nearest, rankGroups, resolveRecent, splitPinned, stepsText, suggestedLoops } from "@lazarus/automation/nav/overlay";
import { DeleteOwnAsk, PathsPanel, focusOwnRun } from "./PathsPanel.js";
import { deleteOwn, isOwnLoop, matchesOwn, ownRowKey, ownRows, ownTabOf, pathStart, renameOwn, type OwnRow, type OwnTab } from "../nav/mySaves.js";
import { areaOfRoom, placeDestination } from "../nav/savedPlaces.js";
import { LoopMaker } from "./LoopMaker.js";
import { alignmentBarsLap } from "@lazarus/automation/nav/alignment";
import { Icon } from "./Icon.js";
import { DangerPips } from "./DangerPips.js";
import { FewMonstersTag } from "./FewMonstersTag.js";
import { LoopMap } from "./LoopMap.js";
import type { RoomTracker } from "../stream/room-tracker.js";
import { type DangerWho, loopDanger } from "@lazarus/automation/nav/loopDanger";
import { huntWindow, windowOverFor } from "@lazarus/automation/nav/classWindow";
import { classIdOf } from "@lazarus/automation/nav/classId";
import { AutomationSettings, type AutomationWho } from "./AutomationSettings.js";
import { cap, Confirm, type Pick } from "./travel/TravelConfirm.js";

/**
 * The Travel overlay (`SYS-platform-beta/nav-overlay`, spec `mmud/docs/systems/client-navigation.md` §2):
 * pick a destination or a loop, confirm, and the client plays it out. A full-window sheet on a phone.
 * Tabs: Destinations (My Places first) and Loops (My Loops first). Beside them on the same bar, "Automation…" opens the Automation
 * window (the settings that loops, trips, paths and auto-combat share, `SYS-platform-beta/client-automation-settings-ui`)
 * over Travel, whose Done comes back here, and on Loops "Make a loop…" opens the loop form. Owner s370 put the settings
 * beside the lists they drive (then a fourth tab); the canvas's Travel pages made it a button on the tab bar
 * (`SYS-platform-beta/ux-travel-automation-button`). Settings → Automation opens the same window.
 */

type Tab = "destinations" | "loops";

/** No reputation word read: a loop counts the calm guards as calm. */
const NO_WHO: DangerWho = {};
const TAB_LABELS: Record<Tab, string> = { destinations: "Destinations", loops: "Loops" };

interface TravelOverlayProps {
  travel: Travel;
  automation: Automation;
  className: string;
  level: number;
  /** The character's most HP: a loop's danger level (`nav/loopDanger.ts`; owner s532, candidate C). 0 = not read yet. */
  maxHp?: number;
  /** What the character's reputation word says of its evil points (`useTravel.ts` `lethalWho`): the guards and the evil-sparing monsters a loop's danger level counts. */
  dangerWho?: DangerWho;
  /** What the loop list may say about drops (the sysop's LOOPDROPS option), and the engine's answers in `data` mode. */
  loopDrops?: LoopDrops;
  drops?: Readonly<Record<string, readonly DropRow[]>>;
  /** Asks the engine for these monsters' drops; called only in `data` mode. */
  queryDrops?: (monsters: readonly string[]) => void;
  onClose: () => void;
  /** Closes the overlay and opens this manual section (My Loops' "More in the manual"). */
  onManual?: (id: string) => void;
  /** The layout fixture's `screen=loop-confirm` (client-ui-spec §5.5.6): opens on this loop's run confirmation. */
  previewLoop?: string;
  /** Opens on this entry's confirmation (a Travel slot press that needs a choice, v15-bar-travel-slots). */
  preview?: Pick;
  /** The room graph, for the run confirmation's map (`LoopMap`); absent, the confirmation has no map. */
  roomTracker?: RefObject<RoomTracker | null>;
  /** The character's name: the map leaves out rooms behind secrets this character has not found. */
  character?: string;
  /** Who the Automation window's settings are for, in its header (`AutomationSettings`). */
  who?: AutomationWho | null;
  /** The own row just saved (`nav/mySaves.ts` `OwnRow.id`): Travel opens on its tab with it marked. */
  savedRow?: string | null;
}

/** The Loops tab's one general note, above the level bands (owner s678, P16; verbatim, owner's text). */
export const LOOPS_NOTE = "Levels and danger are estimates";

/** Drawn once at the top of the Loops tab, in the client's hint style (not a warning colour). */
export function LoopsNote() {
  return <p className="hint loops-note">{LOOPS_NOTE}</p>;
}

/** Search rows drawn at once, then added per pass. */
const SEARCH_FIRST_ROWS = 30;
const SEARCH_NEXT_ROWS = 40;
/** Area headers drawn on the first open; the other ~190 follow in a transition (nav-travel-overlay-responsive). */
const FIRST_GROUPS = 25;

export function TravelOverlay({ travel, automation, className, level, maxHp = 0, dangerWho = NO_WHO, loopDrops = "seen", drops = {}, queryDrops, onClose, onManual, previewLoop, preview, roomTracker, character = "", who, savedRow = null }: TravelOverlayProps) {
  const titleId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  // What the player made, by tab (client-my-paths-section): no filter but the search leaves an own row out, and the section says how many it did.
  const own = useMemo(() => ownRows(automation.paths, travel.loops, travel.places, travel.pins), [automation.paths, travel.loops, travel.places, travel.pins]);
  const findOwn = (id: string): OwnRow | null => [...own.places, ...own.loops].find((r) => r.id === id) ?? null;
  const [tab, setTab] = useState<Tab>(() => {
    const row = savedRow ? findOwn(savedRow) : null;
    return row && ownTabOf(row) === "loops" ? "loops" : "destinations";
  });
  /** The own row marked New until Travel closes: the path just recorded, or the loop just made. */
  const [justSaved, setJustSaved] = useState(savedRow);
  /** The own row the delete question is about. */
  const [deleting, setDeleting] = useState<OwnRow | null>(null);
  const [typed, setTyped] = useState("");
  // The lists filter on a deferred copy (nav-search-delay): the box stays responsive while a first-letter search's
  // hundreds of rows render in a low-priority pass that the next keystroke interrupts.
  const query = useDeferredValue(typed);
  const [fits, setFits] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<Pick | null>(() => {
    if (preview) return preview;
    const entry = previewLoop ? travel.loops.find((l) => l.id === previewLoop) : undefined;
    return entry ? { kind: "loop", entry } : null;
  });
  const [making, setMaking] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // SYS-platform-beta/nav-loop-list-keeps-place (owner s732): the lists keep their place. Each tab's unsearched scroll spot is
  // kept, and coming back from a row's card or clearing a search returns to it, with the row last opened brought into view.
  const bodyRef = useRef<HTMLDivElement>(null);
  const browseTop = useRef<Partial<Record<Tab, number>>>({});
  const lastOpened = useRef<string | null>(((r) => r && ownRowKey(r))(savedRow ? findOwn(savedRow) : null));
  const open = (pick: Pick) => {
    lastOpened.current = `${pick.kind}:${pick.entry.id}`;
    setPicked(pick);
  };
  const settingsButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Opened on the path just saved: the search box would raise a phone's keyboard over the marked row.
    (savedRow ? bodyRef : searchRef).current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, on opening
  useEffect(() => travel.checkPack(), []); // eslint-disable-line react-hooks/exhaustive-deps -- once, on opening

  const { catalog, distanceTo, here } = travel;

  // LOOPDROPS data: ask for the loop list's monsters' drops once the Loops tab is open (each name once per connection).
  useEffect(() => {
    if (loopDrops !== "data" || tab !== "loops" || !queryDrops) return;
    queryDrops(travel.loops.flatMap((l) => l.monsters));
  }, [loopDrops, tab, queryDrops, travel.loops]);
  const searching = query.trim() !== "";

  const listShown = !picked && !making;
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!listShown || !body) return;
    if (searching) {
      body.scrollTop = 0;
      return;
    }
    body.scrollTop = browseTop.current[tab] ?? 0;
    const row = [...body.querySelectorAll<HTMLElement>("[data-row]")].find((el) => el.dataset.row === lastOpened.current);
    if (!row) return;
    const b = body.getBoundingClientRect(), r = row.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) row.scrollIntoView({ block: "center" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on the list coming back (card closed, search cleared, tab switched)
  }, [listShown, searching, tab]);

  // Pinned rows sit above everything else in their list, in pin order, and leave the grouped list (nav-pins).
  // They show whatever the level and reachability filters say; a search filters them like any row.
  const { pinned: pinnedDests, rest: destinations } = useMemo(() => {
    const all = catalog?.destinations ?? [];
    const { pinned, rest } = splitPinned(travel.pins, "destination", all, all);
    const hit = (d: Destination) => !searching || matchesDestination(d, query);
    return { pinned: pinned.filter(hit), rest: rest.filter(hit) };
  }, [catalog, query, searching, travel.pins]);
  const { pinned: pinnedLoops, rest: unpinnedLoops } = useMemo(() => {
    const all = travel.loops.filter((l) => !isOwnLoop(l)); // the player's own are in My Loops, once
    const { pinned, rest } = splitPinned(travel.pins, "loop", all, all);
    const hit = (l: LoopEntry) => !searching || matchesLoop(l, query);
    return { pinned: pinned.filter(hit), rest: rest.filter(hit) };
  }, [travel.loops, query, searching, travel.pins]);
  const ownTab: OwnTab = tab === "loops" ? "loops" : "places";
  const areaOf = (room: string) => areaOfRoom(catalog?.spawnTable, room);
  const ownShown = useMemo(() => (searching ? own[ownTab].filter((r) => matchesOwn(r, query, areaOf)) : own[ownTab]), [own, ownTab, searching, query, catalog]); // eslint-disable-line react-hooks/exhaustive-deps -- areaOf reads the catalog
  const { loops, unreachable } = useMemo(() => {
    const found = unpinnedLoops;
    // Search ignores Fits-my-level (spec §2) and shows loops with no route too, so a named loop is found with its reason.
    // Look c (owner s759): an area shows when any of its loops fits, opened to those.
    const groups = groupLoopsByArea(searching || !fits ? found : found.filter((l) => fitsLevel(bandOf(loopLevel(l)), level)));
    // Loops with no route from here are hidden unless asked for (nav-unreachable-toggle, owner 2026-10-25), and so is a lap
    // whose moving rooms keep only another alignment (nav-sweep-gear-only-laps: White Forest is Saint or Good).
    if (searching) return { loops: rankGroups(groups, (l) => loopRank(l, query)), unreachable: 0 };
    if (showAll || !here) return { loops: groups, unreachable: 0 };
    let hidden = 0;
    const kept = groups.map((g) => {
      const entries = g.entries.filter((l) => travelDistance(travel, l) !== null && !alignmentBarsLap(l.why?.family?.stay?.evil, travel.traveller));
      hidden += g.entries.length - entries.length;
      return { ...g, entries };
    }).filter((g) => g.entries.length > 0);
    return { loops: kept, unreachable: hidden };
  }, [unpinnedLoops, query, searching, fits, level, showAll, here, travel]);

  // client-class-gates-by-id: the class's world id, from the catalogue's class list.
  const classId = useMemo(() => classIdOf(catalog?.classes, className), [catalog, className]);
  const quick = useMemo(
    () => (catalog ? nearest(catalog.destinations, distanceTo, className, level, classId) : []),
    [catalog, distanceTo, className, level, classId],
  );
  // The Nearby and For You group (nav-smart-suggestions): the Nearest picks, then loops that fit the level from here.
  const suggested = useMemo(() => {
    if (!here) return [];
    const lower = catalog?.classLower?.[String(classId)] ?? 0;
    const { over, below } = huntWindow(windowOverFor(catalog?.classWindows, classId), lower, level);
    return suggestedLoops(travel.loops, level, (l) => travelDistance(travel, l), 3, over, below, lower > 0, travel.worth);
  }, [here, travel, level, catalog, classId]);
  const recent = useMemo(
    () => (catalog ? resolveRecent(travel.recent, [...travel.placeEntries, ...catalog.destinations], travel.loops) : []),
    [catalog, travel.recent, travel.loops, travel.placeEntries],
  );

  const destGroups = useMemo(() => {
    const groups = groupDestinations(destinations);
    return searching ? rankGroups(groups, (d) => destinationRank(d, query)) : groups; // a place found by a hidden word comes last
  }, [destinations, searching, query]);
  // The first open draws a screenful of area headers at once and the rest in a low-priority pass that a keystroke
  // interrupts: ~215 collapsed headers were ~1,500 nodes and a 400 ms block at 4x CPU (nav-travel-overlay-responsive).
  const [allGroups, setAllGroups] = useState(false);
  useEffect(() => startTransition(() => setAllGroups(true)), []);
  // nav-search-first-key-explainer-trees: the search's shared trees build one per idle moment after the overlay opens, so the
  // first keystroke finds them built. A step still runs whole (a tree is one search); between steps a keystroke goes first.
  const { warmSearch } = travel;
  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const step = () => { if (!stopped && warmSearch()) later(); };
    const later = () => {
      if (typeof requestIdleCallback === "function") timer = requestIdleCallback(step, { timeout: WARM_WAIT_MS });
      else timer = window.setTimeout(step, 0);
    };
    later();
    return () => {
      stopped = true;
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(timer);
      clearTimeout(timer);
    };
  }, [warmSearch]);
  const shownDestGroups = allGroups ? destGroups : destGroups.slice(0, FIRST_GROUPS);
  // A search opens every group, so a first letter matches hundreds of rows. They are drawn a batch at a time (nav-search-delay):
  // the first batch at once, the rest in later passes the next keystroke can interrupt. Group counts still show the true totals.
  const [grown, setGrown] = useState({ q: "", n: 0 });
  const have = grown.q === query ? grown.n : 0;
  const limit = searching ? SEARCH_FIRST_ROWS + have : Infinity;
  const matched = searching ? (tab === "loops" ? loops : destGroups).reduce((n, g) => n + g.entries.length, 0) : 0;
  useEffect(() => {
    if (!searching || matched <= limit) return;
    // A transition (nav-search-first-key-explainer-trees): a plain update here rendered the batch in one sync block; as a
    // transition React yields between the rows (RowUnit), so a batch's route work spreads over frames.
    const id = setTimeout(() => startTransition(() => setGrown({ q: query, n: have + SEARCH_NEXT_ROWS })), 0);
    return () => clearTimeout(id);
  }, [searching, matched, limit, query, have]);
  let left = limit;
  const take = <T,>(entries: readonly T[]): T[] => {
    const part = entries.slice(0, Math.max(0, left));
    left -= part.length;
    return part;
  };

  /** The first list row for Enter in the search box. */
  const firstMatch = (): Pick | null => {
    if (typed !== query) {
      // Enter before the lists caught up with the box: pick from what was typed, not the stale list.
      const t = typed.trim() !== "";
      if (tab === "loops") {
        const all = travel.loops.filter((l) => !isOwnLoop(l) && (!t || matchesLoop(l, typed)));
        const e = splitPinned(travel.pins, "loop", all, all);
        const first = e.pinned[0] ?? rankGroups(groupLoopsByArea(e.rest), (l) => (t ? loopRank(l, typed) : 0))[0]?.entries[0];
        return first ? { kind: "loop", entry: first } : null;
      }
      const all = (catalog?.destinations ?? []).filter((d) => !t || matchesDestination(d, typed));
      const e = splitPinned(travel.pins, "destination", all, all);
      const first = e.pinned[0] ?? rankGroups(groupDestinations(e.rest), (d) => (t ? destinationRank(d, typed) : 0))[0]?.entries[0];
      return first ? { kind: "destination", entry: first } : null;
    }
    if (tab === "loops") {
      const e = pinnedLoops[0] ?? loops[0]?.entries[0];
      return e ? { kind: "loop", entry: e } : null;
    }
    const e = pinnedDests[0] ?? destGroups[0]?.entries[0];
    return e ? { kind: "destination", entry: e } : null;
  };

  /** The card a saved place or a loop opens; a recording has none. */
  const ownPick = (row: OwnRow): Pick | null =>
    row.place ? { kind: "destination", entry: placeDestination(row.place, areaOf(row.place.room)) } : row.loop ? { kind: "loop", entry: row.loop } : null;
  const started = () => {
    travel.stop();
    onClose();
  };
  /** Run on an own row; returns why it can't. A one-way recording that starts elsewhere opens the trip to its first room. */
  const runOwn = (row: OwnRow): string | null => {
    const card = ownPick(row);
    if (card) { open(card); return null; }
    const path = row.path!;
    const start = !path.loop && here && !path.steps.some((s) => s.from === here) ? pathStart(path, travel.roomName) : null;
    if (start) {
      setPicked({ kind: "destination", entry: start, path: row.name });
      lastOpened.current = ownRowKey(row);
      return null;
    }
    const why = automation.run(path);
    if (!why) started();
    return why;
  };

  /** Enter in the search box: opens the first row. An own path has no card, so Enter puts the keyboard on its Run and starts nothing. */
  const openFirst = () => {
    const mine = own[ownTab].find((r) => typed.trim() === "" || matchesOwn(r, typed, areaOf));
    if (mine && !mine.loop && !mine.place) {
      requestAnimationFrame(() => focusOwnRun(bodyRef.current, mine.id));
      return;
    }
    const m: Pick | null = mine ? ownPick(mine) : firstMatch();
    if (m) open(m);
  };

  /** Steps to the rooms: the walk, or the way through a shop that sells the key item it needs (key-item-auto-buy). */
  const dist = (rooms: readonly string[]) => {
    if (!here) return null;
    const d = distanceTo(rooms);
    const buy = d === null ? travel.buyOnTheWay(rooms) : null;
    if (buy) return Math.round(buy.toShop.cost + buy.fromShop.cost);
    const levers = d === null ? travel.leversOnTheWay(rooms) : null;
    return levers ? Math.round(levers.cost) : d;
  };
  /** Groups start collapsed and remember their state per account; a search shows every match. */
  const isOpen = (key: string) => searching || travel.open.includes(key);
  const groupHead = (key: string, label: string, count: number | string, sub = "") => (
    <h4>
      <button type="button" className="travel-group" aria-expanded={isOpen(key)} disabled={searching} onClick={() => travel.toggleOpen(key)}>
        <Icon name="chev" size={14} className="caret" />
        <span className="label">{label}</span>
        {sub && <span className="sub">{sub}</span>}
        <span className="count">{count}</span>
      </button>
    </h4>
  );
  const stepsCell = (rooms: readonly string[]) => {
    if (!here) return null;
    const d = dist(rooms);
    return d === null ? <NoRouteNote why={travel.whyNoRoute(rooms)} /> : <span className="steps">{stepsText(d)}</span>;
  };
  /** The pin toggle beside a row (nav-pins); pins are per character, so none until the character is known. */
  const pinButton = (kind: Pick["kind"], entry: { id: string; name: string }) => {
    if (!travel.canPin) return null;
    const on = travel.pins.some((p) => p.kind === kind && p.id === entry.id);
    return (
      <button type="button" className={`travel-pin${on ? " on" : ""}`} aria-pressed={on}
        aria-label={`${on ? "Unpin" : "Pin"} ${entry.name}`} title={on ? "Unpin" : "Pin to the top"}
        onClick={() => travel.togglePin({ kind, id: entry.id })}>
        <Icon name="pin" />
      </button>
    );
  };
  const destRow = (d: Destination, key = d.id) => <RowUnit key={key} row={() => destRowNow(d)} />;
  const destRowNow = (d: Destination) => (
    <li className="pinnable" data-row={`destination:${d.id}`}>{destCells(d)}</li>
  );
  const destCells = (d: Destination) => (
    <>
      <button
        type="button"
        className={`travel-row${here && dist(d.rooms) === null ? " off" : ""}${justSaved === d.id ? " marked saved" : ""}`}
        onClick={() => open({ kind: "destination", entry: d })}
      >
        <span className="ico" title={d.kind}><Icon name={d.kind} /></span>
        <span className="name">{d.name}{justSaved === d.id && <span className="loop-badge">New</span>}</span>
        {stepsCell(d.rooms)}
      </button>
      {pinButton("destination", d)}
    </>
  );
  // SYS-platform-beta/nav-loop-list-outline-current (owner s733 pick C): the character's loop, tinted with a badge.
  const mark = travel.loopMark;
  /** `inArea`: a row inside its area's group (look c), so the area never repeats on it. */
  const loopRow = (l: LoopEntry, inArea = false) => <RowUnit key={l.id} row={() => <li className="pinnable" data-row={`loop:${l.id}`}>{loopRowNow(l, inArea)}</li>} />;
  const loopRowNow = (l: LoopEntry, inArea: boolean) => {
    const marked = mark?.id === l.id && mark.looping ? "looping" : justSaved === l.id ? "saved" : mark?.id === l.id ? "last" : null;
    return (
    <>
      <button
        type="button"
        className={`travel-row${here && travelDistance(travel, l) === null ? " off" : ""}${marked ? ` marked ${marked}` : ""}`}
        onClick={() => open({ kind: "loop", entry: l })}
      >
        <span className="ico" title="loop"><Icon name="loop" /></span>
        <span className="lvl">{loopLevelLabel(l)}</span>
        <span className="name">{inArea ? loopShortName(l) : l.name}{marked && <span className="loop-badge">{marked === "looping" ? "Looping" : marked === "saved" ? "New" : "Last Loop"}</span>} <DangerPips danger={loopDanger(catalog?.spawnTable, l.steps, maxHp, dangerWho)} /><FewMonstersTag loop={l} /></span>
        <span className="area">{inArea ? (l.source === "generated" ? "Custom" : l.source === "starter" ? "Built-in" : l.source === "recorded" ? "Recorded" : "")
          : l.source === "generated" ? `Custom · ${l.area}` : l.source === "starter" ? `Built-in · ${l.area}` : l.source === "recorded" ? `Recorded${l.area ? ` · ${l.area}` : ""}` : l.area}</span>
        <span className="mons">{l.monsters.slice(0, 3).join(", ")}</span>
        <LoopYield travel={travel} loop={l} mode={loopDrops} drops={drops} />
        {here && (travelDistance(travel, l) === null
          ? <NoRouteNote why={loopOffWhy(travel, l)} />
          : <LoopSteps travel={travel} loop={l} />)}
      </button>
      {pinButton("loop", l)}
    </>
    );
  };

  const ownPanel = (
    <PathsPanel
      key={ownTab}
      tab={ownTab}
      rows={ownShown}
      hidden={own[ownTab].length - ownShown.length}
      savedRow={justSaved}
      automation={automation}
      travel={travel}
      placeRow={(p) => <div className="pinnable own-main"><RowUnit row={() => destCells(placeDestination(p, areaOf(p.room)))} /></div>}
      loopRow={(l) => <div className="pinnable own-main"><RowUnit row={() => loopRowNow(l, false)} /></div>}
      onRunRow={runOwn}
      onDelete={setDeleting}
      onManual={onManual}
      onMakeLoop={tab === "loops" && catalog?.spawnTable ? () => setMaking(true) : undefined}
      onSaved={setJustSaved}
      onStarted={started}
    />
  );

  const escRef = useRef<HTMLDivElement>(null);
  useEscapeLayer(onClose, { ref: escRef }); // Esc closes it wherever focus is (escapeLayer.ts)
  // Portalled to the body: the phone screen's terminal region clips and offsets fixed children, and the
  // sheet must cover the whole window.
  return createPortal(
    <div
      className="term-overlay controls-overlay travel-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={escRef}
    >
      <div className={`card travel${picked ? " confirming" : ""}`}>
        <header className="travel-head">
          {picked && (
            <button type="button" className="tbtn travel-back" onClick={() => setPicked(null)}>
              <Icon name="left" /> {TAB_LABELS[tab]}
            </button>
          )}
          <p id={titleId}>Travel</p>
          <button type="button" className="tbtn travel-close" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>

        {making && !picked ? (
          <LoopMaker
            travel={travel}
            level={level}
            maxHp={maxHp}
            dangerWho={dangerWho}
            onCancel={() => setMaking(false)}
            onSaved={(entry) => {
              setMaking(false);
              setJustSaved(entry.id);
              open({ kind: "loop", entry });
            }}
          />
        ) : picked ? (
          <Confirm
            pick={picked}
            maxHp={maxHp}
            dangerWho={dangerWho}
            graph={roomTracker?.current?.roomGraph ?? null}
            character={character}
            travel={travel}
            automation={automation}
            onCancel={() => setPicked(null)}
            onStarted={onClose}
            ownRow={findOwn(picked.entry.id)}
            justSaved={justSaved === picked.entry.id}
            onRename={(row, name) => renameOwn({ travel, automation }, row, name)}
            onDelete={setDeleting}
          />
        ) : (
          <>
            <input
              ref={searchRef}
              type="search"
              className="travel-search"
              aria-label="Search Places and Loops"
              placeholder="Place, area, bank, or monster"
              value={typed}
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") openFirst();
              }}
            />
            <div className="travel-bar">
              <div className="travel-tabs" role="tablist">
                {(["destinations", "loops"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tab === t}
                    className={`tbtn${tab === t ? " primary" : ""}`}
                    onClick={() => setTab(t)}
                  >
                    {TAB_LABELS[t]}
                  </button>
                ))}
              </div>
              <button ref={settingsButton} type="button" className="tbtn travel-bar-btn" onClick={() => setSettingsOpen(true)}>
                <Icon name="sliders" size={15} /> Automation…
              </button>
            </div>
            <div className="travel-body" role="tabpanel" ref={bodyRef} tabIndex={-1}
              onScroll={(e) => { if (!searching) browseTop.current[tab] = e.currentTarget.scrollTop; }}>
              {!catalog && <p className="hint">Loading…</p>}
              {catalog && catalog.destinations.length === 0 && travel.loops.length === 0 && (
                <p className="hint">No places</p>
              )}
              {!here && catalog && (
                <p className="hint">Look around to show routes</p>
              )}

              {tab === "destinations" && !searching && travel.body && (
                    <section aria-label="Your Body">
                      <h4>Your Body</h4>
                      <div className="travel-quick">
                        <button type="button" className="tbtn" onClick={() => setPicked({ kind: "destination", entry: travel.body! })}>
                          <Icon name="skull" size={16} /> {travel.body.name} <small>{stepsText(dist(travel.body.rooms))}</small>
                        </button>
                      </div>
                    </section>
                  )}
              {tab === "destinations" && ownPanel}
              {tab === "destinations" && catalog && (
                <section className="built-in-loops" aria-label="All Places">
                  <div className="travel-part"><h3>All Places</h3></div>
                  {pinnedDests.length > 0 && (
                    <section aria-label="Pinned">
                      <h4>Pinned</h4>
                      <ul className="travel-list">{pinnedDests.map((d) => destRow(d))}</ul>
                    </section>
                  )}
                  {!searching && (quick.length > 0 || suggested.length > 0) && (
                    <section aria-label="Nearby and For You">
                      <h4>Nearby and For You</h4>
                      <div className="travel-quick">
                        {quick.map(({ label, entry }) => (
                          <button key={label} type="button" className="tbtn" onClick={() => setPicked({ kind: "destination", entry })}>
                            <Icon name={entry.kind} size={16} /> {label}: {entry.name} <small>{stepsText(dist(entry.rooms))}</small>
                          </button>
                        ))}
                        {suggested.map(({ entry, steps }) => (
                          <button key={`l:${entry.id}`} type="button" className="tbtn" onClick={() => setPicked({ kind: "loop", entry })}>
                            <Icon name="loop" size={16} /> Loop ({loopLevelLabel(entry)}): {entry.name} <small>{stepsText(steps)}</small>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {!searching && recent.length > 0 && (
                    <section aria-label="Recent Trips">
                      <h4>Recent Trips</h4>
                      <ul className="travel-list">
                        {recent.map((r) => (
                          <li key={`${r.kind}:${r.entry.id}`} className="pinnable">
                            <button type="button" className="travel-row" onClick={() => setPicked(r)}>
                              <span className="ico"><Icon name={r.kind === "loop" ? "loop" : r.entry.kind} /></span>
                              <span className="name">{r.entry.name}</span>
                              <span className="area">{r.entry.area}</span>
                              {r.kind === "destination" && stepsCell(r.entry.rooms)}
                            </button>
                            {pinButton(r.kind, r.entry)}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {shownDestGroups.map((g) => (
                    <section key={g.area} aria-label={g.area || "Elsewhere"}>
                      {groupHead(`d:${g.area}`, g.area || "Elsewhere", g.entries.length)}
                      {isOpen(`d:${g.area}`) && <ul className="travel-list">{take(g.entries).map((d) => destRow(d))}</ul>}
                    </section>
                  ))}
                  {searching && destinations.length === 0 && pinnedDests.length === 0 && <p className="hint">No matches</p>}
                </section>
              )}

              {tab === "loops" && ownPanel}
              {tab === "loops" && catalog && (
                <section className="built-in-loops" aria-label="Built-in Loops">
                  <div className="travel-part"><h3>Built-in Loops</h3></div>
                  <LoopsNote />
                  <label className="travel-check" title="Near your level, or with no level">
                    <input type="checkbox" checked={fits} onChange={(e) => setFits(e.target.checked)} /> Fits My Level
                  </label>
                  <label className="travel-check" title="Loops you can't walk to from here">
                    <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show Loops With No Route
                    {unreachable > 0 && <span className="hint"> ({unreachable} hidden)</span>}
                  </label>
                  {pinnedLoops.length > 0 && (
                    <section aria-label="Pinned">
                      <h4>Pinned</h4>
                      <ul className="travel-list">{pinnedLoops.map((l) => loopRow(l))}</ul>
                    </section>
                  )}
                  {loops.map((g) => (
                    <section key={g.area} aria-label={g.area || "Elsewhere"}>
                      {groupHead(`l:${g.area}`, g.area || "Elsewhere", g.count, g.sub)}
                      {isOpen(`l:${g.area}`) && <ul className="travel-list">{take(g.entries).map((l) => loopRow(l, true))}</ul>}
                    </section>
                  ))}
                  {loops.length === 0 && pinnedLoops.length === 0 && <p className="hint">{searching ? "No matches"
                    : unreachable > 0 ? <>None you can walk to · <b><i>Show Loops With No Route</i></b> to see them</>
                    : "None at your level"}</p>}
                </section>
              )}
            </div>
          </>
        )}
      </div>
      {/* "Automation…" (ux-travel-automation-button): the Automation window over Travel, inside this overlay so it covers
          Travel exactly on every screen; its Escape stops there, and Done comes back to the button. */}
      {deleting && (
        <DeleteOwnAsk
          row={deleting}
          character={character}
          onCancel={() => setDeleting(null)}
          onDelete={() => {
            deleteOwn({ travel, automation }, deleting);
            if (picked?.entry.id === deleting.id) setPicked(null);
            setDeleting(null);
            bodyRef.current?.focus();
          }}
        />
      )}
      {settingsOpen && (
        <AutomationSettings
          travel={travel}
          automation={automation}
          who={who}
          onClose={() => {
            setSettingsOpen(false);
            settingsButton.current?.focus();
          }}
        />
      )}
    </div>,
    document.body,
  );
}

/**
 * "no route", with the reason on a second line when it is a gate (nav-noroute-reason). The plain "no way there"
 * only restates "no route", so it stays in the tooltip.
 */
// cap: engineering an idle moment that never comes still warms the search within a second of opening
const WARM_WAIT_MS = 1000;

/**
 * One list row as its own component (nav-search-first-key-explainer-trees): a search's rows render in the deferred
 * (`useDeferredValue`) pass, and React yields between components, so a row's route, buy, lever and no-route reason work
 * runs in slices between frames instead of one long frame for the whole list.
 */
function RowUnit({ row }: { row: () => ReactElement }) {
  return row();
}

function NoRouteNote({ why }: { why: string | null }) {
  return (
    <span className="no-route" title={why ?? undefined}>
      no route{why && why !== "no way there" && <span className="why">{why}</span>}
    </span>
  );
}

/** What an outgrown loop's row says in place of steps when the gate's own levels can't be named (`outgrownLevels`). */
export const OUTGROWN_WHY = "above its levels";

/** Why a loop row shows no steps: the lap is outgrown (the gate's levels, as Travel words them), a step nothing opens (`loopShut`), else the route's own reason (`whyNoRoute`). */
export function loopOffWhy(travel: { outgrown: Travel["outgrown"]; outgrownWhy: Travel["outgrownWhy"]; shut: Travel["shut"]; whyNoRoute: Travel["whyNoRoute"] }, l: LoopEntry): string | null {
  return travel.outgrown(l.steps) ? (travel.outgrownWhy(l.steps) ?? OUTGROWN_WHY) : travel.shut(l) ?? travel.whyNoRoute(approachGoals(l));
}

/** A routable loop row's steps: the walk there over the lap (`loopStepsLines`). */
function LoopSteps({ travel, loop }: { travel: Travel; loop: LoopEntry }) {
  const [away, lap] = loopStepsLines(travelDistance(travel, loop) ?? 0, loop.steps.length);
  return <span className="steps">{away}<small>{lap}</small></span>;
}

/** The character's own figures on a loop, and its drops as the sysop's LOOPDROPS option allows (`nav/yield.ts`). */
function LoopYield({ travel, loop, mode, drops }: { travel: Travel; loop: LoopEntry; mode: LoopDrops; drops: Readonly<Record<string, readonly DropRow[]>> }) {
  const runs = travel.yieldsFor(loop.id);
  const sum = summarize(runs);
  const view = dropsView(mode, sum, loop.monsters, drops);
  if (!sum && view.perMonster.length === 0) return null;
  return (
    <span className="yield">
      {sum && <span className="yield-line">{yieldLine(sum, travel.prices)}</span>}
      {view.looted && <span className="yield-looted">{view.looted}</span>}
      {view.perMonster.map((l) => <span key={l} className="yield-drops">{l}</span>)}
    </span>
  );
}
