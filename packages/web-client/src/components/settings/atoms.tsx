// Moved from SettingsCards.tsx (SYS-platform-beta/settings-cards-split, audit CA-5): small controls (Check, Num, ItemPicker, titleWords) shared by the settings fields.
import { type ReactNode } from "react";
import { pickerOptions, type ItemChoices, type PickerWant } from "@lazarus/automation/automation/weapons";

/** Each word's first letter up, for a game name shown as a control label (-> "Copper Farthings"). */
export const titleWords = (t: string) => t.replace(/(^|\s)(\S)/g, (_m, sp: string, ch: string) => sp + ch.toUpperCase());

export function Check({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean }) {
  return (
    <label className="travel-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {/* One flex item, so inline markup in the label (a <code>) flows with the text (automation-backstab-label-wrap). */}
      <span>{label}</span>
    </label>
  );
}

// cap: budget a number field's default bounds are a percent, 0 to 100; callers with another range pass their own
export function Num({ label, hint, value, onChange, min = 0, max = 100, disabled = false }: { label: string; hint: string; value: number; onChange: (v: number) => void; min?: number; max?: number; disabled?: boolean }) {
  return (
    <label>
      {label}
      <input type="number" inputMode="numeric" min={min} max={max} value={value} disabled={disabled}
        onChange={(e) => onChange(Math.min(max, Math.max(min, Math.floor(Number(e.target.value) || 0))))} />
      <small>{hint}</small>
    </label>
  );
}

/**
 * A weapon picked from what the character carries (`SYS-platform-beta/automation-weapon-picker`): the game's own item names,
 * only the weapons, and for Backstab only those that can backstab (ADR-0028). A saved name not carried now stays chosen.
 */
export function ItemPicker({ label, hint, value, choices, onChange, want = "weapon", disabled = false }: { label: string; hint: string; value: string; choices: ItemChoices; onChange: (v: string) => void; want?: PickerWant; disabled?: boolean }) {
  const options = pickerOptions(choices, value, want);
  const shown = options.find((o) => o.value === value) ? value : options.find((o) => o.value.toLowerCase() === value.trim().toLowerCase())?.value ?? value;
  return (
    <label>
      {label}
      <select aria-label={label} value={shown} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <small>{hint}</small>
    </label>
  );
}
