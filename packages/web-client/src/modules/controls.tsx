import { Fragment, useLayoutEffect, useRef, useState, type JSX, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { useInterface } from "../interface/mode.js";
import { PhoneThumbBar } from "../interface/ActionBars.js";
import { useScreen, useScreenSocket } from "../interface/screen.js";
import { usePackNumbersOptIn } from "../interface/PackNumbers.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { PACK_SCREEN } from "../interface/PackScreen.js";
import { DIRECTIONS } from "@lazarus/automation/model/actions/catalog";
import type { Landmark } from "@lazarus/automation/model/stream/rooms-layout";
import { exitCommands, exitDirection, visibleActions } from "../actions/filter.js";
import { arrangeButtons, spellButtons, type PanelButton, type SpellButton } from "../actions/layout.js";
import { useActionLayout, useNextCharacter, useOpenActionsEditor, useStepBack } from "../actions/useActionLayout.js";
import { useSkin } from "../skins/index.js";
import { Bar } from "./Bar.js";
import { wholeRows } from "../layout/packRows.js";
import { isCurrencyName as isCurrency } from "@lazarus/automation/model/currency";
import { burdenOf } from "./burden.js";
import type { ModuleProps } from "./types.js";

const byLabel = new Map(DIRECTIONS.map((d) => [d.label, d]));
/** Pad cells in reading order (mockup v2): null = the decorative hub or a spacer. */
const PAD: readonly (string | null)[] = ["NW", "N", "NE", "Up", "W", null, "E", "", "SW", "S", "SE", "Down"];

/**
 * Movement (phone only since ux-compass-merge; the desktop's is the Exits compass): every direction from the catalog. Directions that aren't exits are dimmed but
 * still sent, so the player gets the vanilla refusal (§4.2). Never scrolls.
 */
export function PadModule({ state, send }: ModuleProps) {
  const open = exitCommands(state.exits);
  return (
    <div className="pad">
      {PAD.map((label, i) => {
        if (label === null) return <span key={i} className="hub" aria-hidden="true">·</span>;
        const dir = byLabel.get(label);
        if (!dir) return <span key={i} />;
        const ok = open.has(dir.command);
        return (
          <button
            key={i}
            className={ok ? "ok" : undefined}
            data-dir={dir.command}
            title={ok ? `Sends: ${dir.command}` : `Sends: ${dir.command} (no exit seen)`}
            onMouseDown={(e) => {
              e.preventDefault();
              send(dir.command);
            }}
          >
            {dir.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * A compass cell's activation (ux-compass-merge, main s541): the primary button pressed, or Enter/Space on a focused cell,
 * not held. Right-click, other buttons and key repeats never send, so one activation is one send and never faster than
 * typing (the move queue stays engine-side).
 */
export function compassActivates(e: { type: string; button?: number; key?: string; repeat?: boolean }): boolean {
  if (e.type === "pointerdown") return e.button === 0;
  if (e.type === "keydown") return !e.repeat && (e.key === "Enter" || e.key === " ");
  return false;
}

/**
 * Exits (desktop; ux-compass-merge): the movement pad lit by the room's line and nothing else (guide §1
 * rule 3: never room data). A dim cell still sends, for the vanilla refusal. An exit with words of its own (a closed-door form) marks its cell with `data-qual` and the game's text as its name. An exit with no direction word is a chip
 * under the grid. Same move commands as typing; no hold-to-repeat.
 */
export function CompassModule({ state, send }: ModuleProps) {
  const lit = new Map<string, string>();
  const other: string[] = [];
  for (const exit of state.exits) {
    const dir = exitDirection(exit);
    if (!dir) other.push(exit);
    else if (!lit.has(dir.command)) lit.set(dir.command, exit.trim());
  }
  const press = (command: string) => ({
    onPointerDown: (e: PointerEvent) => {
      if (!compassActivates(e)) return;
      e.preventDefault();
      send(command);
    },
    // Keeps the focus in the command line, as the old pad did.
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    onKeyDown: (e: KeyboardEvent) => {
      if (!compassActivates(e)) return;
      e.preventDefault();
      send(command);
    },
  });
  return (
    <div className="compass">
      <div className="pad">
        {PAD.map((label, i) => {
          if (label === null) return <span key={i} className="hub" aria-hidden="true">·</span>;
          const dir = byLabel.get(label);
          if (!dir) return <span key={i} />;
          const exit = lit.get(dir.command);
          const qualified = !!exit && exit.includes(" ");
          return (
            <button
              key={i}
              type="button"
              className={exit ? "ok" : undefined}
              data-dir={dir.command}
              data-qual={qualified ? "" : undefined}
              aria-label={qualified ? exit : undefined}
              title={qualified ? `${exit} (sends: ${dir.command})` : exit ? `Sends: ${dir.command}` : `Sends: ${dir.command} (no exit seen)`}
              {...press(dir.command)}
            >
              {dir.label}
            </button>
          );
        })}
      </div>
      {other.length > 0 && (
        <div className="chips">
          {other.map((exit, i) => (
            <button key={i} type="button" className="chip" title={`Sends: ${exit.toLowerCase()}`} {...press(exit.toLowerCase())}>
              {exit}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Actions: the catalog filtered by capabilities and room state (§3, §6), grouped, in the character's own arrangement
 * (`SYS-platform-beta/client-actions-editor`): order, hidden buttons, custom buttons and a Spells group. The gear opens the editor.
 */
export function ActionsModule({ state, send, username, roomTracker }: ModuleProps) {
  // Original only: under Lazarus a desktop shows the book's bar (vellum-retire-15), a phone the thumb bar (PhoneActionsRow).
  return (
    <div className="acts">
      <ActionButtons state={state} send={send} roomTracker={roomTracker} account={username} />
    </div>
  );
}

/**
 * The phone's actions row (§7.4.1): the room's exits first, then Sneak and Hide (owner 2026-10-23,
 * SYS-platform-beta/phone-stealth-order: a thumb reach after moving), then the other actions. The exits
 * hide while the Move tab is open, whose pad already lights them.
 */
export function PhoneActionsRow({ state, send, roomTracker, exits, account }: Pick<ModuleProps, "state" | "send" | "roomTracker"> & { exits: boolean; account: string }) {
  const shown = exits ? state.exits.flatMap((exit) => {
    const dir = exitDirection(exit);
    return dir ? [{ exit, dir }] : [];
  }) : [];
  const lazarus = useInterface() === "lazarus";
  const chips = shown.map(({ exit, dir }, i) => (
    <button
      key={`x${i}`}
      className="act exit"
      data-group="exit"
      data-dir={dir.command}
      title={`Sends: ${dir.command} (${exit})`}
      onMouseDown={(e) => {
        e.preventDefault();
        send(dir.command);
      }}
    >
      {exitLabel(exit, dir.label)}
    </button>
  ));
  // v15-phone-thumb-bar (AB5 A): under Lazarus the player's bars take the actions' place, exits kept first.
  if (lazarus) return <PhoneThumbBar state={state} send={send} account={account} roomMark={roomMarkOf(roomTracker, state.currentRoomId)} exits={chips.length ? chips : null} />;
  return (
    <div className="acts">
      {shown.map(({ exit, dir }, i) => (
        <button
          key={`x${i}`}
          className="act exit"
          data-group="exit"
          data-dir={dir.command}
          title={`Sends: ${dir.command} (${exit})`}
          onMouseDown={(e) => {
            e.preventDefault();
            send(dir.command);
          }}
        >
          {exitLabel(exit, dir.label)}
        </button>
      ))}
      {shown.length > 0 && <span className="gsep" aria-hidden="true" />}
      <ActionButtons state={state} send={send} roomTracker={roomTracker} account={account} lead={PHONE_LEAD} />
    </div>
  );
}

/** Actions the phone row puts first, right after the exit chips. */
const PHONE_LEAD: readonly string[] = ["sneak", "hide"];

/** a closed-door form for NE: the exit's own words, with the direction short. */
export function exitLabel(exit: string, short: string): string {
  const words = exit.split(/\s+/);
  return [...words.slice(0, -1), short].join(" ");
}

/** A press: a client button (Next character) calls its handler, any other sends its lines. */
export function pressButton(b: PanelButton, send: (cmd: string) => void, nextCharacter: (() => void) | null, stepBack: (() => void) | null = null): void {
  if (b.client) (b.id === "stepback" ? stepBack : nextCharacter)?.();
  else for (const cmd of b.commands) send(cmd);
}

/** The map's landmark for the room the character stands in (`rooms-layout.ts` landmarkOf: shop type 7 a bank, goods types a shop). */
export function roomMarkOf(roomTracker: ModuleProps["roomTracker"], roomId: string | null): Landmark | null {
  return (roomId && roomTracker.current?.roomGraph.rooms.get(roomId)?.mark) || null;
}

/** Whether the room the character stands in is a bank (`roomMarkOf`). */
export function inBankRoom(roomTracker: ModuleProps["roomTracker"], roomId: string | null): boolean {
  return roomMarkOf(roomTracker, roomId) === "bank";
}

function ActionButtons({ state, send, roomTracker, account, lead = [] }: Pick<ModuleProps, "state" | "send" | "roomTracker"> & { account: string; lead?: readonly string[] }) {
  const skin = useSkin();
  const [layout] = useActionLayout(account || null, state.characterName);
  const openEditor = useOpenActionsEditor();
  const nextCharacter = useNextCharacter();
  const stepBack = useStepBack();
  const [picking, setPicking] = useState<SpellButton | null>(null);
  const mark = roomMarkOf(roomTracker, state.currentRoomId);
  // v15-shop-button: Original's panel never gets the shop fact, so its Shop button never shows; under Lazarus this panel isn't
  // drawn (the bars take its place, ActionsModule / PhoneActionsRow) and a Shop key reads the landmark itself (ActionBars.tsx).
  const room = { ...state, bank: { here: mark === "bank", copper: state.copper ?? 0 } };
  const buttons = arrangeButtons(visibleActions(state.caps, room), layout, room, lead, new Set([...(nextCharacter ? ["nextchar"] : []), ...(stepBack ? ["stepback"] : [])]));
  const spells = spellButtons(state.spells, layout, state, state.characterName, state.poolLabel === "KAI");
  const cast = (s: SpellButton) => {
    if (!s.command) return;
    if (s.pick.length > 0) setPicking(picking?.short === s.short ? null : s);
    else send(s.command);
  };
  // A pick whose players have left, or whose spell is gone, closes.
  const pick = picking && spells.find((s) => s.short === picking.short && s.pick.length > 0);
  return (
    <>
      {buttons.map((b, i) => (
        <Fragment key={b.id}>
          {i > 0 && buttons[i - 1].group !== b.group && <span className="gsep" aria-hidden="true" />}
          <button
            className={`act${b.hot ? " hot" : ""}`}
            data-group={b.group}
            data-action={b.id}
            disabled={!b.client && b.commands.length === 0}
            title={b.client ? (b.id === "stepback" ? "Stop the run and go back one room" : "Switch to your next character") : b.commands.length > 0 ? `Sends: ${b.commands.join(" · ")}` : b.idle ?? "No target here"}
            onMouseDown={(e) => {
              e.preventDefault();
              pressButton(b, send, nextCharacter, stepBack);
            }}
          >
            {b.icon && skin.icons[b.icon]}
            <span>{lead.length > 0 && b.short ? b.short : b.label}</span>
          </button>
        </Fragment>
      ))}
      {spells.length > 0 && <span className="gsep" aria-hidden="true" />}
      {spells.map((s) => (
        <button
          key={`s:${s.short}`}
          className={`act spell${pick?.short === s.short ? " picking" : ""}`}
          data-group="spells"
          data-spell={s.short}
          disabled={!s.command}
          aria-expanded={s.pick.length > 0 ? pick?.short === s.short : undefined}
          title={!s.command ? `${s.label}: nothing here to cast it on` : s.pick.length > 0 ? `${s.label}: tap, then choose who` : `Sends: ${s.command}`}
          onMouseDown={(e) => {
            e.preventDefault();
            cast(s);
          }}
        >
          <span>{s.label}</span>
        </button>
      ))}
      {pick && (
        <span className="spell-pick" role="group" aria-label={`Cast ${pick.label} on`}>
          {[...(pick.self ? [""] : []), ...pick.pick].map((who) => (
            <button
              key={who || "self"}
              className="act"
              data-group="spells"
              title={`Sends: ${who ? `${pick.command} ${who}` : pick.command}`}
              onMouseDown={(e) => {
                e.preventDefault();
                send(who ? `${pick.command} ${who}` : pick.command!);
                setPicking(null);
              }}
            >
              <span>{who || "Me"}</span>
            </button>
          ))}
        </span>
      )}
      {openEditor && (
        <button
          className="act gear"
          aria-label="Arrange the Actions"
          title="Arrange, hide, or add Actions"
          onMouseDown={(e) => e.preventDefault()}
          onClick={openEditor}
        >
          {skin.icons.gear}
        </button>
      )}
    </>
  );
}


/** Pack: item count, wealth and the item list (from `i`); burden live from the `self` push (`burden.ts`). */
export function PackModule(props: ModuleProps) {
  // v15-pack-screen (M3): under Lazarus the Pack screen takes this panel's place; the panel only opens it.
  return useInterface() === "lazarus" ? <PackOpener /> : <PackPanel {...props} />;
}

function PackOpener() {
  const { show } = useScreen();
  return (
    <button type="button" className="tbtn lz-pack-open" onClick={() => show(PACK_SCREEN)}>
      Open Pack
    </button>
  );
}

/**
 * What the classic Pack lists: the `pack` push's items and purse once one has come (the same frame the Lazarus Pack reads), else
 * the last typed `i`. The purse keeps the unit the game's "Wealth:" line printed (world-specific), the pushed number in it.
 */
export function packPanelView(state: Pick<GameState, "pack" | "inventory" | "wealth">): { items: { name: string; slot: string | null; quantity: number }[]; wealth: string } {
  const pack = state.pack;
  if (!pack) return { items: state.inventory.filter((i) => !isCurrency(i.name)), wealth: state.wealth };
  const unit = /^[\d,]+\s+(.+)$/.exec(state.wealth)?.[1] ?? "copper";
  return { items: pack.items.map((i) => ({ name: i.name, slot: i.slot, quantity: i.count })), wealth: `${pack.wealth} ${unit}` };
}

function PackPanel({ state, zone }: ModuleProps) {
  // classic-ui-pass pick i (owner s726): the list and wealth follow the pack push (asked for while this panel is shown),
  // so a get or a buy shows at once; the last typed `i` stands in until the first push.
  usePackNumbersOptIn(useScreenSocket());
  const { items, wealth } = packPanelView(state);
  const enc = burdenOf(state);
  // classic-pack-bottom-half-row (owner pick m, s727): in the bottom row's fixed height, Encumbrance is one line and only the
  // list scrolls, in whole rows (never a part row). A side column fits its rows already and keeps the labelled bar.
  const bottom = zone === "bottom";
  const top = (
    <div className="pack-top">
      <span>
        {items.length} {items.length === 1 ? "item" : "items"}
      </span>
      <span>{wealth || "—"}</span>
    </div>
  );
  const burden = bottom ? (
    <div className="pack-burden slim" title="Encumbrance">
      <div className="track thin" aria-label="Encumbrance">
        <div className="fill xp" style={{ width: `${Math.max(0, Math.min(100, enc?.percent ?? 0))}%` }} />
      </div>
      <b>{enc ? `${enc.current} / ${enc.max}` : "—"}</b>
    </div>
  ) : (
    <div className="pack-burden">
      <Bar label="Encumbrance" value={enc ? `${enc.current} / ${enc.max}` : "—"} percent={enc?.percent ?? 0} kind="xp" thin />
    </div>
  );
  const rows = items.map((item, i) => (
    <li key={i} title={`${item.quantity > 1 ? `${item.quantity}× ` : ""}${item.name}`}>
      <span className="nm">
        {item.quantity > 1 && `${item.quantity}× `}
        {item.name}
      </span>
      {item.slot && <i>{item.slot}</i>}
    </li>
  ));
  if (bottom) {
    return (
      <div className="pack-col">
        {top}
        {burden}
        {items.length > 0 && <PackRows>{rows}</PackRows>}
      </div>
    );
  }
  return (
    <>
      {top}
      {burden}
      {items.length > 0 && <ul className="list pack-list">{rows}</ul>}
    </>
  );
}

/** The Pack list in whole rows: its height snaps down to the rows that fit and it scrolls a row at a time. */
function PackRows({ children }: { children: JSX.Element[] }) {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const count = children.length;
  useLayoutEffect(() => {
    const b = box.current;
    const l = list.current;
    if (!b || !l) return;
    const measure = () => {
      const row = (l.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0;
      const gap = parseFloat(getComputedStyle(l).rowGap) || 0;
      const rows = wholeRows(b.clientHeight, row, gap);
      setHeight(rows * row + (rows - 1) * gap);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [count]);
  return (
    <div ref={box} className="pack-rows">
      <ul ref={list} className="list pack-list" style={height !== null ? { height } : undefined}>
        {children}
      </ul>
    </div>
  );
}
