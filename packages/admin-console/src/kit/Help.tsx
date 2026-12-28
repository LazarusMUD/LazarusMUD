// SYS-platform-beta/console-help-popups, redone for console-wording-standard and console-help-four-parts (board 1): every
// card and tile has a ? that opens a popover in fixed, headed parts, always in the same order (copy standard §4):
// What It Does, Where to Get It, Example, If Blank (or If Off), If It Goes Wrong. Only "What It Does" is required; a part
// that does not apply is left out, never filled with filler. The popover ends with one link to its own section of the
// sysop guide (deploy/guide). The guide is the last resort, so the popover is written to be enough on its own.
// `help.test.tsx` checks every entry's guide anchor exists and its parts follow the rules.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export interface HelpEntry {
  /** "What It Does": one or two plain sentences, plus what the card's own buttons do. Required. */
  what: ReactNode;
  /** "Where to Get It": the click path in the service's own words, with › between steps. */
  get?: ReactNode;
  /** The heading for `get` when a plainer one fits the thing ("Get a Token", "Get the Ping URL"). Starts with "Get" or "Where". */
  getTitle?: `Get ${string}` | `Where ${string}`;
  /** "Example": only when the placeholder can't show it (a secret, a long value, a choice's effect). */
  example?: ReactNode;
  /** "If Blank": what stops working, or what it falls back to. */
  blank?: ReactNode;
  /** The heading for `blank` on a switch or a choice ("If Off"), or on a card that needs another card set up first
   *  ("If Not Set Up"). */
  blankTitle?: "If Blank" | "If Off" | "If Not Set Up";
  /** "If It Goes Wrong": the one thing that often goes wrong, and its fix. */
  trouble?: ReactNode;
  /** The guide section's id in deploy/guide/index.html (its anchor ids are a contract). */
  guide: string;
  /** The link's words after "Sysop guide: "; defaults to the card title. */
  guideLabel?: string;
}

/** The popover's parts in their fixed order, with their headings. Exported for the tests. */
export function helpParts(h: HelpEntry): { key: string; title: string; body: ReactNode }[] {
  const parts: { key: string; title: string; body: ReactNode }[] = [{ key: "what", title: "What It Does", body: h.what }];
  if (h.get) parts.push({ key: "get", title: h.getTitle ?? "Where to Get It", body: h.get });
  if (h.example) parts.push({ key: "example", title: "Example", body: h.example });
  if (h.blank) parts.push({ key: "blank", title: h.blankTitle ?? "If Blank", body: h.blank });
  if (h.trouble) parts.push({ key: "trouble", title: "If It Goes Wrong", body: h.trouble });
  return parts;
}

export function HelpButton({ help, about }: { help: HelpEntry; about: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <span className="help-anchor" ref={box}>
      <button type="button" className="help-btn" aria-label={`About ${about}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>?</button>
      {open && (
        <div className="help-pop" id={id} role="dialog" aria-label={`About ${about}`}>
          {helpParts(help).map((p) => (
            <div className={`help-part help-${p.key}`} key={p.key}>
              <h3 className="help-h">{p.title}</h3>
              <div className="help-b">{p.body}</div>
            </div>
          ))}
          <p className="guide-link">
            <a href={`/guide/#${help.guide}`} target="_blank" rel="noopener">Sysop guide: {help.guideLabel ?? about}</a>
          </p>
        </div>
      )}
    </span>
  );
}
