import { useState } from "react";
import { belowBars, MAX_SETS, type Bar, type Bars } from "./bars.js";
import { addFromCode, codeFits, codeKeyDoes, codeKeys, readShareCode, shareCodeOf } from "./shareCode.js";
import { KIND_NAMES } from "./slotKinds.js";

/**
 * SYS-platform-beta/v15-bar-sets-pages slice 1 (main s730): pasting a bar's share code. The box only reads: every key the code
 * holds shows with its full lines, and the keys are added (as a new bar, a new Bar Set, or more pages on a bar) only when the player
 * presses Add Keys. Nothing is sent on paste; a pasted key acts only when the player presses it later, like any key.
 */
export function SharePaste({ bars, update, names, onDone }: { bars: Bars; update(next: Bars): void; names: Map<string, string>; onDone(): void }) {
  const [text, setText] = useState("");
  const [to, setTo] = useState<string>("new");
  const read = text.trim() ? readShareCode(text) : null;
  const pages = read?.ok ? read.pages : null;
  const targets: { id: string; name: string }[] = [
    { id: "new", name: "A new bar" },
    { id: "set", name: "A new Bar Set" },
    ...bars.bars.map((b) => ({ id: b.id, name: `More pages on ${names.get(b.id)}` })),
  ];
  const fits = pages ? codeFits(bars, pages, to) : false;
  return (
    <form className="lz-code" aria-label="Paste Share Code" onSubmit={(e) => { e.preventDefault(); if (pages && fits) { update(addFromCode(bars, pages, to)); onDone(); } }}>
      <label className="lz-code-box">
        <span>Paste a bar's share code</span>
        <textarea value={text} rows={2} spellCheck={false} autoComplete="off" onChange={(e) => setText(e.target.value)} />
      </label>
      {read && !read.ok && <p className="lz-code-why hint" role="alert">{read.why}</p>}
      {pages && (
        <>
          <p className="lz-code-note hint">Check each key: a press sends these lines</p>
          <ol className="lz-code-keys">
            {codeKeys(pages).map(({ page, slot, key }) => {
              const d = codeKeyDoes(key);
              return (
                <li key={`${page}.${slot}`}>
                  <span className="lz-code-where">{pages.length > 1 ? `Page ${page}, slot ${slot}` : `Slot ${slot}`}</span>
                  <span className="lz-code-label">{key.label}</span>
                  <span className="lz-code-kind">{KIND_NAMES[key.kind ?? "line"]}</span>
                  {"lines" in d ? <span className="lz-code-lines">{d.lines.map((l, i) => <code key={i}>{l}</code>)}</span> : <span className="lz-code-does">{d.does}</span>}
                </li>
              );
            })}
          </ol>
          <div className="lz-code-go">
            <label>Add as
              <select value={to} onChange={(e) => setTo(e.target.value)}>
                {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <button type="submit" className="lz-bar-tool" disabled={!fits}>Add Keys</button>
            {!fits && <span className="hint">{to === "new" ? "No room for another bar" : to === "set" ? `Up to ${MAX_SETS} Bar Sets` : "Too many pages for that bar"}</span>}
          </div>
        </>
      )}
      <div className="lz-code-go">
        <button type="button" className="lz-bar-tool" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

/** Copy Share Code (a picked bar's tools): to the clipboard, or shown to select by hand where the clipboard is refused. */
export function CopyCode({ bar, name }: { bar: Bar; name: string }) {
  const code = shareCodeOf(bar);
  const [shown, setShown] = useState<"copied" | "show" | null>(null);
  if (!code) return null;
  const copy = () => {
    navigator.clipboard?.writeText(code).then(() => setShown("copied"), () => setShown("show")) ?? setShown("show");
  };
  return (
    <>
      <button type="button" className="lz-bar-tool" title={`Copy as a code to share`} onClick={copy}>Copy Share Code</button>
      {shown === "copied" && <span className="hint" role="status">Copied</span>}
      {shown === "show" && <input className="lz-code-out" readOnly value={code} aria-label={`${name} share code`} onFocus={(e) => e.currentTarget.select()} />}
    </>
  );
}
