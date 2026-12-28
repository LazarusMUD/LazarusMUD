import type { ReactNode } from "react";
import { doorsStripShows, StatusWithDoors } from "../interface/DoorsStrip.js";
import { Icon } from "../components/Icon.js";
import { ServerBadge } from "../components/ServerBadge.js";
import { NoticesButton } from "../components/NoticesButton.js";
import { AutoCombatButton, BuffsButton } from "../components/AutoCombatChip.js";
import { CharacterChips } from "../components/CharacterChips.js";
import { CompanionAlerts, type ShownAlert } from "../components/CompanionAlerts.js";
import { notices } from "../announcements/announcements.js";
import { graceEndedText } from "../announcements/graceNotice.js";
import type { Travel } from "../nav/useTravel.js";
import { fixtureTravelOf } from "./travelStub.js";
import type { Automation } from "../automation/useAutomation.js";
import type { AutoCombatControl } from "../automation/useAutoCombat.js";
import type { CharacterStatus } from "../companions/companions.js";
import { buffWaitText, type BuffWait } from "@lazarus/automation/automation/buffs";
import type { RunReason } from "@lazarus/automation/automation/reasons";
import type { DesktopSlots } from "../layout/screenSlots.js";
import { RunStatusLine, runLineQuiet } from "../layout/RunStatusLine.js";

/**
 * `bar=<list>` (SYS-platform-beta/client-topbar-overflow, P28): every occupant the real game used to put in the top bar
 * (pages/CharacterView.tsx: its desktop slots and topBarActions; pages/TerminalPage.tsx: Characters, the tabs, the alert
 * strip), at once (`bar=all`) or alone, so each home can be measured. `event` the event, `notices` the Notices bell with one
 * notice, `rec` a path recording, `stopped` a stopped run (Resume Run + Step Back), `note` a finished trip's plain note
 * (Close only), `path` a running recorded path, `pathend` its stopped note (Resume Run + Close), `ac` the auto-combat note,
 * `acoff` its off note (Close), `waits` buff waits on the running chips, `chars` three characters (tabs + Characters (3)),
 * `buttons` Travel… + Auto-Combat, `buffs` the Buffs button, `grace` the reconnect notice. One travel and one path state
 * show at a time, as in play (stopped > note; rec > path > pathend); `run=` adds a running trip. `all` = the busiest real
 * moment: everything but `note`, `path`, `pathend` and `acoff`.
 */
export type BarPart = "event" | "notices" | "rec" | "stopped" | "note" | "path" | "pathend" | "ac" | "acoff" | "waits" | "chars" | "buttons" | "buffs" | "grace" | "alerts3";
const PARTS: readonly BarPart[] = ["event", "notices", "rec", "stopped", "note", "path", "pathend", "ac", "acoff", "waits", "chars", "buttons", "buffs", "grace", "alerts3"];
const ALL: readonly BarPart[] = ["event", "notices", "rec", "stopped", "ac", "waits", "chars", "buttons", "buffs", "grace"];

export function parseBar(raw: string | null): ReadonlySet<BarPart> {
  if (!raw) return new Set();
  if (raw === "all") return new Set(ALL);
  return new Set(raw.split(",").filter((p): p is BarPart => (PARTS as readonly string[]).includes(p)));
}

const noop = () => {};

let noticesSeeded = false;
/** One notice in the store, so the Notices bell shows (`bar=notices`). */
export function seedNotices() {
  if (noticesSeeded) return;
  noticesSeeded = true;
  notices.add({ id: 1, text: "The realm restarts at 9 pm for an update.", at: 0 });
}

const WAITS: BuffWait[] = [{ spell: "stoneward", why: "mana", need: 10, have: 4, reserve: false, kai: false }, { spell: "hearthglow", why: "foe" }];
/** The same waits as the run line's reasons (`TravelStatus.reasons`), and a longer one, the newest. */
const REASONS: RunReason[] = [{ text: "can't buy torch: over your Pick Up While Carrying limit (32%)", short: "can't buy torch: too heavy", at: 2 }, ...WAITS.map((w) => ({ text: buffWaitText(w), at: 1 }))];
const travelOf = (status: object): Travel => fixtureTravelOf({
  status, canStepBack: true, stop: noop, stepBack: async () => {}, backAsk: null, answerBack: noop, answerLost: noop, resume: () => null, dismissStatus: noop,
  offline: { status: { allowed: true, unlimited: false, bankSec: 3600 } },
});
const automationOf = (o: object): Automation => ({ recording: null, status: null, finishRecording: noop, stop: noop, resume: () => null, dismissStatus: noop, ...o }) as unknown as Automation;

