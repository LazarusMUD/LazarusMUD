import { useEffect, useRef, useState } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import { Icon } from "./Icon.js";
import type { AutoCombatControl } from "../automation/useAutoCombat.js";
import type { CombatProfile } from "../automation/profile.js";
import type { KnownSpell } from "@lazarus/automation/model/stream/game-state";

/** The top bar's auto-combat toggle (`SYS-platform-beta/client-autocombat-mode`). */
export function AutoCombatButton({ auto, disabled, title }: { auto: AutoCombatControl; disabled: boolean; title?: string }) {
  return (
    <button
      type="button"
      className={`tbtn${auto.on ? " primary" : ""}`}
      aria-pressed={auto.on}
      disabled={disabled}
      title={title ?? "Fights and rests. You move."}
      onClick={() => (auto.on ? auto.stop() : auto.start())}
    >
      <Icon name="sword" size={16} className="tb-ico" />
      Auto-Combat
      <span className="tb-tag" aria-hidden="true">{auto.on ? "On" : "Off"}</span>
    </button>
  );
}

const BUFF_MODES: readonly CombatProfile["buffsMode"][] = ["on", "between", "off"];
const BUFF_MODE_WORDS: Record<CombatProfile["buffsMode"], string> = { on: "Always", between: "Between Fights", off: "Never" };
const BUFF_MODE_HELP: Record<CombatProfile["buffsMode"], string> = {
  on: "Cast in and between fights",
  between: "Cast between fights",
  off: "Off, except light spells",
};

/** A buff rule this character can cast: not a light rule, and its spell is in the spellbook (`self` push). */
export function hasCastableBuff(profile: Pick<CombatProfile, "buffs">, spells: readonly KnownSpell[]): boolean {
  return profile.buffs.some((b) => b.kind !== "light" && spells.some((k) => k.short.toLowerCase() === b.spell.trim().toLowerCase()));
}

/**
 * SYS-platform-beta/automation-buffs-toggle (owner s523; look C picked s525): the quick Buffs control beside Auto-combat, shown
 * only for a character with a buff rule it can cast. "Buffs" toggles buffs off and back to the last way they were cast; the
 * arrow opens Always / Between Fights / Never (the profile's `buffsMode`; the same select is under Settings, Spells, Buffs).
 */
export function BuffsButton({ mode, onChange, disabled }: { mode: CombatProfile["buffsMode"]; onChange: (m: CombatProfile["buffsMode"]) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const last = useRef<CombatProfile["buffsMode"]>(mode === "off" ? "on" : mode);
  if (mode !== "off") last.current = mode;
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  useEscapeLayer(() => setOpen(false), { open, ref: box, focus: false }); // the topmost layer closes on Esc (escapeLayer.ts)
  const on = mode !== "off";
  return (
    <span className="buffs-ctl" ref={box} data-mode={mode}>
      <button
        type="button"
        className={`tbtn buffs-btn${on ? " primary" : ""}`}
        aria-pressed={on}
        disabled={disabled}
        title={`${BUFF_MODE_HELP[mode]}`}
        onClick={() => onChange(on ? "off" : last.current)}
      >
        Buffs
      </button>
      <button
        type="button"
        className={`tbtn buffs-caret${on ? " primary" : ""}`}
        aria-label={`When Buffs Are Cast: ${BUFF_MODE_WORDS[mode]}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="down" size={14} />
      </button>
      {open && (
        <span className="buffs-menu" role="menu" aria-label="When Buffs Are Cast">
          {BUFF_MODES.map((m) => (
            <button key={m} type="button" role="menuitemradio" aria-checked={m === mode} className="buffs-item"
              onClick={() => { onChange(m); setOpen(false); }}>
              <span className="buffs-tick">{m === mode && <Icon name="check" size={14} />}</span>
              <span>{BUFF_MODE_WORDS[m]}<small>{BUFF_MODE_HELP[m]}</small></span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
