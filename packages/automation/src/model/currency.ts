/**
 * The game's coin names, one source for every reader of coin text (`SYS-platform-beta/client-usrcurnm-name`).
 *
 * The four lower currencies have fixed names (engine `commands/currency.ts`, `currnames[]` / `currname1[]`), read from the
 * login set (client-originals-currency-names). The fifth is
 * the sysop's USRCURNM option ("runic coins" by default), the same text for one coin or many ("1 runic coins"). The engine
 * sends it in `serverOptions` (`currencyName`) and the stream tap sets it here, so the ground list, the loot plan, the
 * coin buttons and the Pack read a renamed currency by its name. It is server-wide, so it lives at module level.
 */
import { formatToRegExp, fromOriginals, roleList } from "./originals.js";

export type Denomination = "copper" | "silver" | "gold" | "platinum" | "runic";

export const DEFAULT_CURRENCY_NAME = "runic coins";

let runicName = DEFAULT_CURRENCY_NAME;

/** Set the fifth currency's name (from `serverOptions`); an empty or missing name is the default. */
export function setCurrencyName(name: unknown): void {
  runicName = typeof name === "string" && name.trim() ? name.trim() : DEFAULT_CURRENCY_NAME;
}

export function currencyName(): string {
  return runicName;
}

interface Currency {
  key: Denomination;
  singular: string;
  plural: string;
  /** The word a monster's loot line uses (the coin-drop line); the fifth uses its whole name. */
  short: string;
}

const FIXED_KEYS = ["copper", "silver", "gold", "platinum"] as const;

/**
 * client-originals-currency-names (ADR-0040 rule 4): the four fixed names from the login set (roles `currencySingular`,
 * `currencyPlural`), and each one's loot-line word from that tier's `moneyDrop` line (the text the four lines do not share). A
 * name the world did not send is empty: that currency matches nothing (never a guess).
 */
const fixedCurrencies = fromOriginals((): readonly Currency[] => {
  const plural = roleList("currencyPlural");
  const singular = roleList("currencySingular");
  const shorts = dropWords(roleList("moneyDrop").slice(0, FIXED_KEYS.length));
  return FIXED_KEYS.map((key, i) => ({ key, singular: singular[i] ?? "", plural: plural[i] ?? "", short: shorts[i] ?? "" }));
});

/** The word each fixed loot line names its coins by: the line less its leading conversion and the tail all four share. */
function dropWords(lines: readonly (string | undefined)[]): (string | undefined)[] {
  if (lines.length === 0 || lines.some((l) => !l?.startsWith("%s "))) return [];
  const bodies = lines.map((l) => l!.trim().slice(3));
  let tail = bodies[0]!;
  for (const b of bodies) while (!b.endsWith(tail)) tail = tail.slice(1);
  return bodies.map((b) => b.slice(0, b.length - tail.length).trim() || undefined);
}

/** Each tier's loot line as an anchored RegExp (copper .. runic), or null where the world did not send it. */
const dropLines = fromOriginals((): (RegExp | null)[] =>
  roleList("moneyDrop").map((l) => (l ? new RegExp(`^${formatToRegExp(l.trim())}$`) : null)),
);

/** copper .. runic, in the DLL's table order (`currnames[]`, CUR_COPPER 0 .. CUR_RUNIC 4). */
export function currencies(): readonly Currency[] {
  return [...fixedCurrencies(), { key: "runic", singular: runicName, plural: runicName, short: runicName }];
}

/** The ground list's name for `n` coins (engine `properCurrencyName`): singular for exactly 1; empty when the world did not send it. */
export function coinName(n: number, key: Denomination): string {
  const c = currencies().find((x) => x.key === key)!;
  return n === 1 ? c.singular : c.plural;
}

/** Engine `ljnsame`: `typed` is a prefix of `name` starting at one of its words. */
function ljnsame(typed: string, name: string): boolean {
  const t = typed.toLowerCase();
  const n = name.toLowerCase();
  if (!t || !n) return false;
  let i = 0;
  for (;;) {
    if (n.startsWith(t, i)) return true;
    while (i < n.length && n[i] !== " ") i++;
    while (i < n.length && n[i] === " ") i++;
    if (i >= n.length) return false;
  }
}

/** Engine `matchCurrencyName`: the first currency whose plural name `word` word-prefix-matches. */
export function matchCurrency(word: string): Denomination | null {
  return currencies().find((c) => ljnsame(word, c.plural))?.key ?? null;
}

