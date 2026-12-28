import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomTracker } from "../../stream/room-tracker.js";
import { MODULE_COMPONENTS } from "../../modules/index.js";
import type { ModuleProps } from "../../modules/types.js";
import type { ModuleId } from "../../layout/registry.js";
import { PhoneActionsRow, roomMarkOf } from "../../modules/controls.js";
import { useSwipeMove } from "../../layout/swipe.js";
import { keyboardClearsPage } from "../../layout/phone.js";
import type { Viewport } from "../../layout/useViewport.js";
import { useScreen, useScreenSocket, type ScreenEnv } from "../screen.js";
import { BuffStrip } from "../BuffStrip.js";
import { AttackBadge, AttackLine } from "../ScreenFrame.js";
import "../screen.css";
import { MapLeaf, PlaceMap } from "./VellumMap.js";
import { useVellumState } from "./VellumProvider.js";
import { VellumFight } from "./VellumFight.js";
import { BookAvatar, type AvatarSpot } from "./BookAvatar.js";
import { ExpLine, Leaf, ScreenBody, useBookLeaves, Vital } from "./VellumBook.js";
import { OnlineCount, SessionCue } from "./BookCues.js";
import { BookTokens, KeeperMark, TabIcon } from "./art/VellumArt.js";
import { tabIcon } from "./art/icons.js";
import { keeperMark } from "./place.js";
import { darkened, stageDark, LEAVES, ribbon } from "./vellum.js";
import { chatDot, peekHeight, phoneLeaves, phoneShape, tapLeaf, TAB_NAME_HOLD_MS, type PhoneLeafId } from "./phoneBook.js";
// `ph`: the phone screen's touch rules (44 px targets, the menu panel, overlays over the visible area) apply here too.
import { useTopBarBottom } from "../../layout/useTopBarBottom.js";
import "../../layout/phone.css";
import { FirstWord, useFirstWordFloor } from "../../components/HeadName.js";
import { outsideTerminal } from "./phoneKeysWatch.js";
import "../../skins/vellum/vellum.css";

/**
 * SYS-platform-beta/vellum-phone-layout (owner picks 1 "Text first", 3, 4): the book on a phone held upright (pure half and the
 * rules in vellumPhone.ts). The same pieces the page gives the phone screen (terminal, command line, overlay, status, the head's
 * menu) and the book's own leaves (VellumBook's `Leaf`), laid out as one page: head, index tabs, the game text, and a fixed foot.
 * A tab's leaf, or a screen a key opens (Pack, Stat Sheet, Bank...), slides up over the text and keeps its newest lines in view;
 * the foot (Hits/Mana, Exp, command line, exits, the thumb bar) never moves, so Spell Book and Pack keep the keys under them
 * (owner pick 3a B). With the keyboard up the tabs, exits and keys hide; the text, an open leaf and the command line stay, and no
 * leaf closes by itself.
 * vellum-phone-attack-cue (v15-attack-cue, owner s698/s706): an open leaf covers most of the game text, so while the server has
 * a blow on this character (`GameState.attackLine`) the leaf wears the 1.5 screen's cue: a steady red edge, "Under attack" (word
 * and icon) in its head and the game's line pinned under the head. Cleared by the next command, as on every screen.
 * vellum-phone-landscape (owner s811 pick 3, "Both thumbs"): held sideways the same pieces stand in three columns. The tabs (icons
 * only: each carries its name for a screen reader, as a hover title, and as a label while a finger rests on it) and the menu run
 * down a left strip; Online, Notices, Hits/Mana, Exp, the keys and the exits down a right strip; the game text keeps its 80 columns
 * between them, and the room name sits at the command line's end. Each strip grows by the phone's safe-area margin on its side, so
 * the notch and the home bar fall on a strip, never on the text. A leaf opens beside the tabs, over the left of the text; the
 * command line stays. With the keyboard up only the text, an open Chat leaf and the command line show, as on the phone screen.
 * The page's children keep their places in both shapes, so turning the phone never remounts the terminal.
 */
