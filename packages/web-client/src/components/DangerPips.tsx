import type { LoopDanger } from "@lazarus/automation/nav/loopDanger";

/**
 * A loop's danger level as five pips, inline on the line it sits on (owner s532: candidate C; no sentence under it, no
 * height added). `label` shows the words "Danger level" before the pips (the confirm view and Make a loop); a list row
 * shows the pips alone, the words in its tooltip and accessible name.
 */
export function DangerPips({ danger, label = false }: { danger: LoopDanger | null; label?: boolean }) {
  if (!danger) return null;
  const tone = danger.pips <= 2 ? "easy" : danger.pips === 3 ? "steady" : danger.pips === 4 ? "tough" : "risky";
  return (
    <span className={`danger-pips ${tone}`} role="img" aria-label={`Danger Level ${danger.pips} of 5`} title={`Danger Level ${danger.pips} of 5`}>
      {label && <span className="danger-word" aria-hidden="true">Danger Level</span>}
      {[1, 2, 3, 4, 5].map((n) => (
        <svg key={n} width="8" height="8" viewBox="0 0 10 10" aria-hidden="true">
          {n <= danger.pips ? <circle cx="5" cy="5" r="4.5" fill="currentColor" /> : <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="1.2" opacity=".45" />}
        </svg>
      ))}
    </span>
  );
}
