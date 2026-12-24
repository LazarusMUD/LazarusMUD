import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon.js";
import { fitActions, fitLine, pinnedItems, REASON_STUB, type LineAction, type LineItem, type StatusLineModel } from "./statusModel.js";

/** What each button does; Resume returns why it can't (not on the path, no room known), shown on the line. */
export type LineHandlers = Partial<Record<LineAction, () => string | null | void>>;

export interface LineButton {
  label: string;
  primary?: boolean;
  /** Shown greyed with this as its title (an empty autopilot bank). */
  disabledWhy?: string;
  title?: string;
}

/** The shipped chips' names (glossary §6: Stop Trip / Stop Loop / Stop Path, Resume Run, Step Back, Close). */
export function buttonFor(a: LineAction, o: { loop: boolean; autopilotEmpty?: string }): LineButton {
  switch (a) {
    case "travel-stop": return { label: o.loop ? "Stop Loop" : "Stop Trip" };
    case "travel-autopilot": return { label: "Autopilot", disabledWhy: o.autopilotEmpty };
    case "travel-resume":
    case "path-resume": return { label: "Resume Run", primary: true, title: "Continue from this room, same lap count" };
    case "travel-step-back": return { label: "Step Back", title: "Stop the run and go back one room" };
    case "path-stop": return { label: "Stop Path" };
    case "rec-save": return { label: "Save Path", primary: true };
    case "rec-cancel": return { label: "Cancel Recording" };
    case "travel-close":
    case "path-close":
    case "combat-close": return { label: "Close" };
  }
}

const isClose = (a: LineAction) => a.endsWith("-close");

function Item({ item, squeeze, maxWidth }: { item: LineItem; squeeze?: boolean; maxWidth?: number }) {
  return (
    <span className="sl-item" data-squeeze={squeeze ? "1" : undefined} data-alert={item.alert ? "1" : undefined} data-reason={item.reason ? "1" : undefined} style={maxWidth === undefined ? undefined : { maxWidth }} title={item.alert?.title ?? item.full ?? (squeeze || maxWidth !== undefined ? [item.lead, item.text].filter(Boolean).join(" ") : undefined)}>
      {item.dot && <span className="sl-dot" data-dot={item.dot} aria-hidden="true" />}
      <span className="sl-tx">
        {item.lead && <b>{item.lead}</b>}
        {item.lead && item.text ? " " : ""}
        {item.text}
      </span>
    </span>
  );
}

/**
 * P28g: the one status line under the command line (statusLine.ts says what; this lays it out). The items fill the row; the
 * ones that don't fit drop from the end into "+N more", whose title lists them and whose press opens the line to show all of
 * them (the line grows; nothing is laid over the game text). Buttons that don't fit go the same way, lowest priority first
 * (`fitActions`, owner s699 option A; Stop never moves); opened, the line shows them after the items. Widths come from a hidden
 * copy of every item and button, so the fit never flickers through a half-laid-out frame.
 */
