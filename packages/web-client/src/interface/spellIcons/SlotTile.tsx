import type { CSSProperties } from "react";
import { KeyFace } from "./KeyFace.js";
import type { SlotIcon } from "./slotIcon.js";
import { tagText, type KeyOn } from "../keyStates.js";

/**
 * SYS-platform-beta/v15-spell-icons: a slot's face (owner picks M P S V X). The tile is tinted by the effect's theme token
 * (`--fx-<fx>`, set per theme in each skin's CSS); a steady ring while the game says the buff is on (no animation: noFlashing.test.ts). `names`: the short
 * name under the tile (pick S; the Action Bars setting turns it off). The button's name stays the slot's label (`label`).
 */
export function SlotTile({ icon, names, label, on }: { icon: SlotIcon; names: boolean; label: string; on?: KeyOn | null }) {
  // Owner s756 (Action Bar v2 P1): the tier halo/rays/frame and the reach badge are gone; who a key hits is words under it.
  // v15-bar-live-states (P2, owner pick s756 style 1): `on` given = the thick steady ring plus a corner tag saying who (You, an
  // initial, or party dots), so the meaning never rests on colour alone; without it, the icon's own ring (on you).
  const lit = on !== undefined ? !!on : icon.on;
  const tag = on ? tagText(on) : null;
  return (
    <>
      <KeyFace glyph={icon.glyph} fx={icon.fx} className={lit ? "on" : undefined}>
        {on && (tag !== null
          ? <span className="lz-ctag">{tag}</span>
          : on.who === "party" && <span className="lz-ctag dots">{Array.from({ length: on.of }, (_, i) => <i key={i} className={i < on.on ? "" : "off"} />)}</span>)}
      </KeyFace>
      {/* --word: the longest word's letters, so a skin can set the name small enough that no word breaks inside;
          data-wide past six letters, where a narrow key may take two places instead (phoneKeyWords) */}
      {names && <span className="lz-slot-name" aria-hidden="true" style={{ "--word": longestWord(icon.text) } as CSSProperties}
        data-wide={longestWord(icon.text) > 6 ? "" : undefined}>{icon.text}</span>}
      <span className="lz-sr">{label}</span>
    </>
  );
}

const longestWord = (text: string) => Math.max(1, ...text.split(/\s+/).map((w) => w.length));