/** The one travel state the parts (and `run=`) put on: a running trip, else a stopped run, else a finished trip's note. */
function fixtureTravel(parts: ReadonlySet<BarPart>, running: Travel | null): Travel | null {
  const waits = parts.has("waits") ? { buffWaits: WAITS, reasons: REASONS } : {};
  if (running) return travelOf({ ...running.status, ...waits });
  if (parts.has("stopped")) return travelOf({ running: false, target: "Mossbank Loop", kind: "loop", stepsLeft: 0, lap: 3, path: [], note: "Stopped: a monster blocks the way north." });
  if (parts.has("note")) return travelOf({ running: false, target: "Bank", kind: "trip", stepsLeft: 0, lap: 1, path: [], note: "Done: arrived at the Bank." });
  return null;
}
/** The one path state: a recording, else a running recorded path, else its stopped note. */
function fixtureAutomation(parts: ReadonlySet<BarPart>): Automation | null {
  if (parts.has("rec")) return automationOf({ recording: { steps: 14 } });
  if (parts.has("path")) return automationOf({ status: { running: true, path: "Sewer Rats", step: 3, steps: 12, lap: 2, note: "walking", ...(parts.has("waits") ? { buffWaits: WAITS, reasons: REASONS } : {}) } });
  if (parts.has("pathend")) return automationOf({ status: { running: false, path: "Sewer Rats", step: 3, steps: 12, lap: 2, note: "Stopped: out of light." } });
  return null;
}
function fixtureAutoCombat(parts: ReadonlySet<BarPart>): AutoCombatControl {
  const on = parts.has("ac");
  const status = on ? { on: true, note: "fighting training golem", buffWaits: parts.has("waits") ? WAITS : [], reasons: parts.has("waits") ? REASONS : [] } : parts.has("acoff") ? { on: false, note: "Auto-Combat is off: you fled." } : null;
  return { on, status, start: noop, stop: noop, dismissStatus: noop } as unknown as AutoCombatControl;
}

const status = (name: string, order: string | null): CharacterStatus =>
  ({ name, hp: 80, maxHp: 100, ma: null, maxMa: null, poolLabel: null, room: "Main Road", inCombat: false, connected: true, order } as unknown as CharacterStatus);
const CHARS = { 1: status("Keeper Ironhand", "loop"), 2: status("Mirelle Ashwood", null), 3: status("Tobin Quickstep", "auto-combat") };
/**
 * The running event (`bar=event`): its name (`boost=<name>`, else "Double weekend") on the chip, and the full text with the
 * rates for its tap, as CharacterView's event badge gets them (SYS-platform-beta/event-shown-once).
 */
function fixtureEventName(): string {
  return (typeof location !== "undefined" && new URLSearchParams(location.search).get("boost")) || "Double weekend";
}
export function FixtureEventBadge({ name = fixtureEventName() }: { name?: string } = {}): ReactNode {
  return <ServerBadge label={name} full={`${name} (exp ×4, coin drops ×4)`} />;
}

/** The phone book's head: the Notices bell before the menu, as CharacterView's `phoneBookMenu` puts it (`bar=notices`). */
export function FixtureBookBell({ parts }: { parts: ReadonlySet<BarPart> }): ReactNode {
  if (!parts.has("notices")) return null;
  seedNotices();
  return <NoticesButton bell />;
}

/** The phone bar's status slot (CharacterView topBarStatus), in the real order. */
export function FixtureBarStatus({ parts }: { parts: ReadonlySet<BarPart> }): ReactNode {
  if (parts.has("notices")) seedNotices();
  return (
    <>
      {parts.has("event") && <FixtureEventBadge />}
      {parts.has("notices") && <NoticesButton />}
    </>
  );
}

