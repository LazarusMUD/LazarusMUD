// SYS-platform-beta/editor-restore-content-pairing: the Restore dialog's world question. A backup names the world it ran
// on; the Backup list reports how that pairs with the live world (engine platform/backups.ts `restorePairing`, mirrored
// here). Only another world asks; the same world, or a backup that names none, keeps the live world with no question.

import { isBool, isNum, isStr, lit, nul, shape, type Guard } from "../../lib/reply";
/** A world as the list shows it: its revision, short content hash and snapshot name (backups.ts WorldId). */
export interface WorldId { rev: number; hash: string; name: string }
/** backups.ts RestorePairing: `ask` = the sysop picks; `canTake` = the backup's world file is on this computer. */
export interface RestorePairing { kind: "same" | "other" | "unknown"; ask: boolean; canTake: boolean; backup: WorldId | null; live: WorldId | null }
const isWorldId: Guard<WorldId> = shape({ rev: isNum, hash: isStr, name: isStr });
export const isRestorePairing: Guard<RestorePairing> = shape({
  kind: lit("same", "other", "unknown"), ask: isBool, canTake: isBool, backup: nul(isWorldId), live: nul(isWorldId),
});
/** The pick sent to /api/restore/apply (restore.mjs `--world`). */
export type WorldPick = "keep" | "backup";

/** Whether the dialog asks at all. */
export const asksWorld = (w: RestorePairing | undefined): w is RestorePairing & { backup: WorldId; live: WorldId } =>
  !!w && w.ask && !!w.backup && !!w.live;

export const TAKE_MISSING = "Its world file is not on this computer.";
export const TAKE_LOSES =
  "The live world is set aside, together with the world edits published since the backup and any drafts not yet published. They are not deleted: the server keeps them in its db/restore-replaced folder.";

/** Step 2's line repeating the pick ("" when nothing was asked). */
export function worldPickLine(w: RestorePairing | undefined, pick: WorldPick): string {
  if (!asksWorld(w)) return "";
  return pick === "backup"
    ? `The restore also puts back the backup's world (revision ${w.backup.rev}). ${TAKE_LOSES}`
    : `The live world stays (revision ${w.live.rev}).`;
}

export function WorldChoice({ w, pick, onPick }: { w: RestorePairing | undefined; pick: WorldPick; onPick: (p: WorldPick) => void }) {
  if (!asksWorld(w)) return null;
  return (
    <div>
      <p>{`This backup ran on another version of the world (revision ${w.backup.rev}) than the live game (revision ${w.live.rev}).`}</p>
      <div role="radiogroup" aria-label="Which world">
        <label><input type="radio" name="rs-world" checked={pick === "keep"} onChange={() => onPick("keep")} />{` Keep the live world (revision ${w.live.rev})`}</label>
        <br />
        <label><input type="radio" name="rs-world" checked={pick === "backup"} disabled={!w.canTake} onChange={() => onPick("backup")} />{` Take the backup's world (revision ${w.backup.rev})`}</label>
        {!w.canTake && <span className="small muted">{` ${TAKE_MISSING}`}</span>}
      </div>
      {pick === "backup" && <p className="small">{TAKE_LOSES}</p>}
    </div>
  );
}
