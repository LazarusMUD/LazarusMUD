import { addSet, allPages, BESIDE_MAX, MAX_SETS, setList, MAX_BARS, MAX_PAGES, MAX_SLOTS, readSlot, belowBars, nextBarId, pageCount, slotKind, type Bar, type Bars, type BarSlot } from "./bars.js";
import { GAME_ACTION_NAMES, itemLine, SCREEN_NAMES, SWITCH_NAMES } from "./slotKinds.js";

/**
 * SYS-platform-beta/v15-bar-sets-pages (slice 1, main s730): a bar's share code. A code carries keys someone else made, and their
 * lines would go to the game as commands, so a pasted code only ever shows: every key with its full lines (`codeKeys`), and the
 * bar is added only once the player confirms (`addFromCode`). Nothing runs on paste. A code is refused whole when it is too long,
 * holds more pages or slots than a bar can, or carries a key Lazarus doesn't know (an unknown kind, or one `readSlot` refuses).
 */
export const SHARE_PREFIX = "LZBAR1:";
// cap: budget 16000 characters: a full bar of typed lines (48 keys of one line) fits with room; a paste box stays light
export const SHARE_CODE_MAX = 16000;
const KINDS = new Set(["line", "spell", "item", "screen", "client", "action", "sequence", "travel", "set"]);

const toB64 = (s: string): string => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64 = (s: string): string => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/** A bar's share code (every page; empty slots kept so keys keep their places), or null if it has no key or is too long. */
export function shareCodeOf(bar: Bar): string | null {
  const pages = allPages(bar);
  if (!pages.some((pg) => pg.some((s) => s !== null))) return null;
  const trimmed = pages.map((pg) => {
    let n = pg.length;
    while (n > 0 && pg[n - 1] === null) n--;
    return pg.slice(0, n);
  });
  const code = SHARE_PREFIX + toB64(JSON.stringify({ pages: trimmed }));
  return code.length <= SHARE_CODE_MAX ? code : null;
}

export type CodeRead = { ok: true; pages: (BarSlot | null)[][] } | { ok: false; why: string };

export const CODE_WHY = {
  long: "Code too long",
  notOurs: "Not a Lazarus bar code",
  damaged: "Code damaged: copy it again",
  tooMany: `Too many keys for a bar`,
  unknown: "Unknown key: nothing added",
  empty: "No keys in this code",
} as const;

/** Reads a pasted code. Only reads: nothing is sent or saved. */
export function readShareCode(text: string): CodeRead {
  const t = text.replace(/\s+/g, "");
  if (t.length > SHARE_CODE_MAX) return { ok: false, why: CODE_WHY.long };
  if (!t.startsWith(SHARE_PREFIX)) return { ok: false, why: CODE_WHY.notOurs };
  let raw: unknown;
  try {
    raw = JSON.parse(fromB64(t.slice(SHARE_PREFIX.length)));
  } catch {
    return { ok: false, why: CODE_WHY.damaged };
  }
  const pagesRaw = (raw as { pages?: unknown } | null)?.pages;
  if (!Array.isArray(pagesRaw) || pagesRaw.some((pg) => !Array.isArray(pg))) return { ok: false, why: CODE_WHY.damaged };
  if (pagesRaw.length < 1 || pagesRaw.length > MAX_PAGES || pagesRaw.some((pg: unknown[]) => pg.length > MAX_SLOTS)) return { ok: false, why: CODE_WHY.tooMany };
  const pages: (BarSlot | null)[][] = [];
  for (const pg of pagesRaw as unknown[][]) {
    const out: (BarSlot | null)[] = [];
    for (const s of pg) {
      if (s === null) { out.push(null); continue; }
      const kind = typeof s === "object" ? (s as { kind?: unknown }).kind ?? "line" : null;
      const slot = typeof kind === "string" && KINDS.has(kind) ? readSlot(s) : null;
      if (!slot) return { ok: false, why: CODE_WHY.unknown };
      // A Travel key's `name` is the code-writer's words, not the trip its id starts: keep only the id (shown in full), so the
      // preview can't name one trip and start another. The player's own Travel list names it once it is theirs.
      out.push(slot.kind === "travel" ? { ...slot, name: slot.id } : slot);
    }
    pages.push(out);
  }
  if (!pages.some((pg) => pg.some((s) => s !== null))) return { ok: false, why: CODE_WHY.empty };
  return { ok: true, pages };
}

