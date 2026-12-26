import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { boostLabel } from "@lazarus/automation/model/serverOptions";
import { useEscapeLayer } from "./escapeLayer.js";
import { Icon } from "./Icon.js";

/** Where the open card goes: under the chip, kept `gutter` px inside the screen; above the chip when there is no room below. */
export function cardSpot(chip: { left: number; top: number; bottom: number }, card: { width: number; height: number }, view: { width: number; height: number }, gutter = 8): { left: number; top: number } {
  const left = Math.max(gutter, Math.min(chip.left, view.width - gutter - card.width));
  const below = chip.bottom + 6;
  const top = below + card.height <= view.height - gutter ? below : Math.max(gutter, chip.top - 6 - card.height);
  return { left, top };
}

/**
 * SYS-platform-beta/event-banner-label: the top bar's event banner. SYS-platform-beta/event-shown-once (owner s821): the chip
 * is the event's name alone and gives way to the head's buttons (in the book's head by wrapping, never cut: lazarus-desktop-head-cut;
 * elsewhere cut with an ellipsis); the full text with the rates is the
 * tooltip, and a tap opens it whole in a small card under the chip (touch screens have no hover), so the head never grows.
 */
export function ServerBadge({ label, full }: { label: string | null; full?: string | null }) {
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const whole = full || label || "";

  // The card is fixed to the screen but stays in the head's tree (the book's inks and Slate and Dark reach it). A transformed
  // ancestor would move a fixed box, so the spot is set, measured and corrected once.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const c = card.current, b = chip.current;
      if (!c || !b) return;
      c.style.left = "0px";
      c.style.top = "0px";
      const origin = c.getBoundingClientRect();
      // the book's head with its buttons on their own line (lazarus-desktop-head-cut): under the whole head, so the card hides no button
      const r = b.getBoundingClientRect();
      const head = b.closest<HTMLElement>(".vl-runhead[data-wrap]");
      const anchor = head ? { left: r.left, top: r.top, bottom: head.getBoundingClientRect().bottom } : r;
      const spot = cardSpot(anchor, origin, { width: document.documentElement.clientWidth, height: window.innerHeight });
      c.style.left = `${Math.round(spot.left - origin.left)}px`;
      c.style.top = `${Math.round(spot.top - origin.top)}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, whole]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!chip.current?.contains(t) && !card.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);
  useEscapeLayer(() => setOpen(false), { open, ref: card, focus: false });
  useChipFit(chip);

  if (!label) return null;
  return (
    <>
      <button
        ref={chip}
        type="button"
        className={open ? "server-badge open" : "server-badge"}
        title={whole}
        aria-label={whole}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {/* vellum-head-narrow-names (main s823): the name beside the chip wins. Short of room the text cuts to a few letters,
            then the chip is the icon alone (useChipFit); the card still opens with the whole text. */}
        <Icon name="spark" size={12} className="sb-ico" />
        <span className="sb-text">{label}</span>
      </button>
      {open && (
        <div ref={card} className="settings server-badge-card" role="note" aria-label="Event">
          {whole}
        </div>
      )}
    </>
  );
}

/**
 * vellum-head-narrow-names (main s823): the chip shows its text while the head holds it at its short width (CSS min-width) without
 * overflowing and without cutting the head's name; its icon alone otherwise. Tried in text form on each measure, so a wider screen brings the text back. The book's running head keeps the text always
 * (lazarus-desktop-head-cut, s860): there `useBrandGivesWay` makes room, wrapping the words before it would cut them.
 */
function useChipFit(chip: RefObject<HTMLButtonElement | null>) {
  useLayoutEffect(() => {
    const b = chip.current;
    const head = b?.parentElement;
    if (!b || !head) return;
    if (head.classList.contains("vl-runhead")) {
      b.dataset.fit = "text";
      return;
    }
    const fit = () => {
      b.dataset.fit = "text";
      const over = head.scrollWidth > head.clientWidth + 1 || b.getBoundingClientRect().right > head.getBoundingClientRect().right + 1;
      b.dataset.fit = over || nameCut(head) ? "icon" : "text";
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(head);
    for (const c of Array.from(head.children)) if (c !== b) ro.observe(c);
    return () => ro.disconnect();
  });
}

/**
 * Whether the head's name (the element holding its `.nm-first` word, HeadName.tsx) is cut short by its clipping box, or, for a
 * name that wraps rather than being cut (the phone book's place name, lazarus-first-minute-fixes a), pushed onto a second line.
 */
function nameCut(head: HTMLElement): boolean {
  const name = head.querySelector(".nm-first")?.parentElement;
  if (!name) return false;
  const line = parseFloat(getComputedStyle(name).lineHeight);
  if (line > 0 && name.clientHeight > line * 1.5) return true;
  let clip: HTMLElement | null = name;
  while (clip && clip !== head && getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement;
  if (!clip || clip === head) return false;
  // the name box itself clips (a room name), or its words end past the box that clips them (the character name before race and class)
  if (clip === name) return name.scrollWidth > name.clientWidth + 1;
  return name.getBoundingClientRect().right > clip.getBoundingClientRect().right + 0.5;
}

/** The badge from the server's options: the event's name on the chip, or the sysop's notice without one; its full text holds both, with the event's rates. */
export function EventBadge({ options }: { options: Parameters<typeof boostLabel>[0] & { notice?: string } }) {
  const full = [options.notice, boostLabel(options)].filter(Boolean).join(" · ");
  return <ServerBadge label={options.bannerLabel || options.notice || null} full={full || null} />;
}

/** Whether the server has an event or a notice to show (the badge renders nothing otherwise). */
export function hasEvent(options: { bannerLabel?: string; notice?: string }): boolean {
  return !!(options.bannerLabel || options.notice);
}
