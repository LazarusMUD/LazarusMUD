import { reloadPage } from "../embedded/embedded.js";
import { useEscapeLayer } from "./escapeLayer.js";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon.js";
import { TopBarBrand } from "../brand/TopBarBrand.js";
import { DeathsSection, type DeathsSectionProps } from "./DeathsSection.js";
import { SettingsDialog, SettingsPanel, type SettingsMenuProps } from "./SettingsMenu.js";
import { useSkin } from "../skins/index.js";
import { useUpdateAvailable } from "../update/UpdateBanner.js";

/** The top bar's "?" (Help) glyph; the button carries the name (`aria-label`). */
export function HelpGlyph() {
  return (
    <svg className="tb-glyph" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M9.3 9.2a2.8 2.8 0 0 1 5.4 1c0 1.9-2.7 2.5-2.7 4.1" />
      <circle cx="12" cy="17.6" r=".6" fill="currentColor" />
    </svg>
  );
}

function MenuGlyph({ open, more = false }: { open: boolean; more?: boolean }) {
  return (
    <svg className="tb-glyph" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      {open ? <path d="M6 6l12 12M18 6L6 18" /> : more ? <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3.2" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
    </svg>
  );
}

/** The top bar's Help button: an icon with its name for screen readers and a tooltip. */
export function HelpButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="tbtn tb-icon" aria-label="Help" title="Help" onClick={onClick}>
      <HelpGlyph />
    </button>
  );
}

export interface GameMenuProps {
  settings: SettingsMenuProps;
  /** Lazarus (v15-settings-one-window): the Settings row opens the one Settings window instead of drilling in. */
  onOpenSettings?: () => void;
  /** Manual (every menu, the phone's too: SYS-platform-beta/original-phone-menu-manual). */
  /** Opens the client manual (the top bar's ? opens the game's Help; style-audit-wording-picks, owner s635). */
  onManual?: () => void;
  onTour?: () => void;
  onContact: () => void;
  unreadReplies: number;
  onReport: () => void;
  connected: boolean;
  /** The Vellum book on a phone (vellum-phone-layout): the menu holds Help too (a row first), drawn as "…" (owner pick 1). */
  onHelp?: () => void;
  more?: boolean;
  /** Phone: the menu holds the buttons that switch character (more than one to switch to); the tour's step reads this mark. */
  chars?: boolean;
  /** Phone: the menu is a panel under the bar, headed by the brand, holding the bar's buttons too. */
  phone?: boolean;
  /** Phone: Characters, Travel and Auto-combat, above the menu's own rows. */
  lead?: ReactNode;
  /** Phone: Leave the Realm, below them. */
  tail?: ReactNode;
  /** The account's banked offline time as words ("2 h of Autopilot time"), shown at the top of the list; null when offline play is off. */
  offlineBank?: string | null;
  /** The Deaths section (SYS-platform-beta/death-history): `inline` is a collapsed section at the foot of the list, `sheet` a row that drills in. */
  deaths?: DeathsSectionProps & { placement?: "inline" | "sheet" };
  /** Layout fixture only: draw the menu open (on the Deaths sheet when `deaths` is `sheet`). */
  previewOpen?: boolean;
  /** v15-scrollback-search (Lazarus): opens the terminal's find bar; no row when absent. */
  onFind?: () => void;
  /** Save Game Text (mudplay-save-text-to-file): downloads the terminal's text; absent hides the row. */
  onSaveText?: () => void;
  /** v15-bank-screen (Lazarus; owner s728 Q2 = D): opens the Bank anywhere; no row when absent. */
  onBank?: () => void;
}

/**
 * The top bar's menu (SYS-platform-beta/client-topbar-menu, owner s415 option B): one hamburger button holding what a
 * player opens now and then: Settings (drills in, with a way back), Help, the tour, Message Sysop, Report a bug and
 * Reload the app. A dot on the button shows an unread sysop reply. Desktop draws it as a popover; a phone draws it as
 * the panel under the bar, with the bar's own buttons in it.
 */
