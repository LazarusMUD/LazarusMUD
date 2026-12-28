// Server › Performance (SYS-platform-beta/metrics-console, mmud/docs/ideas/server-metrics.md §6): how smoothly the game
// server has run, from the numbers it records every 10 seconds. One chart per question, a tab per time range, plain
// words and a ? on each chart. The page asks the server again every 30 seconds while it is open.
import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { useLoad } from "../../app/useLoad";
import { Card, Page, PageTabs, type HelpEntry } from "../../kit";
import { fmtTime } from "../../lib/format";
import {
  CHART_META, RANGE_TABS, latest, loadCharts, plotData,
  type ChartData, type ChartMeta, type ChartReport, type RangeSlug,
} from "../../lib/server-performance";
import { zoneNow } from "../../lib/zone";
import "../../styles/server.css";

export const help = {
  tick: {
    guide: "perf-game-speed",
    what: <>
      <p>How long the game server took for each beat. A beat is the game's once-a-second update of the whole world.</p>
      <p>The line marks the slow beats: only 1 beat in 100 took longer than the line. The shaded area reaches up to the single slowest beat.</p>
      <p>Low and flat is good. A line near 1 second means players feel lag.</p>
    </>,
    trouble: <p>If it climbs with the number of players, the computer is too small for them. If it climbs on its own, look at Pauses and Memory for the cause.</p>,
  },
  stall: {
    guide: "perf-pauses",
    what: <>
      <p>Moments when the game server was stuck and could not answer anyone, even between beats.</p>
      <p>The line marks the long pauses: only 1 pause in 100 was longer than the line. The shaded area reaches up to the single longest pause.</p>
    </>,
    trouble: <p>Pauses at the same time each night are usually the nightly cleanup or a backup, but pauses at random times are worth a look in Activity &amp; Logs.</p>,
  },
  players: {
    guide: "perf-players",
    what: <p>How many players were in the game. The line is the average; the shaded area is the most at once.</p>,
  },
  cpu: {
    guide: "perf-cpu",
    what: <>
      <p>How busy the game server was, as a share of one processor core. The game runs on one core, but its helper threads count too, so the chart can pass 100%.</p>
      <p>The line is the average; the shaded area is the busiest moment.</p>
    </>,
  },
  memory: {
    guide: "perf-memory",
    what: <p>How much of the computer's memory the game server used. Most of it holds the game world, so it changes little with players.</p>,
    trouble: <p>A line that keeps climbing for days points to a fault in the game server. Restarting it frees the memory, but tell the <a href="https://github.com/LazarusMUD/LazarusMUD/issues" target="_blank" rel="noopener noreferrer">LazarusMUD project</a> how fast memory use grew.</p>,
  },
  save: {
    guide: "perf-save-time",
    what: <>
      <p>How long the game server took to save one character. It saves each character as they play.</p>
      <p>The line marks the slow saves: only 1 save in 100 was slower than the line. The shaded area reaches up to the single slowest save.</p>
    </>,
    trouble: <p>Slow saves usually mean the disk is slow or nearly full.</p>,
  },
  errors: {
    guide: "perf-errors",
    what: <p>How many errors the game server wrote to its log. Each one is a fault to look at; zero is normal.</p>,
    trouble: <p>Read them on Server › Activity &amp; Logs, around the time of the rise.</p>,
  },
  lag: {
    guide: "perf-lag",
    what: <>
      <p>The time a message takes to reach a player and come back, through Cloudflare to your server. It is measured for every player every 10 seconds.</p>
      <p>The line is the typical player: half the players were faster and half slower. The shaded area reaches up to the slow players: only 1 player in 20 was slower than its top edge.</p>
    </>,
    trouble: <p>If everyone gets slow at once, the problem is the server or its connection: compare Game Speed and CPU at that time. If only one player is slow, it is their own link (Players › Online Now shows each player).</p>,
  },
} satisfies Record<string, HelpEntry>;

/** The token colours a chart is drawn in, read from the page so dark and light both work. */
function tokens(): { line: string; band: string; grid: string; text: string } {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => css.getPropertyValue(n).trim() || d;
  const accent = v("--accent", "#5fb3a1");
  return { line: accent, band: `color-mix(in srgb, ${accent} 22%, transparent)`, grid: v("--line", "#2e3642"), text: v("--muted", "#9aa4b2") };
}

