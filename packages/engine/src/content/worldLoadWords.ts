/**
 * Why a world will not load, for a builder: the engine's own message (data/worldData.ts) speaks to a sysop about world.json and
 * rooms.json, and a builder has fields and records (SYS-platform-beta/editor-local-app: the first thing a new empty world says).
 */
const ANCHORS: Readonly<Record<string, string>> = {
  startRoom: "Start Room", recallRoom: "Recall Room", evilRecallRoom: "Evil Recall Room", deathDropRoom: "Death Drop Room",
  tournamentStartRoom: "Tournament Start Room",
};

export function worldLoadWords(e: Error): string {
  const m = /^The world's (\w+) is (\d+):(\d+), but rooms\.json has no such room\./.exec(e.message);
  const field = m && ANCHORS[m[1]!];
  if (!m || !field) return e.message;
  return `The ${field} is ${m[2]}/${m[3]}, and this world has no such room. Make that room, or set ${field} in World to a room it has.`;
}
