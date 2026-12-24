import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { MODULE_COMPONENTS } from "../modules/index.js";
import { CharacterStrip } from "../modules/character.js";
import { PhoneActionsRow } from "../modules/controls.js";
import { THUMB_ROWS } from "../interface/thumbBar.js";
import { isFillScreen } from "../interface/dragFill.js";
import { useInterface } from "../interface/mode.js";
import { BUFF_ROW, buffChips } from "../interface/buffChips.js";
import { PhoneBarSets } from "../interface/ActionBars.js";
import type { ModuleProps } from "../modules/types.js";
import { partyShown } from "../interface/PartyVerbs.js";
import { MODULES } from "./registry.js";
import { LEVEL_ROW, PHONE_GEOMETRY, PHONE_TABS, isPhoneLandscape, keyboardClearsPage, tabModules, type PhoneTabId } from "./phone.js";
import { useSwipeMove } from "./swipe.js";
import { useTopBarBottom } from "./useTopBarBottom.js";
import type { Viewport } from "./useViewport.js";
import { PHONE_SCREEN_TERMINAL, useScreen, useScreenSocket } from "../interface/screen.js";
import { ScreenFrame } from "../interface/ScreenFrame.js";
import { FirstWord, useFirstWordFloor } from "../components/HeadName.js";
import "./phone.css";

export interface PhoneScreenProps extends Omit<ModuleProps, "zone"> {
  viewport: Viewport;
  debug: boolean;
  topBarActions: ReactNode;
  topBarStatus?: ReactNode;
  /** The status line (P28g phone B, owner s694); absent while it has nothing to say (`quietLine`). */
  status?: ReactNode;
  terminal: ReactNode;
  overlay?: ReactNode;
  command: ReactNode;
  /** The Chat button: the command bar's right end upright, the terminal's corner sideways (GameScreen `chatButton`). */
  chatButton?: ReactNode;
}

/**
 * The grid for each arrangement. Every region rendered has an area; the keyboard hides the
 * actions, sheet and tabs (not rendered), and sideways also the top bar and strip (CSS).
 *
 * The status line (`status`: there is one to show) sits under the command line upright, with or without the keyboard, so a
 * run's Stop stays a thumb away while typing (it was in the bar before P28g). Sideways it heads the side column under the
 * strip; with the keyboard open sideways only the terminal and command line show, as before.
 */
export function phoneGrid(landscape: boolean, keyboard: boolean, sheet: boolean, sheetH: number, status = false, screen = false, actsRows = 1, stripExtra = 0, screenKeys = false): CSSProperties {
  const g = PHONE_GEOMETRY;
  // The bar holds the place name, Help and the menu (and a sysop event or notices); its height is a floor.
  const top = `minmax(${g.topBar}px,auto)`;
  const q = (areas: string[]) => areas.map((a) => `"${a}"`).join(" ");
  const line = status ? ["auto"] : [];
  // A 1.5 screen's sheet (Lazarus, L1 D phone; style guide §7.1): the real terminal shortened to its newest lines, the
  // command line kept, the sheet between it and the tabs; the status and action rows hide. Sideways the terminal keeps its
  // full height and the sheet takes the side column. With the keyboard up the grid is today's and the sheet waits.
  // `screenKeys` (v15-drag-to-fill-touch-live): a screen whose rows fill keys (Spell Book, Pack) keeps the thumb bar under
  // it, so a held row has a key to slide onto (owner pick 3a B, s758: "Phone: hold the row, then slide onto the thumb bar").
  if (screen && !keyboard) {
    const keys = screenKeys ? [`${g.actionsRow * actsRows}px`] : [];
    return landscape
      ? {
          gridTemplateColumns: `minmax(0, 1fr) ${g.sideColumn}px`,
          gridTemplateRows: [top, `${g.strip + stripExtra}px`, "minmax(0,1fr)", ...keys, `${g.tabBar}px`].join(" "),
          gridTemplateAreas: q(["top top", "term strip", "term screen", ...(screenKeys ? ["term acts"] : []), "cmd tabs"]),
        }
      : {
          gridTemplateColumns: "minmax(0, 1fr)",
          gridTemplateRows: [top, `${g.strip + stripExtra}px`, `${PHONE_SCREEN_TERMINAL}px`, `${g.commandLine}px`, "minmax(0,1fr)", ...keys, `${g.tabBar}px`].join(" "),
          gridTemplateAreas: q(["top", "strip", "term", "cmd", "screen", ...(screenKeys ? ["acts"] : []), "tabs"]),
        };
  }
  if (keyboard) {
    return landscape
      ? { gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: `minmax(0, 1fr) ${g.commandLine}px`, gridTemplateAreas: q(["term", "cmd"]) }
      : {
          gridTemplateColumns: "minmax(0, 1fr)",
          gridTemplateRows: [top, `${g.strip + stripExtra}px`, "minmax(0, 1fr)", `${g.commandLine}px`, ...line].join(" "),
          gridTemplateAreas: q(["top", "strip", "term", "cmd", ...(status ? ["status"] : [])]),
        };
  }
  if (landscape) {
    // The command line shares the tab bar's row, so the terminal runs the full height beside the column.
    return {
      gridTemplateColumns: `minmax(0, 1fr) ${g.sideColumn}px`,
      gridTemplateRows: [top, `${g.strip + stripExtra}px`, ...line, sheet ? `${g.actionsRow}px` : "minmax(0, 1fr)", sheet ? "minmax(0, 1fr)" : "0px", `${g.tabBar}px`].join(" "),
      gridTemplateAreas: q(["top top", "term strip", ...(status ? ["term status"] : []), "term acts", "term sheet", "cmd tabs"]),
    };
  }
  // v15-phone-thumb-bar (pick B): under Lazarus the action row is two rows, exits over a row of big keys.
  const rows = [top, `${g.strip + stripExtra}px`, "minmax(0, 1fr)", `${g.commandLine}px`, ...line, `${g.actionsRow * actsRows}px`];
  const areas = ["top", "strip", "term", "cmd", ...(status ? ["status"] : []), "acts"];
  if (sheet) rows.push(`${sheetH}px`), areas.push("sheet");
  rows.push(`${g.tabBar}px`), areas.push("tabs");
  return { gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: rows.join(" "), gridTemplateAreas: q(areas) };
}

