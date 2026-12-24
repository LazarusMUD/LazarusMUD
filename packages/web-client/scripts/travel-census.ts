// Run from packages/web-client:
//   npx tsx scripts/travel-census.ts [out.json] [--level N] [--races] [--shard i/n]   report: the "No route" rows by reason
//   pnpm census:approve                                                               write .census/baseline.json
//   pnpm census:check                                                                 compare with it (the gate)
// SYS-platform-beta/travel-no-route-census (owner s651), a gate since SYS-platform-beta/test-census-baseline-gate (s656): every
// Travel destination x class from town, for a character carrying no items, planned as the Travel window plans it (`planTrip`,
// `src/nav/census.ts`). LOOPDROPS `seen` with nothing seen: the only key offers are keyed doors' guards. Copper is plenty, so a
// buy is never the reason. `--races` sweeps every race (as a Warrior) instead. Reads BYO data from packages/engine/data; the
// baseline names game content, so it lives untracked in .census/. No data or no baseline: --check skips, exit 0.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { buildNavData } from "@lazarus/automation/nav/navData";
import { buildRoomGraph } from "@lazarus/automation/model/stream/room-graph";
import { baselineOf, compareBaseline, gateFails, runCensus, type Baseline, type CensusRow, type CensusWho } from "@lazarus/automation/nav/census";

const DATA = path.resolve(import.meta.dirname, "../../engine/data");
const PICKLOCKS_ABILITY = 37;
const BASELINE = path.resolve(import.meta.dirname, "../.census/baseline.json");
const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const val = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const out = args.find((a) => a.endsWith(".json"));
const level = Number(val("--level")) || 1;
const races = flag("--races");
const [shard, shards] = flag("--shard") ? val("--shard")!.split("/").map(Number) : [0, 1];
const check = flag("--check");
const approve = flag("--approve");

const read = (n: string) => (fs.existsSync(path.join(DATA, n)) ? JSON.parse(fs.readFileSync(path.join(DATA, n), "utf8")) : null);

async function plan(sh: [number, number]): Promise<CensusRow[]> {
  const d = buildNavData({ json: read });
  if (!d) throw new Error("no BYO data in packages/engine/data");
  const graph = buildRoomGraph(d.layout);
  // Picklocks needs ability 37 on the class or the race (engine player/formulas.ts `picklocks`); route.ts then routes type-2 locks
  // for it (SYS-platform-beta/travel-census-picklock-classes; in the gate since its walk check passes a probe step, s746 I57).
  type Row = { name: string; abilities?: { id: number }[] };
  const rowsOf = (f: string): Row[] => (read(f) as Row[]).filter((c) => c.name);
  const picks = (r: Row | undefined) => !!r?.abilities?.some((a) => a.id === PICKLOCKS_ABILITY);
  const human = rowsOf("races.json").find((r) => r.name === "Human");
  const warrior = rowsOf("classes.json").find((c) => c.name === "Warrior");
  const who: CensusWho[] = races
    ? rowsOf("races.json").map((r) => ({ className: "Warrior", race: r.name, picklock: picks(r) || picks(warrior) }))
    : rowsOf("classes.json").map((c) => ({ className: c.name, race: "Human", picklock: picks(c) || picks(human) }));
  return runCensus({
    graph, start: d.nav.startRoom!, destinations: d.nav.destinations, who, level, shard: sh,
    progress: (dest, ms) => { if (ms > 5000) console.error(`[${sh[0]}/${sh[1]}] ${dest.name} ${ms} ms`); },
  });
}

/**
 * One shard's peak memory (SYS-platform-beta/shutdown-drain-boot-time, s762): 1.85 GB measured (Mac, level 1, shard 0/31). One
 * shard per core put 31 on a 32-core, 31 GB build box beside the other verify lanes, and the kernel killed shards and lane workers (OOM).
 */
const SHARD_BYTES = 2 * 1024 ** 3;

/** Shards to run at once: cores - 1, but no more than half the machine's memory holds (`CENSUS_SHARDS` overrides). */
function censusShards(cores: number, totalBytes: number, env: string | undefined): number {
  const asked = Number(env);
  if (Number.isInteger(asked) && asked > 0) return asked;
  return Math.max(1, Math.min(cores - 1, Math.floor(totalBytes / 2 / SHARD_BYTES)));
}

