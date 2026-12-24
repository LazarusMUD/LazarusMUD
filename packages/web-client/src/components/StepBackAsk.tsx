import type { BackAsk } from "../nav/useTravel.js";
import { useEscapeLayer } from "./escapeLayer.js";
import { LeaveButton, LeaveCard } from "./LeaveDialog.js";
import { LethalBanner } from "./travel/TravelBanners.js";
import { lethalOffer } from "./travel/travelText.js";

/**
 * Step Back with Go Around Deadly Rooms ticked and no way back that misses them (SYS-platform-beta/way-round-every-trip): the
 * player has to say yes. Cancel sends nothing; the run the press stopped keeps its Resume Run.
 */
export function StepBackAsk({ ask, onGo, onCancel }: { ask: BackAsk; onGo: () => void; onCancel: () => void }) {
  useEscapeLayer(onCancel);
  return (
    <div className="term-overlay controls-overlay" role="dialog" aria-label="Step Back" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <LeaveCard title="Step Back" buttons={<><LeaveButton main onClick={onGo}>Go Anyway</LeaveButton><LeaveButton onClick={onCancel}>Cancel</LeaveButton></>}>
        <LethalBanner rooms={ask.lethal} offered={lethalOffer(ask.plan)} />
      </LeaveCard>
    </div>
  );
}
