/** The Online list: humans first, then every bot, each group in the server's order (owner s507). */
export function humansFirst<T extends { bot?: boolean }>(rows: readonly T[]): T[] {
  return [...rows.filter((p) => !p.bot), ...rows.filter((p) => p.bot)];
}

/** The panel's search field shows once more than this many are online. */
// cap: budget the Who panel's search shows past 12 players, about one screen of rows; owner may raise
export const WHO_SEARCH_MIN = 12;

/** Rows whose name or title contains `q` (case-insensitive); an empty query keeps all. */
export function filterWho<T extends { name: string; title: string }>(rows: readonly T[], q: string): T[] {
  const t = q.trim().toLowerCase();
  return t ? rows.filter((p) => `${p.name} ${p.title}`.toLowerCase().includes(t)) : [...rows];
}
