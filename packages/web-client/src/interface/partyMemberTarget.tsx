import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { hereList } from "@lazarus/automation/model/occupants";
import { givenName } from "@lazarus/automation/model/party";
import { ownerOf } from "../actions/layout.js";
import { chooseHelp, helpCandidates, helpWhere, setHelp, useHelp } from "./helpTarget.js";
import type { HoverCard } from "./hoverCard.js";
import { useInterface } from "./mode.js";
import type { PartyHelp } from "./partyCard.js";
import { useVerbRing } from "./VerbRing.js";
import "./helpTarget.css";

/**
 * SYS-platform-beta/vellum-party-card-ring (owner s820): one party-member behaviour on every surface that shows a member (the Party
 * leaf's rows, the Place leaf's cards, the chat's party strip, the phone's Party leaf):
 * - a tap or click makes them the Help Target (the Party leaf's rule, v15-help-target: joined, not you, Lazarus only);
 * - a held finger (phone) or a right-click (desktop) opens their verb ring (Look, Telepath, Give, Help Target / Clear Help Target);
 * - keyboard: Enter or Space = Help Target, the ContextMenu key or Shift+F10 = the ring.
 * Without a ring (the Original interface) a held finger still shows the row's card (partyCard.ts), as before.
 */

// cap: internal same hold as PEEK_MS in ActionBars and LONG_PRESS_MS in room.tsx
export const MEMBER_HOLD_MS = 500;

/** Clicks on these inside a member's row are theirs, not the row's (buff tags, the Original cards' Look/Telepath). */
const OWN_CONTROLS = ".party-buffs, .party-do";

