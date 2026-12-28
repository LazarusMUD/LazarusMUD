import { givenName } from "@lazarus/automation/model/party";
import type { CharacterStatus } from "../companions/companions.js";
import { chipState } from "../companions/quickSwitch.js";

/**
 * SYS-platform-beta/client-quick-char-switch: one top-bar chip per character on in this window; a click puts it on screen.
 * A press, by mouse or keyboard, ends on the command line of the character shown, already on screen or not (`onSwitch` does both), so
 * a screen reader hears the same thing after either: the command line's name. The phone's keyboard stays shut.
 * On the desktop they are tabs on the Character panel's head (`tabs`, P28 owner s689). The one on screen is pressed. Alt+N (its place in the row) and Alt+` work at the keyboard (`quickSwitch.ts`).
 */
export function CharacterChips({ keys, statuses, active, alerted, onSwitch, tabs = false }: {
  keys: readonly number[];
  statuses: Readonly<Record<number, CharacterStatus>>;
  active: number | null;
  alerted: ReadonlySet<number>;
  onSwitch: (key: number) => void;
  tabs?: boolean;
}) {
  if (keys.length < 2) return null;
  return (
    <span className={tabs ? "char-chips char-tabs" : "char-chips"} role="group" aria-label="Switch Character">
      {keys.map((key, i) => {
        const s = statuses[key];
        const name = givenName(s?.name ?? "") || "…";
        const state = chipState(s, alerted.has(key));
        const hp = s && s.maxHp > 0 ? Math.round((s.hp / s.maxHp) * 100) : null;
        const hint = `${name}${state ? ` (${state})` : ""}${hp !== null ? `, HP ${hp}%` : ""}${i < 9 ? ` · Alt+${i + 1}` : ""}`;
        return (
          <button
            key={key}
            type="button"
            className={`tbtn char-chip${state ? ` char-chip-${state.replace(" ", "-")}` : ""}`}
            aria-pressed={key === active}
            title={hint}
            aria-label={hint}
            onClick={() => onSwitch(key)}
          >
            {state && <span className="char-chip-dot" aria-hidden="true" />}
            {name}
          </button>
        );
      })}
    </span>
  );
}
