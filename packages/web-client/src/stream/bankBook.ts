import type { BankBookMessage } from "@lazarus/protocol/messages";

export type BankBookFrame = Omit<BankBookMessage, "type">;

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/**
 * SYS-platform-beta/v15-bank-frame: the engine's `bankBook` frame (the book(s) `bankbook` just printed), read defensively. A book
 * missing its bank's name, number or balance is not a book. An away frame may hold no book at all (the bare `bankbook` printed
 * none: the screen says so); otherwise a frame with none left is not a frame (null), so the Bank screen keeps the last good one and
 * never shows a half-read balance.
 */
export function parseBankBook(raw: unknown): BankBookFrame | null {
  const m = raw as Record<string, unknown> | null;
  if (!m || !Array.isArray(m.books)) return null;
  const books = m.books.flatMap((b: unknown) => {
    const o = b as Record<string, unknown> | null;
    return o && typeof o.bank === "string" && o.bank && isCount(o.id) && isCount(o.copper) && typeof o.line === "string"
      ? [{ bank: o.bank, id: o.id, copper: o.copper, line: o.line }]
      : [];
  });
  const inBank = m.inBank === true;
  if (books.length) return { inBank, books };
  return !inBank && m.books.length === 0 ? { inBank, books } : null;
}
