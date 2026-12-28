import { useEffect, useState, type ReactNode } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import { useGameDataVersion } from "../../gameData.js";
import { xpBar } from "../../modules/character.js";
import { loadCatalog } from "../../nav/useTravel.js";
import { TRAIN_LINE, TRAIN_STATS_LINE, trainQuestion, type TrainingPage } from "./training.js";
import { Coins, Rub } from "./VellumLeaves.js";

/** The Travel catalogue's trainer halls and classes, loaded as Travel loads them (a publish's new data comes in quietly). */
export function useTrainingWorld(): Pick<NavCatalog, "trainers" | "classes"> | null {
  const [world, setWorld] = useState<Pick<NavCatalog, "trainers" | "classes"> | null>(null);
  const version = useGameDataVersion();
  useEffect(() => {
    let live = true;
    void loadCatalog().then((c) => live && setWorld(c), () => {});
    return () => { live = false; };
  }, [version]);
  return world;
}

/** The two buttons, or the Train question in their place until it is answered. No state of its own: `ask` is the page's. */
export function TrainButtons({ page, ask, onAsk, send }: { page: Pick<TrainingPage, "next" | "price">; ask: boolean; onAsk: (ask: boolean) => void; send: (line: string) => void }) {
  return (
    <div className="vl-tr-acts">
      {ask ? (
        <span className="vl-confirm vl-tr-confirm" role="group" aria-label={trainQuestion(page)}>
          <span className="vl-confirm-q">{trainQuestion(page)}</span>
          <span className="vl-row">
            <button type="button" className="vl-stamp on" aria-label="Confirm Train" onClick={() => { onAsk(false); send(TRAIN_LINE); }}>Train</button>
            <button type="button" className="vl-stamp" aria-label="Cancel Train" onClick={() => onAsk(false)}>Cancel</button>
          </span>
        </span>
      ) : (
        <>
          <button type="button" className="vl-stamp" onClick={() => onAsk(true)}>Train</button>
          <button type="button" className="vl-stamp" title={`Sends: ${TRAIN_STATS_LINE}`} onClick={() => send(TRAIN_STATS_LINE)}>Train Stats</button>
        </>
      )}
    </div>
  );
}

/**
 * SYS-platform-beta/lazarus-training-panel: the Shop tab's Training page, shown in a training hall. Train asks first, then sends
 * `train`; Train Stats sends `train stats` (the stat editor opens as for the typed line). Trainer Said is the game's own answer,
 * a printed line each. The buttons are never greyed from what the page knows: the game refuses in its own words.
 */
export function TrainingView({ page, state, send, phone = false, initialAsk = false, children }: {
  page: TrainingPage;
  state: Pick<GameState, "xpPercent" | "xpBanked" | "pack" | "statSheet" | "shopSaid" | "currentRoomId">;
  send: (line: string) => void;
  phone?: boolean;
  /** Test seam: the Train question already open. */
  initialAsk?: boolean;
  /** A hall that also sells: its For Sale list, under the Training part. */
  children?: ReactNode;
}) {
  const [ask, setAsk] = useState(initialAsk);
  useEffect(() => { setAsk(initialAsk); }, [state.currentRoomId, page.level, initialAsk]);
  const said = state.shopSaid && state.shopSaid.roomId === state.currentRoomId ? state.shopSaid.line : null;
  const cp = state.statSheet?.cp;
  // The phone keeps the two buttons (or the question) at the foot of the leaf while the page scrolls under them (`.vl-tr-foot`).
  const acts = <TrainButtons page={page} ask={ask} onAsk={setAsk} send={send} />;
  const saidBox = said && (
    <div className="vl-said" role="group" aria-label="Trainer Said" aria-live="polite">
      <Rub>Trainer Said</Rub>
      {said.split("\n").map((l, i) => <div key={i} className="vl-gline">{l}</div>)}
    </div>
  );
  return (
    <div className="vl-training" data-phone={phone ? "" : undefined}>
      <div className="vl-wares vl-tr">
        <section className="vl-col vl-tr-facts" aria-label="Training">
          <Rub>Training</Rub>
          <dl className="kv vl-tr-kv">
            <dt>Level</dt>
            <dd>{page.level}</dd>
            <dt>Exp</dt>
            <dd>{xpBar(state).text}</dd>
            {cp !== undefined && cp !== null && (
              <>
                <dt>CP</dt>
                <dd>{cp}</dd>
              </>
            )}
            {page.price && (
              <>
                <dt>Price for Level {page.next}</dt>
                <dd>{page.price}</dd>
              </>
            )}
          </dl>
          {page.refusal && <p className="vl-gline vl-tr-refusal">{page.refusal}</p>}
          <Rub>Coins</Rub>
          <Coins pack={state.pack} />
        </section>
        {phone ? saidBox : (
          <section className="vl-col vl-tr-side" aria-label="Train">
            {acts}
            {saidBox}
          </section>
        )}
      </div>
      {children}
      {phone && <section className="vl-tr-foot" aria-label="Train">{acts}</section>}
    </div>
  );
}