export function GameMenu(p: GameMenuProps) {
  const [open, setOpen] = useState(p.previewOpen === true);
  const [view, setView] = useState<"list" | "settings" | "deaths">(p.previewOpen && p.deaths?.placement === "sheet" ? "deaths" : "list");
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // ux-settings-centred-dialog: a desktop skin may open Settings as a centred dialog instead of in the popover
  const skin = useSkin();
  const updateReady = useUpdateAvailable();
  const settingsDialog = !p.phone && skin.settingsAs === "dialog";
  const close = () => {
    setOpen(false);
    setView("list");
  };

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!rootRef.current?.contains(t) && !dialogRef.current?.contains(t)) close();
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);
  // the topmost layer closes on Esc (escapeLayer.ts); focus goes back to the menu button
  useEscapeLayer(() => {
    close();
    buttonRef.current?.focus();
  }, { open, ref: rootRef, focus: false });

  // The game screen is its own stacking layer (phone: `will-change: transform`; desktop: `position: fixed`), so the shell's
  // companion alert strip would paint over the panel: it stands aside while the menu is open (layout.css
  // `[data-game-menu]`; SYS-platform-beta/client-companion-alert-covers-menu, desktop since P43).
  useEffect(() => {
    if (!open) return;
    document.documentElement.dataset.gameMenu = "";
    return () => { delete document.documentElement.dataset.gameMenu; };
  }, [open]);

  const go = (fn?: () => void) => fn && (() => { close(); fn(); });
  const row = (label: string, icon: IconName, onClick: (() => void) | undefined, opts: { badge?: ReactNode; note?: string; disabled?: boolean } = {}) =>
    onClick && (
      <button type="button" role="menuitem" className="sv-row" onClick={onClick} disabled={opts.disabled}>
        <span className="sv-label"><Icon name={icon} size={17} className="gm-ico" />{label}</span>
        {opts.badge}
        {opts.note && <span className="hint">{opts.note}</span>}
      </button>
    );
  const unread = p.unreadReplies > 0 && (
    <span className="notices-count sv-end" aria-label={`${p.unreadReplies} unread repl${p.unreadReplies === 1 ? "y" : "ies"}`}>{p.unreadReplies}</span>
  );

  const list = (
    <div className="sv-group gm-list" role="menu" aria-label="Menu">
      {p.offlineBank && <p className="hint gm-bank" role="none">{p.offlineBank}</p>}
      {/* ux-menu-row-icons (canvas Modern-Game): four groups with a separator line between them; an empty group is dropped
          so two lines never meet. The skins show the icons and lines (HUD); elsewhere they are display: none. */}
      {[
        [row("Help", "book", go(p.onHelp)), p.onOpenSettings
          ? row("Settings", "sliders", go(p.onOpenSettings))
          : row("Settings", "sliders", () => setView("settings"), { badge: <span className="sv-end"><Icon name="chev" size={16} /></span> })],
        [row("Bank", "bank", go(p.onBank)), row("Find in Terminal", "search", go(p.onFind)), row("Save Game Text", "save", go(p.onSaveText), { note: "A text file of the game text" }), row("Manual", "book", go(p.onManual)), row("Show Tour", "spark", go(p.onTour), { note: "The extras this client adds" })],
        [row("Message Sysop…", "message", go(p.onContact), { badge: unread }), row("Report a Bug", "bug", go(p.onReport))],
        [
          p.deaths?.placement !== "sheet" && p.deaths && <DeathsSection {...p.deaths} />,
          p.deaths?.placement === "sheet" && row("Death Log", "skull", () => { p.deaths?.onOpen(); setView("deaths"); }, { badge: <span className="sv-end"><Icon name="chev" size={16} /></span> }),
          // guide §6.1: the row shows only when a newer build is ready (the same check as the update banner)
          updateReady && row("Update", "reload", reloadPage, { note: "Loads the newest version" }),
        ],
      ].map((g) => g.filter(Boolean)).filter((g) => g.length).map((g, i) => (
        <Fragment key={i}>{i > 0 && <div role="separator" className="gm-sep" />}{g.map((el, j) => <Fragment key={j}>{el}</Fragment>)}</Fragment>
      ))}
    </div>
  );
  const back = (
    <button type="button" className="sv-row gm-back" onClick={() => setView("list")}>
      <span className="sv-label"><Icon name="chev" size={16} className="flip" /> Menu</span>
    </button>
  );
  const deathsSheet = p.deaths && (
    <div className="sv-group gm-deaths">
      {back}
      <DeathsSection {...p.deaths} startOpen bare />
    </div>
  );
  const settings = <SettingsPanel {...p.settings} header={back} onClose={close} />;

  const button = (
    <button
      ref={buttonRef}
      type="button"
      className="tbtn tb-icon"
      aria-label={open ? "Close Menu" : "Menu"}
      title="Menu"
      aria-haspopup="true"
      aria-expanded={open}
      onClick={() => (open ? close() : setOpen(true))}
    >
      <MenuGlyph open={open && !!p.phone} more={p.more} />
      {p.unreadReplies > 0 && !open && <span className="tb-dot" aria-hidden="true" />}
    </button>
  );

  if (p.phone) {
    return (
      <div className="ph-menu" ref={rootRef} data-chars={p.chars ? "" : undefined}>
        {button}
        {open && (
          <div className="ph-menu-panel settings" onClick={(e) => {
            // the bar's buttons (Travel, Leave the Realm...) close the menu, as before
            if ((e.target as HTMLElement).closest(".tb-actions > .tbtn")) close();
          }}>
            {/* SYS-platform-beta/sysop-system-name-phone (owner s375): the phone's brand heads this menu, off the game screen */}
            <div className="brand ph-menu-brand"><TopBarBrand /></div>
            {view === "settings" ? settings : view === "deaths" ? deathsSheet : <>
              {p.lead && <div className="tb-actions">{p.lead}</div>}
              {list}
              {p.tail && <div className="tb-actions gm-tail">{p.tail}</div>}
            </>}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="game-menu" ref={rootRef}>
      {button}
      {open && view === "settings" && settingsDialog && (
        <SettingsDialog ref={dialogRef} {...p.settings} onClose={() => { close(); buttonRef.current?.focus(); }} />
      )}
      {open && (view === "settings" ? !settingsDialog && settings : view === "deaths" ? <div className="settings sv">{deathsSheet}</div> : <div className="settings sv">{list}</div>)}
    </div>
  );
}
