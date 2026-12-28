import type { AppraiseMessage, ShopSaidMessage, ShopMessage, ShopRow } from "@lazarus/protocol/messages";

export type ShopFrame = Omit<ShopMessage, "type">;
export type Appraisal = Omit<AppraiseMessage, "type">;

const MARKS = new Set(["cantUse", "tooPowerful"]);

/**
 * SYS-platform-beta/v15-shop-screen: the engine's `shop` frame (what `list` just printed), read defensively. A frame without
 * `bank` or a rows array is not a frame (null); a row that doesn't read (no name, a non-whole quantity or price, a price without
 * its currency) is dropped, so the Shop never draws a half-read row. A "Free" row keeps price and currency null.
 */
export function parseShop(raw: unknown): ShopFrame | null {
  const m = raw as Record<string, unknown> | null;
  if (!m || typeof m.bank !== "boolean" || !Array.isArray(m.rows)) return null;
  const rows: ShopRow[] = [];
  for (const r of m.rows as unknown[]) {
    const o = r as Record<string, unknown> | null;
    if (!o || typeof o.name !== "string" || !o.name || !Number.isInteger(o.quantity)) continue;
    const free = o.price === null && o.currency === null;
    const priced = Number.isInteger(o.price) && typeof o.currency === "string" && o.currency !== "";
    if (!free && !priced) continue;
    const mark = typeof o.mark === "string" && MARKS.has(o.mark) ? (o.mark as ShopRow["mark"]) : null;
    rows.push({ name: o.name, quantity: o.quantity as number, price: free ? null : (o.price as number), currency: free ? null : (o.currency as string), mark });
  }
  return { bank: m.bank, rows, ...(m.none === true ? { none: true as const } : {}) };
}

/** SYS-platform-beta/v15-shop-screen: the engine's `appraise` frame (a price `appraise` printed), or null when it doesn't read. */
export function parseAppraise(raw: unknown): Appraisal | null {
  const m = raw as Record<string, unknown> | null;
  if (!m || typeof m.item !== "string" || !m.item || !Number.isInteger(m.value) || typeof m.currency !== "string" || !m.currency) return null;
  return { item: m.item, value: m.value as number, currency: m.currency };
}

/** The room's appraisals after one more: a new room starts afresh; an item appraised again keeps only its newest price. */
export function addAppraisal<T extends { roomId: string | null; item: string }>(list: readonly T[], next: T): T[] {
  const same = list.filter((a) => a.roomId === next.roomId && a.item !== next.item);
  return [...same, next];
}

/** SYS-platform-beta/lazarus-buy-sell-parity: the engine's `shopSaid` frame (the game's answer as printed), or null when it doesn't read. */
export function parseShopSaid(raw: unknown): string | null {
  const m = raw as Partial<ShopSaidMessage> | null;
  return m && typeof m.line === "string" && m.line.trim() ? m.line.trim() : null;
}
