import { useFixtureIgnore } from "../chat/fixtureChat.js";
import type { GameOptionState } from "../interface/gameOptions.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { AvatarsSetterContext } from "../avatar/shown.js";
import { useViewport } from "../layout/useViewport.js";
import { useCloseStaleDone } from "../layout/RunStatusLine.js";
import { DEFAULT_ACTION_LAYOUT, type ActionLayout } from "../actions/layout.js";
import type { Binding } from "../keybinds/bindings.js";
import type { Automation } from "../automation/useAutomation.js";
import type { Travel } from "../nav/useTravel.js";
import { SettingsWindow } from "../interface/SettingsWindow.js";
import { barsSectionFor, openAt, settingsPlaces, type SettingsOpener } from "../interface/settingsPlaces.js";
import { AutomationSettings } from "../components/AutomationSettings.js";
import { TravelOverlay } from "../components/TravelOverlay.js";
import { MapOverlay } from "../components/MapOverlay.js";
import { StepBackAsk } from "../components/StepBackAsk.js";
import { LostAskCard } from "../components/LostAskCard.js";
import { SavedPathCard } from "../components/SavedPathCard.js";
import { StillThereCard } from "../components/StillThereCard.js";
import { useAutomation } from "../automation/useAutomation.js";
import { useTravel } from "../nav/useTravel.js";
import { buildRoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { RoomTracker } from "../stream/room-tracker.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { FIXTURE_CONFIRM_LOOP, FIXTURE_NAV, FIXTURE_TRAVEL_LAYOUT, FIXTURE_TRAVEL_ROOM } from "./screens.js";

/** The fixture's `?screen=` views drawn over the game screen from the real travel and automation hooks. */
export const FIXTURE_TRAVEL_SCREENS = ["travel", "automation", "loop-confirm", "trip-confirm", "trip-map", "step-back-ask", "lost-ask", "saved-path", "still-there", "settings-window"] as const;
export type FixtureTravelScreen = (typeof FIXTURE_TRAVEL_SCREENS)[number];

export function isFixtureTravelScreen(screen: string | null): screen is FixtureTravelScreen {
  return (FIXTURE_TRAVEL_SCREENS as readonly string[]).includes(screen ?? "");
}

/** What the fixture answers for the game-data files (`gameData.ts`): the invented map and catalogue; null = not one of them. */
export function fixtureGameData(url: string): unknown {
  const path = new URL(url, "http://fixture").pathname;
  if (path === "/data/nav.json") {
    const params = new URLSearchParams(typeof location !== "undefined" ? location.search : "");
    const boss = params.get("boss");
    if (boss === "around" || boss === "through" || boss === "both") return fixtureBossNav(boss);
    if (params.get("lethal") === "knockout") return { ...FIXTURE_NAV, spawnTable: FIXTURE_KNOCKOUT_TABLE };
    return params.get("lethal") === "1" ? { ...FIXTURE_NAV, spawnTable: FIXTURE_LETHAL_TABLE } : FIXTURE_NAV;
  }
  if (path === "/data/rooms-layout.json") return fixtureLayout();
  return null;
}

/**
 * `wayround=1` (nav-route-lethal-way-round pick): a longer side path from Market Lane to Fern Hollow that misses Old Mill Road
 * and Mill Gate (with `lethal=1`, the two deadly rooms on the way), so a trip there has a way round.
 */
function fixtureLayout(): typeof FIXTURE_TRAVEL_LAYOUT {
  return fixtureWayRound() ? [...FIXTURE_TRAVEL_LAYOUT.map(withWayRoundExits), ...FIXTURE_WAY_ROUND_ROOMS] : FIXTURE_TRAVEL_LAYOUT;
}
function fixtureWayRound(): boolean {
  return typeof location !== "undefined" && new URLSearchParams(location.search).get("wayround") === "1";
}
const wayRoom = (n: number, name: string, x: number, y: number, links: [string, number][]) => ({
  map: 1, room: n, name, x, y, z: 0, exits: links.map(([direction, destRoom]) => ({ direction, destRoom, destMap: 0, exitType: 0 })),
});
const FIXTURE_WAY_ROUND_ROOMS = [
  wayRoom(13, "Hedgerow Path", 1, 1, [["West", 4], ["South", 14]]),
  wayRoom(14, "Bramble Track", 1, 2, [["North", 13], ["South", 15]]),
  wayRoom(15, "Thornbrake Edge", 1, 3, [["North", 14], ["Southwest", 7]]),
];
function withWayRoundExits(r: (typeof FIXTURE_TRAVEL_LAYOUT)[number]): (typeof FIXTURE_TRAVEL_LAYOUT)[number] {
  const add = r.room === 4 ? ["East", 13] as const : r.room === 7 ? ["Northeast", 15] as const : null;
  return add ? { ...r, exits: [...r.exits, { direction: add[0], destRoom: add[1], destMap: 0, exitType: 0 }] } : r;
}

/**
 * `lethal=1` (nav-route-lethal-warn-placement pick): an invented monster that can kill any character in one round spawns in
 * Old Mill Road and Mill Gate (on the way to Fern Hollow) and Fern Hollow Deep (on its loop's lap).
 */
const FIXTURE_LETHAL_TABLE = {
  monsters: [{ name: "Gloom Drake", charm: 1, round: 99999 }], sets: [{ m: [0], a: 0 }], areas: ["The Fernwild"],
  rooms: { "1:5": 0, "1:6": 0, "1:8": 0 }, calibration: { offset: 0 },
} as unknown as NonNullable<typeof FIXTURE_NAV["spawnTable"]>;

/**
 * `lethal=knockout` (ADR-0021 "Knock-outs too"): the drake keeps Old Mill Road alone, and an ogre whose one blow a round takes
 * the fixture's 88 HP, and never 200 more, has the other two rooms (with the server's usual death HP on the state).
 */
const FIXTURE_KNOCKOUT_TABLE = {
  ...FIXTURE_LETHAL_TABLE,
  monsters: [...FIXTURE_LETHAL_TABLE.monsters, {
    name: "Mire Ogre", charm: 1, round: 140,
    deals: { e: 1000, s: [[1000, 140, 0, 0]], o: { s: [[100, 1000, 120, 0, 0, 0]], e: [[1000, 1]] } },
  }],
  sets: [{ m: [0], a: 0 }, { m: [1], a: 0 }], rooms: { "1:5": 0, "1:6": 1, "1:8": 1 },
} as unknown as NonNullable<typeof FIXTURE_NAV["spawnTable"]>;

/**
 * `boss=around|through|both` (skip-boss-own-room): an invented boss on Fern Hollow's loop, for the card's Skip the Boss line.
 * `around`: its one room is the lap's dead end, left off the lap. `through`: its one room is the only way to the dead end.
 * `both`: `around`, with a second boss that is in two rooms.
 */
export function fixtureBossNav(ask: "around" | "through" | "both"): typeof FIXTURE_NAV {
  const boss = { name: "bramble king", level: 30 }, roamer = { name: "moss matriarch", level: 28 };
  const roams = ask === "both", own = ask === "through" ? "1:8" : "1:9";
  const room = (key: string) => (key === own ? 1 : roams ? 2 : 0);
  const spawnTable = {
    monsters: [{ name: "Moss Hound", charm: 20 }, { name: boss.name, charm: 30 }, { name: roamer.name, charm: 28 }],
    sets: [{ m: [0], a: 0 }, { m: [0, 1], a: 0 }, { m: [0, 2], a: 0 }], areas: ["The Fernwild"],
    rooms: { "1:7": room("1:7"), "1:8": room("1:8"), "1:9": room("1:9") }, calibration: { offset: 0 },
  } as unknown as NonNullable<typeof FIXTURE_NAV["spawnTable"]>;
  const why = {
    request: { area: "The Fernwild", levelMin: 20, levelMax: 30, within: ["1:7", "1:8", "1:9"] }, calibration: { offset: 0 },
    summary: "3 rooms of 3 in The Fernwild make a lap of 4 steps.", clusters: 1,
    monsters: [{ name: "Moss Hound", level: 20, rooms: 3 }, { ...boss, rooms: 1 }, ...(roams ? [{ ...roamer, rooms: 2 }] : [])],
    gates: [], services: [], family: { kind: "complete", range: { min: 20, max: 30 }, rooms: { on: 3, of: 3 }, boss, ...(roams ? { bosses: [roamer] } : {}) },
  } as unknown as LoopEntry["why"];
  return {
    ...FIXTURE_NAV, spawnTable,
    loops: FIXTURE_NAV.loops.map((l) => (l.id === FIXTURE_CONFIRM_LOOP ? { ...l, monsters: why!.monsters.map((m) => m.name), why } : l)),
  };
}

/**
 * Answers the game-data fetches from the fixture's invented data, so the shots never show the operator's own data (which
 * `vite dev` would serve). Every other request goes to the real fetch. Installed once, before the travel hooks mount.
 */
export function installFixtureGameData(): void {
  const w = window as Window & { __fixtureGameData?: true };
  if (w.__fixtureGameData) return;
  w.__fixtureGameData = true;
  const real = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const data = fixtureGameData(url);
    return data ? Promise.resolve(Response.json(data)) : real(input, init);
  };
}

