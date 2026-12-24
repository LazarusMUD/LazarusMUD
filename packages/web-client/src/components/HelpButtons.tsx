import type { HelpWhere } from "../help/helpPlace.js";
import { Icon } from "./Icon.js";

export interface HelpButtonsProps {
  onClose: () => void;
  /** Returns to the previous page; absent on the first page (help/helpPlace.ts). */
  onBack?: (() => void) | undefined;
  /** "game": Close, over the game. "account": Back to Characters. */
  from: HelpWhere;
}

/** The buttons at the top and bottom of every Help and Manual page (SYS-platform-beta/help-manual-back-button). */
export function HelpButtons({ onClose, onBack, from }: HelpButtonsProps) {
  return (
    <div className="help-buttons">
      {onBack && (
        <button type="button" className="btn btn-secondary help-back" onClick={onBack}>
          <Icon name="left" size={16} /> Back
        </button>
      )}
      <button type="button" className="btn btn-secondary help-back" onClick={onClose}>
        <Icon name={from === "game" ? "x" : "left"} size={16} /> {from === "game" ? "Close" : "Back to Characters"}
      </button>
    </div>
  );
}

/** A new page starts at its top, whichever box scrolls it: the window, the sheet, or the page itself in the book's leaf. */
export function scrollHelpToTop(page: HTMLElement | null): void {
  window.scrollTo?.(0, 0);
  for (let el: HTMLElement | null = page; el; el = el.parentElement) if (el.scrollTop) el.scrollTop = 0;
}
