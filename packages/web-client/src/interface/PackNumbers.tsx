import { useEffect, useRef, useState } from "react";
import type { PackItemNumbers } from "@lazarus/protocol/messages";
import "./packNumbers.css";

/**
 * SYS-platform-beta/v15-pack-item-numbers-screen (ADR-0021 amendment "item numbers in the Pack", Q-ADR1; main s704 screen rule):
 * what the Pack shows for an item in the player's own pack, from the engine's `packNumbers` frame. Its weight (what it adds to
 * Encumbrance); the game's own refusal when the item won't go on; otherwise the change to the `st` values the st-delta checks
 * covered (v15-pack-st-delta-check, v15-pack-st-delta-stats-skills), in `st`'s units. Nothing else, by construction: the frame carries no damage, speed, accuracy, hidden ability, other
 * class or sell value, and an item whose kind the check hasn't covered arrives with no `changes` (the Pack then says nothing).
 */

/** The `st` values the Pack may show, in this order, with their labels. A key outside this list hides the whole prediction. */
const SHOWN = ["maxHp", "maxSp", "manaMark", "ac", "spellcasting", "perception", "stealth", "traps", "picklocks", "martialArts", "magicRes"] as const;
/** Values shown inside another row: Damage Resistance is Armour Class's second number, as the Character panel shows them (ac/dr). */
const INSIDE = ["dr"] as const;
type Shown = (typeof SHOWN)[number];

function label(key: Shown, pool: string): string {
  switch (key) {
    case "maxHp":
      return "Max Hits";
    case "maxSp":
      return `Max ${pool}`;
    case "manaMark":
      return `${pool} *`;
    case "ac":
      return "Armour Class";
    case "martialArts":
      return "Martial Arts";
    case "spellcasting":
      return "Spellcasting";
    case "perception":
      return "Perception";
    case "stealth":
      return "Stealth";
    case "traps":
      return "Traps";
    case "picklocks":
      return "Picklocks";
    case "magicRes":
      return "MagicRes";
  }
}

/** One change as the Pack prints it; the red mana "*" is on or off, every other value a number. */
function shownValue(key: Shown, [from, to]: [number, number]): string {
  if (key === "manaMark") return to ? "on" : "off";
  return `${from} → ${to}`;
}

/** The rows a prediction shows, or null when it can't be shown whole (a value the Pack has no label for: never a partial read). */
export function changeRows(changes: Record<string, [number, number]>, pool: string): { key: Shown; label: string; value: string; up: boolean }[] | null {
  if (Object.keys(changes).some((k) => !(SHOWN as readonly string[]).includes(k) && !(INSIDE as readonly string[]).includes(k))) return null;
  // Damage Resistance shows as Armour Class's second number; an item that moves it without Armour Class has no AC to print beside it.
  if (changes.dr && !changes.ac) return null;
  return SHOWN.filter((k) => changes[k]).map((k) => {
    const [from, to] = changes[k]!;
    if (k === "ac" && changes.dr) {
      const [dFrom, dTo] = changes.dr;
      return { key: k, label: label(k, pool), value: `${from}/${dFrom} → ${to}/${dTo}`, up: to > from };
    }
    return { key: k, label: label(k, pool), value: shownValue(k, [from, to]), up: to > from };
  });
}

