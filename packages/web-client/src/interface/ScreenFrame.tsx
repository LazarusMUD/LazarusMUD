import { useSkin } from "../skins/index.js";
import type { OpenScreen, ScreenEnv } from "./screen.js";
import "./screen.css";

/**
 * The frame every 1.5 screen sits in (v15-screen-frame-desktop / v15-screen-sheet-phone; owner s699 L1 D). It wears the
 * module frame's classes (`mod`, `mod-h`, `mod-b`), so each theme draws it as it draws a panel. A plain region, never a
 * modal: the command line keeps taking input (style guide §7.1 rule 4), and the frame closes only from its Close button
 * (a view with nothing edited: §5).
 */
/**
 * `attackLine` (v15-attack-cue, owner s698): the line the server tagged as an attack on this character, held until the next
 * command (`GameState.attackLine`; "" = none). While it is set the frame turns a steady red, the header says "Under attack" (word
 * and icon, not colour alone) and the game's own line sits pinned under it, so a screen over the terminal never hides a blow.
 * The frame and words stay steady (noFlashing.test.ts). `attackRound` (owner s706 pick B): the icon swings about its hilt once
 * per new round of blows (`GameState.attackRound`; the key restarts it), then rests; still under reduced motion (screen.css).
 */
export function ScreenFrame({
  screen,
  onClose,
  attackLine = "",
  attackRound = 0,
  env,
}: {
  screen: OpenScreen;
  onClose: () => void;
  attackLine?: string;
  attackRound?: number;
  /** The live game for a body drawn from it; without it such a body draws nothing. */
  env?: ScreenEnv;
}) {
  const skin = useSkin();
  const attacked = attackLine !== "";
  return (
    <section
      className={attacked ? "mod lz-screen lz-screen-attacked" : "mod lz-screen"}
      aria-label={screen.title}
      data-screen-id={screen.id}
    >
      <header className="mod-h">
        <h2 className="t">{screen.title}</h2>
        {attacked && <AttackBadge round={attackRound} />}
        <button type="button" className="ctl-b lz-screen-close" aria-label="Close" title="Close" onClick={onClose}>
          {skin.icons.close}
          <span className="lz-screen-close-word">Close</span>
        </button>
      </header>
      {attacked && <AttackLine line={attackLine} />}
      <div className="mod-b lz-screen-b">{typeof screen.body === "function" ? (env ? screen.body(env) : null) : screen.body}</div>
    </section>
  );
}

/** The cue's header half: "Under attack" with the icon that swings once per new round (`round` keys it). Shared with the phone
 *  book's leaf head (vellum-phone-attack-cue), so both draw one cue. */
export function AttackBadge({ round }: { round: number }) {
  const skin = useSkin();
  return (
    <span className="lz-attack-badge">
      <span className="lz-attack-swing" key={round} aria-hidden="true">
        {skin.icons.attack}
      </span>
      Under attack
    </span>
  );
}

/** The cue's pinned half: the game's own attack line, as the server sent it. */
export function AttackLine({ line }: { line: string }) {
  return (
    <p className="lz-attack-line" role="status">
      {line}
    </p>
  );
}
