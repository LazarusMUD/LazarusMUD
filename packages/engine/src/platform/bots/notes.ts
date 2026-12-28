/**
 * SYS-platform-beta/bots-run-notes-logged (s504): a bot run's runner notes ("heading to buy a torch", "no shop you can reach
 * sells a ...", "saving for a ...") go to the server log, so a kit or route fault is diagnosed from the log, not blind. The
 * notes a run repeats all the time (walking, fighting, resting) are left out: they carry nothing a fault turns on and would
 * drown the rest. A host addition: no game text is involved.
 */

/** Notes the runner repeats in the ordinary course of a run (web-client nav/travel.ts `note`). */
const ROUTINE = /^(starting|walking|walking the loop|sneaking|backstabbing|fighting|attacking |casting |healing |picking up|looking at what the fight left|looking again|resting|safe, resting|backing off to rest|.* in the fight$)/;

/** The note worth a log line: not routine, and not the note last logged for this run. */
export function botNoteToLog(note: string, last: string | null): string | null {
  const n = note.trim();
  if (!n || n === last || ROUTINE.test(n)) return null;
  return n;
}
