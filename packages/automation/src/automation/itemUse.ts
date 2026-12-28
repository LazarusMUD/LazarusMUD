/**
 * SYS-platform-beta/automation-item-use (P25, design `mmud/docs/ideas/automation-item-use.md` "Sourced" + "Design"): which
 * carried item the runner uses, and when it stops trying one.
 *
 * What the game tells a player, and so all this reads (ADR-0021): nothing about an item's effect or uses left. The list the
 * player put an item in says what it is for; the game's replies to `use` (engine commands/consume.ts `cmdUse`
 * cmd_use) say when it can't be used: the no-uses-left line (kept at 0 uses until the nightly cleanup recharges
 * it, ljngame_mcurou), the don't-have line (a potion drunk to the last one), or a refusal that names no item
 * which is put down to the use just sent. A refused item is skipped for the rest of the run; an empty one until the next
 * logon (GameState `itemEmpty`); a fresh `i` listing brings a "don't have" one back (it may have been picked up again).
 *
 * A use doesn't touch autocombat (no `engage_autocombat` / `kill_autocombat` on the path), so nothing has to attack again after
 * it. Attack items are not built (owner Q3, s684: a census first, idea doc "Attack items census").
 */

/** What the item user reads of the game (GameState fields, through the runner's view). */
export interface ItemUseView {
  /** Carried items from the last `i` (`GameState.inventory`); absent or not read yet = unknown: try the list in order. */
  inventory?: readonly { name: string; slot: string | null; quantity: number }[];
  inventorySeen?: number;
  /** The no-uses-left lines by lower-cased name. GameState starts over on a fresh connection (streamCore
   * `connected`), so an item seen empty is skipped until the next logon (owner pick Q5a, s684): its uses come back only at the
   * nightly cleanup, which the client can't see.
   */
  itemEmpty?: Readonly<Record<string, number>>;
  itemMissing?: Readonly<Record<string, number>>;
  useRefused?: number;
  /**
   * automation-cures-beyond-poison-review (b), owner pick 4a (s686): what each Cure Item cures, by lower-cased name, from the
   * catalogue (`itemCureTable`). Routing only, never shown to the player. Absent, or a name not in it: a poison cure (as before).
   */
  itemCures?: ItemCureTable;
}

/** A condition a Cure Item or a self-cure ends: poison (ability 20), held (81 FREEDOM), blind (73 against 107). */
export type CureKind = "poison" | "held" | "blind";
export type ItemCureTable = Readonly<Record<string, readonly CureKind[]>>;

/** What each catalogue item cures, by lower-cased name (`CatalogItem.cures`); a name several items share keeps every kind. */
export function itemCureTable(items: readonly { name: string; cures?: readonly CureKind[] }[] | undefined): Record<string, CureKind[]> {
  const out: Record<string, CureKind[]> = {};
  for (const i of items ?? []) {
    if (!i.cures?.length) continue;
    const k = i.name.toLowerCase();
    const have = (out[k] ??= []);
    for (const c of i.cures) if (!have.includes(c)) have.push(c);
  }
  return out;
}

/** What a Cure Item cures: its catalogue kinds, else poison (owner pick 4a: an unknown effect stays a poison cure). */
export function cureKindsOf(table: ItemCureTable | undefined, name: string): readonly CureKind[] {
  return table?.[name.trim().toLowerCase()] ?? ["poison"];
}

/** One `use` the runner sent and the reply counts when it went. */
interface Sent {
  key: string;
  refused: number;
  missing: number;
}

/** A whole round (engine 5 s round, `CAST_ROUND_MS`): at most one item use a round from the runner. */
// cap: derived from CAST_ROUND_MS in packages/automation/src/automation/combat.ts
export const ITEM_ROUND_MS = 5_000;

/** The last two in hand: the "low on" word (owner pick Q4a: words only, the count stays in `i`). */
export const ITEM_LOW_AT = 2;

export class ItemUser {
  /** Items the game refused with a line that names no item, for the run (lower-cased). */
  private readonly refused = new Set<string>();
  /** The don't-have items, with the `inventorySeen` when it was said: a newer `i` listing brings them back. */
  private readonly missing = new Map<string, number>();
  private last: Sent | null = null;
  private lastAt = -Infinity;
  /** The `inventorySeen` when a use was last sent, until a newer `i` listing is read: the counts in hand are stale till then. */
  private usedAtListing: number | null = null;