/**
 * The homes for the same parts (CharacterView's `slots`): the status line, the event tab, Character tabs. A phone takes the
 * status line alone (P28g phone B).
 */
export function fixtureSlots(parts: ReadonlySet<BarPart>, running: Travel | null, phone = false, doors: readonly string[] | null = null): DesktopSlots {
  if (parts.has("notices")) seedNotices();
  const controls = { travel: fixtureTravel(parts, running), automation: fixtureAutomation(parts), autoCombat: fixtureAutoCombat(parts) };
  const run = <RunStatusLine {...controls} onAutopilot={noop} />;
  // `interface=lazarus`: the Doors strip ends the status line (v15-door-buttons, owner s729 pick A).
  const status = doors ? <StatusWithDoors status={run} exits={doors} send={noop} phone={phone} /> : run;
  if (phone) return { status, statusQuiet: runLineQuiet(controls) && !(doors && doorsStripShows(doors)) };
  return {
    status,
    frameTab: parts.has("event") ? <FixtureEventBadge /> : undefined,
    characterTabs: parts.has("chars") ? <CharacterChips keys={[1, 2, 3]} statuses={CHARS} active={1} alerted={new Set([3])} onSwitch={noop} tabs /> : undefined,
  };
}

/**
 * The desktop bar's leading buttons (CharacterView topBarActions before Help: the Notices bell, Characters (3), Travel…,
 * Auto-Combat, Buffs); on a phone the menu's lead, with the character chips beside Characters (3).
 */
export function FixtureBarLead({ parts, phone }: { parts: ReadonlySet<BarPart>; phone: boolean }): ReactNode {
  if (parts.has("notices")) seedNotices();
  return (
    <>
      {!phone && <NoticesButton bell />}
      {parts.has("chars") && (
        <>
          {phone && <CharacterChips keys={[1, 2, 3]} statuses={CHARS} active={1} alerted={new Set([3])} onSwitch={noop} />}
          <button type="button" className="tbtn tb-chars" aria-label="Characters (3)">
            <Icon name="people" size={16} className="tb-ico" />
            <span className="tb-word">Characters</span> (3)
          </button>
        </>
      )}
      <FixtureBarPlay parts={parts} />
    </>
  );
}

/** Travel, Auto-Combat (`bar=buttons`) and Buffs (`bar=buffs`): Original's top bar, and the book's run line (topBarParts bookPlay). */
export function FixtureBarPlay({ parts }: { parts: ReadonlySet<BarPart> }): ReactNode {
  return (
    <>
      {parts.has("buttons") && (
        <>
          <button className="tbtn">
            <Icon name="signpost" size={16} className="tb-ico" />
            Travel…
          </button>
          <AutoCombatButton auto={fixtureAutoCombat(parts)} disabled={false} />
        </>
      )}
      {parts.has("buffs") && <BuffsButton mode="on" onChange={noop} disabled={false} />}
    </>
  );
}

const FIXTURE_ALERTS: readonly ShownAlert[] = [
  { id: 1, key: 2, name: "Bravo", slot: 2, kind: "lowHp", text: "Bravo is low on hit points." },
  { id: 2, key: 3, name: "Carla", slot: 3, kind: "separated", text: "Carla has stopped following Bravo.", leader: "Bravo" },
];

/** The page's alert strip (TerminalPage alertStrip) with the reconnect notice. */
export function FixtureBarAlerts({ parts }: { parts: ReadonlySet<BarPart> }): ReactNode {
  // `bar=alerts3` (SYS-platform-beta/original-sideways-alerts-cover-exits): the notice and two companion alerts at once
  if (parts.has("alerts3")) return <CompanionAlerts alerts={FIXTURE_ALERTS} onSwitch={noop} onDismiss={noop} notices={[{ key: "grace-1", text: graceEndedText("Keeper Ironhand"), onDismiss: noop }]} />;
  if (!parts.has("grace")) return null;
  return <CompanionAlerts alerts={[]} onSwitch={noop} onDismiss={noop} notices={[{ key: "grace-1", text: graceEndedText("Keeper Ironhand"), onDismiss: noop }]} />;
}
