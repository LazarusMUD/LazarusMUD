import { ManualLink } from "../components/ManualLink.js";
import { useEscapeLayer } from "../components/escapeLayer.js";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useSkin } from "../skins/index.js";
import { TourSlip, WelcomeSlip } from "../interface/vellum/VellumDialogs.js";
import { tourSteps, type Anchor, type TourStep } from "./tour.js";

/** The element an anchor names, if it is on screen (a hidden or zero-size one counts as missing). */
export function findAnchor(anchor: Anchor, root: ParentNode = document): HTMLElement | null {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(anchor.css))) {
    if (anchor.text && !(el.textContent ?? "").trim().startsWith(anchor.text)) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

/** The steps whose controls are on screen now. */
export function liveSteps(phone: boolean, book = false): TourStep[] {
  return tourSteps(phone, (a) => findAnchor(a) !== null, undefined, book);
}

/** The first-entry card (client-onboarding): both buttons mark the tour as seen. */
export function WelcomeCard({ onTour, onLater }: { onTour: () => void; onLater: () => void }) {
  const titleId = useId();
  const tourRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    tourRef.current?.focus();
  }, []);
  const escRef = useRef<HTMLDivElement>(null);
  useEscapeLayer(onLater, { ref: escRef }); // Esc closes it wherever focus is (escapeLayer.ts)
  const book = useSkin().id === "vellum"; // the book draws its own slip (vellum-small-dialogs)
  return (
    <div
      className="term-overlay controls-overlay onboarding-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={escRef}
    >
      {book ? <WelcomeSlip titleId={titleId} tourRef={tourRef} onTour={onTour} onLater={onLater} /> : <div className="card onboarding-card">
        <p id={titleId} className="onboarding-title">Welcome</p>
        <p>The game is a classic MUD (multi-user dungeon). This client adds optional extras.</p>
        <div className="card-btns">
          <button type="button" className="tbtn" onClick={onLater}>Not Now</button>
          <button type="button" className="tbtn primary" ref={tourRef} onClick={onTour}>Show Tour</button>
        </div>
      </div>}
    </div>
  );
}

const GAP = 12;

/** Where the card goes: below the control, else above, else pinned to the bottom edge; always inside the window. */
export function cardPlacement(rect: { left: number; top: number; right: number; bottom: number }, card: { w: number; h: number }, vw: number, vh: number): { left: number; top: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const left = clamp(rect.left, GAP, vw - card.w - GAP);
  let top: number;
  if (rect.bottom + GAP + card.h <= vh - GAP) top = rect.bottom + GAP;
  else if (rect.top - GAP - card.h >= GAP) top = rect.top - GAP - card.h;
  else top = vh - card.h - GAP;
  return { left, top: clamp(top, GAP, vh - card.h - GAP) };
}

/** The spotlight tour: the control stands out, a card beside it says what it is. Back, Next, Not Now; Escape closes. */
export function TourOverlay({ phone, onClose, onManual }: { phone: boolean; onClose: () => void; onManual?: (id: string) => void }) {
  const titleId = useId();
  const book = useSkin().id === "vellum";
  const [steps] = useState(() => liveSteps(phone, book));
  const [i, setI] = useState(0);
  const [, bump] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const step: TourStep | undefined = steps[i];
  const el = step ? findAnchor(step.anchor) : null;
  const rect = el?.getBoundingClientRect() ?? null;

  useEffect(() => {
    if (steps.length === 0) onClose();
  }, [steps.length, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    const onResize = () => bump((n) => n + 1);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
    };
  }, [onClose]);

  useEffect(() => {
    nextRef.current?.focus();
  }, [i]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !rect) return;
    setPlace(cardPlacement(rect, { w: card.offsetWidth, h: card.offsetHeight }, window.innerWidth, window.innerHeight));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, rect?.left, rect?.top, rect?.width, rect?.height]);

  if (!step || !rect) return null;
  const last = i === steps.length - 1;
  const placed: CSSProperties = place ? { left: place.left, top: place.top } : { left: GAP, top: GAP, visibility: "hidden" };
  if (book)
    return (
      // the book draws its own ring and slip (vellum-small-dialogs)
      <div className="term-overlay tour-overlay" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <TourSlip titleId={titleId} title={step.title} text={step.text} manual={step.manual} onManual={onManual && ((id) => { onClose(); onManual(id); })}
          at={i} of={steps.length} rect={rect} style={placed} cardRef={cardRef} nextRef={nextRef}
          onClose={onClose} onBack={() => setI(i - 1)} onNext={() => (last ? onClose() : setI(i + 1))} />
      </div>
    );
  return (
    <div className="term-overlay tour-overlay" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="tour-shield" />
      <div className="tour-spot" style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }} aria-hidden="true" />
      <div
        className="card tour-card"
        ref={cardRef}
        style={placed}
      >
        <p id={titleId} className="onboarding-title">{step.title}</p>
        <p>{step.text}</p>
        {step.manual && <ManualLink id={step.manual} onOpen={onManual && ((id) => { onClose(); onManual(id); })} />}
        <div className="tour-foot">
          <span className="tour-count">{i + 1} of {steps.length}</span>
          <div className="card-btns">
            <button type="button" className="tbtn" onClick={onClose}>Not Now</button>
            <button type="button" className="tbtn" disabled={i === 0} onClick={() => setI(i - 1)}>Back</button>
            <button type="button" className="tbtn primary" ref={nextRef} onClick={() => (last ? onClose() : setI(i + 1))}>
              {last ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
