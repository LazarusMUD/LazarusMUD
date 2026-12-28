import { Icon } from "../components/Icon.js";
import type { HelpWhere } from "../help/helpPlace.js";
import { HelpButtons, scrollHelpToTop } from "../components/HelpButtons.js";
import { useEffect, useRef } from "react";
import { WordList } from "../components/ClientWords.js";
import { WithCommands } from "../components/CommandText.js";
import { MANUAL_SECTIONS, manualSection, type ManualBlock, type ManualContext } from "../manual/index.js";

interface ManualPageProps {
  /** The section id; "" for the contents. */
  section: string;
  ctx: ManualContext;
  onSection: (id: string) => void;
  onClose: () => void;
  /** Where the page stands: over the game (Close) or in the account area (Back to Characters, the default). */
  from?: HelpWhere;
  /** Returns to the previous page; absent on the first one. */
  onBack?: (() => void) | undefined;
}

function Block({ b, onSection }: { b: ManualBlock; onSection: (id: string) => void }) {
  switch (b.kind) {
    case "p":
      return <p className="help-para"><WithCommands text={b.text} /></p>;
    case "h":
      return <h2 className="manual-sub">{b.text}</h2>;
    case "list":
      return (
        <ul className="manual-list">
          {b.items.map((t) => <li key={t}><WithCommands text={t} />{b.tags?.[t] ? <span className="manual-tag">{b.tags[t]}</span> : null}</li>)}
        </ul>
      );
    case "devices":
      return (
        <dl className="manual-devices">
          <div><dt>On a Phone</dt><dd><WithCommands text={b.phone} /></dd></div>
          <div><dt>On a Computer</dt><dd><WithCommands text={b.desktop} /></dd></div>
        </dl>
      );
    case "see": {
      const target = manualSection(b.id);
      if (!target) return null;
      return (
        <p className="help-para">
          {b.text}{" "}
          <button type="button" className="help-link" onClick={() => onSection(b.id)}>{target.title}</button>
        </p>
      );
    }
    case "words":
      return <WordList />;
  }
}

/**
 * SYS-platform-beta/client-manual: the app's manual, one page per section, beside the game's Help. The heading says whose it
 * is; the game's own help text is never mixed in.
 */
export function ManualPage({ section, ctx, onSection, onClose, from = "account", onBack }: ManualPageProps) {
  const at = section ? manualSection(section) : undefined;
  const index = at ? MANUAL_SECTIONS.indexOf(at) : -1;
  const prev = index > 0 ? MANUAL_SECTIONS[index - 1] : undefined;
  const next = index >= 0 ? MANUAL_SECTIONS[index + 1] : undefined;

  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollHelpToTop(page.current);
  }, [section]);

  const buttons = <HelpButtons onClose={onClose} onBack={onBack} from={from} />;

  return (
    <div className="help-page manual-page" ref={page}>
      <header className="help-header">
        {buttons}
        <h1>{at ? at.title : "Manual"}</h1>
        <p className="manual-whose">
          {at ? "Client manual. " : ""}How this app works. The game's own help is under Help.
        </p>
      </header>
      <main className="help-body">
        {at ? (
          at.blocks(ctx).map((b, i) => <Block key={i} b={b} onSection={onSection} />)
        ) : (
          <>
            {section && <p className="help-para">That part of the manual is not here. Choose one below.</p>}
            <ul className="help-topics" aria-label="Manual Sections">
              {MANUAL_SECTIONS.map((s) => (
                <li key={s.id}>
                  <button type="button" className="help-topic" onClick={() => onSection(s.id)}>
                    <span className="help-topic-name">{s.title}</span>
                    <span className="help-topic-desc">{s.summary}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {at && (
          <nav className="manual-nav" aria-label="Manual Pages">
            {prev && <button type="button" className="help-link" onClick={() => onSection(prev.id)}><Icon name="left" size={14} /> {prev.title}</button>}
            <button type="button" className="help-link" onClick={() => onSection("")}>Contents</button>
            {next && <button type="button" className="help-link" onClick={() => onSection(next.id)}>{next.title} <Icon name="right" size={14} /></button>}
          </nav>
        )}
      </main>
      <footer className="help-footer">{buttons}</footer>
    </div>
  );
}