/** Where a key or click opens the ring: the pointer's spot, or the element's centre (keyboard). */
function spotOf(e: { clientX?: number; clientY?: number; currentTarget: Element }): { x: number; y: number } {
  if (e.clientX || e.clientY) return { x: e.clientX!, y: e.clientY! };
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** The ring-opening keys: the ContextMenu key and Shift+F10 (the platform's own "menu for this" keys). */
export const isRingKey = (e: { key: string; shiftKey: boolean }): boolean => e.key === "ContextMenu" || (e.shiftKey && e.key === "F10");
/** The Help Target keys: Enter and Space (a button's own keys). */
export const isHelpKey = (e: { key: string; shiftKey: boolean }): boolean => e.key === "Enter" || e.key === " ";

/** The words a member's hover gives about the Help Target (the Party leaf's title wording). */
export function memberHelpHint(help: PartyHelp): string {
  return help === "on" ? "Your Help Target" : help === "away" ? "Your Help Target, not here" : help === "can" ? "Click: Set as Help Target" : "";
}

export interface MemberTarget {
  /** "helpable" / "help-target" / "away" class words, for the outline and corner notch (helpTarget.css `.lz-member`). */
  className: string;
  /** Where they stand toward the Help Target (for hover words and the Original's held card). */
  help: PartyHelp;
  /** Pointer handlers for the whole row or card. */
  row: {
    onClick(e: ReactMouseEvent<HTMLElement>): void;
    onContextMenu(e: ReactMouseEvent<HTMLElement>): void;
    onPointerDown(e: ReactPointerEvent<HTMLElement>): void;
    onPointerUp(): void;
    onPointerCancel(): void;
    onPointerLeave(): void;
  };
  /** The focusable element's props (the row itself, or its name where the row holds other buttons); empty when it does nothing. */
  focus: {
    role?: "button";
    tabIndex?: number;
    "aria-pressed"?: boolean;
    "aria-haspopup"?: "dialog";
    "aria-expanded"?: boolean;
    "aria-label"?: string;
    onKeyDown?(e: ReactKeyboardEvent<HTMLElement>): void;
  };
  /** The Original interface's held card (no ring there), drawn above the row by the caller. */
  shown: { card: HoverCard; rect: DOMRect } | null;
}

/**
 * The one handler for a party member's row or card. `name`: the member as the party push prints it (given name taken here).
 * `card`: what a held finger shows where there is no ring (the Party leaf's partyCard); absent, a hold does nothing there.
 */
export function usePartyMemberTarget(state: GameState, name: string, card?: (help: PartyHelp) => HoverCard): MemberTarget {
  const ring = useVerbRing();
  const lazarus = useInterface() === "lazarus";
  const owner = ownerOf(state.characterName ?? "");
  const helpState = useHelp(owner);
  const given = givenName(name);
  const key = given.toLowerCase();
  const helpable = lazarus && helpCandidates(state.party, state.characterName ?? "").some((n) => n.toLowerCase() === key);
  const isHelp = helpState.name?.toLowerCase() === key;
  const away = isHelp && helpWhere(helpState, gameNow()) === "away";
  const help: PartyHelp = isHelp ? (away ? "away" : "on") : helpable ? "can" : null;
  // The ring is for others in the party (helpCandidates: joined, not you); your own card has none.
  const ringable = ring !== null && helpable;
  const [shown, setShown] = useState<{ card: HoverCard; rect: DOMRect } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const touch = useRef(false);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  const openRing = (spot: { x: number; y: number }) => ring?.open({ kind: "player", name: given }, spot);
  const pick = () => setHelp(owner, chooseHelp(given, hereList(state).players, gameNow()));
  const own = (e: { target: EventTarget }) => !!(e.target as HTMLElement).closest?.(OWN_CONTROLS);
  // vellum-party-help-click-lost (owner s824e): a mouse click on the buff tags is the row's (Help Target): the hover already shows
  // their list. The click's own pointer type, or the tags' `data-hover` where a browser's click carries none. A tap or a key still
  // opens and closes the list.
  const ownClick = (e: ReactMouseEvent<HTMLElement>) => {
    const buffs = (e.target as HTMLElement).closest?.(".party-buffs");
    if (buffs && ((e.nativeEvent as Partial<PointerEvent>).pointerType === "mouse" || buffs.hasAttribute("data-hover"))) return false;
    return own(e);
  };

  const row: MemberTarget["row"] = {
    onClick(e) {
      if (ownClick(e) || fired.current || !helpable) return;
      pick();
    },
    onContextMenu(e) {
      if (own(e)) return;
      if (ringable) {
        e.preventDefault();
        stop();
        fired.current = true;
        openRing(spotOf(e));
        return;
      }
      // A phone's own long-press menu (Android) would cover the held card; a right-click with a mouse keeps the browser's.
      if (touch.current) e.preventDefault();
    },
    onPointerDown(e) {
      fired.current = false;
      touch.current = e.pointerType === "touch";
      if (!touch.current || own(e)) return;
      const el = e.currentTarget;
      const spot = spotOf(e);
      stop();
      if (ringable) {
        timer.current = setTimeout(() => { fired.current = true; openRing(spot); }, MEMBER_HOLD_MS);
      } else if (card) {
        const c = card(help);
        timer.current = setTimeout(() => { fired.current = true; setShown({ card: c, rect: el.getBoundingClientRect() }); }, MEMBER_HOLD_MS);
      }
    },
    onPointerUp() { stop(); setShown(null); },
    onPointerCancel() { stop(); setShown(null); },
    onPointerLeave() { stop(); setShown(null); },
  };

  const focus: MemberTarget["focus"] = !helpable ? {} : {
    role: "button",
    tabIndex: 0,
    "aria-pressed": isHelp,
    "aria-label": `${given}: Help Target${away ? ", not here" : ""}`,
    ...(ringable ? { "aria-haspopup": "dialog" as const, "aria-expanded": ring!.openOn?.kind === "player" && ring!.openOn.name.toLowerCase() === key } : {}),
    onKeyDown(e) {
      if (ringable && isRingKey(e)) { e.preventDefault(); e.stopPropagation(); openRing(spotOf(e)); return; }
      if (isHelpKey(e)) { e.preventDefault(); pick(); }
    },
  };

  const className = `lz-member${helpable ? " helpable" : ""}${isHelp ? ` help-target${away ? " away" : ""}` : ""}`;
  return { className, help, row, focus, shown };
}
