// SYS-platform-beta/console-option-search (owner s669; picks s750: A box in the top bar on every page, a magnifier
// button on a phone, the / key; A results show the name then where it is; A a steady outline and a Found tag until the
// next click). The box searches every fixed card, every Server › Settings field and every game option (lib/option-search),
// opens the page, unfolds the option's topic, scrolls to it and marks it.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, cliAs } from "../lib/api";
import { hasEditor, isAddonsState } from "../lib/server-addons";
import { arrOf, isQueued, opt, parsedAs, shape } from "../lib/reply";
import { cardEntries, optionEntries, search, settingEntries, type SearchEntry, type SearchHit, type WhereOf } from "../lib/option-search";
import { isGameOption, type GameOption } from "../lib/server-options";
import { loadSettings, settingsNow } from "../pages/server/settings/pending";
import { SETTINGS_PAGES } from "../pages/server/settings/Settings";
import { Icon } from "../kit/Icon";
import { GROUP_TITLES, pageFor } from "./pages";
import { go } from "./router";

/** "Group › Page" as the nav reads, and "› Sub-page" under Server › Settings. */
export const whereOf: WhereOf = (route) => {
  const { page, sub } = pageFor(route);
  const group = GROUP_TITLES[page.group];
  const parts = [...(group ? [group] : []), page.title];
  if (page.path === "/server/settings") parts.push((SETTINGS_PAGES.find((p) => p.slug === sub?.split("/")[0]) ?? SETTINGS_PAGES[0]!).title);
  return parts.join(" › ");
};

/** The live part of the catalogue: settings and options are read the first time the box gets the cursor. */
let options: GameOption[] | undefined;
let editorInstalled = false;
let reading: Promise<void> | null = null;
function readLive(): Promise<void> {
  reading ??= Promise.all([
    loadSettings(),
    api(isAddonsState, "/api/addons").then((s) => { editorInstalled = hasEditor(s); }).catch(() => { /* no builders' settings in the results */ }),
    cliAs(isQueued, "options").then((r) => {
      const j = parsedAs(r?.result, shape({ options: opt(arrOf(isGameOption)) }), "options");
      if (j && j.options) options = j.options;
    }).catch(() => { /* the cards and settings still search */ }),
  ]).then(() => undefined).finally(() => { if (!options) reading = null; });
  return reading;
}

/** The element the mark goes on: a settings field's whole row, not its input. */
const markOf = (el: HTMLElement): HTMLElement => (el.matches("input, select, textarea") ? (el.closest<HTMLElement>(".field") ?? el) : el);

let clearMark: (() => void) | null = null;
/** Open the entry's page, unfold what hides it, scroll to it and mark it until the next click anywhere. */
export function reveal(e: SearchEntry): void {
  clearMark?.();
  go(e.route, e.target, (el) => {
    for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
    const m = markOf(el);
    m.classList.add("found");
    const off = () => { m.classList.remove("found"); document.removeEventListener("pointerdown", off, true); clearMark = null; };
    clearMark = off;
    // after this click's own pointer events, so the pick that opened it does not clear it
    setTimeout(() => { if (clearMark === off) document.addEventListener("pointerdown", off, true); }, 0);
  });
}

/** The typed words picked out in `text`. */
function picked(text: string, typed: string): ReactNode {
  const ws = typed.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!ws.length) return text;
  const re = new RegExp(`(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
}

export function SearchBox() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false); // the results list
  const [phone, setPhone] = useState(false); // the box opened across the bar on a phone
  const [at, setAt] = useState(0);
  const [, bump] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // the / key puts the cursor in the box, unless the sysop is typing somewhere
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true']")) return;
      e.preventDefault();
      setPhone(true);
      requestAnimationFrame(() => input.current?.focus());
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    if (!open && !phone) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) { setOpen(false); setPhone(false); } };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open, phone]);

  const live = settingsNow();
  const entries = useMemo(
    () => [...cardEntries(whereOf), ...settingEntries(live ?? undefined, whereOf, editorInstalled), ...optionEntries(options, whereOf)],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live, options],
  );
  const hits: SearchHit[] = useMemo(() => search(entries, q), [entries, q]);
  const shown = open && q.trim() !== "";

  const pick = (h: SearchHit) => {
    setOpen(false); setPhone(false); setQ("");
    input.current?.blur();
    reveal(h.entry);
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setAt((a) => Math.min(a + 1, hits.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { const h = hits[at]; if (h) { e.preventDefault(); pick(h); } }
    else if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else { setOpen(false); setPhone(false); input.current?.blur(); } }
  };

  return (
    <div className={`search${phone ? " phone-open" : ""}`} ref={box}>
      <button type="button" className="search-btn" aria-label="Search the console" aria-expanded={phone}
        onClick={() => { setPhone(true); requestAnimationFrame(() => input.current?.focus()); }}>
        <Icon name="search" size={20} />
      </button>
      <div className="search-field">
        <Icon name="search" size={15} />
        <input ref={input} type="search" role="combobox" aria-label="Search the console" aria-expanded={shown} aria-controls="search-results"
          aria-autocomplete="list" aria-activedescendant={shown && hits[at] ? `search-hit-${at}` : undefined}
          placeholder="Search settings" autoComplete="off" spellCheck={false} value={q}
          onFocus={() => { setOpen(true); void readLive().then(() => bump((n) => n + 1)); }}
          onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }} onKeyDown={onKey} />
        <kbd className="search-key" aria-hidden="true">/</kbd>
      </div>
      {shown && (
        <div className="search-results" id="search-results" role="listbox" aria-label="Search results">
          {hits.length === 0 && <div className="search-none">No setting matches that.</div>}
          {hits.map((h, i) => (
            <div key={`${h.entry.route}#${h.entry.target}`} id={`search-hit-${i}`} role="option" aria-selected={i === at}
              className={`search-hit${i === at ? " on" : ""}`} onPointerDown={(e) => e.preventDefault()} onMouseEnter={() => setAt(i)} onClick={() => pick(h)}>
              <b>{picked(h.entry.name, q)}</b>
              <small>{picked(h.entry.where, q)}</small>
              {h.excerpt && <small className="search-help">{picked(h.excerpt, q)}</small>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
