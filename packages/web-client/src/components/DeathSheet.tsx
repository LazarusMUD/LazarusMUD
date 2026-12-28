/**
 * The permadeath sheet (client-ui-spec §10): the death text stays readable behind it; nothing dismisses it but its one
 * action. Shared by the live terminal and the layout fixture (`screen=death`).
 */
import { useSkin } from "../skins/index.js";
import { DeathSlip } from "../interface/vellum/VellumDialogs.js";

export function DeathSheet({ onBack }: { onBack: () => void }) {
  const book = useSkin().id === "vellum"; // the book draws its own slip (vellum-small-dialogs)
  return (
    <div className="term-overlay death-sheet" role="alertdialog" aria-modal="true" aria-label="Character Lost">
      {book ? <DeathSlip onBack={onBack} /> : <div className="card">
        <p>Your character is gone.</p>
        <div className="card-btns">
          <button className="tbtn primary" autoFocus onClick={onBack}>
            Back to Characters
          </button>
        </div>
      </div>}
    </div>
  );
}