  /** A use was sent since the last `i` listing: the stock words would read old counts (travel lists `i` at a lap's start). */
  listingDue(v: ItemUseView): boolean {
    if (this.usedAtListing === null) return false;
    if ((v.inventorySeen ?? 0) > this.usedAtListing) this.usedAtListing = null;
    return this.usedAtListing !== null;
  }

  /** Read what the game said to the last use; call before any choice. */
  learn(v: ItemUseView): void {
    const s = this.last;
    if (!s) return;
    if ((v.itemMissing?.[s.key] ?? 0) > s.missing) {
      this.missing.set(s.key, v.inventorySeen ?? 0);
      this.last = null;
    } else if ((v.useRefused ?? 0) > s.refused) {
      this.refused.add(s.key);
      this.last = null;
    }
  }

  /** The first item of `list` that can be tried now: carried (when `i` was read), not refused, not empty. */
  pick(list: readonly string[], v: ItemUseView): string | null {
    const seen = v.inventorySeen ?? 0;
    const carried = seen > 0 && v.inventory ? v.inventory : null;
    for (const raw of list) {
      const name = raw.trim();
      const key = name.toLowerCase();
      if (!key || this.refused.has(key) || (v.itemEmpty?.[key] ?? 0) > 0) continue;
      const m = this.missing.get(key);
      if (m !== undefined) {
        if (seen <= m) continue;
        this.missing.delete(key);
      }
      if (carried && !carried.some((c) => c.name.toLowerCase() === key)) continue;
      return name;
    }
    return null;
  }

  /** One use a round. */
  ready(now: number): boolean {
    return now - this.lastAt >= ITEM_ROUND_MS;
  }

  /** Record a use sent now. Returns the command, and what takes the record back if the game refuses the line unread. */
  sent(name: string, v: ItemUseView, now: number): { command: string; back: () => void } {
    const key = name.toLowerCase();
    const { last, lastAt, usedAtListing } = this;
    this.last = { key, refused: v.useRefused ?? 0, missing: v.itemMissing?.[key] ?? 0 };
    this.lastAt = now;
    this.usedAtListing = v.inventorySeen ?? 0;
    return { command: `use ${name}`, back: () => Object.assign(this, { last, lastAt, usedAtListing }) };
  }
}

/**
 * The words a player sees about a list's stock (owner pick Q4a, s684: words only, no counts): "Out of uses: X" once the game
 * said so this logon, "Low on X" once the last `ITEM_LOW_AT` are in hand (the `i` quantity, which the player sees too).
 * `kept`: lower-cased names that stay after their last use (`CatalogItem.kept`): one in hand is not "low", so only "Out of uses".
 */
export function itemStock(list: readonly string[], v: ItemUseView, kept: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (!key) continue;
    if ((v.itemEmpty?.[key] ?? 0) > 0) { out.push(`Out of uses: ${name}`); continue; }
    if (!(v.inventorySeen ?? 0) || !v.inventory || kept.includes(key)) continue;
    const have = v.inventory.filter((c) => c.name.toLowerCase() === key).reduce((n, c) => n + Math.max(1, c.quantity), 0);
    if (have > 0 && have <= ITEM_LOW_AT) out.push(`Low on ${name}`);
  }
  return out;
}

/**
 * The item names a Heal Items / Cure Items Add list leaves out: weapons and armour, by the item's type (owner s685; the catalogue's
 * `weapon` / `armour` flags). Never by what `use` does, which the game doesn't show (row automation-item-use-learned-items).
 * A name some other item shares stays offered.
 */
export function weaponArmourNames(items: readonly { name: string; weapon?: true; armour?: true }[] | undefined): Set<string> {
  const keep = new Set((items ?? []).filter((i) => !i.weapon && !i.armour).map((i) => i.name.toLowerCase()));
  return new Set((items ?? []).filter((i) => (i.weapon || i.armour) && !keep.has(i.name.toLowerCase())).map((i) => i.name.toLowerCase()));
}

/**
 * What a Heal Items / Cure Items list offers to add (owner picks H-A + C-A, s684): every item name the last `i` listed, worn
 * ones too (a cure amulet works only worn), the game's own spelling, one per name, coins left out, minus what the list holds.
 */
export function itemListOffers(inventory: readonly { name: string }[], list: readonly string[], isCoin: (name: string) => boolean): string[] {
  const taken = new Set(list.map((n) => n.trim().toLowerCase()));
  const out: string[] = [];
  for (const it of inventory) {
    const k = it.name.toLowerCase();
    if (taken.has(k) || isCoin(it.name)) continue;
    taken.add(k);
    out.push(it.name);
  }
  return out;
}