/** One item's numbers, for a row of the Pack screen. `pool` = the Character panel's pool word (Mana / Kai). */
export function ItemNumbers({ entry, pool }: { entry: PackItemNumbers; pool: string }) {
  const rows = entry.changes ? changeRows(entry.changes, pool) : null;
  return (
    <div className="lz-pn" data-item={entry.name}>
      <div className="lz-pn-w">
        <span className="k">Encumbrance</span>
        <span className="v">+{entry.weight}</span>
      </div>
      {entry.refused !== undefined ? (
        // The game's own line, as it would print it; "" = the game stops without a line (P53 call b), so we say only that.
        <div className="lz-pn-no" data-refused={entry.refused ? "line" : "silent"}>
          {entry.refused || "Won't go on."}
        </div>
      ) : rows === null ? null : rows.length === 0 ? (
        <div className="lz-pn-same">No change.</div>
      ) : (
        <dl className="lz-pn-st">
          {rows.map((r) => (
            <div key={r.key} className={r.up ? "up" : "down"}>
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** The numbers for every item in the frame, in pack order; until the first frame, nothing (the screen's own list still shows). */
/** The device's choice for the numbers under each item (owner 2026-12-04): shown (layout A) or hidden (names only, as C). */
export const PACK_NUMBERS_SHOWN_KEY = "lazarusmud.packNumbers.shown";

/** Shown unless the device saved "0"; shown too when storage can't be read (A is the owner's pick). */
export function loadPackNumbersShown(storage: () => Storage = () => localStorage): boolean {
  try {
    return storage().getItem(PACK_NUMBERS_SHOWN_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Saves the choice; a storage failure is ignored (the toggle still applies on this page). */
export function savePackNumbersShown(shown: boolean, storage: () => Storage = () => localStorage): void {
  try {
    storage().setItem(PACK_NUMBERS_SHOWN_KEY, shown ? "1" : "0");
  } catch {
    // Private mode, blocked site data or a full quota: keep the in-memory choice only.
  }
}

/**
 * The list as drawn: one Show Numbers / Hide Numbers toggle over the whole list (never per item), then each item's name, with
 * its numbers under it while `shown`. Nothing before the first frame.
 */
export function PackNumbersListView(
  { items, pool, shown, onToggle }: { items: readonly PackItemNumbers[] | null; pool: string; shown: boolean; onToggle: () => void },
) {
  if (!items) return null;
  return (
    <div className="lz-pn" data-shown={shown ? "1" : "0"}>
      <PackNumbersToggle shown={shown} onToggle={onToggle} />
      <ul className="list lz-pn-list">
        {items.map((e) => (
          <li key={e.name}>
            <span className="nm">{e.name}</span>
            {shown && <ItemNumbers entry={e} pool={pool} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The Pack's item list with numbers, for the Pack screen to mount (U's v15-pack-screen). Contract: `items` = the latest
 * `packNumbers` frame (GameState.packNumbers; null before the first), `pool` = the pool's name (Mana / Kai); it renders the
 * names, each item's rows (`ItemNumbers`) and the toggle, and keeps the toggle's state on the device (`storage`, localStorage
 * by default). The mounting screen also calls `usePackNumbersOptIn(ws)` so the frames come.
 */
export function PackNumbersList(
  { items, pool, storage = () => localStorage }: { items: readonly PackItemNumbers[] | null; pool: string; storage?: () => Storage },
) {
  const [shown, onToggle] = usePackNumbersShown(storage);
  return <PackNumbersListView items={items} pool={pool} shown={shown} onToggle={onToggle} />;
}

/** The device's Show / Hide Numbers choice and its toggle (saved per device), for a screen that draws its own item rows. */
export function usePackNumbersShown(storage: () => Storage = () => localStorage): [boolean, () => void] {
  const [shown, setShown] = useState(() => loadPackNumbersShown(storage));
  const onToggle = () => {
    setShown(!shown);
    savePackNumbersShown(!shown, storage);
  };
  return [shown, onToggle];
}

/** The one Show Numbers / Hide Numbers button over the whole list (never per item). */
export function PackNumbersToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="tbtn lz-pn-toggle" aria-expanded={shown} onClick={onToggle}>
      {shown ? "Hide Numbers" : "Show Numbers"}
    </button>
  );
}

/** The client's opt-in frame: on while the Pack is open, off when it closes. */
export const packNumbersFrame = (on: boolean): string => JSON.stringify({ type: "packNumbers", on });

/** The part of a socket the opt-in uses (a fake in tests). */
type OptInSocket = Pick<WebSocket, "readyState" | "send" | "addEventListener" | "removeEventListener">;

/**
 * Which socket holds the Pack's opt-in, and what to send as the screen's socket comes and goes. The screen's socket is null
 * while the game is not `connected` (a restart, a relink, a drop): nothing is sent then, since the edge answers any frame sent
 * while the engine is down as a command not sent (edge NOT_SENT_FRAME), and the overlay would say "Your last command was not
 * sent." for a frame the player never typed. When the socket comes back (the same one after a restart: a new engine, so a
 * fresh session with no opt-in; or a new one after a reconnect) `on` goes again; a different socket still open gets `off` first.
 * `off` on close only while connected (a Pack closed during a restart: the next engine never had the opt-in).
 */
export class PackOptIn {
  private held: OptInSocket | null = null;
  private live: OptInSocket | null = null;
  private pending: (() => void) | null = null;

  /** The screen's socket changed (null = not connected). */
  socket(ws: OptInSocket | null): void {
    this.cancelPending();
    this.live = ws;
    if (!ws) return;
    if (this.held && this.held !== ws) send(this.held, false);
    this.held = ws;
    if (ws.readyState === WebSocket.OPEN) return send(ws, true);
    const onOpen = () => {
      this.pending = null;
      send(ws, true);
    };
    ws.addEventListener("open", onOpen, { once: true });
    this.pending = () => ws.removeEventListener("open", onOpen);
  }

  /** The Pack closed. */
  close(): void {
    this.cancelPending();
    if (this.live && this.held === this.live) send(this.live, false);
    this.held = null;
    this.live = null;
  }

  private cancelPending(): void {
    this.pending?.();
    this.pending = null;
  }
}

const send = (ws: OptInSocket, on: boolean) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(packNumbersFrame(on));
};

/**
 * Asks for the numbers while mounted (the Pack open): `on` at once and again whenever the game comes back on a socket (a
 * restart's new engine or a reconnect's new session has no opt-in), `off` on close. The server sends one frame on opt-in, then
 * only on change. Nothing is sent while the game is down (`PackOptIn`).
 */
export function usePackNumbersOptIn(ws: WebSocket | null): void {
  const optIn = useRef<PackOptIn | null>(null);
  optIn.current ??= new PackOptIn();
  useEffect(() => {
    optIn.current!.socket(ws);
  }, [ws]);
  useEffect(() => {
    const o = optIn.current!;
    return () => o.close();
  }, []);
}
