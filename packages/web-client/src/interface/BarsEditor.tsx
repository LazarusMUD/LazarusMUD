import { useEffect, useRef } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { Landmark } from "@lazarus/automation/model/stream/rooms-layout";
import { ControlsDialog } from "../components/ControlsDialog.js";
import type { Binding } from "../keybinds/bindings.js";
import { ActionBarsView, useBars } from "./ActionBars.js";

export interface BarsEditorProps {
  state: GameState;
  send(line: string): void;
  account: string;
  roomMark?: Landmark | null;
  keys: { bindings: Binding[]; onChange: (next: Binding[]) => void; actionMode: boolean };
  /** The part it opens on: Keyboard Shortcuts' old opener lands on the keys. */
  section: "bars" | "keys";
  /** A phone has no keys to bind: the bars only (v15-phone-bars-empty-state). */
  phone?: boolean;
  onClose: () => void;
}

/**
 * SYS-platform-beta/v15-bars-editor (AB7, owner s699 "AB7 yes": one Bars editor inside M1): Settings' Action Bars place. The
 * Actions panel's arranging, the bars' own editing (move, fill, empty a slot; add, turn, size, remove a bar) and Keyboard
 * Shortcuts are one place: every bar first, always editable here (the panel's lock stays as the player left it), each slot with
 * the key that fires it, then the bindings (the walking keys and the player's own, kept as they were). Changes save at once,
 * as in the panel and the old window. A phone has the bars only, under the window head's own "Action Bars" (no second heading).
 */
export function BarsEditor(p: BarsEditorProps) {
  const [bars, update] = useBars(p.account || null, p.state.characterName);
  const keysRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (p.section === "keys") keysRef.current?.scrollIntoView?.({ block: "start" });
  }, [p.section]);
  return (
    <div className="lz-bars-editor">
      <section className="settings-pane-group">
        {/* On a phone the window head already reads "Action Bars" and Keyboard Shortcuts isn't here, so this heading would only
            repeat it; on a computer it labels the group beside Keyboard Shortcuts. */}
        {!p.phone && <h3>Action Bars</h3>}
        <div className="settings-pane-box">
          <ActionBarsView editor phone={p.phone} state={p.state} send={p.send} bars={bars} update={update} roomMark={p.roomMark} />
        </div>
      </section>
      {!p.phone && <section ref={keysRef} className="settings-pane-group" aria-label="Keyboard Shortcuts">
        <h3>Keyboard Shortcuts</h3>
        <div className="settings-pane-box">
          <ControlsDialog bare bindings={p.keys.bindings} onChange={p.keys.onChange} actionMode={p.keys.actionMode} onClose={p.onClose} />
        </div>
      </section>}
    </div>
  );
}
