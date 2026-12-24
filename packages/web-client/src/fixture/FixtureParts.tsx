// Fixture parts (top bar, run chip, ring-open and book-on helpers) split out of FixturePage.tsx (row SYS-platform-beta/fixture-page-split).

import { useVerbRing } from "../interface/VerbRing.js";
import type { RingShape } from "../interface/ringVerbs.js";
import { useEffect } from "react";
import { Icon } from "../components/Icon.js";
import { useViewport } from "../layout/useViewport.js";
import { GameMenu, HelpButton } from "../components/GameMenu.js";
import { openFind } from "../interface/FindBar.js";
import { FIXTURE_DEATHS, FIXTURE_DEATHS_NOW } from "./screens.js";
import { FixtureBarLead, parseBar } from "./FixtureTopBar.js";
import { fixtureTravelOf } from "./travelStub.js";
import type { Travel } from "../nav/useTravel.js";
import { type PhoneLeafId } from "../interface/vellum/phoneBook.js";
import { useVellumBook } from "../interface/vellum/VellumProvider.js";

/** The real top-bar menu (SYS-platform-beta/client-topbar-menu) with no-op handlers, so the phone and skin checks measure it. */
export function FixtureBar({ bookLeaf, book }: { bookLeaf?: (id: PhoneLeafId) => void; book?: boolean } = {}) {
  const phone = useViewport().phone;
  // `deaths=menu|sheet`: the Deaths section drawn in the open menu (inline at its foot, or on a sheet the menu drills into);
  // `deaths=empty` is the same with no deaths (SYS-platform-beta/death-history).
  const mode = new URLSearchParams(window.location.search).get("deaths");
  const bar = parseBar(new URLSearchParams(window.location.search).get("bar"));
  const deaths = mode ? { deaths: mode === "empty" ? [] : FIXTURE_DEATHS, onOpen: () => {}, now: FIXTURE_DEATHS_NOW, placement: mode === "sheet" ? ("sheet" as const) : ("inline" as const) } : undefined;
  const leave = <button className="tbtn tb-leave" aria-label="Leave the Realm" title="Leave the Realm"><Icon name="leave" size={16} className="tb-ico" /><span className="tb-word">Leave the Realm</span></button>;
  const menu = (
    <GameMenu
      settings={{ rawMode: false, onRawModeChange: () => {} }}
      onOpenSettings={bookLeaf ? () => {} : undefined}
      onHelp={bookLeaf ? () => {} : undefined}
      more={!!bookLeaf}
      onManual={phone && !bookLeaf ? undefined : () => {}}
      onTour={() => {}}
      onFind={new URLSearchParams(window.location.search).get("interface") === "lazarus" ? openFind : undefined}
      onContact={() => {}}
      unreadReplies={0}
      onReport={() => {}}
      connected
      phone={phone}
      chars={phone && bar.has("chars")}
      deaths={deaths}
      previewOpen={!!deaths}
      lead={phone ? <><FixtureBarLead parts={bar} phone /><button className="tbtn">Travel</button><button className="tbtn">Auto-Combat</button></> : undefined}
      tail={phone ? leave : undefined}
    />
  );
  if (bookLeaf) return menu;
  // SYS-platform-beta/vellum-head-row-overflow-1024: the book's head holds what topBarParts puts there (Notices, Characters, Help,
  // the menu, Leave the Realm); Travel, Auto-Combat and Buffs stand in by the run line (`play`), never in the head too.
  if (book) return <><FixtureBarLead parts={new Set([...bar].filter((p) => p !== "buttons" && p !== "buffs"))} phone={false} /><HelpButton onClick={() => {}} />{menu}{leave}</>;
  return phone ? <><HelpButton onClick={() => {}} />{menu}</> : <><FixtureBarLead parts={bar} phone={false} /><HelpButton onClick={() => {}} />{menu}<span className="tb-sep" aria-hidden="true" />{leave}</>;
}

/**
 * `run=loop|note|notice`: a running loop's chip in the top bar's own row, for the item-use stock-words candidate (P25c,
 * automation-item-use): `loop` the run's own note, `note` the stock word in place of that note, `notice` the stock word on the
 * chip's second line, `terminal` the run's own note with the stock word as a dim terminal line instead. P28g's status-line
 * sweep adds `rest` (resting, blue dot) and `wait` (waiting for mana, yellow dot). `trip` (nav-route-lake-squid-lethal wording
 * pick): a Travel trip to the Graveyard, its note from `runnote=` (default plain "walking"), its notice from `runnotice=`.
 * `runreason=<a|b>` why a feature isn't acting, newest first, each as words or `words~short words` (`TravelStatus.reasons`, automation-silent-feature-sweep).
 * `runnote=` also sets a loop's note, and `runstopped=1` shows the run stopped (runner-poisoned-no-cure-dies-waiting pick).
 */