export interface VellumPhoneProps {
  state: GameState;
  send(line: string): void;
  account: string;
  roomTracker: RefObject<RoomTracker | null>;
  tap: ModuleProps["tap"];
  viewport: Viewport;
  terminal: ReactNode;
  overlay?: ReactNode;
  command: ReactNode;
  /** Puts a line on the command line unsent (CommandInput `written`): a leaf's Buy, Look and Telepath (V's `a-shop`, `a-party`). */
  write?: (line: string) => void;
  /** The Travel / automation status line, under the command line while it has something to say. */
  status?: ReactNode;
  /** The server's event badge (a boost), after the room name in the head: the desktop book's place (owner pick 4A). */
  badge?: ReactNode;
  /** The Notices bell: before the menu in the head upright, beside Online at the top of the keys strip sideways. */
  notices?: ReactNode;
  /** The head's menu (Help, Settings and the rest); given the way to open a leaf, so its Settings row opens the book's own. */
  actions: ReactNode | ((open: (id: PhoneLeafId) => void) => ReactNode);
  /** Chat as a leaf (absent while the player has Chat turned off); `chatUnread` lights the tab's dot. */
  chat?: (end?: ReactNode) => ReactNode;
  chatUnread?: number;
  /** Debug mode (?debug=1): the Stream Tap tab, as Original's Stream Tap panel (lazarus-debug-stream-tap). */
  debug?: boolean;
  /** While the Chat leaf is open, the one command line writes to its tab (ChatCommandLine, V's `a-kb-chat`); given the command
   * line, which it shows instead on a tab where the player can't speak (Sysop, Broadcast before a channel; owner s803). */
  chatLine?: (command: ReactNode) => ReactNode;
  /** The leaf open first (fixture shots). */
  /** Candidate spots for the player's avatar (vellum-gap-avatar-look); fixture only until the owner picks. */
  avatarSpot?: AvatarSpot;
  initialLeaf?: PhoneLeafId;
}

