import { useRef, useState } from "react";
import { useEscapeLayer } from "./escapeLayer.js";

/** The box that names what the player keeps (a saved place, a path, a loop), with its button and Cancel. Its keys stay its own. */
export function NameForm({ label, name, verb, onDone, onCancel }: { label: string; name: string; verb: string; onDone: (name: string) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState(name);
  const ref = useRef<HTMLFormElement>(null);
  useEscapeLayer(onCancel, { ref }); // Esc leaves the box, not the window it is in
  return (
    <form ref={ref} className="loop-rename" onSubmit={(e) => { e.preventDefault(); onDone(typed); }}
      onKeyDown={(e) => { if (e.key.length === 1 || e.key.startsWith("Arrow")) e.stopPropagation(); /* the large map turns and zooms by key */ }}>
      <input type="text" aria-label={label} value={typed} autoFocus spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
      <button type="submit" className="tbtn primary">{verb}</button>
      <button type="button" className="tbtn" onClick={onCancel}>Cancel</button>
    </form>
  );
}
