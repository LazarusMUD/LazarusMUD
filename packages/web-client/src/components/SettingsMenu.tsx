import { forwardRef, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { IgnoreApi } from "../chat/useIgnore.js";
import { IgnoredPlayers } from "./IgnoredPlayers.js";
import { Icon } from "./Icon.js";
import { PoweredBySettings } from "../brand/PoweredBy.js";
import { SKINS, usePickSkin, useSkin } from "../skins/index.js";
import { INTERFACE_MODES, useInterfaceState, type InterfaceMode } from "../interface/mode.js";
import { useVellumState } from "../interface/vellum/VellumProvider.js";
import { MARGIN_CHOICES, PAGES_CHOICES, type MarginShows, type Pages } from "../interface/vellum/vellum.js";
import { useAvatarsShown, useServerAvatars, useSetAvatarsShown } from "../avatar/shown.js";
import { popupPermission, saveAwayPrefs, useAwayPrefs } from "../interface/awayAlerts.js";
import { applyIcon, DEFAULT_ICON, ICON_SCHEMES, loadIconId, saveIconId } from "../brand/appIcon.js";
import { publicUrl } from "../publicUrl.js";

export interface SettingsMenuProps {
  rawMode: boolean;
  onRawModeChange: (raw: boolean) => void;
  /** Opens Settings → Keyboard Shortcuts; absent on a phone, which has no keys to bind. */
  onOpenControls?: () => void;
  /** Settings → Edit Layout (spec §7.1); absent on a phone and while the layout is already unlocked. */
  onUnlockLayout?: () => void;
  /** Settings → Automation (client-automation-settings-ui): the loop and travel settings cards. */
  onOpenAutomation?: () => void;
  /** Settings → Actions (client-actions-editor): arrange the Actions buttons. */
  onOpenActions?: () => void;
  /** Settings → Show Chat (SYS-platform-beta/client-chat-pane): shows the Chat window or the phone's Chat button. */
  chatShown?: boolean;
  onChatShownChange?: (shown: boolean) => void;
  /** Settings → Ignored Players (SYS-platform-beta/chat-ignore-player). */
  ignore?: IgnoreApi;
}

/**
 * Settings, opened from the top bar's menu (components/GameMenu.tsx; SYS-platform-beta/client-topbar-menu, owner s415).
 * Owner s372 (SYS-platform-beta/client-settings-tidy, look B): groups split by hairlines (Character, Look, Screen and
 * keys), one row per setting with its control on the right and a one-line note where it needs one. The tour, Help and
 * Reload the app moved to the menu (s415; now Update, shown while an update is ready). Skin switches instantly and is saved in this browser, per account
 * (skins/storage.ts; spec §5.1, §7.3). "Raw Terminal Input" sends keystrokes straight to the game, which modal editors
 * need (§2). The fixture draws it open (`?screen=settings`).
 */
export function SettingsPanel(p: SettingsMenuProps & {
  onClose: () => void;
  header?: ReactNode;
  /** One place of the one Settings window (v15-settings-one-window): only that group's rows, no group title; Keyboard
   *  Shortcuts, Automation and Actions are places of their own there. */
  place?: "look" | "screen" | "ignored";
}) {
  const skin = useSkin();
  const pickSkin = usePickSkin();
  const ui = useInterfaceState();
  const book = useVellumState();
  const avatars = useAvatarsShown();
  const setAvatars = useSetAvatarsShown();
  const serverAvatars = useServerAvatars();
  const [icon, setIcon] = useState(loadIconId);
  const pickIcon = (id: string) => {
    setIcon(id);
    saveIconId(id);
    applyIcon(id);
  };
  const away = useAwayPrefs();
  // mudplay-hidden-tab-alerts: the pop-up asks the browser's permission inside this click; a "no" leaves it off.
  const setPopup = (on: boolean) => {
    if (!on || popupPermission() === "granted") return saveAwayPrefs({ ...away, popup: on });
    if (popupPermission() === "unsupported") return;
    void Notification.requestPermission().then((ans) => saveAwayPrefs({ ...away, popup: ans === "granted" }));
  };
  const go = (fn?: () => void) => fn && (() => { p.onClose(); fn(); });
  const note = (text?: string) => text && <span className="hint">{text}</span>;
  const nav = (label: string, onClick: (() => void) | undefined, sub?: string) =>
    onClick && (
      <button type="button" className="sv-row" onClick={onClick}>
        <span className="sv-label">{label}</span>
        <span className="sv-end"><Icon name="chev" size={16} /></span>
        {note(sub)}
      </button>
    );
  const toggle = (label: string, on: boolean, set: (v: boolean) => void, sub: string) => (
    <label className="sv-row">
      <span className="sv-label">{label}</span>
      <input type="checkbox" className="sv-end" checked={on} onChange={(e) => set(e.target.checked)} />
      {note(sub)}
    </label>
  );
  const group = (title: string, rows: ReactNode) => (
    <div className="sv-group">
      {!p.place && <h4>{title}</h4>}
      {rows}
    </div>
  );

  return (
    <div className={p.place ? "settings sv sw-embed" : "settings sv"}>
      {p.header}
      {!p.place && (p.onOpenAutomation || p.onOpenActions) &&
        group("Character", <>
          {nav("Automation", go(p.onOpenAutomation), "Fight, rest, buffs, and loot")}
          {nav("Actions", go(p.onOpenActions), "Buttons and spells")}
        </>)}
      {(!p.place || p.place === "look") && group("Look", <>
        {/* v15-opt-in-switch: shown only while Lazarus is offered (ship gate, interface/mode.ts); Original is the default */}
        {ui.offered && (
          <label className="sv-row">
            <span className="sv-label">Interface</span>
            <select className="sv-end" aria-label="Interface" value={ui.mode} onChange={(e) => ui.pick(e.target.value as InterfaceMode)}>
              {INTERFACE_MODES.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            {note("Switch back any time")}
          </label>
        )}
        {/* v15-bar-action-mode-k4: opt-in, Lazarus and desktop only (the phone has no keys) */}
        {ui.mode === "lazarus" && p.onOpenControls &&
          toggle("Action Mode", ui.actionMode, ui.setActionMode, "1 to = fire Bar 1 · Shift for Bar 2 · Enter to type")}
        {/* D1 (owner s805, s803 item 10): with no Settings tab in the book, its own lines live here, by Interface */}
        {/* lazarus-dark-looks (owner 2026-12-20): one choice where the Dark Mode switch was; Slate is that switch's look */}
        {ui.mode === "lazarus" && (
          <label className="sv-row">
            <span className="sv-label">Pages</span>
            <select className="sv-end" aria-label="Pages" value={book.pages} onChange={(e) => book.set({ pages: e.target.value as Pages })}>
              {PAGES_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {/* vellum-margin-off (owner s820): one choice for the column beside the game text; Off gives the text its width */}
        {ui.mode === "lazarus" && (
          <label className="sv-row">
            <span className="sv-label">Margin</span>
            <select className="sv-end" aria-label="Margin" value={book.margin} onChange={(e) => book.set({ margin: e.target.value as MarginShows })}>
              {MARGIN_CHOICES.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            {note("Beside the game text: rooms, voices, fights")}
          </label>
        )}
        <label className="sv-row">
          <span className="sv-label">Theme</span>
          <select className="sv-end" aria-label="Theme" value={skin.id} onChange={(e) => pickSkin(e.target.value)}>
            {SKINS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {/* lazarus-theme-setting-dead: the book always wears its own look (owner s765), so say where the theme shows */}
          {ui.mode === "lazarus" && note("Original interface only")}
        </label>
        <div className="sv-row" role="radiogroup" aria-label="App Icon">
          <span className="sv-label">App Icon</span>
          <span className="sv-icons">
            {/* lazarus-settings-app-icon-empty: asked for as the box is drawn, never lazily (the phone's Look page slides in, and the box stood empty) */}
            {ICON_SCHEMES.map((s) => (
              <button
                key={s.id}
                type="button"
                className="sv-icon"
                role="radio"
                aria-checked={s.id === icon}
                aria-label={s.id === DEFAULT_ICON ? `${s.name} (default)` : s.name}
                title={s.name}
                onClick={() => pickIcon(s.id)}
              >
                <img src={publicUrl(`/icons/${s.id}-icon-192.png`)} alt="" width={26} height={26} decoding="async" />
              </button>
            ))}
          </span>
          <span className="hint sv-under">Home Screen: remove and re-add the app to change it</span>
        </div>
        {serverAvatars && setAvatars && toggle("Show Avatars", avatars, setAvatars, "Off saves room")}
      </>)}
      {(!p.place || p.place === "screen") && group("Screen and Keys", <>
        {nav("Edit Layout", go(p.onUnlockLayout), "Move, collapse, hide panels")}
        {p.onChatShownChange && toggle("Show Chat", p.chatShown !== false, p.onChatShownChange, "Chat in tabs, and in the game text")}
        {!p.place && nav("Keyboard Shortcuts", go(p.onOpenControls))}
        {toggle("Chime When Away", away.chime, (chime) => saveAwayPrefs({ ...away, chime }), "Tells, low health, inactivity, with this tab hidden")}
        {popupPermission() !== "unsupported" &&
          toggle("Pop-Up When Away", away.popup, setPopup, "Tells, low health, inactivity, with this tab hidden")}
        {toggle("Raw Terminal Input", p.rawMode, p.onRawModeChange, "Types straight into the game")}
      </>)}
      {(!p.place || p.place === "ignored") && p.ignore && group("Ignored Players", <IgnoredPlayers ignore={p.ignore} />)}
      {(!p.place || p.place === "look") && <div className="sv-foot"><PoweredBySettings /></div>}
    </div>
  );
}

/**
 * Settings as a centred dialog with a Done button (SYS-platform-beta/ux-settings-centred-dialog, canvas Modern-Settings),
 * for a skin whose `settingsAs` is "dialog" (HUD). Portalled to the body like Travel, so it covers the whole window
 * whatever the top bar's stacking. Done, Escape (GameMenu's handler) and a click on the dim backdrop close it. The ref is
 * the overlay, so the menu's outside-click check counts a click inside the dialog as inside the menu.
 */
export const SettingsDialog = forwardRef<HTMLDivElement, SettingsMenuProps & { onClose: () => void }>(function SettingsDialog(p, ref) {
  const titleId = useId();
  const doneRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    doneRef.current?.focus();
  }, []);
  const header = (
    <header className="sv-dlg-head">
      <h2 id={titleId}>Settings</h2>
      <button ref={doneRef} type="button" className="tbtn primary" onClick={p.onClose}>Done</button>
    </header>
  );
  return createPortal(
    <div
      ref={ref}
      className="term-overlay settings-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => e.target === e.currentTarget && p.onClose()}
    >
      <SettingsPanel {...p} header={header} />
    </div>,
    document.body,
  );
});
