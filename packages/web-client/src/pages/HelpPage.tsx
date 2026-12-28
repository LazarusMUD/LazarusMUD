import type { HelpWhere } from "../help/helpPlace.js";
import { HelpButtons, scrollHelpToTop } from "../components/HelpButtons.js";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { helpBlocks, type HelpBlock } from "./helpText.js";
import type { RealmViewReply } from "../hooks/useGameConnection.js";
import { adviceForTopic, searchHelp, type HelpHit } from "../help/search.js";
import { WithCommands } from "../components/CommandText.js";
import { useHelpIndex } from "../help/useHelpIndex.js";
import { useInterface } from "../interface/mode.js";
import type { ClassAdvice, FaqEntry, HelpSource } from "../help/types.js";

/**
 * SYS-platform-beta/picker-native-views: the picker's Help as its own page (the main menu's H and its help sub-menu, SUBST_HELP,
 * ). The words are the game's help text (ADR-0021: content); the page is the client's: the overview's topic
 * lines become tappable topics, short list lines (a race, a class) become links, hard-wrapped prose reflows, the box art is dropped
 * for native page text (owner s615), and only a genuine table is a table. The topic lives in the URL (`?help=<topic>`), so a phone's
 * back gesture walks back through topics and then to the picker.
 */

/** SUBST_HELP: a line whose first word starts with X leaves the help sub-menu (`toupper(*margv[0]) == 'X'`). */
export function leavesHelp(line: string): boolean {
  return /^x/i.test(line.trim());
}

export { helpBlocks, type HelpBlock } from "./helpText.js";