export function VellumPhone(p: VellumPhoneProps) {
  const { state, send, account, viewport } = p;
  const v = useVellumState();
  const dark = darkened(v.pages);
  const [leaf, setLeaf] = useState<PhoneLeafId | null>(p.initialLeaf ?? null);
  const { open: opened, close: closeScreen } = useScreen();
  // A key whose screen is one of the tabs (the Shop key, lazarus-buy-sell-parity gap 5) opens that tab: never a second drawing.
  const screen = opened?.leaf ? null : opened;
  const ws = useScreenSocket();
  const env: ScreenEnv = { state, send, ws, phone: true, write: p.write };
  const keyboard = keyboardClearsPage(viewport);
  const sideways = phoneShape(viewport.width, viewport.height) === "sideways";
  const named = useHeldName();
  const stageRef = useRef<HTMLDivElement>(null);
  useWholeKeys(stageRef, sideways, !keyboard);
  const { fresh, joined } = useBookLeaves(state, account, leaf, () => setLeaf(null));
  const leaves = phoneLeaves(state, joined, !!p.chat, p.debug);
  useEffect(() => {
    if (leaf === "chat" && !p.chat) setLeaf(null);
  }, [leaf, p.chat]);
  // V's keyboard drawing (`a-kb`): an open leaf closes when the keyboard comes up, except Chat, whose line is the command line.
  useEffect(() => {
    if (keyboard) setLeaf((l) => (l === "chat" ? l : null));
  }, [keyboard]);

  const open = (id: PhoneLeafId) => {
    closeScreen();
    setLeaf(id);
  };
  const tap = (id: PhoneLeafId) => {
    closeScreen();
    setLeaf((cur) => (screen ? id : tapLeaf(cur, id)));
  };
  const close = () => {
    closeScreen();
    setLeaf(null);
  };
  const toLeaf = opened?.leaf;
  useEffect(() => {
    if (toLeaf) open(toLeaf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  const sheet = !!screen || leaf !== null;
  const attacked = sheet && state.attackLine !== "";
  const swipe = useSwipeMove(send, !keyboard);
  // The page's alert strip (.companion-alerts) sits under the tabs, or under the head while the keyboard hides them
  // (SYS-platform-beta/vellum-alert-over-tabs): a fixed 56 px put it over the tabs until closed.
  const topEdge = useTopBarBottom(keyboard);

  // The page grows to the screen's height while the keyboard is down (phone.css, WebKit 301108), as on the phone screen.
  useEffect(() => {
    document.documentElement.toggleAttribute("data-ph-full", !viewport.keyboard);
    return () => document.documentElement.removeAttribute("data-ph-full");
  }, [viewport.keyboard]);

  // The text above an open leaf: the newest PEEK_LINES rows at xterm's own row height.
  const termRef = useRef<HTMLElement>(null);
  const [row, setRow] = useState<number | null>(null);
  useLayoutEffect(() => {
    const r = termRef.current?.querySelector<HTMLElement>(".xterm-rows > div");
    if (r && r.offsetHeight > 0) setRow(r.offsetHeight);
  }, [sheet]);

  const tabButtons = (rail: boolean) => leaves.map((l) => {
    const on = screen ? screen.id === l.id : leaf === l.id;
    const dot = (l.id === "spells" && fresh.length > 0) || (l.id === "chat" && chatDot(p.chatUnread ?? 0, leaf));
    const fresher = l.id === "spells" && fresh.length > 0 ? `New spells: ${fresh.join(", ")}` : undefined;
    // Sideways the tab is its icon alone: the name is its accessible name, its hover title, and a label while a finger rests on it.
    const label = l.id === "chat" && dot ? "Chat, new lines" : rail ? l.name : undefined;
    return (
      <button key={l.id} type="button" className={`vlp-tab${on ? " on" : ""}`} aria-expanded={on} data-leaf={l.id}
        aria-label={label}
        title={fresher ?? (rail ? l.name : undefined)}
        {...(rail ? named.handlers(l.id) : {})}
        onClick={() => { if (!named.swallow()) tap(l.id); }}>
        {(rail || l.id !== "chat") && <TabIcon leaf={l.id} dark={dark} />}
        {/* a tab with no painted tile (Stream Tap, debug mode) keeps its name sideways too */}
        {(!rail || !tabIcon(l.id, dark)) && <span>{l.name}</span>}
        {dot && <i className="vlp-dot" aria-hidden="true" />}
      </button>
    );
  });
  const r = ribbon(state);
  const module = (id: ModuleId) => {
    const M = MODULE_COMPONENTS[id];
    return <M state={state} send={send} roomTracker={p.roomTracker} tap={p.tap} username={account} zone="right" write={p.write} />;
  };
  const title = screen ? screen.title : leaf === "chat" ? "Chat" : leaf ? LEAVES.find((l) => l.id === leaf)?.name : undefined;
  const stage: CSSProperties & { "--vlp-top": string } = {
    "--vlp-top": `${viewport.visibleTop}px`,
    height: viewport.visibleHeight,
    transform: viewport.visibleTop ? `translateY(${viewport.visibleTop}px)` : undefined,
  };
  const keeper = roomMarkOf(p.roomTracker, state.currentRoomId); // the place's map mark: the keeper mark and its tooltip
  const roomRef = useFirstWordFloor<HTMLHeadingElement>(2); // cap: screen  two lines at the name's own size, then smaller
  const roomName = (
    <>
      <h1 className="vl-roomname vlp-room" ref={roomRef}><FirstWord text={state.roomName || "—"} /></h1>
      {/* the keeper mark (place.ts): on the phone the place name is the head's, so the mark sits there, once */}
      {keeperMark(keeper) && <KeeperMark dark={dark} kind={keeper} />}
      {p.badge}
    </>
  );
  // Hits, Mana and Exp: the foot's first block upright, under Online and Notices in the keys strip sideways.
  // This Session at the Exp line's end, as in the computer book (owner s781 Session A; phone parity s803).
  const expLine = <ExpLine className="vlp-exp" state={state} send={send} cue={<SessionCue state={state} send={send} roomTracker={p.roomTracker} tap={p.tap} username={account} zone="right" />} />;
  // Owner s803 item 9 (D page): Hits, Mana and Exp in one block with one border, on the phone as on the computer. Sideways the block
  // holds Hits and Mana in the keys strip, and Exp is a thin row over the command line, where the text's width has room for it.
  const vitals = (
    <div className="vl-vitals" role="group" aria-label="Hits, Mana and Exp">
      {p.avatarSpot === "vitals" && <BookAvatar state={state} account={account} spot="vitals" />}
      <div className="vl-ribbon" role="group" aria-label="Hits and Mana">
        <Vital kind="hits" label="Hits" fill={r.hits.fill} text={r.hits.text} />
        {r.mana && <Vital kind="mana" label={state.poolLabel ?? "Mana"} fill={r.mana.fill} text={r.mana.text} />}
      </div>
      {!sideways && expLine}
    </div>
  );
  // One head per leaf, with one way out. On Chat it reads Hide, as the computer's (lazarus-chat-quick-hide) and Original's: the tab's
  // dot then marks new lines as the computer's Chat stamp counts them (interface parity, main s872). The chat's own title is off (vellum.css).
  const closeStamp = <button type="button" className="vl-stamp vlp-close" onClick={close}>{leaf === "chat" && !screen ? "Hide" : "Close"}</button>;

  return (
    <BookTokens.Provider value={dark}>
    <div ref={stageRef} className="vl-stage vlp ph" data-phone={sideways ? "landscape" : "portrait"} data-short={!sideways && viewport.height <= 600 ? "" : undefined /* vellum.css, "a short phone under attack" */} style={stage} data-dark={stageDark(v.pages)} data-combat={state.inCombat ? "1" : "0"} data-keyboard={keyboard ? "1" : "0"} data-sheet={sheet ? "1" : undefined}>
      <div className="vl-page vlp-page">
        {sideways ? (
          // The left strip: the tabs, then the menu at its foot. Away with the keyboard.
          !keyboard && (
            <nav ref={topEdge} className="vlp-rail" aria-label="Book tabs">
              <div className="vlp-railtabs">{tabButtons(true)}</div>
              {/* the held tab's name, outside the tabs' scroller so it can stand over the text beside its tab */}
              {named.at && <span className="vlp-tabname" role="tooltip" style={{ top: named.at.y }}>{leaves.find((l) => l.id === named.at!.id)?.name}</span>}
              <span className="vl-actions vlp-actions vlp-railfoot">{typeof p.actions === "function" ? p.actions(open) : p.actions}</span>
            </nav>
          )
        ) : (
        <header ref={keyboard ? topEdge : undefined} className="vlp-head">
          {p.avatarSpot === "head" && <BookAvatar state={state} account={account} spot="head" />}
          {roomName}
          {/* Online, as in the computer book's running head (owner s781 Online B; phone parity s803) */}
          <span className="vl-actions vlp-actions"><OnlineCount state={state} />{p.notices}{typeof p.actions === "function" ? p.actions(open) : p.actions}</span>
        </header>
        )}
        {sideways ? (
          // The right strip: Online and Notices, Hits/Mana, Exp, then the keys and the exits under the right thumb.
          !keyboard && (
            <aside className="vlp-side" aria-label="Hits, Mana and keys">
              <span className="vl-actions vlp-actions vlp-sidetop"><OnlineCount state={state} />{p.notices}</span>
              {vitals}
              <div className="vlp-keys">
                <PhoneActionsRow state={state} send={send} roomTracker={p.roomTracker} exits account={account} />
              </div>
            </aside>
          )
        ) : !keyboard && (
          <nav ref={topEdge} className="vlp-tabs" aria-label="Book tabs">{tabButtons(false)}</nav>
        )}
        <main ref={termRef} className="vl-term vlp-term" aria-label="Game output" style={sheet && !sideways ? { flex: "none", height: peekHeight(row, 8) } : undefined}>
          {p.terminal}
          {p.overlay}
        </main>
        {sheet && (
          <section className={attacked ? "vlp-leaf vlp-leaf-attacked" : "vlp-leaf"} aria-label={title}>
            <header className="vlp-leafhead">
              <h2 className="vlp-leaftitle">{title}</h2>
              {attacked && <AttackBadge round={state.attackRound} />}
              {closeStamp}
            </header>
            {attacked && <AttackLine line={state.attackLine} />}
            <div className="vl-leaf vlp-leafbody" data-leaf={screen ? `screen:${screen.id}` : leaf ?? undefined}>
              {!screen && leaf === "character" && p.avatarSpot === "leaf" && <BookAvatar state={state} account={account} spot="leaf" />}
              {screen ? <ScreenBody screen={screen} env={env} /> : leaf === "chat" ? p.chat?.() : leaf && (
                <Leaf id={leaf} env={env} module={module} map={() => <MapLeaf state={state} roomTracker={p.roomTracker} username={account} />} placeMap={(markers) => <PlaceMap state={state} roomTracker={p.roomTracker} username={account} markers={markers} />} roomTracker={p.roomTracker} />
              )}
            </div>
          </section>
        )}
        <footer className="vlp-foot">
          {sideways ? expLine : vitals}
          <VellumFight state={state} send={send} />
          <BuffStrip state={state} />
          <div className="vl-cmd vlp-cmd" data-swipe={keyboard ? undefined : ""} {...swipe.handlers}>
            {leaf === "chat" && p.chatLine ? p.chatLine(p.command) : p.command}
            {swipe.flash && <span key={swipe.flash.key} className="ph-swipe-flash" aria-hidden="true">{swipe.flash.dir.toUpperCase()}</span>}
            {/* sideways there is no head: the room name (with the keeper mark and the server's badge) ends the command line */}
            {sideways && <span className="vlp-cmdroom">{roomName}</span>}
          </div>
          {p.status && <div className="vl-status vlp-status">{p.status}</div>}
          {!keyboard && !sideways && (
            <div className="vlp-keys">
              <PhoneActionsRow state={state} send={send} roomTracker={p.roomTracker} exits account={account} />
            </div>
          )}
        </footer>
      </div>
    </div>
    </BookTokens.Provider>
  );
}

/**
 * A sideways tab's name while a finger rests on it (the Material pattern for an icon-only control: a long press shows its label).
 * Touch only; a mouse has the title. The press that showed the name opens nothing when the finger lifts.
 */
/**
 * The book's keys show whole (main s812), never one cut in half. Sideways, the keys' box is cut to the rows that fit above the
 * exits and the rest scroll inside it; upright, the keys in the row widen so a whole number of them fills it, and the row scrolls
 * a key at a time (scroll-snap in vellum.css).
 */
// cap: source packages/web-client/src/skins/vellum/vellum.css: the upright key's narrowest width, the 54 px of .vlp .lz-thumb.two .lz-thumb-slot
const KEY_MIN_PX = 54;
function useWholeKeys(stage: RefObject<HTMLElement | null>, sideways: boolean, on: boolean) {
  useLayoutEffect(() => {
    const el = stage.current;
    if (!on || !el) return;
    const fit = () => {
      const thumb = el.querySelector<HTMLElement>(".lz-thumb.two");
      const slots = thumb?.querySelector<HTMLElement>(".lz-thumb-slots");
      if (!thumb || !slots) return;
      const grid = getComputedStyle(slots);
      if (!sideways) {
        const gap = parseFloat(grid.columnGap) || 0, width = slots.clientWidth;
        if (!(width > 0)) return;
        const n = Math.max(1, Math.floor((width + gap) / (KEY_MIN_PX + gap)));
        const key = `${Math.floor(((width - (n - 1) * gap) / n) * 100) / 100}px`;
        if (slots.style.getPropertyValue("--vlp-key-w") !== key) slots.style.setProperty("--vlp-key-w", key);
        return;
      }
      const head = thumb.querySelector<HTMLElement>(":scope > .lz-thumb-head");
      if (!head) return;
      const row = parseFloat(grid.gridAutoRows), gap = parseFloat(grid.rowGap) || 0;
      const wrap = slots.parentElement === thumb ? slots : slots.parentElement!;
      const room = thumb.clientHeight - head.offsetHeight - (parseFloat(getComputedStyle(thumb).rowGap) || 0) - (wrap === slots ? 0 : wrap.offsetHeight - slots.offsetHeight);
      if (!(row > 0)) return;
      const rows = Math.max(1, Math.floor((room + gap) / (row + gap)));
      const height = `${rows * row + (rows - 1) * gap}px`;
      if (slots.style.maxHeight !== height) slots.style.maxHeight = height;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // a bar switched or a key added changes the rows; the game text's own rows never do (vellum-phone-keys-per-row)
    const mo = new MutationObserver((records) => { if (records.some(outsideTerminal)) fit(); });
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      el.querySelectorAll<HTMLElement>(".lz-thumb-slots").forEach((s) => { s.style.maxHeight = ""; s.style.removeProperty("--vlp-key-w"); });
    };
  }, [stage, sideways, on]);
}

function useHeldName() {
  const [at, setAt] = useState<{ id: PhoneLeafId; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = useRef(false);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const end = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setAt(null);
  };
  return {
    at,
    handlers: (id: PhoneLeafId) => ({
      onPointerDown: (e: React.PointerEvent) => {
        shown.current = false;
        if (e.pointerType !== "touch") return;
        if (timer.current) clearTimeout(timer.current);
        // the name stands level with its tab, measured against the strip (the tabs may have scrolled)
        const tab = e.currentTarget.getBoundingClientRect();
        const strip = e.currentTarget.closest(".vlp-rail")?.getBoundingClientRect();
        const y = tab.top + tab.height / 2 - (strip?.top ?? 0);
        timer.current = setTimeout(() => { shown.current = true; setAt({ id, y }); }, TAB_NAME_HOLD_MS);
      },
      onPointerUp: end,
      onPointerCancel: end,
      onPointerLeave: end,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    }),
    /** True once for the click that ends a press that showed the name. */
    swallow: () => {
      const was = shown.current;
      shown.current = false;
      return was;
    },
  };
}
