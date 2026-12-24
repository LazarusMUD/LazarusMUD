// Moved from TravelOverlay.tsx (SYS-platform-beta/travel-overlay-split, audit CA-6): the warning banners above the step tiles (one-way, jump, cast, deadly rooms, no way out, above level, dark).
import { type DeadlyRooms, type Travel, type TravelPlan } from "../../nav/useTravel.js";
import { nearest } from "@lazarus/automation/nav/overlay";
import { Icon } from "../Icon.js";
import { oneWayText, jumpText, castText, LethalOffer, lethalLines, NoWayOutMarks, noWayOutText, darkText } from "./travelText.js";

/** The warning above the step tiles when the route takes a one-way drop. */
export function OneWayBanner({ oneWay, maxHp }: { oneWay: NonNullable<TravelPlan["oneWay"]>; maxHp: number }) {
  const t = oneWayText(oneWay, maxHp);
  return (
    <div className="confirm-oneway" role="alert">
      <Icon name="warn" size={20} className="oneway-ico" />
      <div>
        <h4>One Way</h4>
        <p>{t.fall}</p>
        {t.back && <p>{t.back}</p>}
      </div>
    </div>
  );
}

/** The warning above the step tiles when the only way takes a jump that can miss. */
export function JumpBanner({ jump, loop = false }: { jump: NonNullable<TravelPlan["jump"]>; loop?: boolean }) {
  const t = jumpText(jump, loop);
  return (
    <div className="confirm-oneway" role="alert">
      <Icon name="warn" size={20} className="oneway-ico" />
      <div>
        <h4>Jump</h4>
        <p>{t.odds}</p>
        <p>{t.miss}</p>
      </div>
    </div>
  );
}

/** The warning above the step tiles when the only way types a phrase whose spell lands on the typist. */
export function CastBanner({ cast }: { cast: NonNullable<TravelPlan["cast"]> }) {
  const t = castText(cast);
  return (
    <div className="confirm-oneway" role="alert">
      <Icon name="warn" size={20} className="oneway-ico" />
      <div>
        <h4>Spell on You</h4>
        <p>{t.way}</p>
        <p>{t.does}</p>
      </div>
    </div>
  );
}

/**
 * The rooms on the run where a monster can kill the character in one round, and those where one can only knock it out, a
 * sentence each (`TravelPlan.lethal`; ADR-0021's fourth reveal exception and "Knock-outs too", owner s775 "Warn only": Travel walks through them), named before Go (owner s777 look A). `offered`: a way round
 * exists, so line two names the Go Around Deadly Rooms box (nav-route-lethal-way-round, owner s778 pick A): "all" = it misses every
 * room named, "way" = only those on the way to a loop, whose lap walks deadly rooms too (loop-go-around-deadly-rooms); "lap" = the box is ticked and
 * the rooms named are the lap's own. Ticked with no safe way (`noSafeWay`): "goal" = only the place itself is deadly, "none" = the way is.
 */
export function LethalBanner({ rooms, offered }: { rooms: DeadlyRooms; offered?: LethalOffer }) {
  const one = rooms.kill.length + rooms.knockout.length === 1;
  // Owner s777 (via main), look A: a heading and two lines, in the danger colour.
  return (
    <div className="confirm-oneway" data-tone="danger" role="alert">
      <Icon name="warn" size={20} className="oneway-ico" />
      <div>
        <h4>Deadly {one ? "Room" : "Rooms"}</h4>
        {lethalLines(rooms, offered).map((line) => <p key={line}>{line}</p>)}
      </div>
    </div>
  );
}

/**
 * Go Around Deadly Rooms (nav-route-lethal-way-round, ADR-0021 opt-in way round, owner s778 pick A): the trip plan's box that
 * takes a longer way missing the rooms where a monster can kill you in one round. Shown only when such a way exists, ticked
 * by default (owner s853): the character's one setting (`Travel.setAroundDeadly`), the same on every plan and on the settings page.
 */
export function WayRoundBox({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="travel-check way-round">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /> Go Around Deadly Rooms
      <span className="hint"> Longer way</span>
    </label>
  );
}

export function NoWayOutBanner({ fetch, marks }: { fetch: { item: string; room: string; monster?: string }; marks: NoWayOutMarks }) {
  return (
    <div className="confirm-oneway" role="alert">
      <Icon name="warn" size={20} className="oneway-ico" />
      <div>
        <h4>No Way Out</h4>
        {noWayOutText(fetch, marks).map((t) => <p key={t}>{t}</p>)}
      </div>
    </div>
  );
}

/**
 * A key only monsters above the character's level drop (`PlanFetch.above`; nav-loop-requirement-steps part 2, main s783 inside
 * owner s677 and s769): Travel still fights the nearest for it, and says so before Go, in the Deadly Rooms banner's style. No
 * levels or odds (owner s677). Nothing when no fetch is above.
 */
export function AboveLevelBanner({ fetches }: { fetches: readonly { item: string; room: string; monster?: string; above?: true }[] }) {
  const hard = fetches.filter((f) => f.above && f.monster);
  if (!hard.length) return null;
  return (
    <div className="confirm-oneway" data-tone="danger" role="alert">
      <Icon name="warn" size={20} className="oneway-ico" />
      <div>
        <h4>{hard.length === 1 ? "Strong Monster" : "Strong Monsters"} for a Key</h4>
        {hard.map((f) => <p key={`${f.room}|${f.item}`}>{`Fights a ${f.monster}, above your level, in ${f.room} for the ${f.item}`}</p>)}
      </div>
    </div>
  );
}

/** The note above the step tiles when a way needs a light (`DarkPlan`). */
export function DarkBanner({ dark }: { dark: NonNullable<TravelPlan["dark"]> }) {
  const t = darkText(dark);
  return (
    <div className="confirm-oneway" role="alert">
      <Icon name="warn" size={20} className="oneway-ico" />
      <div>
        <h4>Needs a Light</h4>
        <p>{t.why}</p>
        <p>{t.buy}</p>
      </div>
    </div>
  );
}
