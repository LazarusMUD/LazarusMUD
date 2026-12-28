/**
 * SYS-platform-beta/nav-stall-sweep (owner s594): plan every Travel destination and every catalogue lap on the real game data
 * for a spread of character profiles and start rooms, and list what the runner can't finish, grouped by cause.
 *
 * NOT a test (no `.test.ts`: it takes minutes and needs the operator's BYO data in packages/engine/data, which CI lacks).
 * Run from packages/web-client:
 *
 *   npx tsx src/nav/navStallSweep.census.ts                    # prints the report
 *   npx tsx src/nav/navStallSweep.census.ts --json out.json    # also writes every failure (plan ids and refusal texts)
 *   --profile "Thief L10"  one profile only (run the five in parallel: about 20 min each); --quick  two starts only; "Super L99" is the stall-of-data probe (over 40 min at s795: run it on a long-run host)
 *
 * It plans as `useTravel` `plan()` does (`planTrip`: route, levers elsewhere, key buy, one-way drop or gear, a guard fought
 * for a door's key, a jump, a light buy); a lap then runs `lapNoWayRound`. A plan that needs no choice is `ok`; one that needs
 * the player's yes (key buy, one-way, key fetch, jump, light buy) is `confirm`, counted apart. Only a plan with no way is FAIL. Game content stays untracked: the report names ids and rooms only.
 */
import fs from "node:fs";
import path from "node:path";
import { navDataFromDir } from "../headless/navDataFs.js";
import { buildRoomGraph } from "../model/stream/room-graph.js";
import type { RoomGraph } from "../model/stream/room-graph.js";
import type { NavCatalog } from "./catalog.js";
import { lapNoWay } from "./routeLevers.js";
import { lapTraveller, NO_WALK_WHY, routeTreeFrom, type RouteStep, type Traveller } from "./route.js";
import { lapKeyBuy, withoutLapKeys } from "./routeKeys.js";
import { darkNeed, lapGearAhead, lightBuyPlan } from "./routeGear.js";
import { planTrip } from "./planTrip.js";
import { guardOffers, scriptOffers } from "./keyDetour.js";
import { errandItems } from "./families.js";

const DATA = path.resolve(process.cwd(), "../engine/data");
if (!fs.existsSync(path.join(DATA, "rooms.json"))) {
  console.log("No BYO game data at", DATA, "- nothing to sweep.");
  process.exit(0);
}

const base = { race: "Human", copper: 0, items: [] as string[], evil: 0 };
const PROFILES: Record<string, Traveller> = {
  "Warrior L1": { ...base, className: "Warrior", level: 1, str: 60, picklocks: 0, picklock: false, traps: 0, maxHp: 35, sight: 0, agi: 50, copper: 5_000 },
  "Warrior L10": { ...base, className: "Warrior", level: 10, str: 80, picklocks: 0, picklock: false, traps: 0, maxHp: 150, sight: 0, agi: 60, copper: 200_000 },
  "Warrior L30": { ...base, className: "Warrior", level: 30, str: 100, picklocks: 0, picklock: false, traps: 0, maxHp: 450, sight: 0, agi: 70, copper: 2_000_000 },
  "Thief L10": { ...base, className: "Thief", level: 10, str: 55, picklocks: 60, picklock: true, traps: 45, maxHp: 80, sight: 0, agi: 75, copper: 100_000 },
  // --profile "Super L99": nothing the character's level, strength, picks or light could change is left, so a FAIL is a stall of the data or planner.
  "Super L99": { ...base, className: "Warrior", level: 99, str: 250, picklocks: 100, picklock: true, traps: 100, maxHp: 2000, sight: 0, agi: 250, copper: 100_000_000 },
  "Mage L20": { ...base, className: "Mage", level: 20, str: 40, picklocks: 0, picklock: false, traps: 0, maxHp: 90, sight: 0, agi: 50, copper: 1_000_000 },
};
const LIGHTS: Record<string, Partial<Traveller>> = { lit: { light: true }, unlit: { light: false } };

type Outcome = { kind: "ok" | "confirm" | "FAIL"; why: string };
type Tree = ReturnType<typeof routeTreeFrom>;

