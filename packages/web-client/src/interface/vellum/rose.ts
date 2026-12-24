import { exitDirection } from "../../actions/filter.js";

/**
 * SYS-platform-beta/vellum-place-leaf: the Place leaf's Exits wind rose (greenlit Vellum design, mockup `rose()`). Lit from the
 * room's exit line and nothing else, as the 1.5 Compass (CompassModule): a point is lit when the game listed that way. A dim
 * point still sends, so the game gives its own refusal. An exit with words of its own (a closed-door form) lights its point and
 * names it; an exit with no direction word is a word button under the rose.
 */
export interface RoseExits {
  /** Move command ("n", "ne", "u") -> the exit as the game printed it. */
  lit: ReadonlyMap<string, string>;
  /** Exits with no direction word: sent as their own lower-cased words. */
  other: readonly string[];
}

export function roseExits(exits: readonly string[]): RoseExits {
  const lit = new Map<string, string>();
  const other: string[] = [];
  for (const exit of exits) {
    const dir = exitDirection(exit);
    if (!dir) other.push(exit);
    else if (!lit.has(dir.command)) lit.set(dir.command, exit.trim());
  }
  return { lit, other };
}

/** The eight points, clockwise from north: move command, label, bearing in degrees. */
export const ROSE_POINTS: readonly { command: string; label: string; deg: number }[] = [
  { command: "n", label: "N", deg: 0 },
  { command: "ne", label: "NE", deg: 45 },
  { command: "e", label: "E", deg: 90 },
  { command: "se", label: "SE", deg: 135 },
  { command: "s", label: "S", deg: 180 },
  { command: "sw", label: "SW", deg: 225 },
  { command: "w", label: "W", deg: 270 },
  { command: "nw", label: "NW", deg: 315 },
];

/** A point on the 200x200 rose: radius r from the centre at bearing deg (0 = up), rounded to 0.1. */
export function rosePoint(r: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [Math.round((100 + r * Math.sin(a)) * 10) / 10, Math.round((100 - r * Math.cos(a)) * 10) / 10];
}

/** The tooltip a rose button carries: the game's words when the exit has its own, else the command it sends. */
export function roseTitle(command: string, exit: string | undefined): string {
  if (!exit) return `Sends: ${command} (no exit seen)`;
  return exit.includes(" ") ? `${exit} (sends: ${command})` : `Sends: ${command}`;
}