/**
 * The shortest word `get <n> <word>` takes for this currency: a prefix of one of the name's words that the game matches to
 * it and not to an earlier currency ("r" for runic coins, "c" for copper). Null when every word of the name loses to an
 * earlier currency (a sysop name "gold" can't be picked up by name).
 */
export function getWord(key: Denomination): string | null {
  const words = currencies().find((c) => c.key === key)!.plural.split(/\s+/).filter(Boolean);
  const longest = Math.max(0, ...words.map((w) => w.length));
  for (let len = 1; len <= longest; len++) {
    for (const w of words) {
      if (w.length < len) continue;
      const p = w.slice(0, len).toLowerCase();
      if (matchCurrency(p) === key) return p;
    }
  }
  return null;
}

const COUNT_RE = /^(\d+)\s+(.+)$/;

/** A pack entry's name (count already split off) that is coins, not an item:, or the server's runic name. */
export function isCurrencyName(name: string): boolean {
  return coinEntry(name) !== null || coinEntry(`2 ${name}`) !== null;
}

/** A ground or pack entry that is coins (a count plus a coin name, as in): its count and currency, else null. */
export function coinEntry(entry: string): { count: number; key: Denomination } | null {
  const m = entry.trim().match(COUNT_RE);
  if (!m) return null;
  const name = m[2].toLowerCase();
  const c = currencies().find((x) => name === x.singular.toLowerCase() || name === x.plural.toLowerCase());
  return c ? { count: parseInt(m[1], 10), key: c.key } : null;
}

/** Coin text that starts with a count and a currency's name, whatever follows (a count and a coin name, as in, from a took line). */
export function coinPrefix(text: string): { count: number; key: Denomination } | null {
  const m = text.trim().match(COUNT_RE);
  if (!m) return null;
  const rest = m[2].toLowerCase();
  // The fifth name first: a sysop name can begin with a fixed word ("gold bars").
  const order = [...currencies()].reverse();
  const c = order.find((x) => {
    for (const name of [x.plural, x.singular, x.short]) {
      const n = name.toLowerCase();
      if (!n) continue;
      if (rest === n || (rest.startsWith(n) && !/[a-z]/i.test(rest[n.length]))) return true;
    }
    return false;
  });
  return c ? { count: parseInt(m[1], 10), key: c.key } : null;
}

/** A monster's loot line (`moneyDrop`, one per tier; engine `combatEvents.ts`): the count and currency, else null. */
export function moneyDrop(line: string): { count: number; key: Denomination } | null {
  const text = line.trim();
  const keys: readonly Denomination[] = [...FIXED_KEYS, "runic"];
  const res = dropLines();
  for (let i = 0; i < res.length && i < keys.length; i++) {
    const m = res[i]?.exec(text);
    if (!m || !/^\d+$/.test(m[1] ?? "")) continue;
    // The runic line names its coins with the sysop's USRCURNM (its second conversion).
    if (keys[i] === "runic" && (m[2] ?? "").toLowerCase() !== runicName.toLowerCase()) continue;
    return { count: parseInt(m[1]!, 10), key: keys[i]! };
  }
  return null;
}

/** Copper per coin of each currency: 1 gold = 10 silver = 100 copper (the same ratios as the engine's `commands/currency.ts`). */
const COPPER_PER: Record<Denomination, number> = { copper: 1, silver: 10, gold: 100, platinum: 10_000, runic: 1_000_000 };

/** What `count` coins of `key` are worth in copper. */
export function copperValue(count: number, key: Denomination): number {
  return count * COPPER_PER[key];
}

/**
 * A copper amount in the largest of platinum, gold, silver or copper it reaches ("1.2p", "35g", "8c"); one decimal, trimmed.
 * The letters are the first letters of the fixed coin names; the sysop's fifth currency is never named in them.
 */
export function formatCopper(copper: number): string {
  const v = Math.abs(copper);
  const [unit, letter] = v >= COPPER_PER.platinum ? [COPPER_PER.platinum, "p"] : v >= COPPER_PER.gold ? [COPPER_PER.gold, "g"]
    : v >= COPPER_PER.silver ? [COPPER_PER.silver, "s"] : [1, "c"];
  const n = Math.round((copper / (unit as number)) * 10) / 10;
  return `${n}${letter}`;
}