function planGoals(graph: RoomGraph, catalog: NavCatalog, here: string, goals: string[], who: Traveller, steps: readonly RouteStep[] | null, tree: Tree): Outcome {
  // The tree's plain route first (fast); else Travel's own planner (`planTrip`, as useTravel plan() calls it), with the key
  // offers a character that has seen nothing gets: keyed doors' guards (travel-guarded-door-keys, LOOPDROPS `seen`).
  let confirm = "";
  let got: string[] = [];
  // As useTravel planOne (nav-lap-gear-before-one-way): a lap's gear no shop near the lap sells is bought first, and the way
  // is planned from that shop.
  const ahead = steps ? lapGearAhead(graph, here, steps, who) : null;
  if (ahead) {
    here = ahead.toShop.to;
    who = { ...who, items: [...(who.items ?? []), ahead.item], copper: who.copper! - ahead.copper };
    tree = routeTreeFrom(graph, here, who);
    confirm = "lap gear buy";
  }
  if (!tree.routeTo(goals)) {
    const trip = planTrip({ graph, here, goals, who, offers: () => [...guardOffers(graph), ...scriptOffers(graph)], dropsMode: "seen", lap: steps ?? [] });
    if (typeof trip === "string") return { kind: "FAIL", why: trip };
    got = errandItems(trip);
    confirm = confirm || (trip.buy ? (trip.buy.gear ? "gear buy" : "key buy") : trip.oneWay ? "one-way drop" : trip.fetch ? "key fetch" : trip.jump ? "jump" : trip.cast ? "cast" : trip.dark ? "light buy" : "");
  } else if (who.copper !== undefined && steps && darkNeed(graph, steps, who) > 0 && lightBuyPlan(graph, here, goals, { ...who, copper: Number.MAX_SAFE_INTEGER }, {}, steps)) {
    confirm = "light buy";
  }
  if (!steps) return { kind: confirm ? "confirm" : "ok", why: confirm };
  const banks = catalog.destinations.filter((d) => d.kind === "bank").flatMap((d) => d.rooms);
  const lapBuy = lapKeyBuy(graph, steps, withoutLapKeys(graph, steps, who));
  // As useTravel planOne: the lap is judged carrying what the way's errands put in hand (a raft bought on the way).
  const held = lapTraveller(graph, here, banks, got.length ? { ...who, items: [...(who.items ?? []), ...got] } : who);
  const lapWho = lapBuy ? { ...held, items: [...(held.items ?? []), lapBuy.item] } : held;
  let stuck = lapNoWay(graph, steps, lapWho);
  if (stuck && confirm === "light buy" && !lapNoWay(graph, steps, { ...lapWho, lamp: { item: "light", light: Number.MAX_SAFE_INTEGER } })) stuck = null;
  if (stuck) return { kind: "FAIL", why: `lap: ${stuck}` };
  return { kind: confirm || lapBuy ? "confirm" : "ok", why: confirm || (lapBuy ? "lap key buy" : "") };
}