/**
 * The phone game screen (client-ui-spec §7.4, §7.4.1): the same modules and skins as the desktop
 * screen, arranged for one hand. Portrait stacks top bar, strip, terminal, command line, actions
 * and tabs; sideways puts the terminal left and the rest in a side column. The screen follows the
 * visible viewport, so the iOS keyboard never covers the command line; while it is open, only
 * the strip, terminal and command line show.
 */
export function PhoneScreen({ viewport, debug, topBarActions, topBarStatus, status, terminal, overlay, command, chatButton, ...props }: PhoneScreenProps) {
  const [tab, setTab] = useState<PhoneTabId | null>(null);
  const g = PHONE_GEOMETRY;
  const landscape = isPhoneLandscape(viewport.width, viewport.height);
  const keyboard = keyboardClearsPage(viewport);
  // A 1.5 screen (Lazarus only; null under Original) takes the sheet's place; with the keyboard up it waits.
  const { open: screen, close: closeScreen } = useScreen();
  const screenWs = useScreenSocket();
  const screenShown = !!screen && !keyboard;
  const screenKeys = screenShown && isFillScreen(screen!.id);
  const lineShown = !!status && !(landscape && keyboard) && !screenShown;
  const sheetH = Math.min(g.sheetMax, Math.round(viewport.visibleHeight * g.sheetShare));
  const showSheet = tab !== null && !keyboard && !screen;
  useEffect(() => {
    if (screen) setTab(null);
  }, [screen]);
  const modProps: ModuleProps = { ...props, zone: "right" };
  const swipe = useSwipeMove(props.send, !keyboard);
  const lazarus = useInterface() === "lazarus";
  const topBar = useTopBarBottom();
  const locRef = useFirstWordFloor<HTMLDivElement>();

  // The page grows to the screen's height while the keyboard is down (phone.css, WebKit 301108).
  useEffect(() => {
    document.documentElement.toggleAttribute("data-ph-full", !viewport.keyboard);
    return () => document.documentElement.removeAttribute("data-ph-full");
  }, [viewport.keyboard]);

  const style: CSSProperties = {
    height: viewport.visibleHeight,
    transform: viewport.visibleTop ? `translateY(${viewport.visibleTop}px)` : undefined,
    gap: g.gap,
    // v15-buff-strip (owner s758): the strip grows one chip row while the game says a spell is on you (Lazarus). Under Original
    // it grows by the level line, always (original-phone-exp-level-race, owner s817 pick A2).
    ...phoneGrid(landscape, keyboard, showSheet, sheetH, lineShown, screenShown, lazarus ? THUMB_ROWS : 1, lazarus ? (buffChips(props.state).length > 0 ? BUFF_ROW : 0) : LEVEL_ROW, screenKeys),
    // sideways, the alert strip keeps clear of the side column (phone.css; original-sideways-alerts-cover-exits)
    ...(landscape ? { "--ph-side": `${g.sideColumn + g.gap}px` } : {}),
  } as CSSProperties;

  const tabIds = tab ? tabModules(tab, debug, partyShown(props.state, lazarus)) : [];
  return (
    <div
      className="game-screen ph"
      data-phone={landscape ? "landscape" : "portrait"}
      data-keyboard={keyboard ? "1" : "0"}
      data-sheet={showSheet ? tab! : undefined}
      data-lz-screen={screenShown ? screen!.id : undefined}
      data-combat={props.state.inCombat ? "1" : "0"}
      style={style}
    >
      <header className="topbar" ref={topBar}>
        <div className="loc" ref={locRef}><FirstWord text={props.state.roomName || "—"} /></div>
        {topBarStatus}
        {/* Help and the menu (components/GameMenu.tsx, phone variant; SYS-platform-beta/client-topbar-menu) */}
        {topBarActions}
      </header>
      <section className="mod ph-strip" data-module="character" aria-label="Character">
        <div className="mod-b" data-noscroll="">
          <CharacterStrip state={props.state} username={props.username} send={props.send} levelLine={!lazarus} />
        </div>
      </section>
      <main className="term" aria-label="Game output">
        {terminal}
        {overlay}
        {landscape && chatButton}
      </main>
      <div className="cmd" data-swipe={keyboard ? undefined : ""} {...swipe.handlers}>
        {command}
        {!landscape && chatButton}
        {swipe.flash && (
          <span key={swipe.flash.key} className="ph-swipe-flash" aria-hidden="true">
            {swipe.flash.dir.toUpperCase()}
          </span>
        )}
      </div>
      {lineShown && <div className="sl-cell">{status}</div>}
      {!keyboard && (
        <>
          {(!screenShown || screenKeys) && (
            <section className="mod ph-acts" data-module="actions" aria-label={MODULES.actions.title}>
              <div className="mod-b">
                <PhoneActionsRow state={props.state} send={props.send} roomTracker={props.roomTracker} exits={tab !== "move"} account={props.username} />
              </div>
            </section>
          )}
          {screenShown && <ScreenFrame screen={screen!} onClose={closeScreen} attackLine={props.state.attackLine} attackRound={props.state.attackRound} env={{ state: props.state, send: props.send, ws: screenWs, phone: true }} />}
          {showSheet && (
            <div className="ph-sheet" role="tabpanel" aria-label={PHONE_TABS.find((t) => t.id === tab)!.label}>
              {tab === "more" && lazarus && <PhoneBarSets account={props.username} characterName={props.state.characterName} />}
              {tabIds.map((id) => {
                const Module = MODULE_COMPONENTS[id];
                // One module fills the sheet; several take their content's height and the sheet scrolls.
                const fill = tabIds.length === 1;
                return (
                  <section
                    key={id}
                    className="mod"
                    data-module={id}
                    data-fill={fill ? "" : undefined}
                    aria-label={MODULES[id].title}
                    style={fill ? { flex: "1 1 0", minHeight: Math.min(MODULES[id].height, sheetH) / 2 } : { flex: "none" }}
                  >
                    {tabIds.length > 1 && (
                      <div className="mod-h" style={{ height: 26 }}>
                        <span className="t">{MODULES[id].title}</span>
                      </div>
                    )}
                    <div className="mod-b" data-noscroll={MODULES[id].noScroll ? "" : undefined}>
                      <Module {...modProps} />
                    </div>
                  </section>
                );
              })}
            </div>
          )}
          <nav className="ph-tabs" role="tablist" aria-label="Panels">
            {PHONE_TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                className="tbtn"
                aria-selected={tab === t.id}
                aria-expanded={tab === t.id}
                data-tab={t.id}
                onClick={() => {
                  closeScreen();
                  setTab((cur) => (cur === t.id ? null : t.id));
                }}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </>
      )}
    </div>
  );
}