export function StatusLine({ model, on, button }: { model: StatusLineModel; on: LineHandlers; button: (a: LineAction) => LineButton }) {
  const line = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  // which items show (fitLine); null = all, before the first fit
  const [shown, setShown] = useState<boolean[] | null>(null);
  // the reason's share of the row: what the other shown items leave, never under its stub
  const [reasonW, setReasonW] = useState<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [moved, setMoved] = useState<LineAction[]>([]);
  const [why, setWhy] = useState<string | null>(null);
  const [wrap, setWrap] = useState(false);
  const items: LineItem[] = why && model.items[0] ? [model.items[0], { key: "why", text: why }, ...model.items.slice(1)] : model.items;
  const sig = items.map((i) => `${i.key}|${i.lead ?? ""}|${i.text ?? ""}`).join("\n") + "\n" + model.actions.join(",");

  // A new reason (or a new state) clears Resume's "why".
  useLayoutEffect(() => setWhy(null), [model.tone, model.items[0]?.lead]);

  useLayoutEffect(() => {
    const fit = () => {
      const r = row.current, m = measure.current;
      if (!r || !m) return;
      const widths = [...m.querySelectorAll<HTMLElement>(":scope > .sl-item")].map((e) => e.getBoundingClientRect().width);
      const moreEl = m.querySelector<HTMLElement>(":scope > .sl-more");
      const moreW = moreEl ? moreEl.getBoundingClientRect().width + parseFloat(getComputedStyle(moreEl).marginLeft || "0") : 0;
      // what stays, most important first: the pinned items, the warnings, Auto-Combat's state, steps left, the plain items (fitLine)
      const mask = fitLine(items, widths, r.clientWidth, moreW);
      setShown((prev) => (prev && prev.join() === mask.join() ? prev : mask));
      const others = widths.reduce((t, w, i) => t + (mask[i] && !items[i]?.reason ? w : 0), 0) + (mask.every(Boolean) ? 0 : moreW);
      setReasonW(items.some((it, i) => it.reason && mask[i]) ? Math.max(REASON_STUB, Math.floor(r.clientWidth - others)) : undefined);
      const keptW = widths.reduce((t, w, i) => t + (items[i]?.keep && mask[i] ? w : 0), 0);
      const l = line.current;
      if (!l) return;
      const ls = getComputedStyle(l);
      const inner = l.clientWidth - parseFloat(ls.paddingLeft || "0") - parseFloat(ls.paddingRight || "0");
      // Buttons on their own row (a narrow line wraps) get the whole width; beside the items they leave the first item a
      // readable stub, a danger warning beside it its own, and the "+N More".
      // In the Lazarus book (`.vl-status`) the place name is never cut (lazarus-book-run-line-place-cut, as the head): the buttons
      // leave the first item, a danger warning and the kept items their whole width; when even Stop doesn't fit beside them,
      // the buttons take their own row (data-wrap) and the items wrap inside theirs (vellum.css), never ending in "…".
      const whole = !!l.closest(".vl-status");
      const stub = (w: number) => (whole ? w : Math.min(w, 120));
      const beside = inner - parseFloat(ls.columnGap || "0") - moreW - stub(widths[0] ?? 0) - pinnedItems(items).reduce((t, i) => t + (i === 0 ? 0 : items[i]?.reason ? Math.min(widths[i] ?? 0, REASON_STUB) : stub(widths[i] ?? 0)), 0) - (whole ? keptW : 0);
      const bw = [...m.querySelectorAll<HTMLElement>(":scope > .sl-mbtn > button")].map((e) => e.getBoundingClientRect().width);
      const acts = l.querySelector<HTMLElement>(":scope > .sl-acts");
      const gap = acts ? parseFloat(getComputedStyle(acts).columnGap || "0") || 0 : 6;
      const used = (kept: LineAction[]) => kept.reduce((t, a) => t + (bw[model.actions.indexOf(a)] ?? 0), 0) + gap * Math.max(0, kept.length - 1);
      const sideBySide = fitActions(model.actions, bw, beside, gap);
      // a narrow line already wraps its buttons by itself (the @container rule in layout.css), not by our data-wrap
      const cssWrap = ls.flexWrap === "wrap" && l.dataset.wrap !== "1";
      const ownRow = whole && !cssWrap && model.actions.length > 0 && used(sideBySide.kept) > beside;
      setWrap(ownRow);
      const next = ownRow || cssWrap ? fitActions(model.actions, bw, inner, gap).moved : sideBySide.moved;
      setMoved((prev) => (prev.join() === next.join() ? prev : next));
    };
    fit();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    if (row.current) ro?.observe(row.current);
    if (line.current) ro?.observe(line.current);
    // The measuring copy resizes when the web fonts land (the row doesn't), so a fit made with the fallback font is redone.
    if (measure.current) ro?.observe(measure.current);
    let live = true;
    void document.fonts?.ready.then(() => { if (live) fit(); });
    return () => { live = false; ro?.disconnect(); };
  }, [sig]);

  const fitted = shown && shown.length === items.length ? shown : items.map(() => true);
  const all = open || fitted.every(Boolean);
  const visible = open ? items.filter((it) => !it.full) : all ? items : items.filter((_, i) => fitted[i]);
  // only the pinned items left: they shrink with an ellipsis
  const squeezed = !all && visible.every((it) => pinnedItems(items).some((i) => items[i] === it));
  const away = moved.filter((a) => model.actions.includes(a));
  const kept = model.actions.filter((a) => !away.includes(a));
  const hidden = items.length - visible.length + away.length;
  const rest = [...items.filter((i) => !visible.includes(i)).map((i) => [i.lead, i.text].filter(Boolean).join(" ")), ...away.map((a) => button(a).label)].join(" · ");

  const btn = (a: LineAction, onPress = true) => {
    const b = button(a);
    const press = onPress ? () => {
      const r = on[a]?.();
      if (typeof r === "string") setWhy(r);
    } : undefined;
    return isClose(a) ? (
      <button key={a} type="button" className="tbtn sl-btn sl-x" aria-label="Close" onClick={press} tabIndex={onPress ? undefined : -1}>
        <Icon name="x" size={16} />
      </button>
    ) : (
      <button key={a} type="button" className={`tbtn sl-btn${b.primary ? " primary" : ""}`} disabled={!!b.disabledWhy} title={b.disabledWhy ?? b.title} onClick={press} tabIndex={onPress ? undefined : -1}>
        {a === "travel-step-back" && <Icon name="left" size={12} />}
        {b.label}
      </button>
    );
  };

  return (
    <div className="status-line" ref={line} data-tone={model.tone} data-acts={!model.actions.length ? undefined : model.actions.every(isClose) ? "x" : "1"} data-open={open ? "1" : undefined} data-wrap={wrap ? "1" : undefined} role="status">
      <div className="sl-items" ref={row}>
        {visible.map((it, i) => (
          <Fragment key={it.key}>
            <Item item={it} squeeze={squeezed && !it.reason} maxWidth={it.reason && !open ? reasonW : undefined} />
          </Fragment>
        ))}
        {open && away.map((a) => btn(a))}
        {(hidden > 0 || open) && (
          <button type="button" className="sl-more" title={open ? undefined : rest} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Show Fewer" : `+${hidden} More`}
          </button>
        )}
      </div>
      {kept.length > 0 && <div className="sl-acts">{kept.map((a) => btn(a))}</div>}
      <div className="sl-measure" ref={measure} aria-hidden="true">
        {items.map((it) => <Item key={it.key} item={it} />)}
        <span className="sl-more">{[...items, ...model.actions].map((_, n) => <span key={n}>+{n + 1} More</span>)}</span>
        {model.actions.map((a) => <span key={a} className="sl-mbtn">{btn(a, false)}</span>)}
      </div>
    </div>
  );
}
