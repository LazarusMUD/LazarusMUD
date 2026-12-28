import type { ReactNode, RefObject } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomTracker } from "../../stream/room-tracker.js";
import { useTravelContext } from "../../nav/travelContext.js";
import { Rub } from "./VellumLeaves.js";
import { NameToken, PictureFrame } from "./art/VellumArt.js";
import type { PlaceShows } from "./vellum.js";
import { compactCards, creatureMarks, crowded, lastRooms, partyCards, type PartyCard } from "./place.js";
import { bareName, hereList } from "@lazarus/automation/model/occupants";
import { givenName } from "@lazarus/automation/model/party";
import { MonsterName, PlayerName } from "../../modules/room.js";
import { Icon } from "../../components/Icon.js";
import { CardDo } from "../../modules/social.js";
import { memberHelpHint, usePartyMemberTarget } from "../partyMemberTarget.js";
import { useVerbRing } from "../VerbRing.js";

/**
 * SYS-platform-beta/vellum-place-leaf: the Place leaf's Last Rooms (owner copy pick 3A) and Party cards (mockup `leaf1`,
 * `partyCards`). Last Rooms is a short road: the last four rooms entered, the way taken between each pair above the road, the
 * room you stand in last. The cards are PARTY's rows for each joined member; the Party tab keeps the full list and its verbs.
 */