/** Plans with one worker process per shard (`censusShards`), merging their rows. */
function planParallel(): Promise<CensusRow[]> {
  const n = censusShards(os.availableParallelism(), os.totalmem(), process.env.CENSUS_SHARDS);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "census-"));
  const jobs = Array.from({ length: n }, (_, i) => new Promise<CensusRow[]>((resolve, reject) => {
    const f = path.join(dir, `${i}.json`);
    const c = spawn(process.execPath, [...process.execArgv, import.meta.filename, f, "--shard", `${i}/${n}`, "--level", String(level), "--rows-only"], { stdio: ["ignore", "ignore", "inherit"] });
    c.on("exit", (code) => (code === 0 ? resolve(JSON.parse(fs.readFileSync(f, "utf8")).rows) : reject(new Error(`shard ${i}/${n} exited ${code}`))));
  }));
  return Promise.all(jobs).then((r) => { fs.rmSync(dir, { recursive: true, force: true }); return r.flat(); });
}

function report(rows: CensusRow[], secs: string) {
  const by = new Map<string, Map<string, string[]>>();
  for (const r of rows.filter((r) => !r.routed)) {
    const g = by.get(r.why!) ?? new Map<string, string[]>();
    const k = `${r.dest} [${r.area}] (${r.kind})`;
    g.set(k, [...(g.get(k) ?? []), r.who]);
    by.set(r.why!, g);
  }
  const noRoute = rows.filter((r) => !r.routed).length;
  console.log(`${rows.length} plans, ${noRoute} no route (${secs} s)`);
  for (const [why, g] of [...by].sort((a, b) => b[1].size - a[1].size)) {
    console.log(`\n## ${why}  (${g.size} destinations)`);
    for (const [k, w] of g) console.log(`  ${k}: ${w.join(", ")}`);
  }
}

const list = (title: string, xs: string[]) => { if (xs.length) { console.log(`\n${title} (${xs.length})`); for (const x of xs.slice(0, 60)) console.log(`  ${x}`); if (xs.length > 60) console.log(`  ... and ${xs.length - 60} more`); } };

async function main() {
  if (!fs.existsSync(path.join(DATA, "rooms.json"))) {
    if (check || approve) { console.log("census: skipped: no BYO game data in packages/engine/data"); return; }
    throw new Error("no BYO data in packages/engine/data");
  }
  if (check && !fs.existsSync(BASELINE)) { console.log("census: skipped: no baseline. Create one on this machine with `pnpm census:approve` (writes .census/baseline.json, untracked)."); return; }
  const t0 = Date.now();
  const rows = check || approve ? await planParallel() : await plan([shard, shards]);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (flag("--rows-only") || (!check && !approve)) {
    if (out) fs.writeFileSync(out, JSON.stringify({ level, races, rows }));
    if (!flag("--rows-only")) report(rows, secs);
    return;
  }
  if (approve) {
    fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
    fs.writeFileSync(BASELINE, JSON.stringify(baselineOf(rows, level)));
    const viol = rows.filter((r) => r.violations.length).length;
    console.log(`census: baseline written (${rows.length} plans, ${rows.filter((r) => r.routed).length} routed, ${viol} with an accepted invariant violation) in ${secs} s: ${BASELINE}`);
    return;
  }
  const base = JSON.parse(fs.readFileSync(BASELINE, "utf8")) as Baseline;
  if (base.level !== level) console.log(`census: note: the baseline is level ${base.level}, this run level ${level}`);
  const c = compareBaseline(base, rows);
  list("REGRESSIONS: routed in the baseline, no route now", c.regressions);
  list("CHANGED REASON: the no-route reason code differs", c.changed);
  list("NEW INVARIANT VIOLATIONS (walkable / real reason)", c.violations);
  list("MISSING: in the baseline, not planned now", c.missing);
  list("added: planned now, not in the baseline", c.added);
  list("improvements: newly routed (run `pnpm census:approve` to accept)", c.improvements);
  if (gateFails(c)) { console.log(`\ncensus: FAIL (${secs} s)`); process.exitCode = 1; }
  else console.log(`\ncensus: ok, ${rows.length} plans, 0 regressions, ${c.improvements.length} improvements (${secs} s)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
