import { useEffect } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import { cardModel, type OfflineCard } from "@lazarus/automation/nav/offlineCard";

interface Props {
  name: string;
  card: OfflineCard;
  /** Enter (taking the character back from the runner when it is still going), having seen this card. */
  onEnter: () => void;
  onBack: () => void;
}

/**
 * What the character did while the player was away (ADR-0027 amended s353): shown in the picker before entering, and from the
 * row's "Last offline run" any time. It reports only what the character saw in the game's output.
 */
export function OfflineCardDialog({ name, card, onEnter, onBack }: Props) {
  const m = cardModel(card);
  useEscapeLayer(onBack); // the topmost layer closes on Esc (escapeLayer.ts)
  return (
    <div className="offline-overlay" role="dialog" aria-modal="true" aria-label="While You Were Away" onClick={(e) => e.target === e.currentTarget && onBack()}>
      <div className="offline-card">
        <h2>While You Were Away</h2>
        <p className="lobby-slot-detail">{name}</p>
        <div className="offline-body">
          {m.lines.map((t) => <p key={t}>{t}</p>)}
          {m.deaths.map((d) => (
            <div key={d.text + (d.gear ?? "")} className="offline-death">
              <p>{d.text}</p>
              {d.gear && <p>{d.gear}</p>}
            </div>
          ))}
          {m.notes.map((t) => <p key={t} className="lobby-slot-note">{t}</p>)}
        </div>
        <div className="lobby-slot-actions">
          <button type="button" className="btn" onClick={onEnter} autoFocus>{m.mainLabel}</button>
          <button type="button" className="btn btn-secondary" onClick={onBack}>Back</button>
        </div>
      </div>
    </div>
  );
}