export function LastRooms({ roomTracker }: { roomTracker: RefObject<RoomTracker | null> }) {
  const travel = useTravelContext();
  const stops = lastRooms(travel?.walked ?? [], roomTracker.current?.roomGraph);
  if (stops.length === 0) return null;
  return (
    <section className="vl-way" aria-label="Last Rooms">
      <Rub>Last Rooms</Rub>
      <ol className="vl-road" style={{ gridTemplateColumns: `repeat(${stops.length}, minmax(0, 1fr))` }}>
        {stops.map((s, i) => (
          <li key={`${i}:${s.key}`} className={i === stops.length - 1 ? "here" : undefined} aria-current={i === stops.length - 1 ? "location" : undefined}>
            {i > 0 && s.via && <i className="vl-via">{s.via}</i>}
            <span className="vl-stop" aria-hidden="true" />
            <span className="vl-nm">{s.name}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** `write`: each other member's card gets Look and Telepath (the Party leaf's CardDo), on every device (parity s803). */
export function PartyCards({ state, write }: { state: GameState; write?: (line: string) => void }) {
  const cards = partyCards(state.party);
  if (cards.length === 0) return null;
  return (
    <section className="vl-pcards" aria-label="Party">
      <Rub>Party</Rub>
      <ul className={`vl-prow${compactCards(cards) ? " many" : ""}`}>
        {cards.map((c) => (
          <Card key={c.name} c={c} state={state} me={givenName(c.name).toLowerCase() === givenName(state.characterName ?? "").toLowerCase()} write={write} />
        ))}
      </ul>
    </section>
  );
}

/**
 * vellum-party-card-ring (owner s820): a card is the Party leaf's member (usePartyMemberTarget): a tap sets the Help Target, a hold
 * or right-click opens the ring (Look, Telepath, Give, Help Target). Where there is no ring (Original) Look and Telepath stay stamps.
 * No buffs here (main s820: they stay on the Party leaf).
 */
function Card({ c, state, me, write }: { c: PartyCard; state: GameState; me: boolean; write?: (line: string) => void }) {
  const t = usePartyMemberTarget(state, c.name);
  const ring = useVerbRing() !== null;
  const hint = memberHelpHint(t.help);
  return (
    <li className={`vl-pcard ${t.className}`} data-rank={c.rank.toLowerCase()} title={hint ? `${c.name} · ${hint}` : undefined} {...t.row} {...t.focus}>
      <div className="n">
        <NameToken cls={c.className} />
        {c.name}
        <small> ({c.className})</small>
      </div>
      <div className="r">
        {c.poisoned && <span className="p">Poisoned</span>}
        {c.state && <span>({c.state})</span>}
        <span>{c.rank}</span>
      </div>
      <div className="vl-pbars">
        <Bar kind="hits" label="Hits" pct={c.hits} />
        {c.pool && <Bar kind="mana" label={c.pool.kind} pct={c.pool.pct} />}
      </div>
      {write && !me && !ring && <CardDo name={givenName(c.name)} write={write} />}
    </li>
  );
}

function Bar({ kind, label, pct }: { kind: "hits" | "mana"; label: string; pct: number }) {
  return (
    <div className={`vl-pbar ${kind}`}>
      <b>
        {label} {pct}%
      </b>
      <span>
        <i style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

/**
 * SYS-platform-beta/vellum-place-leaf (greenlit mockup `tokens`, main s791): whoever the room shows, as markers over the
 * picture: people on the left, creatures on the right, repeats folded with a count, and a clash mark between them while you
 * fight. A party member's marker carries the class PARTY printed; nobody else's class is shown. Each name is the same button as
 * in Here (look / the verb ring for a person, the attack line for a creature). Past six markers they fold to slips down
 * the two sides. Nothing while the room shows nobody.
 */
export function PlateMarkers({ state, send, slip = false }: { state: GameState; send: (line: string) => void; slip?: boolean }) {
  const here = hereList(state);
  const marks = creatureMarks(here.monsters, here.fighting);
  if (here.players.length + marks.length === 0) return null;
  const member = (name: string) => state.party?.members.find((m) => !m.invited && givenName(m.name).toLowerCase() === bareName(name).toLowerCase());
  const clash = marks.some((m) => m.fighting) && (
    <span className="vl-clash" aria-hidden="true"><Icon name="sword" size={26} /><Icon name="sword" size={26} className="r" /></span>
  );
  return (
    <div className={`vl-markers${crowded(here.players.length, marks.length) ? " crowd" : ""}${slip ? " slip" : ""}`} aria-label="Here">
      {slip && <span className="vl-sliphead">Here</span>}
      <ul className="side">
        {here.players.map((name, i) => {
          const m = member(name);
          return (
            <li key={`p${i}`} className="vl-pin">
              <NameToken cls={m?.className} />
              <span className="rib"><PlayerName name={name} send={send} />{m && <small>({m.className})</small>}</span>
            </li>
          );
        })}
      </ul>
      {clash || <span className="gap" />}
      <ul className="side r">
        {marks.map((g) => (
          <li key={g.name} className="vl-pin b">
            <NameToken creature />
            <span className="rib"><MonsterName name={g.name} fighting={g.fighting} send={send} />{g.count > 1 && <em>{"\u00d7"}{g.count}</em>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * SYS-platform-beta/vellum-picture-map-switch (mockup 6b, NOTES rows 49 and 93): the Place leaf's frame holds the room's picture
 * or the map, picked by a two-word switch on the frame's corner (the account keeps the choice). Picture: the plate with its
 * markers over it; a room with no picture shows the switch alone, never an empty frame. Map: the map in the same frame,
 * whoever is here on a slip at its foot. The rest of the leaf does not change.
 */
export function PlaceView({ shows, onShow, dark, plate, map }: { shows: PlaceShows; onShow: (s: PlaceShows) => void; dark: boolean; plate: ReactNode; map: ReactNode }) {
  return (
    <div className="vl-placeview">
      {shows === "map" ? <PictureFrame dark={dark} className="vl-plate-frame">{map}</PictureFrame> : plate}
      <PlaceSwitch shows={shows} onShow={onShow} />
    </div>
  );
}

const PLACE_SHOWS: readonly { id: PlaceShows; name: string }[] = [
  { id: "picture", name: "Picture" },
  { id: "map", name: "Map" },
];

export function PlaceSwitch({ shows, onShow }: { shows: PlaceShows; onShow: (s: PlaceShows) => void }) {
  return (
    <div className="vl-pmswitch" role="group" aria-label="Picture or Map">
      {PLACE_SHOWS.map((o) => (
        <button key={o.id} type="button" className={shows === o.id ? "vl-stamp on" : "vl-stamp"} aria-pressed={shows === o.id} onClick={() => shows !== o.id && onShow(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}