/**
 * `screen=travel|automation|loop-confirm|trip-confirm`: the Travel overlay, Settings → Automation, a loop's or a trip's
 * (Fern Hollow; `lethal=1&wayround=1`, or `lethal=knockout`, for Go Around Deadly Rooms) run confirmation, from
 * the real hooks on the fixture's state, placed in Market Lane of the invented map. Sends go nowhere.
 * `trip-map`: the large map there, for its pick bar; `step-back-ask`: Step Back's question about that trip; `saved-path`: the card after Save Path; `lost-ask`:
 * the question about a lost member (`steps=`, `steps=none`, `deadly=1`). `around=1` ticks
 * Go Around Deadly Rooms first (`state=partyLeader` for the party's words).
 */
export function FixtureTravel({ screen, state }: { screen: FixtureTravelScreen; state: GameState }) {
  const tracker = useRef<RoomTracker | null>(null);
  if (!tracker.current) {
    tracker.current = new RoomTracker(buildRoomGraph(fixtureLayout()));
    tracker.current.setCurrentRoom(FIXTURE_TRAVEL_ROOM);
  }
  const here = useMemo(() => {
    const downs = new URLSearchParams(location.search).get("lethal") === "knockout";
    return { ...state, currentRoomId: FIXTURE_TRAVEL_ROOM, ...(downs ? { serverOptions: { ...state.serverOptions, deathHp: -200 } as GameState["serverOptions"] } : {}) };
  }, [state]);
  const send = () => 0;
  const travel = useTravel("fixture", here, tracker, send);
  const automation = useAutomation("fixture", here, tracker, send);
  useCloseStaleDone(travel, automation);
  const around = new URLSearchParams(location.search).get("around") === "1";
  const { setAroundDeadly } = travel;
  useEffect(() => setAroundDeadly(around), [around]); // once: the box on the screen can untick it again
  // `screen=settings-window` (v15-settings-one-window): the one Settings window; `place=`, `phone`.
  if (screen === "settings-window") return <FixtureSettingsWindow travel={travel} automation={automation} state={here} />;
  if (screen === "automation") return <AutomationSettings travel={travel} automation={automation} who={{ name: here.characterName, level: here.level, className: here.className }} onClose={() => {}} />;
  if (screen === "lost-ask") {
    const q = new URLSearchParams(location.search);
    return <LostAskCard ask={{ who: "Brannoc", steps: q.get("steps") === "none" ? null : Number(q.get("steps") ?? 62), deadly: q.get("deadly") === "1" }} onAnswer={() => {}} />;
  }
  if (screen === "saved-path") return <SavedPathCard name="Market Round" tab="places" onSaveEnd={() => "Old Mill Road saved to My Places"} onRename={() => {}} onDone={() => {}} onShow={() => {}} />;
  if (screen === "still-there") return <StillThereCard wait={{ who: new URLSearchParams(location.search).has("self") ? null : "Brannoc" }} onStay={() => {}} />;
  // The confirmation opens on a catalogue loop, so the overlay waits for the catalogue.
  if (!travel.catalog) return null;
  if (screen === "trip-map") return <MapOverlay currentRoomId={FIXTURE_TRAVEL_ROOM} roomTracker={tracker} travel={travel} onClose={() => {}} />;
  if (screen === "step-back-ask") {
    const pick = fixtureTripPick(travel);
    const plan = pick && travel.plan(pick);
    if (!plan || typeof plan === "string" || !plan.lethal) return null;
    return <StepBackAsk ask={{ from: FIXTURE_TRAVEL_ROOM, to: "1:7", plan, lethal: plan.lethal }} onGo={() => {}} onCancel={() => {}} />;
  }
  return (
    <TravelOverlay
      travel={travel}
      automation={automation}
      className={here.className}
      level={here.level}
      maxHp={here.maxHp}
      roomTracker={tracker}
      character={here.characterName}
      who={{ name: here.characterName, level: here.level, className: here.className }}
      onClose={() => {}}
      previewLoop={screen === "loop-confirm" ? FIXTURE_CONFIRM_LOOP : undefined}
      preview={screen === "trip-confirm" ? fixtureTripPick(travel) : undefined}
    />
  );
}

