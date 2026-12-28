// Moved from SettingsCards.tsx (SYS-platform-beta/settings-cards-split, audit CA-5): the Start From / Copy From presets, their Undo and the menu button.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "../Icon.js";
import { type Automation } from "../../automation/useAutomation.js";
import { type TravelSettings } from "@lazarus/automation/nav/travel";
import { type Travel } from "../../nav/useTravel.js";
import { type CharacterProfile } from "../../nav/travelStore.js";
import { applyPreset, presetIntact, presetsFor, PRESETS, type PresetId, type SettingsContext } from "@lazarus/automation/nav/settingsModel";

/** What Undo puts back: the settings and preset before a preset, or the whole profile before a copy. */
type Undo = { settings: TravelSettings; preset: PresetId | null; label: string; profile?: CharacterProfile };

/** A stored (lower-cased) character name as the player wrote it: each word capitalised. */
export const displayName = (name: string) => name.replace(/\b\w/g, (c) => c.toUpperCase());

/** Start From (presets that apply to this character), Copy From (the account's other characters, owner s314) and Undo. */
export function usePresets(travel: Travel, automation: Automation, ctx: SettingsContext) {
  const [undo, setUndo] = useState<Undo | null>(null);
  const s = travel.settings;
  const current = PRESETS.find((p) => p.id === travel.preset) ?? null;
  const put = (next: TravelSettings, preset: PresetId | null) => {
    travel.setPreset(next, preset);
    automation.setSettings({ restBelow: next.restBelow, restUntil: next.restUntil, runBelow: next.runBelow, laps: next.laps });
  };
  return {
    presets: presetsFor(ctx),
    current,
    intact: current ? presetIntact(s, current, ctx) : false,
    copySources: travel.copySources,
    undo,
    clearUndo: () => setUndo(null),
    start: (p: (typeof PRESETS)[number]) => {
      setUndo({ settings: s, preset: travel.preset, label: p.label });
      put(applyPreset(s, p, ctx), p.id);
    },
    copy: (name: string) => {
      const before = travel.copyFrom(name);
      if (before) setUndo({ settings: s, preset: travel.preset, label: displayName(name), profile: before });
    },
    revert: () => {
      if (!undo) return;
      if (undo.profile) travel.restoreProfile(undo.profile);
      else put(undo.settings, undo.preset);
      setUndo(null);
    },
  };
}

type Presets = ReturnType<typeof usePresets>;

/** The presets' state, with Undo right after one is applied or copied. */
export function PresetState({ p }: { p: Presets }) {
  return (
    <p className="settings-presets-state" aria-live="polite">
      {p.undo ? (
        <>
          {p.undo.profile ? `Copied from ${p.undo.label}.` : `Started from ${p.undo.label}.`}{" "}
          <button type="button" className="settings-link" onClick={p.revert}>Undo</button>
        </>
      ) : p.current ? (p.intact ? `${p.current.label}, unchanged.` : `From ${p.current.label}, changed.`) : null /* settings-own-line-removed (owner s619): no preset, no line */}
    </p>
  );
}

/** The cards' "Start From" and "Copy from" chips, and the state. */
export function PresetBar({ p }: { p: Presets }) {
  return (
    <div className="settings-presets">
      <div className="settings-presets-row" role="group" aria-label="Start From">
        <span className="settings-presets-label">Start From</span>
        {p.presets.map((x) => (
          <button key={x.id} type="button" className="settings-chip" aria-pressed={p.current?.id === x.id && p.intact} onClick={() => p.start(x)}>
            {x.label}
          </button>
        ))}
      </div>
      {p.copySources.length > 0 && (
        <div className="settings-presets-row" role="group" aria-label="Copy Another Character's Settings">
          <span className="settings-presets-label">Copy From</span>
          {p.copySources.map((name) => (
            <button key={name} type="button" className="settings-chip"
              title={`${displayName(name)}'s settings, monster rules, and items`}
              onClick={() => p.copy(name)}>
              {displayName(name)}
            </button>
          ))}
        </div>
      )}
      <PresetState p={p} />
    </div>
  );
}

/**
 * A button that opens a short menu below it (Start From, Copy From…): Down or a click opens it on its first item, Up and
 * Down move, Escape closes it back onto the button (and not the dialog), a click away or Tab closes it.
 */
export function MenuButton({ label, menuLabel, children }: { label: string; menuLabel: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>("[role^='menuitem']") ?? [])];
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  const menuKey = (e: KeyboardEvent<HTMLElement>) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") setOpen(false);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      list[(at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      list[e.key === "Home" ? 0 : list.length - 1]?.focus();
    }
  };
  return (
    <span className="settings-menu" ref={box}>
      <button ref={btn} type="button" className="tbtn settings-menu-btn" aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? menuId : undefined} onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}>
        <span>{label}</span>
        <Icon name="chevDown" size={12} />
      </button>
      {open && (
        <span id={menuId} className="settings-menu-list" role="menu" aria-label={menuLabel} onKeyDown={menuKey}>
          {children(close)}
        </span>
      )}
    </span>
  );
}