export function fixtureRun(mode: string): Travel {
  const stock = "Low on healing draughts";
  const noteAsk = new URLSearchParams(window.location.search).get("runnote");
  const tripNote = noteAsk ?? "walking";
  const stopped = new URLSearchParams(window.location.search).get("runstopped") === "1";
  const tripNotice = new URLSearchParams(window.location.search).get("runnotice");
  // `rundanger=lethal|knockout|party|died|long` (nav-route-lethal-warn-placement pick): the danger room ahead, as the runner reports it.
  const dangerAsk = new URLSearchParams(window.location.search).get("rundanger");
  const danger = dangerAsk === "party" ? { room: "Mill Gate", why: "where a monster can kill one of you in one round", lethal: true as const }
    : dangerAsk === "lethal" ? { room: "Mill Gate", why: "where a monster can kill you in one round", lethal: true as const }
    : dangerAsk === "knockout" ? { room: "Mill Gate", why: "where a monster can knock you out in one round", lethal: true as const }
    : dangerAsk === "long" ? { room: "Ashen Ridge, a Long Windswept Shelf Above the Fernwild", why: "where a monster can kill you in one round", lethal: true as const }
    : dangerAsk === "died" ? { room: "Old Mill Road", why: "where you died" } : null;
  const reasons = (new URLSearchParams(window.location.search).get("runreason") ?? "").split("|").filter(Boolean).map((r, i) => ({ text: r.split("~")[0]!, short: r.split("~")[1], at: -i }));
  const status = mode === "trip" ? { running: true, target: new URLSearchParams(window.location.search).get("runtarget") ?? "Graveyard", kind: "destination" as const, stepsLeft: 41, path: [], note: tripNote, ...(tripNotice ? { notice: tripNotice } : {}), ...(danger ? { danger } : {}) } : {
    running: true, target: new URLSearchParams(window.location.search).get("runtarget") ?? "Mossbank Loop", kind: "loop" as const, stepsLeft: 0, lap: 3, path: [],
    note: noteAsk ?? (mode === "note" ? stock : mode === "rest" ? "resting to 80% hits" : mode === "wait" ? "waiting for mana" : "using a healing draught in the fight"),
    ...(mode === "notice" ? { notice: stock } : {}), ...(danger ? { danger } : {}),
  };
  if (stopped) status.running = false;
  const noop = () => {};
  return fixtureTravelOf({
    status: reasons.length > 0 ? { ...status, reasons } : status, canStepBack: true, stop: noop, stepBack: async () => {}, backAsk: null, answerBack: noop, answerLost: noop, resume: noop, dismissStatus: noop,
    offline: { status: { allowed: true, unlimited: false, bankSec: 3600 } },
  });
}

/** `ringshape=ring|arc|stack` (v15 arrangement pick, owner s720): draws a candidate layout; `ringphone=desk` draws it on a phone too. */

export const ringShapeParam = (v: string | null): RingShape | undefined => (v === "ring" || v === "arc" || v === "stack" ? v : undefined);

/**
 * `ring=…`: opens the verb ring on Here's first player (monster for `ring=monster`) once the panel is drawn; give = its Give step.
 * `ringat=fx,fy` (fractions of the window, e.g. `0.25,0.9`): opens it at that point instead, to see the fan near each edge.
 */
export function FixtureRingOpen({ ask, at }: { ask: string | null; at: string | null }) {
  const ring = useVerbRing();
  useEffect(() => {
    if (!ask || !ring) return;
    const t = setTimeout(() => {
      const kind = ask === "monster" ? "monster" : "player";
      const btn = document.querySelector<HTMLButtonElement>(`li[data-kind="${kind}"] button`);
      const r = btn?.getBoundingClientRect();
      // The phone's Here is in a sheet: no button drawn, so the ring opens on the invented first name.
      const name = btn ? btn.textContent!.replace(/\*$/, "") : kind === "monster" ? "training golem" : "Brannoc";
      const [fx, fy] = (at ?? "").split(",").map(Number);
      const point = at && Number.isFinite(fx) && Number.isFinite(fy) ? { x: innerWidth * fx!, y: innerHeight * fy! }
        : r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: innerWidth / 2, y: innerHeight / 2 };
      ring.open({ kind, name }, point);
      if (ask === "give") setTimeout(() => document.querySelector<HTMLButtonElement>('[data-verb="give"]')?.click(), 50);
    }, 300);
    return () => clearTimeout(t);
    // once, on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}


/** Calls the client's own switch (VellumProvider useVellumBook) while the fixture shows the book. */
export function FixtureBookOn({ on, phone }: { on: boolean; phone: boolean }) {
  useVellumBook(on ? phone : true, on); // off: a phone with no phone book is never in force
  return null;
}
