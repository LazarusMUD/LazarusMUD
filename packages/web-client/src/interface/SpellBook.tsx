import { useQuery } from "./useQuery.js";
import { useEffect, useId, useState } from "react";
import type { SpellBookRow } from "@lazarus/protocol/messages";
import type { SpellBookFrame } from "../stream/spellBook.js";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { AskList, closeAsk, askOf, openAsk, useAsk } from "./askList.js";
import { bookPress, type SlotFacts } from "./slotKinds.js";
import { helpWhere, useHelp } from "./helpTarget.js";
import { useNameCard } from "./ItemCard.js";
import type { OpenScreen, ScreenEnv } from "./screen.js";
import { fillSource, spellFill, useEndsUndoOnClose } from "./dragFill.js";
import { ownerOf } from "../actions/layout.js";
import "./spellBook.css";

/**
 * SYS-platform-beta/v15-spellbook-screen (A4; owner s698 D1 C: the Spell Book sends its command on open, so the list prints in
 * the terminal as typed). Drawn only from the `spellBook` frame: each row is one the last `spells` (a Kai: `powers`) printed,
 * in its order, with its level, cost (Mana, or Kai for powers, as the list's header names it), short name and name. Nothing
 * else about a spell is shown. Cast sends the spell as a Spell slot aims it, or opens the same list of who when the spell can go on
 * another player (SYS-platform-beta/spellbook-cast-choose-target, `bookPress`); greyed, it says why (hover, focus or a tap). The book is asked for silently (`query`, client-data-silent), never typed.
 */

/** The command that prints this character's list: a Kai's is `powers` (the `self` push's pool), everyone else's `spells`. */
export const listCommand = (poolLabel: string | null): "spells" | "powers" => (poolLabel === "KAI" ? "powers" : "spells");

/** The cost column's name, as the list's header prints it. */
export const costLabel = (kind: SpellBookFrame["kind"]): string => (kind === "powers" ? "Kai" : "Mana");

function CastButton({ row, state, send, phone = false }: { row: SpellBookRow; state: SlotFacts["state"]; send: (l: string) => void; phone?: boolean }) {
  const owner = ownerOf(state.characterName ?? "");
  const help = useHelp(owner);
  const press = bookPress(row.short, state, { name: help.name, where: helpWhere(help, gameNow()) });
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const at = `spells:${useId()}`;
  const asking = useAsk(owner);
  const open = asking?.key === at;
  // The list goes with its button: the book closed, or a row gone, must not leave its number keys picking unseen.
  useEffect(() => () => { if (askOf(owner)?.key === at) closeAsk(owner); }, [owner, at]);
  const why = useNameCard();
  const does = press.does;
  return (
    <>
    <button
      ref={setButton}
      {...(press.dim !== null ? why.props : {})}
      type="button"
      className="tbtn"
      aria-label={`Cast ${row.name}`}
      aria-disabled={does === null}
      aria-description={press.dim ?? undefined}
      aria-haspopup={does && "ask" in does ? "menu" : undefined}
      aria-expanded={does && "ask" in does ? open : undefined}
      title={does && "send" in does ? `Sends: ${does.send}` : does ? "Choose who to cast it on" : undefined}
      onClick={(e) => {
        if (!does) why.props.onClick(e);
        else if ("send" in does) send(does.send);
        else if (open) closeAsk(owner);
        else if ("ask" in does) openAsk(owner, at, does.ask);
      }}
    >
      Cast
    </button>
    {press.dim !== null && why.over({ title: row.name, rows: [{ k: "", v: press.dim }] })}
    {open && <AskList owner={owner} at={at} choices={asking.choices} send={send} touch={phone} row={button} />}
    </>
  );
}

/** The drawn screen (tests and the fixture draw this). */
export function SpellBookView({
  book,
  state,
  send,
  phone,
}: {
  book: SpellBookFrame | null;
  state: SlotFacts["state"];
  send: (line: string) => void;
  phone?: boolean;
}) {
  if (!book) return <div className="empty">Opening your Spell Book…</div>;
  const cost = costLabel(book.kind);
  return (
    <div className="lz-sb">
      <div className="lz-sb-head">
        <span className="lz-sb-count">{book.rows.length === 1 ? "1 spell" : `${book.rows.length} spells`}</span>
      </div>
      <div className="lz-sb-body">
        {book.rows.length === 0 ? (
          <div className="empty">Your Spell Book is empty</div>
        ) : phone ? (
          <ul className="list lz-sb-list">
            {book.rows.map((r, i) => (
              // v15-bar-drag-to-fill: hold a row, then slide it onto a key below.
              <li key={i} className="lz-fill-src" {...fillSource(spellFill(r.short), "spells")}>
                <span className="lz-sb-cell">
                  <span className="nm">{r.name}</span>
                  <small>
                    Level {r.level} · {cost} {r.cost} · {r.short}
                  </small>
                </span>
                <CastButton row={r} state={state} send={send} phone />
              </li>
            ))}
          </ul>
        ) : (
          <table className="lz-sb-table">
            <thead>
              <tr>
                <th scope="col">Level</th>
                <th scope="col">{cost}</th>
                <th scope="col">Short</th>
                <th scope="col">Name</th>
                <th scope="col" aria-label="Cast" />
              </tr>
            </thead>
            <tbody>
              {book.rows.map((r, i) => (
                <tr key={i} className="lz-fill-src" title="Drag onto a key to put it there" {...fillSource(spellFill(r.short), "spells")}>
                  <td className="num">{r.level}</td>
                  <td className="num">{r.cost}</td>
                  <td className="sh">{r.short}</td>
                  <td>{r.name}</td>
                  <td>
                    <CastButton row={r} state={state} send={send} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/** The live Spell Book: sends `spells` (a Kai: `powers`) once as it opens, then shows the latest frame. */
export function SpellBookScreen({ state, send, ws, phone }: ScreenEnv) {
  useQuery(ws, "spellBook", String(state.level ?? ""));
  useEndsUndoOnClose(ownerOf(state.characterName ?? ""), "spells");
  return <SpellBookView book={state.spellBook} state={state} send={send} phone={phone} />;
}

/** The Spell Book as an open screen (glossary: Spell Book). */
export const SPELL_BOOK_SCREEN: OpenScreen = { id: "spells", title: "Spell Book", body: (env) => <SpellBookScreen {...env} /> };