/** What a key from a code would do, in full: the exact lines it sends where it sends typed lines. */
export function codeKeyDoes(slot: BarSlot): { lines: string[] } | { does: string } {
  switch (slotKind(slot)) {
    case "line": return { lines: [(slot as { line: string }).line] };
    case "sequence": return { lines: (slot as { lines: string[] }).lines };
    case "item": return { lines: [itemLine(slot as { verb: string; item: string })] };
    case "spell": return { does: `Casts ${(slot as { spell: string }).spell}` };
    case "screen": return { does: `Opens the ${SCREEN_NAMES[(slot as { screen: keyof typeof SCREEN_NAMES }).screen]}` };
    case "client": return { does: SWITCH_NAMES[(slot as { action: keyof typeof SWITCH_NAMES }).action] ?? "A client switch" };
    case "action": return { does: `Presses ${GAME_ACTION_NAMES[(slot as { action: string }).action] ?? "a game action"}` };
    case "travel": { const s = slot as { trip: string; id: string }; return { does: `Starts a Travel ${s.trip === "loop" ? "loop" : "trip"} (${s.id})` }; }
    case "set": return { does: `Shows a Bar Set (${(slot as { set: string }).set})` };
  }
}

/** The keys a code holds, in order, for the preview. */
export const codeKeys = (pages: (BarSlot | null)[][]): { page: number; slot: number; key: BarSlot }[] =>
  pages.flatMap((pg, p) => pg.flatMap((key, i) => (key ? [{ page: p + 1, slot: i + 1, key }] : [])));

/** Where a confirmed code can go: a new bar (room for one more below the line) or more pages on a bar (room for them). */
export function codeFits(b: Bars, pages: (BarSlot | null)[][], to: string | "new" | "set"): boolean {
  if (to === "new") return belowBars(b).length < MAX_BARS;
  if (to === "set") return setList(b).length < MAX_SETS;
  const bar = b.bars.find((x) => x.id === to);
  if (!bar) return false;
  const width = Math.max(...pages.map((pg) => pg.length));
  return pageCount(bar) + pages.length <= MAX_PAGES && width <= (bar.place === "beside" ? BESIDE_MAX : MAX_SLOTS);
}

/**
 * Adds a confirmed code's keys: as a new bar below the line, or as new pages after a bar's own (nothing of the player's is
 * overwritten; the page shown stays). The bar widens to the code's widest page if it must. Only while unlocked.
 */
export function addFromCode(b: Bars, pages: (BarSlot | null)[][], to: string | "new" | "set"): Bars {
  if (b.locked || !codeFits(b, pages, to)) return b;
  if (to === "new" || to === "set") {
    const width = Math.max(1, ...pages.map((pg) => pg.length));
    const fit = pages.map((pg) => [...pg, ...Array.from({ length: width - pg.length }, () => null)]);
    const bar: Bar = { id: to === "set" ? "bar:1" : nextBarId(b), place: "below", vertical: false, slots: [...fit[0]!], ...(fit.length > 1 ? { pages: fit, page: 0 } : {}) };
    // v15-bar-sets-pages slice 2 ("as a new set", never over a set): a set of its own whose Bar 1 is the code's bar, shown at once.
    return to === "set" ? addSet(b, [bar]) : { ...b, bars: [...b.bars, bar] };
  }
  return {
    ...b,
    bars: b.bars.map((x) => {
      if (x.id !== to) return x;
      const width = Math.max(x.slots.length, ...pages.map((pg) => pg.length));
      const pad = (pg: (BarSlot | null)[]) => [...pg, ...Array.from({ length: width - pg.length }, () => null)];
      const own = allPages(x).map(pad);
      const shown = x.pages ? x.page ?? 0 : 0;
      return { ...x, slots: own[shown]!, pages: [...own, ...pages.map(pad)], page: shown };
    }),
  };
}