/** One cause label for a refusal text: specifics (names, numbers) folded away so equal causes group. */
export function causeOf(why: string): string {
  const w = why.replace(/^lap: /, "");
  const rules: [RegExp, string][] = [
    [/^a jump you make/, "jump that can miss"],
    [/searching needs a light/, "dark-room search (no light)"],
    [/too strong for you to bash or pick/, "door odds nil (bash and pick)"],
    [/lock too hard for you to pick/, "pick odds nil (type-2 lock)"],
    [/locked door/, "locked door, no picklock"],
    [/lever in another room opens/, "lever-toggled door (remote)"],
    [/hidden exit opened from another room/, "hidden exit opened from another room"],
    // An opener elsewhere whose own need stops this character (nav-remote-opener-why-text): its text ends "(to open it from <room>)".
    [/\(to open it from /, "opener in another room: its need unmet"],
    [/hidden exit Travel can't open/, "hidden exit Travel can't open"],
    [/level|gate/i, "level gate"],
    [/toll of/, "toll"],
    [/alignment/, "alignment test"],
    [/s only$/, "class/race-only exit"],
    [/a roll on your|^needs more |, needs more /, "stat roll"],
    [/^needs /, "key/item needed, none buyable"],
    [/no way there/, "no way there (disconnected from start)"],
    [new RegExp(NO_WALK_WHY), "no way to walk there (disconnected from start)"],
    [/moves? you|swept|drift|drop|pulls|carried/i, "moving room (drift)"],
    [/can't name/, "exit the client can't name"],
    [/fee of/, "command fee"],
    [/up to \d+ HP/, "damaging command move"],
    // Last, where HEAD's "other: an ability check" fell: a cause the player can act on names the row first (owner s637 follow-up).
    // nav-quest-step-earned (s638): "can't check" is a stage the stream has not seen reached; "rules out" one it knows is past.
    [/quest step Travel can't check/, "quest step (not seen reached)"],
    [/quest step your progress rules out/, "quest step (already past)"],
  ];
  for (const [re, label] of rules) if (re.test(w)) return label;
  return `other: ${w.replace(/\d+/g, "N").slice(0, 70)}`;
}

const t0 = Date.now();
const d = navDataFromDir(DATA)!;
const graph = buildRoomGraph(d.layout);
const catalog = d.nav;
console.log(`built map+catalogue in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${catalog.destinations.length} destinations, ${catalog.loops.length} laps`);

// Starts: the world start, then one service room in each distinct area (temples, banks, squares, trainers, guilds), capped.
const starts: { name: string; key: string }[] = [{ name: "start", key: catalog.startRoom! }];
const seenAreas = new Set<string>();
for (const kind of ["temple", "bank", "square", "trainer", "guild"] as const) {
  for (const dest of catalog.destinations.filter((x) => x.kind === kind)) {
    const key = dest.rooms[0];
    const area = dest.area || key;
    if (!graph.rooms.has(key) || seenAreas.has(area) || starts.some((s) => s.key === key)) continue;
    seenAreas.add(area);
    if (starts.length < 9) starts.push({ name: `${kind}@${area}`, key });
  }
}
console.log("starts:", starts.map((s) => `${s.name}=${s.key}`).join(", "));

interface Fail { plan: string; profile: string; start: string; cause: string; why: string }
const fails: Fail[] = [];
const tally = { plans: 0, ok: 0, confirm: 0, fail: 0 };
const confirms: Record<string, number> = {};
const notes: string[] = [];
const only = process.argv.includes("--quick");

const pick = process.argv.indexOf("--profile") > 0 ? process.argv[process.argv.indexOf("--profile") + 1] : null;
for (const [pname, prof] of Object.entries(PROFILES)) {
  if (pick ? pname !== pick : pname === "Super L99") continue;
  for (const [lname, light] of Object.entries(LIGHTS)) {
    const who: Traveller = { ...prof, ...light };
    for (const s of only ? starts.slice(0, 2) : starts) {
      const tree = routeTreeFrom(graph, s.key, who);
      const profile = `${pname} ${lname}`;
      const run = (id: string, goals: string[], steps: RouteStep[] | null) => {
        tally.plans++;
        let o: Outcome;
        try { o = planGoals(graph, catalog, s.key, goals, who, steps, tree); } catch (e) { o = { kind: "FAIL", why: `THROW ${(e as Error).message}` }; }
        if (o.kind === "FAIL") { tally.fail++; fails.push({ plan: id, profile, start: s.name, cause: causeOf(o.why), why: o.why }); }
        else if (o.kind === "confirm") { tally.confirm++; confirms[o.why] = (confirms[o.why] ?? 0) + 1; }
        else tally.ok++;
      };
      for (const dest of catalog.destinations) run(`dest:${dest.id}`, dest.rooms.filter((r) => graph.rooms.has(r)), null);
      for (const loop of catalog.loops) {
        if (loop.steps.length === 0) { notes.push(`${loop.id}: empty lap`); continue; }
        run(`lap:${loop.id}`, [...new Set(loop.steps.map((x) => x.from))], loop.steps);
      }
    }
    console.log(`  ${pname} ${lname}: done at ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}

// Lap shape: a lap whose steps don't chain (the runner re-syncs by route).
let broken = 0;
for (const loop of catalog.loops) {
  for (let i = 0; i + 1 < loop.steps.length; i++) {
    if (loop.steps[i].to !== loop.steps[i + 1].from && loop.steps[i].kind !== "lever") { broken++; notes.push(`${loop.id}: step ${i} ends ${loop.steps[i].to}, next starts ${loop.steps[i + 1].from}`); break; }
  }
}

console.log(`\nplans ${tally.plans}: ok ${tally.ok}, confirm ${tally.confirm} (${Object.entries(confirms).map(([k, n]) => `${k} ${n}`).join(", ")}), FAIL ${tally.fail}; laps with a broken chain: ${broken}`);
const byCause = new Map<string, Fail[]>();
for (const f of fails) byCause.set(f.cause, [...(byCause.get(f.cause) ?? []), f]);
for (const [cause, list] of [...byCause].sort((a, b) => b[1].length - a[1].length)) {
  const ids = new Set(list.map((f) => f.plan));
  const profiles = [...new Set(list.map((f) => f.profile))];
  console.log(`\n## ${cause}: ${list.length} failures, ${ids.size} distinct plans (${[...ids].filter((i) => i.startsWith("dest:")).length} dest, ${[...ids].filter((i) => i.startsWith("lap:")).length} lap), ${profiles.length} profiles`);
  console.log("   e.g.", [...ids].slice(0, 4).map((i) => `${i} [${list.find((f) => f.plan === i)!.why.slice(0, 90)}]`).join(" | "));
}
for (const n of notes.slice(0, 15)) console.log("note:", n);

const jsonAt = process.argv.indexOf("--json");
if (jsonAt > 0) fs.writeFileSync(process.argv[jsonAt + 1], JSON.stringify({ tally, confirms, starts, fails, notes }, null, 1));
