import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useEscapeLayer } from "../components/escapeLayer.js";
import { Icon } from "../components/Icon.js";
import { SettingsPanel, type SettingsMenuProps } from "../components/SettingsMenu.js";
import { ControlsDialog } from "../components/ControlsDialog.js";
import { ActionsEditor } from "../components/ActionsEditor.js";
import { SettingsCards, navKeys, useAutomationPanes } from "../components/SettingsCards.js";
import { whoLine, type AutomationWho } from "../components/AutomationSettings.js";
import type { Automation } from "../automation/useAutomation.js";
import type { Travel } from "../nav/useTravel.js";
import type { Binding } from "../keybinds/bindings.js";
import type { ActionLayout } from "../actions/layout.js";
import type { KnownSpell } from "@lazarus/automation/model/stream/game-state";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { Landmark } from "@lazarus/automation/model/stream/rooms-layout";
import type { PlaceId, SettingsPlace } from "./settingsPlaces.js";
import { BarsEditor } from "./BarsEditor.js";
import { GameOptions } from "./GameOptionsPlace.js";
import type { GameOptionState } from "./gameOptions.js";
import "./settingsWindow.css";

export interface SettingsWindowProps {
  places: SettingsPlace[];
  /** The place it opens on (`openAt`). */
  at: PlaceId;
  phone: boolean;
  /** Look and Screen rows (today's Settings menu rows); Edit Layout closes the window first. */
  settings: SettingsMenuProps;
  keys: { bindings: Binding[]; onChange: (next: Binding[]) => void; actionMode: boolean };
  actions: { layout: ActionLayout; onChange: (next: ActionLayout) => void; spells: readonly KnownSpell[] | null };
  automation: { travel: Travel; automation: Automation };
  /** The Action Bars place (AB7, `v15-bars-editor`): the character's bars, and the part the window opened on. */
  bars?: { state: GameState; send(line: string): void; account: string; roomMark?: Landmark | null; section: "bars" | "keys" };
  /** The Game Options place (`v15-player-options`): what the game printed, and the send path (as typed). */
  options?: { state: GameOptionState; send(line: string): void };
  who?: AutomationWho | null;
  onClose: () => void;
}

/**
 * SYS-platform-beta/v15-settings-one-window (M1): one Settings window under Lazarus, a row of tabs across the top for its places
 * (Look, Screen, Keyboard Shortcuts, Actions, Automation; owner pick c, s712) and the chosen place under it; Automation keeps its
 * own list of sections inside its place. Changes save at once, as in each old window; Done,
 * Escape or the dim backdrop close it. A phone shows the places as a list that drills in, with a way back.
 */
export function SettingsWindow(p: SettingsWindowProps) {
  const titleId = useId();
  const paneId = useId();
  const doneRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [place, setPlace] = useState<PlaceId | null>(p.phone ? (p.at === p.places[0]?.id ? null : p.at) : p.at);
  const auto = useAutomationPanes(p.automation.travel, p.automation.automation);
  useEffect(() => {
    doneRef.current?.focus();
  }, []);
  // Game Options asks the game once per opening of the window (`profile`; its reply prints, as typed).
  const asked = useRef(false);

  const shown = p.places.find((x) => x.id === place) ?? (p.phone ? undefined : p.places[0]);
  const sendOptions = p.options?.send;
  useEffect(() => {
    if (shown?.id !== "options" || asked.current || !sendOptions) return;
    asked.current = true;
    sendOptions("profile");
  }, [shown?.id, sendOptions]);
  const pick = (id: PlaceId) => setPlace(id);
  const placeItem = (x: SettingsPlace) => (
    <button key={x.id} type="button" className="settings-nav-item" aria-current={x.id === shown?.id ? "true" : undefined}
      aria-controls={paneId} onClick={() => pick(x.id)}>
      <span className="settings-nav-title">{x.title}</span>
      {p.phone && <Icon name="chev" size={16} className="sw-chev" />}
    </button>
  );
  const subItems = () => auto.sections.map((x) => (
    <button key={x.id} type="button" className="settings-nav-item"
      aria-current={shown?.id === "automation" && x.id === auto.chosen ? "true" : undefined}
      aria-controls={paneId} onClick={() => { pick("automation"); auto.choose(x.id); }}>
      <span className="settings-nav-title">{x.title}</span>
      <span className="settings-nav-sum">{x.summary}</span>
    </button>
  ));

  const close = () => p.onClose();
  const body = (id: PlaceId): ReactNode => {
    if (id === "look" || id === "screen" || id === "ignored") return <SettingsPanel {...p.settings} place={id} onClose={close} />;
    if (id === "bars" && p.bars) return <BarsEditor {...p.bars} keys={p.keys} phone={p.phone} onClose={close} />;
    if (id === "keys") return <ControlsDialog bare bindings={p.keys.bindings} onChange={p.keys.onChange} actionMode={p.keys.actionMode} onClose={close} />;
    if (id === "actions") return <ActionsEditor bare {...p.actions} onClose={close} />;
    if (id === "options") return p.options ? <GameOptions state={p.options.state} send={p.options.send} /> : null;
    if (p.phone) return <div className="rows"><SettingsCards travel={p.automation.travel} automation={p.automation.automation} loop /></div>;
    return (
      <div className="sw-inner">
        <nav className="settings-nav" aria-label="Automation Sections" onKeyDown={(e) => navKeys(e, e.currentTarget)}>
          {subItems()}
          <div className="settings-nav-fill" />
          {auto.presetState}
        </nav>
        <div className="settings-pane">{auto.pane}</div>
      </div>
    );
  };

  const nav = p.phone ? (
    <nav ref={navRef} className="settings-nav sw-list" aria-label="Settings Places">
      {p.places.map(placeItem)}
    </nav>
  ) : (
    <nav ref={navRef} className="settings-nav sw-tabs" aria-label="Settings Places" onKeyDown={(e) => navKeys(e, navRef.current, true)}>
      {p.places.map(placeItem)}
    </nav>
  );

  const escRef = useRef<HTMLDivElement>(null);
  useEscapeLayer(close, { ref: escRef }); // Esc closes it wherever focus is (escapeLayer.ts)
  const title = p.phone && shown ? shown.title : "Settings";
  return (
    <div className="term-overlay controls-overlay" role="dialog" aria-modal="true" aria-labelledby={titleId}
      onClick={(e) => e.target === e.currentTarget && close()}
      ref={escRef}>
      <div className={`card controls automation-panes settings-window sw-${p.phone ? "phone" : "tabs"}`}>
        <header className="automation-head">
          {p.phone && shown && (
            <button type="button" className="tbtn sw-back" onClick={() => setPlace(null)}>
              <Icon name="chev" size={16} className="flip" /> Settings
            </button>
          )}
          <div className="automation-head-text">
            <h2 id={titleId}>{title}</h2>
            {/* A phone drilled into Automation still says whose settings these are (phone-automation-who-line). */}
            {(!(p.phone && shown) || shown?.id === "automation") && <p className="hint">{whoLine(p.who)}</p>}
          </div>
          {!p.phone && shown?.id === "automation" && auto.menus}
          <button ref={doneRef} type="button" className="tbtn primary" onClick={close}>Done</button>
        </header>
        <div className="automation-body">
          {(!p.phone || !shown) && nav}
          {shown && (
            <div id={paneId} className="settings-pane" role="region" aria-label={shown.title}>
              {body(shown.id)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