/** `screen=trip-confirm`: the run confirmation of a trip to Fern Hollow (nav-route-lethal-way-round pick). */
function fixtureTripPick(travel: Travel) {
  const entry = travel.catalog?.destinations.find((d) => d.id === "hollow");
  return entry ? { kind: "destination" as const, entry } : undefined;
}

const FIXTURE_BINDINGS: Binding[] = [{ key: "F1", command: "rest" }, { key: "Alt+KeyB", command: "bs {target}" }, { key: "Numpad8", command: "n" }];

/** Game Options as a character's `profile` would leave them (v15-player-options). */
const FIXTURE_OPTIONS: GameOptionState = {
  talk: "off", follow: "normal", receive: "on", warning: "on", telepath: "on", entrances: "on", gossip: "on", maxgossip: "5",
  auction: "on", maxauction: "5", messages: "high", page: "on", maxpages: "5", responses: "verbose", style: "fantasy",
};

/** The lines Game Options sent, for the e2e spec to read (`window.__gameOptionsSent`). */
const sentOption = (line: string) => {
  const w = window as unknown as { __gameOptionsSent?: string[] };
  (w.__gameOptionsSent ??= []).push(line);
};

function FixtureSettingsWindow({ travel, automation, state }: { travel: Travel; automation: Automation; state: GameState }) {
  const params = new URLSearchParams(location.search);
  const { phone } = useViewport();
  const [bindings, setBindings] = useState(FIXTURE_BINDINGS);
  const [layout, setLayout] = useState<ActionLayout>({ ...DEFAULT_ACTION_LAYOUT });
  // v15-bars-editor (AB7): Lazarus desktop folds Actions and Keyboard Shortcuts into Action Bars (`bars=` seeds sample bars).
  const places = settingsPlaces({ phone, automation: true, actions: true, bars: true });
  const ignore = useFixtureIgnore();
  const opener = (params.get("place") ?? "settings") as SettingsOpener;
  return (
    <AvatarsSetterContext.Provider value={() => {}}>
      <SettingsWindow
        places={places}
        at={openAt(opener, places)}
        phone={phone}
        // `topbar=real` (parity-matrix-rig-followups): Edit Layout as CharacterView wires it, never on a phone or in the book
        // (Lazarus); the fixture's default keeps the row for the Settings window's own checks.
        settings={{ rawMode: false, onRawModeChange: () => {}, onUnlockLayout: params.get("topbar") === "real" && (phone || params.get("interface") === "lazarus") ? undefined : () => {}, chatShown: true, onChatShownChange: () => {}, ignore }}
        keys={{ bindings, onChange: setBindings, actionMode: false }}
        actions={{ layout, onChange: setLayout, spells: state.spells }}
        automation={{ travel, automation }}
        bars={{ state, send: () => {}, account: "Fixture", section: barsSectionFor(opener) }}
        options={{ state: FIXTURE_OPTIONS, send: sentOption }}
        who={{ name: state.characterName, level: state.level, className: state.className }}
        onClose={() => {}}
      />
    </AvatarsSetterContext.Provider>
  );
}
