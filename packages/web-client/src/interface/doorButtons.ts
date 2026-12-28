/**
 * SYS-platform-beta/v15-door-buttons (v1.5.3 A6, hold lifted owner s728; scope approved by main s728). Door buttons come only from a
 * door the game printed: the room's obvious-exits line (GameState.exits) names a door by its state, noun and direction (engine
 * commands/doors.ts `doorLabel`:). Never the map's exit types
 * those would show a door the game never printed (a hidden one). Each button sends the line a player would type, so the game
 * answers, and refuses, in the terminal as always. A locked door is never printed as locked, so Picklock and Bash are offered on
 * every closed door and the game says whether it was locked; nothing is worked out here. Owner s729 picked the Doors strip
 * (DoorsStrip.tsx, at the end of the status line) over a verb ring on the door's compass key.
 */
import { exitDirection } from "../actions/filter.js";

/** One door the exits line printed. */
export interface PrintedDoor {
  /** The direction command (`n`, `u`, ...), as `open` / `close` / `picklock` / `bash` take it. */
  dir: string;
  /** The exit as printed (doorLabel's form plus the direction). */
  exit: string;
  open: boolean;
  /** The pad's short direction ("S", "Up") and the printed noun ("door", "gate", "trap door"): the desktop strip's short name. */
  short: string;
}

export type DoorVerbId = "open" | "close" | "picklock" | "bash";

export interface DoorVerb {
  id: DoorVerbId;
  label: string;
  line: string;
}

const DOOR_RE = /^(open|closed) (door|gate|trap door) \S+$/;

/** The doors the exits line printed, in its order; one per direction (the first, as the compass lights it). */
export function printedDoors(exits: readonly string[]): PrintedDoor[] {
  const out: PrintedDoor[] = [];
  const seen = new Set<string>();
  for (const raw of exits) {
    const exit = raw.trim();
    const m = DOOR_RE.exec(exit.toLowerCase());
    const dir = exitDirection(exit);
    if (!m || !dir || seen.has(dir.command)) continue;
    seen.add(dir.command);
    out.push({ dir: dir.command, exit, open: m[1] === "open", short: `${dir.label} ${m[2]}` });
  }
  return out;
}

/** A door's buttons: a closed one Open, Picklock, Bash; an open one Close. */
export function doorVerbs(d: PrintedDoor): DoorVerb[] {
  if (d.open) return [{ id: "close", label: "Close", line: `close ${d.dir}` }];
  return [
    { id: "open", label: "Open", line: `open ${d.dir}` },
    { id: "picklock", label: "Picklock", line: `picklock ${d.dir}` },
    { id: "bash", label: "Bash", line: `bash ${d.dir}` },
  ];
}