/** One block as page markup (the words are the game's; see helpText.ts for how the blocks are cut). */
function renderBlock(b: HelpBlock, i: number, onTopic: (t: string) => void) {
  switch (b.kind) {
    case "heading":
      return <h2 key={i} className="help-heading">{b.text}</h2>;
    case "fields":
      return (
        <section key={i} className="help-fields-group">
          {b.title && <h3 className="help-subheading">{b.title}</h3>}
          <dl className="help-fields">
            {b.items.map((f, k) => (
              <div key={k} className={f.value ? "help-field" : "help-field help-field-bare"}>
                <dt>{f.label}</dt>
                {f.value && <dd>{f.value}</dd>}
              </div>
            ))}
          </dl>
        </section>
      );
    case "defs":
      return (
        <dl key={i} className="help-defs">
          {b.items.map((d, k) => (
            <div key={k} className="help-def">
              <dt>{d.term}</dt>
              <dd>{d.dash && <span className="help-dash">- </span>}{d.desc}</dd>
            </div>
          ))}
        </dl>
      );
    case "table":
      return (
        <div key={i} className="help-table-wrap">
          <table className="help-table">
            {b.head && <thead><tr>{b.head.map((c, k) => <th key={k} scope="col">{c}</th>)}</tr></thead>}
            <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    case "chips":
      return <ul key={i} className="help-chips">{b.items.map((c, k) => <li key={k}>{c}</li>)}</ul>;
    case "list":
      return <ul key={i} className="help-list">{b.items.map((c, k) => <li key={k}>{c}</li>)}</ul>;
    case "topics":
      return (
        <ul key={i} className="help-topics">
          {b.items.map((t) => (
            <li key={t.topic}>
              <button type="button" className="help-topic" onClick={() => onTopic(t.topic)}>
                <span className="help-topic-name">{t.topic}</span>
                <span className="help-topic-desc">{t.desc}</span>
              </button>
            </li>
          ))}
        </ul>
      );
    case "links":
      return (
        <ul key={i} className="help-links">
          {b.items.map((l) => (
            <li key={l}>
              <button type="button" className="help-link" onClick={() => onTopic(l)}>{l}</button>
            </li>
          ))}
        </ul>
      );
    default:
      return <p key={i} className="help-para">{b.text}</p>;
  }
}

interface HelpPageProps {
  /** "" = the overview (the menu's H). */
  topic: string;
  fetchHelp: (topic: string) => Promise<RealmViewReply>;
  onTopic: (topic: string) => void;
  onClose: () => void;
  /** The layout fixture: this text instead of a fetch. */
  preview?: string;
  /** Where the page stands: over the game (Close) or in the account area (Back to Characters, the default). */
  from?: HelpWhere;
  /** Returns to the previous page; absent on the first one. */
  onBack?: (() => void) | undefined;
  /** Opens the client manual (SYS-platform-beta/client-manual) at a section ("" = its contents); its entry sits under the overview. */
  onManual?: (section?: string) => void;
  /** The game's help topics for the search (`helpindex`, client-help-unified); without it the search covers the app's text only. */
  fetchIndex?: () => Promise<RealmViewReply>;
}

const TAG_LABEL: Record<HelpHit["tag"], string> = { game: "Game", app: "Client", faq: "FAQ" };

/** Where an FAQ answer or class advice says to read more: a game topic or a manual section. */
function SourceLinks({ sources, onTopic, onManual }: { sources: readonly HelpSource[]; onTopic: (t: string) => void; onManual?: (s: string) => void }) {
  const items = sources.filter((s) => s.kind === "game" || onManual);
  if (items.length === 0) return null;
  return (
    <p className="help-faq-sources">
      Read more:{" "}
      {items.map((s, i) => (
        <span key={i}>
          {i > 0 && ", "}
          <button type="button" className="help-link" onClick={() => (s.kind === "game" ? onTopic(s.topic) : onManual?.(s.id))}>
            {s.kind === "game" ? s.topic : "Manual"}
          </button>
        </span>
      ))}
    </p>
  );
}

/** Under every class's stat advice (owner s650): the advice is a starting point, not a rule. */
export const ADVICE_NOTE = "General advice: spend your points as you like.";

/** An FAQ answer (help-new-player-faq) or a class's stat advice (help-class-stat-advice): the app's words, never the game's. */
function FaqAnswer({ entry, onTopic, onManual }: { entry: FaqEntry | ClassAdvice; onTopic: (t: string) => void; onManual?: (s: string) => void }) {
  return (
    <div className="help-faq-answer">
      {"q" in entry ? (
        <>
          {entry.terminal && <p><b>Type:</b> <WithCommands text={entry.terminal} /></p>}
          {entry.client && <p><b>In the client:</b> {entry.client}</p>}
        </>
      ) : (
        <>
          <p><WithCommands text={entry.advice} /></p>
          {entry.raceNotes && <p><WithCommands text={entry.raceNotes} /></p>}
          <p className="help-advice-note">{ADVICE_NOTE}</p>
        </>
      )}
      <SourceLinks sources={entry.sources} onTopic={onTopic} {...(onManual ? { onManual } : {})} />
    </div>
  );
}

export function HelpPage({ topic, fetchHelp, onTopic, onClose, preview, from = "account", onBack, onManual, fetchIndex }: HelpPageProps) {
  const [reply, setReply] = useState<RealmViewReply | null>(preview !== undefined ? { ok: true, text: preview } : null);
  const [query, setQuery] = useState("");
  /** The results list shows while the player is searching; opening a result hides it and keeps the words in the box. */
  const [searching, setSearching] = useState(false);
  const [openFaq, setOpenFaq] = useState<string | null>(null);
  const { docs, classes, kindNames } = useHelpIndex(preview === undefined ? fetchIndex : undefined, undefined, useInterface() === "lazarus");
  const hits = searching ? searchHelp(docs, query) : [];
  const advice = adviceForTopic(topic, classes, kindNames);

  useEffect(() => {
    if (preview !== undefined) return;
    let live = true;
    setReply(null);
    void fetchHelp(topic).then((r) => {
      if (live) setReply(r);
    });
    return () => {
      live = false;
    };
  }, [topic, fetchHelp, preview]);

  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollHelpToTop(page.current);
    // Search results are not a page: Back (the button's or the browser's) puts them away with the page they covered.
    setSearching(false);
  }, [topic]);

  function openHit(h: HelpHit) {
    if (h.tag === "faq") {
      setOpenFaq((o) => (o === h.title ? null : h.title));
      return;
    }
    setSearching(false);
    if (h.tag === "game") onTopic(h.topic);
    else onManual?.(h.section);
  }

  /** Enter opens the best match. With none, the words go to the game's help prompt as typed (its own answer or refusal). */
  function submit(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (leavesHelp(q)) return onClose();
    if (q === "" || q === "?") {
      setSearching(false);
      return onTopic("");
    }
    const best = searchHelp(docs, q)[0];
    if (best && best.tag !== "faq") return openHit(best);
    if (best) return setOpenFaq(best.title);
    setSearching(false);
    onTopic(q);
  }

  const buttons = <HelpButtons onClose={onClose} onBack={onBack} from={from} />;

  return (
    <div className="help-page" ref={page}>
      <header className="help-header">
        {buttons}
        <h1>{topic ? `Help: ${topic}` : "Help"}</h1>
        <form className="help-search" role="search" onSubmit={submit}>
          <label htmlFor="help-topic">Search Help</label>
          <div className="help-search-row">
            {/* cap: budget a help search of 80 characters, longer than any topic title or FAQ question */}
            <input id="help-topic" type="search" value={query} maxLength={80} autoComplete="off" enterKeyHint="search" placeholder="Try attack, spells, or money" onFocus={() => query.trim() && setSearching(true)} onChange={(e) => {
              setQuery(e.target.value);
              setSearching(e.target.value.trim() !== "");
              setOpenFaq(null);
            }} />
            <button type="submit" className="btn">Search</button>
          </div>
        </form>
        {topic && (
          <button type="button" className="btn btn-secondary help-all" onClick={() => onTopic("")}>
            All Topics
          </button>
        )}
      </header>
      {searching && (
        <section className="help-results" aria-label="Search results">
          {hits.length === 0 ? (
            <p className="help-results-none">No matches. Press <b>Search</b> to ask the game's help.</p>
          ) : (
            <ul>
              {hits.map((h) => (
                <li key={`${h.tag}:${h.title}`}>
                  <button type="button" className="help-result" aria-expanded={h.tag === "faq" ? openFaq === h.title : undefined} onClick={() => openHit(h)}>
                    <span className={`help-tag help-tag-${h.tag}`}>{TAG_LABEL[h.tag]}</span>
                    <span className="help-result-title">{h.title}</span>
                    {h.snippet && h.tag !== "faq" && <span className="help-result-snippet">{h.snippet}</span>}
                  </button>
                  {h.tag === "faq" && openFaq === h.title && <FaqAnswer entry={h.faq} onTopic={(t) => { setSearching(false); onTopic(t); }} {...(onManual ? { onManual: (id: string) => { setSearching(false); onManual(id); } } : {})} />}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <main className="help-body" aria-live="polite" aria-busy={reply === null} hidden={searching}>
        {reply === null ? (
          <p className="help-loading">Loading…</p>
        ) : !reply.ok ? (
          <p className="lobby-delete-error" role="alert">{reply.error}</p>
        ) : (
          helpBlocks(reply.text, { overview: topic === "" }).map((b, i) => renderBlock(b, i, onTopic))
        )}
        {advice && reply?.ok && (
          <section className="help-advice" aria-label="Stat advice">
            <h2 className="help-heading"><span className="help-tag help-tag-faq">FAQ</span> Stat Advice</h2>
            <FaqAnswer entry={advice} onTopic={onTopic} {...(onManual ? { onManual } : {})} />
          </section>
        )}
        {!topic && reply?.ok && onManual && (
          <section className="help-manual" aria-label="Manual">
            <p>This is the game's own help. The search covers the Manual too.</p>
            <button type="button" className="btn btn-secondary help-all" onClick={() => onManual("")}>Open the Manual</button>
          </section>
        )}
      </main>
      <footer className="help-footer">{buttons}</footer>
    </div>
  );
}