/** The words under a chart for the point under the pointer: its time, then the line and the worst value. */
export function readout(meta: ChartMeta, ts: number, line: number | null, band: number | null): string {
  if (line == null) return `${fmtTime(ts * 1000)}: not running`;
  const parts = [fmtTime(ts * 1000), `${meta.line} ${meta.fmt(line)}`];
  if (meta.band && band != null) parts.push(`${meta.band} ${meta.fmt(band)}`);
  return parts.join(" · ");
}

function Chart({ meta, data, report }: { meta: ChartMeta; data: ChartData; report: ChartReport }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<string>("");
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const t = tokens();
    const zone = zoneNow();
    const axis = { stroke: t.text, grid: { stroke: t.grid, width: 1 }, ticks: { stroke: t.grid, width: 1 }, font: "12px system-ui, sans-serif" };
    const cols = plotData(data.points, report.step);
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height: 160,
      tzDate: (ts) => uPlot.tzDate(new Date(ts * 1000), zone),
      // Our own readout under the chart replaces uPlot's legend table (one plain line, the console's type).
      legend: { show: false },
      cursor: { drag: { x: false, y: false }, points: { show: false } },
      scales: { x: { min: report.from, max: report.to }, y: { range: (_u, _min, max) => [0, Math.max(max || 0, 1) * 1.1] } },
      axes: [axis, { ...axis, size: 64, values: (_u, vals) => vals.map((v) => meta.fmt(v)) }],
      // The shaded area runs from the line up to the worst value, so the line stays readable.
      bands: meta.band ? [{ series: [1, 2], fill: t.band }] : [],
      series: [
        {},
        { show: !!meta.band, stroke: t.band, width: 1, points: { show: false } },
        { stroke: t.line, width: 1.5, points: { show: false }, ...(meta.key === "errors" ? { paths: uPlot.paths.bars!({ size: [0.9, 6] }), fill: t.line } : {}) },
      ],
      hooks: {
        setCursor: [(u) => {
          const i = u.cursor.idx;
          setAt(i == null ? "" : readout(meta, cols[0][i]!, cols[2][i] ?? null, cols[1][i] ?? null));
        }],
      },
    };
    const plot = new uPlot(opts, cols, el);
    const ro = new ResizeObserver(() => plot.setSize({ width: el.clientWidth, height: 160 }));
    ro.observe(el);
    return () => { ro.disconnect(); plot.destroy(); };
  }, [meta, data, report]);
  const now = latest(data);
  return (
    <Card title={meta.title} help={help[meta.key as keyof typeof help]} className="perf-card"
      status={<span className="perf-now">{now == null ? "no data" : `now ${meta.fmt(now)}`}</span>}>
      {data.points.length ? (
        <>
          <div ref={box} className="perf-plot" role="img" aria-label={`${meta.title} chart`} />
          <p className="perf-at muted small" aria-live="polite">{at || "Point at or touch the chart to read a time."}</p>
        </>
      ) : <p className="muted">Nothing recorded in this time range.</p>}
    </Card>
  );
}

function RangeView({ range }: { range: RangeSlug }) {
  const r = useLoad(() => loadCharts(range), [range], 30_000, false); // costly; no console write changes it
  if (r.error) return <p className="error">{r.error}</p>;
  if (!r.data) {
    return <div className="perf-grid">{CHART_META.map((m) => <Card key={m.key} loading title={m.title} help={help[m.key as keyof typeof help]} className="perf-card" />)}</div>;
  }
  if ("off" in r.data) {
    return <p className="muted">The game server is not recording its performance. It starts when the game server starts, unless recording was turned off in the game server's settings file (METRICS_DB=off in engine.env).</p>;
  }
  const rep = r.data;
  const down = rep.gaps.length;
  return (
    <>
      {down > 0 && (
        <p className="perf-gaps">
          {down === 1 ? "The game server was not running once in this time range" : `The game server was not running ${down} times in this time range`}
          {": "}{rep.gaps.slice(-3).map((g) => `${fmtTime(g.from * 1000)} to ${fmtTime(g.to * 1000)}`).join("; ")}.
          {" The charts show a break there."}
        </p>
      )}
      <div className="perf-grid">
        {CHART_META.map((m) => {
          const c = rep.charts.find((x) => x.key === m.key);
          return c ? <Chart key={m.key} meta={m} data={c} report={rep} /> : null;
        })}
      </div>
    </>
  );
}

export default function Performance({ sub }: { sub?: string }) {
  return (
    <Page title="Performance" hint="How smoothly the game server has run. It records these every 10 seconds." wide>
      <PageTabs base="/server/performance" tabs={RANGE_TABS} sub={sub} label="Time Range">
        {(slug) => <RangeView range={slug as RangeSlug} />}
      </PageTabs>
    </Page>
  );
}
