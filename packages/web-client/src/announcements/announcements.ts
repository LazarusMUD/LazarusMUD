/**
 * SYS-platform-beta/admin-announcements: the operator's broadcasts this tab has seen, for the top bar's Notices button.
 * One store per tab: every mounted character hears the same broadcast (same `announce` id), so it is kept once. Kept in
 * memory only; a reload starts empty (the lines stay in each terminal's scrollback).
 */
export interface Announcement {
  id: number;
  text: string;
  /** When this tab received it (ms). */
  at: number;
  /** An answer to a request or bug report: the server's name for it (`RequestAnsweredMessage.mark`). */
  mark?: string;
}

/** The most notices kept; older ones drop off. */
// cap: budget the notice list shows 20 rows; owner may raise
export const NOTICES_MAX = 20;

export interface NoticesState {
  items: readonly Announcement[];
  /** Received since the list was last opened. */
  unread: number;
}

/** The state after a broadcast arrives (unchanged when this id, text and mark are already kept). */
export function addNotice(state: NoticesState, a: Announcement): NoticesState {
  if (state.items.some((x) => x.id === a.id && x.text === a.text && x.mark === a.mark)) return state;
  return { items: [...state.items, a].slice(-NOTICES_MAX), unread: Math.min(state.unread + 1, NOTICES_MAX) };
}

let state: NoticesState = { items: [], unread: 0 };
const listeners = new Set<() => void>();
/** The answers this tab cleared, so one the server had not heard of (cleared while disconnected) does not come back. */
const cleared = new Set<string>();
const answerSenders = new Set<(marks: string[]) => boolean>();
const emit = () => listeners.forEach((l) => l());

export const notices = {
  get: (): NoticesState => state,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  add(a: Announcement): void {
    if (a.mark !== undefined && cleared.has(a.mark)) return;
    const next = addNotice(state, a);
    if (next !== state) { state = next; emit(); }
  },
  markRead(): void {
    if (state.unread) { state = { ...state, unread: 0 }; emit(); }
  },
  /** The player's own clear: the answers in the list are told to the server by the first connected character that can. */
  clear(): void {
    const marks = state.items.flatMap((x) => (x.mark === undefined ? [] : [x.mark]));
    state = { items: [], unread: 0 };
    for (const m of marks) cleared.add(m);
    emit();
    if (marks.length) for (const send of answerSenders) if (send(marks)) break;
  },
  /** The server says they were seen: dropped here, never told back. */
  answersSeen(marks: readonly string[] | null): void {
    const next = dropAnswers(state, marks);
    if (next !== state) { state = next; emit(); }
  },
  wasCleared: (mark: string): boolean => cleared.has(mark),
  /** How a character tells the server what was cleared; false when it is not connected. */
  onAnswersCleared(send: (marks: string[]) => boolean): () => void {
    answerSenders.add(send);
    return () => { answerSenders.delete(send); };
  },
};

/** The state without the answers that were seen on some character of the account (null = all of them); broadcasts and the rest stay. */
export function dropAnswers(state: NoticesState, marks: readonly string[] | null): NoticesState {
  const items = state.items.filter((x) => x.mark === undefined || (marks !== null && !marks.includes(x.mark)));
  if (items.length === state.items.length) return state;
  // The unread are the newest ones: count those that stay.
  const unread = state.items.slice(state.items.length - state.unread).filter((x) => items.includes(x)).length;
  return { items, unread };
}

/** The framed block the terminal draws for a broadcast: a titled rule, the text, a closing rule (ANSI, CRLF lines). */
export function framedAnnouncement(wrapped: string, cols: number): string {
  const width = Math.max(20, Math.min(cols, 60));
  const title = "── Broadcast ";
  const top = title + "─".repeat(Math.max(0, width - title.length));
  const rule = "─".repeat(width);
  const body = wrapped.split("\n").map((l) => `\x1b[1;37m${l}\x1b[0m`).join("\r\n");
  return `\x1b[1;33m${top}\x1b[0m\r\n${body}\r\n\x1b[1;33m${rule}\x1b[0m\r\n`;
}
