import { useEffect, useId, useState, type ReactNode } from "react";
import { DeathSheet } from "../components/DeathSheet.js";
import { BugReportModal, BUG_REPORT_MAX, SAVED_TEXT } from "../components/BugReportModal.js";
import { ContactSysop } from "../components/ContactSysop.js";
import { WelcomeCard, TourOverlay } from "../onboarding/Onboarding.js";
import { BugSlip } from "../interface/vellum/VellumDialogs.js";
import type { PlayerRequestItem } from "../hooks/useGameConnection.js";

/** The fixture screens this file answers (the book's small dialogs: vellum-small-dialogs). */
export const BOOK_DIALOG_SCREENS = ["death", "bug", "contact-sysop", "welcome", "tour"] as const;

const DAY = "2026-12-01T12:00:00Z";
const REQUESTS: PlayerRequestItem[] = [
  { id: 13, kind: "account", text: "Please change the email on my account.", createdAt: DAY, status: "open", closedAt: null },
  { id: 11, kind: "bug", text: "The map stayed blank after I came back from the shop.", createdAt: DAY, status: "closed", closedAt: DAY },
  { id: 9, kind: "account", text: "I cannot find my second character.\nIt was there last week.", createdAt: DAY, status: "closed", closedAt: DAY, reply: "It was in the other realm. It is back on your list now." },
  { id: 7, kind: "account", text: "A request that was closed with nothing said.", createdAt: DAY, status: "closed", closedAt: DAY },
];

function requestsFor(ask: string | null): { requests?: PlayerRequestItem[] | null; requestsError?: string | null } {
  if (ask === "none") return { requests: [] };
  if (ask === "one") return { requests: REQUESTS.slice(0, 1) };
  if (ask === "many") return { requests: REQUESTS };
  if (ask === "error") return { requests: null, requestsError: "Your requests could not be loaded." };
  return {};
}

/** A Bug slip frozen in one state the real dialog only reaches through the server (`bugstate=sending|done|failed`). */
function FrozenBug({ state }: { state: string }) {
  const titleId = useId();
  const done = state === "done" ? { ok: true, text: "Sent. Thank you." } : state === "failed" ? { ok: false, text: "The report could not be sent. Try again." } : state === "saved" ? { ok: true, text: SAVED_TEXT } : null;
  return (
    <div className="term-overlay" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <BugSlip titleId={titleId} text={done?.ok ? "" : "The map stayed blank after I came back from the shop."} setText={() => {}} max={BUG_REPORT_MAX}
        sending={state === "sending"} done={done} offline={false} areaRef={null} onSubmit={(e) => e.preventDefault()} onClose={() => {}} />
    </div>
  );
}

/** The tour reads which controls are on screen when it mounts, so it mounts one turn after the book has drawn them. */
function LateTour({ phone }: { phone: boolean }) {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(true), []);
  return on ? <TourOverlay phone={phone} onClose={() => {}} onManual={() => {}} /> : null;
}

/**
 * The overlay for `screen=death|bug|contact-sysop|welcome|tour`, each the real component (it picks the book's slip from the skin).
 * States: `requests=none|one|many|error` (Message Sysop), `sent=ok|refused` is reached by pressing Send (`ack=refused` answers no),
 * `bugstate=offline|sending|done|failed|saved` (Report a Bug; none = connected and idle).
 */
export function fixtureBookDialog(screen: string | null, params: URLSearchParams, phone: boolean): ReactNode {
  if (screen === "death") return <DeathSheet onBack={() => {}} />;
  if (screen === "welcome") return <WelcomeCard onTour={() => {}} onLater={() => {}} />;
  if (screen === "tour") return <LateTour phone={phone} />;
  if (screen === "contact-sysop") {
    const refused = params.get("ack") === "refused";
    return <ContactSysop variant="game" {...requestsFor(params.get("requests"))}
      initialText={params.get("text") ?? undefined}
      onSubmit={async () => (refused ? { action: "request", ok: false, text: "You have sent too many requests today. Try again tomorrow." } : { action: "request", ok: true, text: "Sent. Request #13." })}
      onClose={() => {}} />;
  }
  if (screen === "bug") {
    const st = params.get("bugstate");
    if (st === "sending" || st === "done" || st === "failed" || st === "saved") return <FrozenBug state={st} />;
    const open = { readyState: WebSocket.OPEN, send: () => {}, addEventListener: () => {}, removeEventListener: () => {} } as unknown as WebSocket;
    return <BugReportModal ws={st === "offline" ? null : open} account="fixture" lines={[]} onClose={() => {}} />;
  }
  return null;
}
