/**
 * SEARCH's finds, read by the world's own lines (SYS-platform-beta/client-matchers-example-world; engine `commands/search.ts`):
 * roles `foundExit` and `foundTrap`, each ORDERED a direction's line (`%s` = the direction name), upwards, downwards.
 */
import type { OriginalsClientRole } from "@lazarus/protocol/originalsClient";
import { formatToRegExp, fromOriginals, roleList } from "../model/originals.js";

/** The role's three lines as anchored matchers (a direction's with its name as group 1); a line not sent is left out. */
const findRes = (role: OriginalsClientRole) =>
  fromOriginals((): { re: RegExp; dir?: "up" | "down" }[] => {
    const [any, up, down] = roleList(role).map((l) => l?.trim());
    const out: { re: RegExp; dir?: "up" | "down" }[] = [];
    if (any) out.push({ re: new RegExp(`^${formatToRegExp(any).replace("(.*?)", "([a-z]+)")}$`) });
    if (up) out.push({ re: new RegExp(`^${formatToRegExp(up)}$`), dir: "up" });
    if (down) out.push({ re: new RegExp(`^${formatToRegExp(down)}$`), dir: "down" });
    return out;
  });
const exitRes = findRes("foundExit");
const trapRes = findRes("foundTrap");

function direction(line: string, res: { re: RegExp; dir?: "up" | "down" }[]): string | null {
  const t = line.trim();
  for (const { re, dir } of res) {
    const m = re.exec(t);
    if (m) return dir ?? m[1]!;
  }
  return null;
}

/** The direction a successful SEARCH reports for an exit ("north" .., "up", "down"), or null. */
export function foundExitDirection(line: string): string | null {
  return direction(line, exitRes());
}

/** The direction a SEARCH reports a trap in, or null. */
export function foundTrapDirection(line: string): string | null {
  return direction(line, trapRes());
}
