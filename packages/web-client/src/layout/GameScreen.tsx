import { TopBarBrand } from "../brand/TopBarBrand.js";
import type { ReactNode } from "react";
import { MODULE_COMPONENTS } from "../modules/index.js";
import type { ModuleProps } from "../modules/types.js";
import { partyShown } from "../interface/PartyVerbs.js";
import { EditBar, EditableZones, type LayoutEditing } from "./LayoutEditor.js";
import { ModuleFrame } from "./ModuleFrame.js";
import { SizedZone } from "./SizedZone.js";
import { PhoneScreen } from "./PhoneScreen.js";
import { usePanelView } from "./panelView.js";
import { GEOMETRY, ZONES, desktopWidths, effectiveLayout, foldParty, type ModuleId, type Zone, type ZoneLayout } from "./registry.js";
import { useViewport } from "./useViewport.js";
import { useTopBarBottom } from "./useTopBarBottom.js";
import { useSkin } from "../skins/index.js";
import { NO_SLOTS, SlotsProvider, type DesktopSlots } from "./screenSlots.js";
import { FirstWord, useFirstWordFloor } from "../components/HeadName.js";
import "./layout.css";

export interface GameScreenProps extends Omit<ModuleProps, "zone"> {
  layout: ZoneLayout;
  /** Modules shown as their title bar alone (the saved layout, §7.2). */
  collapsed?: readonly ModuleId[];
  /** Present while the layout is unlocked (§7.1): the zones become drag targets and the edit bar covers the top bar. */
  editing?: LayoutEditing;
  debug: boolean;
  /** Help, the menu and Leave the Realm, at the top bar's right. */
  topBarActions: ReactNode;
  /** Phone only: a sysop event and the notices sit in the bar itself, not behind the Menu button. */
  topBarStatus?: ReactNode;
  /**
   * Where everything that is not navigation lives (`screenSlots.tsx`; P28, owner s689); the desktop bar holds `topBarActions`
   * alone. A phone takes only `status` (P28g phone B, owner s694), and leaves it out while `statusQuiet`.
   */
  slots?: DesktopSlots;
  /** The terminal, and anything that overlays it (disconnect card, modal editors). */
  terminal: ReactNode;
  overlay?: ReactNode;
  command: ReactNode;
  /**
   * Phone only (phone-chat-bubble-covers-table-end, owner pick s815 "Chat in the command bar"): the Chat button. Upright it sits
   * at the command bar's right end, clear of the game text; sideways it keeps the terminal's corner.
   */
  chatButton?: ReactNode;
}

/**
 * The game screen (client-ui-spec §4.1): fixed top bar, terminal and command line, and the
 * left/right stacks and bottom row of modules. Every track and gap comes from the registry.
 * Phones get the phone screen instead (§7.4); the saved layout applies only on the desktop.
 */
export function GameScreen(all: GameScreenProps) {
  const viewport = useViewport();
  if (viewport.phone) {
    const { layout: _desktopOnly, collapsed: _collapsed, editing: _editing, slots, ...phone } = all;
    return <PhoneScreen viewport={viewport} status={slots?.statusQuiet ? undefined : slots?.status} {...phone} />;
  }
  return <DesktopScreen {...all} width={viewport.width} />;
}

function DesktopScreen({ layout, collapsed = [], editing, debug, topBarActions, topBarStatus: _phoneStatus, slots = NO_SLOTS, terminal, overlay, command, chatButton: _phoneChat, width, ...props }: GameScreenProps & { width: number }) {
  const skin = useSkin();
  const { col, termPadX, maxWidth } = desktopWidths(width, skin.xtermFont.size, skin.xtermFont.cellEm);
  // The desktop zones are Original's alone (Lazarus on a desktop is the book, vellum-retire-15).
  const joined = partyShown(props.state, false);
  const shownZones = effectiveLayout(layout, debug, joined);
  // In a party the Party panel lives in the Online frame as a tab (foldParty); the editor still shows it on its own.
  const { zones, tabs } = editing ? { zones: shownZones, tabs: null } : foldParty(shownZones);
  const [chosen, choose, remembered] = usePanelView();
  const topBar = useTopBarBottom();
  const locRef = useFirstWordFloor<HTMLDivElement>();
  const partyRows = Math.min(6, props.state.party?.members.length ?? 0);
  const g = GEOMETRY;
  // Two rooms can share a name: the minimap's room key when there is one (the fixture has none).
  const roomKey = props.state.currentRoomId ?? props.state.roomName;
  const renderModule = (id: ModuleId, zone: Zone, panel?: ModuleProps["panel"]) => {
    const Module = MODULE_COMPONENTS[id];
    return <Module {...props} zone={zone} panel={panel} />;
  };
  return (
    <SlotsProvider value={slots}>
    <div
      className="game-screen"
      data-combat={props.state.inCombat ? "1" : "0"}
      data-editing={editing ? "1" : undefined}
      style={{
        padding: g.pad,
        ["--side-col" as string]: `${col}px`,
        ...(maxWidth ? { maxWidth, marginInline: "auto" } : {}),
        gap: g.gap,
        gridTemplateColumns: `${col}px minmax(0, 1fr) ${col}px`,
        // the bar's row grows if its line ever wraps, instead of covering the terminal (P28)
        // P28g: the status line's row under the command line is one line high; it grows only when its buttons wrap or its
        // "+N More" is opened, and then pushes the terminal up, never covers it.
        gridTemplateRows: `minmax(${g.topBar}px, auto) minmax(0, 1fr) ${g.commandLine}px auto ${g.bottomRow}px`,
      }}
    >
      <header className="topbar" ref={topBar}>
        {editing ? (
          // the layout editor takes the whole bar while editing (P28)
          <EditBar editing={editing} />
        ) : (
          <>
            <div className="brand"><TopBarBrand /></div>
            <div className="loc" ref={locRef}><FirstWord text={props.state.roomName || "—"} /></div>
            <div className="tb-actions">{topBarActions}</div>
          </>
        )}
      </header>
      {editing ? (
        <EditableZones editing={editing} debug={debug} party={joined} renderModule={renderModule} />
      ) : (
        ZONES.map((zone) =>
          zone === "bottom" ? (
            <div key={zone} className="zone" data-zone={zone} style={{ gap: g.gap }}>
              {zones[zone].map((id) => (
                <ModuleFrame key={id} id={id} zone={zone} collapsed={collapsed.includes(id)}>
                  {renderModule(id, zone)}
                </ModuleFrame>
              ))}
            </div>
          ) : (
            <SizedZone key={zone} zone={zone} ids={zones[zone]} collapsed={collapsed} col={col} roomKey={roomKey} tabs={!!tabs} partyRows={Math.max(1, partyRows)} partyFollowing={!!props.state.party?.following} chosen={chosen} remembered={remembered} onChoose={choose} render={(id, panel) => renderModule(id, zone, panel)} />
          ),
        )
      )}
      <main className="term" aria-label="Game output" style={{ paddingInline: termPadX }}>
        {terminal}
        {slots.frameTab && <div className="term-tab">{slots.frameTab}</div>}
        {overlay}
      </main>
      <div className="cmd">{command}</div>
      <div className="sl-cell">{!editing && slots.status}</div>
    </div>
    </SlotsProvider>
  );
}
