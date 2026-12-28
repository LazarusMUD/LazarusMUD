import { manualSection } from "../manual/index.js";

/**
 * SYS-platform-beta/client-manual: a Settings hint's or tour step's "more" link to its manual section. Nothing shows until that
 * section is written (registered in manual/index.ts), so a link never leads to a missing page.
 */
export function ManualLink({ id, onOpen }: { id: string; onOpen?: (id: string) => void }) {
  if (!onOpen || !manualSection(id)) return null;
  return (
    <button type="button" className="manual-link" onClick={() => onOpen(id)}>
      More in the Manual
    </button>
  );
}
