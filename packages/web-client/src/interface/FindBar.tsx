import { useEffect, useRef } from "react";
import { Icon } from "../components/Icon.js";
import "./findBar.css";

/**
 * SYS-platform-beta/v15-scrollback-search (Lazarus only): the terminal's find bar. A box, the count ("3 of 12"), Previous,
 * Next and Close. Enter = Next, Shift+Enter = Previous, Escape closes. Owner pick b (s724): a strip across the terminal's foot, over the
 * command line; on a phone it opens from the Menu (pick d), on a desktop also from Ctrl/Cmd+F.
 */

/** Opens the find bar from anywhere (the Menu's Find in Terminal row). */
export const FIND_OPEN_EVENT = "lz-find-open";
export const openFind = () => window.dispatchEvent(new Event(FIND_OPEN_EVENT));

interface FindBarProps {
  query: string;
  label: string;
  none: boolean;
  onQuery(q: string): void;
  onStep(dir: 1 | -1): void;
  onClose(): void;
}

export function FindBar({ query, label, none, onQuery, onStep, onClose }: FindBarProps) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  return (
    <div className="lz-find" role="search" aria-label="Find in Terminal">
      <Icon name="search" size={16} className="lz-find-ico" />
      <input ref={box} type="text" aria-label="Find" placeholder="Find" value={query} spellCheck={false} autoComplete="off"
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); onStep(e.shiftKey ? -1 : 1); }
          else if (e.key === "Escape") { e.preventDefault(); onClose(); }
        }} />
      <span className={`lz-find-count${none ? " none" : ""}`} aria-live="polite">{label}</span>
      <button type="button" className="lz-find-btn" aria-label="Previous" title="Previous (Shift+Enter)" disabled={!query || none} onMouseDown={(e) => e.preventDefault()} onClick={() => onStep(-1)}>
        <Icon name="up" size={16} />
      </button>
      <button type="button" className="lz-find-btn" aria-label="Next" title="Next (Enter)" disabled={!query || none} onMouseDown={(e) => e.preventDefault()} onClick={() => onStep(1)}>
        <Icon name="down" size={16} />
      </button>
      <button type="button" className="lz-find-btn" aria-label="Close Find" title="Close" onClick={onClose}>
        <Icon name="x" size={16} />
      </button>
    </div>
  );
}
