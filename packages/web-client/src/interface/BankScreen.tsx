import { useQuery } from "./useQuery.js";
import { useEffect, useRef, useState } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { OpenScreen, ScreenEnv } from "./screen.js";
import { currencies } from "@lazarus/automation/model/currency";
import "./bankScreen.css";

/**
 * SYS-platform-beta/v15-bank-screen (v1.5.3 A5; owner s728 Q2 = D, s729 Q1 = A). The balance is the `bankBook` frame: the book(s)
 * the last `bankbook` printed, each balance line shown as printed (the game's coin words). Opening sends `bankbook`; the frame says
 * whether the game answered in a bank (`inBank`: that bank's book, with Deposit and Withdraw) or away (every saved book, the bare
 * form's list, no Deposit or Withdraw). Deposit and Withdraw send the line a player would type (`deposit <copper>`, `withdraw
 * <copper>`: one copper amount, at most nine digits, commands/bank.ts parseAmount), then `bankbook`, so the balance follows at once (owner
 * s729 Q1 = A); the game answers, and refuses, in the terminal as always. Nothing is worked out: no affordability
 * greying, no guessed balance. Opened from the Menu anywhere, or from a Bank key the player put on a bar (never placed for them).
 */
type BankFrame = NonNullable<GameState["bankBook"]>;

// cap: budget nine digits, the most `deposit` / `withdraw` read (commands/bank.ts parseAmount: atol of under 10 characters)
export const AMOUNT_DIGITS = 9;
export const bankbookLine = "bankbook";
export const depositLine = (copper: string): string => `deposit ${copper}`;
export const withdrawLine = (copper: string): string => `withdraw ${copper}`;

/**
 * The amount box's label: the world's word for its copper coin (the login set's first `currencyPlural`, in
 * vanilla), each word's first letter up as a control label; "Copper" when the world sent none (SYS-platform-beta/world-kind-names-client).
 */
export function coinLabel(): string {
  const plural = currencies()[0]?.plural.trim() ?? "";
  return plural ? plural.replace(/(^|\s)(\S)/g, (_m, sp: string, ch: string) => sp + ch.toUpperCase()) : "Copper";
}

/** The amount box's digits as the game will read them: digits only, leading zeros dropped, at most nine; "" = nothing to send. */
export function amountOf(raw: string): string {
  return raw.replace(/\D/g, "").replace(/^0+/, "").slice(0, AMOUNT_DIGITS);
}

/** The lines one press sends: the typed line, then `bankbook` so the balance follows. */
export function pressLines(verb: "deposit" | "withdraw", copper: string): string[] {
  // The new balance comes silently: the coins change, so the screen asks again (client-data-silent).
  return [verb === "deposit" ? depositLine(copper) : withdrawLine(copper)];
}

function Book({ b }: { b: BankFrame["books"][number] }) {
  return (
    <div className="lz-bk-book">
      <span className="lz-bk-name">{b.bank}</span>
      <span className="lz-bk-line">{b.line}</span>
    </div>
  );
}

/**
 * The drawn screen (tests and the fixture draw this). `book`: the frame the screen's own `bankbook` brought (null until it comes).
 * `left`: the player has moved since an in-bank answer, so Deposit and Withdraw no longer apply until the next answer (asked on every move).
 */
export function BankScreenView({ book, left = false, send, phone = false }: {
  book: BankFrame | null;
  left?: boolean;
  send: (line: string) => void;
  phone?: boolean;
}) {
  const [raw, setRaw] = useState("");
  const amount = amountOf(raw);
  const press = (verb: "deposit" | "withdraw") => {
    for (const l of pressLines(verb, amount)) send(l);
    setRaw("");
  };
  const refreshButton = null;
  const coin = coinLabel();
  if (!book) return <div className="lz-bk"><div className="lz-bk-head"><div className="empty">Opening your bank book…</div>{refreshButton}</div></div>;
  if (book.inBank && left) return <div className="lz-bk"><div className="lz-bk-head"><div className="empty">You left the bank</div>{refreshButton}</div></div>;
  if (!book.inBank) {
    return (
      <div className={`lz-bk${phone ? " phone" : ""}`}>
        <div className="lz-bk-head">
          <span className="lz-bk-hint">Deposit and withdraw at a bank</span>
          {refreshButton}
        </div>
        {book.books.length ? book.books.map((b) => <Book key={b.id} b={b} />) : <div className="empty">No bank books yet</div>}
      </div>
    );
  }
  return (
    <div className={`lz-bk${phone ? " phone" : ""}`}>
      <div className="lz-bk-head">
        <Book b={book.books[0]!} />
        {refreshButton}
      </div>
      <form className="lz-bk-move" onSubmit={(e) => e.preventDefault()}>
        <label className="lz-bk-amount">
          <span>{coin}</span>
          <input type="text" inputMode="numeric" autoComplete="off" value={raw} maxLength={AMOUNT_DIGITS + 4} aria-label={`Amount in ${coin}`}
            onChange={(e) => setRaw(e.target.value)} />
        </label>
        <button type="button" className="tbtn" disabled={!amount} title={amount ? `Sends: ${depositLine(amount)}` : undefined} onClick={() => press("deposit")}>
          Deposit
        </button>
        <button type="button" className="tbtn" disabled={!amount} title={amount ? `Sends: ${withdrawLine(amount)}` : undefined} onClick={() => press("withdraw")}>
          Withdraw
        </button>
      </form>
    </div>
  );
}

/**
 * The live Bank: sends `bankbook` once as it opens. A frame already held from before is not this screen's answer (it could be
 * another bank's), so nothing shows until a new one comes. An in-bank answer goes stale once the player moves.
 */
export function BankScreen({ state, send, ws, phone }: ScreenEnv) {
  const before = useRef(state.bankBook);
  // The answer last drawn and the room it came in (idempotent: the same frame keeps its room).
  const answer = useRef<{ book: BankFrame | null; room: string | null }>({ book: null, room: null });
  useQuery(ws, "bankBook", `${state.currentRoomId ?? ""}|${state.copper ?? ""}`);
  const book = state.bankBook !== before.current ? state.bankBook : null;
  if (book !== answer.current.book) answer.current = { book, room: state.currentRoomId };
  const left = !!book?.inBank && answer.current.room !== state.currentRoomId;
  return <BankScreenView book={book} left={left} send={send} phone={phone === true} />;
}

/** The Bank as an open screen (glossary: Bank): the Menu's Bank and a player's Bank key open it. */
export const BANK_SCREEN: OpenScreen = {
  id: "bank",
  title: "Bank",
  body: (env) => <BankScreen {...env} />,
};
