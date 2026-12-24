// Server > Activity & logs: two tabs, Sysop actions and Logs. Both fold by day (newest open), repeats fold into one row,
// and a day shows its first lines with a button for the rest. Sysop actions count the actions loaded (the oldest day says
// "loaded so far"). The Logs tab asks the server for each day's true count and for its Range (/api/logs/days, from=), and
// Download Log is the server's file (/api/logs/download); only with Find on is a day's count of the lines loaded.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cliAs, api, errText } from "../../lib/api";
import { arrOf, isBool, isNum, isStr, opt, optNul, shape, type Guard } from "../../lib/reply";
import { fmtClock, fmtSecs, fmtTime, plural, timeMs } from "../../lib/format";
import {
  countsAt, daySummary, dayKey, filterRows, foldRepeats, groupByDay, levelOf, logFileText, parseLogLines, rangeQuery, sameLogLine,
  isDayCounts, type DayCounts, type Folded, type LogLevel, type LogRow,
} from "../../lib/server-logs";
import { detailOfLine } from "../../lib/log-events";
import { keepaliveDrops, pageWords, span, type KeepaliveDrop } from "../../lib/keepalive-drops";
import { refreshQueue, useShared } from "../../lib/store";
import { actionName, ensureOptionTitles, resultText } from "../../lib/words";
import { ActionButton, Button, Card, DataTable, Page, PageTabs, Skeleton, TextInput, toast, ZoneNote, type HelpEntry, type TabDef } from "../../kit";

export const help = {
  actions: {
    guide: "recent-sysop-actions",
    what: <>
      <p>Each row is one change: when it was done, what kind it was, where it was made from, what was done, and whether it worked. <b><i>on a computer</i></b>, <b><i>on a phone</i></b> and <b><i>on a tablet</i></b> name the device the console was open on. <b><i>on the server</i></b> means the change was typed with the admin commands on the game server itself. Older rows, recorded before the console noted where a change came from, leave the place blank.</p>
      <p>Rows fold by day, newest first, with today open. Each day shows its first 50 rows, and a button shows the rest. The same action done several times in a row shows once, with a count such as ×3.</p>
      <p>The page loads the last 100 actions. <b><i>Load Earlier Actions</i></b>, at the bottom, loads the 100 before them. A day's count covers only the actions loaded so far. If that day may hold more actions that are not loaded yet, its count says "loaded so far".</p>
      <p>The game server picks up waiting actions every second, and a waiting row has a <b><i>Cancel This Action</i></b> button.</p>
    </>,
    trouble: <>
      <p>An action that waits more than a few seconds usually means the game server is stopped. Check the Game Server card on Server › Updates.</p>
      <p>Failed means the game server hit an error, so check the Logs tab. A result that says "Update it on Server › Updates" means the console is newer than the game server, so update the game server on Server › Updates.</p>
    </>,
  },
  logs: {
    guide: "logs",
    what: <>
      <p>Logs are the lines a program writes as it runs: sign-ins, errors, and other events. Look here first when something fails.</p>
      <p><b><i>Game Server</i></b> is the game itself. <b><i>Watchdog</i></b> is the helper that checks the game each minute and restarts it when it stops answering. <b><i>Console</i></b> is this page's own log. <b><i>All</i></b> shows every line. <b><i>Warnings</i></b> shows warnings and errors. <b><i>Errors</i></b> shows errors only. <b><i>Range</i></b> shows only the last day, the last week, or everything the log keeps.</p>
      <p>Lines fold by day, newest first, with today open. Each day shows its first 50 lines, and a button shows the rest. The same line written several times in a row shows once, with a count such as ×12. <b><i>Expand</i></b> shows each of those lines.</p>
      <p><b><i>Find</i></b> keeps the lines that hold its text: an event such as Backup failed, an account name, or an IP address. It matches the plain words and the program's own event name.</p>
      <p>The page loads the last 1000 lines. <b><i>Load Older Lines</i></b>, at the bottom, loads the 1000 before them. A day's count is every line the log holds for that day, including lines not loaded yet. While <b><i>Find</i></b> has text, a day's count covers only the lines loaded so far.</p>
      <p><b><i>Live</i></b> reloads the newest lines every 5 seconds. <b><i>Download Log</i></b> saves the lines to a text file, exactly as the program wrote them. It saves every line in the Range you picked that matches your choice of All, Warnings or Errors. With text in <b><i>Find</i></b>, it saves only the lines now on the page that hold that text.</p>
      <p>Each line shows its time, its level, what happened, and its details. <b><i>Details</i></b> on a warning or an error shows the line exactly as the program wrote it, with the program's own event name.</p>
    </>,
    trouble: <p>The game server's log shows only when the game server runs on this computer the way the installer set it up. A game server started some other way writes its log where it was started.</p>,
  },
  drops: {
    guide: "dropped-connections",
    what: <>
      <p>A dropped connection here is one the game server closed because the player's browser went silent. The game server checks each connection, and when the browser does not answer for a while, it closes it.</p>
      <p>Each row is one drop, newest first. The list shows the last 50 drops from the last 7 days.</p>
      <p>Players connect through the connection server, a separate program that holds every player's connection while the game server restarts. While the game server is stopped or restarting, the connection server still checks those connections and logs the drops itself. Those rows say the character is not known.</p>
      <p><b><i>Last Heard from the Browser</i></b> is how long the browser had sent nothing of any kind before the drop. <b><i>Last Reply to a Check</i></b> is how long it had been since the browser last answered a check. <b><i>Connected for</i></b> is how long the connection had lasted.</p>
      <p>When the player's page comes back, it reports the drop, and then the row also says whether the page was frozen and how long the player was gone. A frozen page is usually a browser tab that was hidden, or a computer or phone that went to sleep.</p>
    </>,
    trouble: <>
      <p>Many drops that say "No report from the page" for different players at the same time point to the network, not to the players' browsers.</p>
      <p>The list covers the last 7 days, or as far back as the game server's log goes.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

/** Lines or rows a day shows before its "Show N more" button, and the lines one load fetches. */
const DAY_PAGE = 50;
const LOAD_LINES = 1000;
const QUEUE_PAGE = 100;

interface QueueRow { id: number; verb: string; arg?: string; created_at: string; done_at?: string | null; result?: string | null; origin?: string | null }
const isQueueRow: Guard<QueueRow> = shape({ id: isNum, verb: isStr, arg: opt(isStr), created_at: isStr, done_at: optNul(isStr), result: optNul(isStr), origin: optNul(isStr) });
const isLogRead = shape({ code: isNum, stdout: isStr, stderr: isStr });
const secsSince = (iso: string, now: number) => Math.floor((now - timeMs(iso)) / 1000);
const clock = (ms: number) => fmtClock(ms);
const fmtWhenShort = (ms: number) => fmtTime(ms);
/** Two actions are repeats when both ran and the action, its result and where it came from match. */
const sameAction = (a: QueueRow, b: QueueRow) => !!a.done_at && !!b.done_at && a.verb === b.verb && (a.arg ?? "") === (b.arg ?? "") && a.result === b.result && (a.origin ?? "") === (b.origin ?? "");
/** The From column: where the action was queued (SYS-platform-beta/console-actions-origin). Old rows have none and show nothing. */
const ORIGIN_WORDS: Record<string, string> = { computer: "on a computer", phone: "on a phone", tablet: "on a tablet", server: "on the server" };
export const originWord = (o?: string | null): string => (o ? ORIGIN_WORDS[o] ?? "" : "");
const failed = (c: QueueRow) => !!c.done_at && /^(failed|bad arg|unknown verb)$/.test(c.result ?? "");
/** "×3" after a folded row; its title names when the first of them ran. */
const Count = ({ n, since }: { n: number; since: string }) => (n > 1 ? <span className="fold-count" title={`${n} times since ${since}`}>{` ×${n}`}</span> : null);

const PLAYER = new Set(["set", "rename", "wipe", "wipe-char", "kick", "kick-char", "offline-stop", "gang", "request-close", "test-tools"]);
const ACCOUNT = new Set(["ban", "unban", "ban-ip", "unban-ip", "signout", "delete-account", "erase-account", "cancel-deletion", "clear-lockout"]);
const GAME = new Set(["restart", "restart-cancel", "broadcast", "coin-sweep", "reset-world"]);
const SETTING = new Set(["options", "rates", "events"]);
/** The kind column: player, account, game or setting; anything else is "other". */
export const actionKind = (verb: string): string => (PLAYER.has(verb) ? "player" : ACCOUNT.has(verb) ? "account" : GAME.has(verb) ? "game" : SETTING.has(verb) ? "setting" : "other");

/** One day's fold: the newest day starts open. Its rows show DAY_PAGE at a time; `rows` are the folded entries. */
function Day<T>({ label, summary, open, rows, weight, render }: {
  label: string; summary: string; open: boolean; rows: Folded<T>[]; weight: (f: Folded<T>) => number; render: (f: Folded<T>, i: number) => ReactNode;
}) {
  const [shown, setShown] = useState(DAY_PAGE);
  const rest = rows.slice(shown).reduce((n, f) => n + weight(f), 0);
  const word = label === "Today" || label === "Yesterday" ? label.toLowerCase() : label;
  return (
    <details className="day" open={open}>
      <summary><b>{label}</b> <span className="muted">{summary}</span></summary>
      <div className="lg">{rows.slice(0, shown).map(render)}</div>
      {rest > 0 && <Button onClick={() => setShown((n) => n + DAY_PAGE * 4)}>{`Show ${rest.toLocaleString()} More from ${word}`}</Button>}
    </details>
  );
}

const Badge = ({ level }: { level: "info" | "warn" | "error" }) => <span className={`lg-badge ${level}`}>{level}</span>;

function RecentActions() {
  const raw = useShared((s) => s.queue);
  const rawError = useShared((s) => s.queueError);
  const live = useShared((s) => s.live);
  const [now, setNow] = useState(() => Date.now());
  const [earlier, setEarlier] = useState<QueueRow[]>([]);
  const [more, setMore] = useState(true);
  const latest: QueueRow[] = (Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : []).slice().reverse() as QueueRow[];
  const oldestLatest = latest.at(-1)?.id;
  const rows = [...latest, ...earlier.filter((c) => oldestLatest === undefined || c.id < oldestLatest)];
  const waiting = rows.filter((c) => !c.done_at);
  const [, titles] = useState(0);
  useEffect(() => { void refreshQueue(); }, []);
  useEffect(() => { if (rows.some((c) => c.verb === "options")) void ensureOptionTitles().then(() => titles((n) => n + 1)); }, [raw, earlier]); // eslint-disable-line react-hooks/exhaustive-deps
  // while the live stream is down, a waiting action is looked for every 5 seconds (the stream pushes it otherwise)
  useEffect(() => {
    setNow(Date.now());
    if (!waiting.length) return;
    const t = setInterval(() => { setNow(Date.now()); if (!live && !document.hidden) void refreshQueue(); }, 5000);
    return () => clearInterval(t);
  }, [waiting.length, live]);
  const loadEarlier = async () => {
    const before = rows.at(-1)?.id;
    if (before === undefined) return;
    try {
      const page = (await cliAs(arrOf(isQueueRow), "queue", "list", String(QUEUE_PAGE), "--before", String(before), "--json")).slice().reverse();
      setEarlier((e) => [...e, ...page]);
      if (page.length < QUEUE_PAGE) setMore(false); // a short page is the oldest kept: its day's count is whole
      if (!page.length) toast("No earlier actions are kept.");
    } catch (e) { toast(errText(e), true); }
  };
  const oldest = waiting.length ? Math.max(...waiting.map((c) => secsSince(c.created_at, now))) : 0;
  const days = groupByDay(rows, (c) => timeMs(c.created_at), now);
  const mayHaveMore = more && latest.length >= QUEUE_PAGE;
  const result = (c: QueueRow) => {
    if (c.done_at) return <span className={failed(c) ? "bad" : ""}>{resultText(c.verb, c.result)}</span>;
    const age = secsSince(c.created_at, now);
    return (
      <span>
        <span className={age >= 10 ? "warntext" : "muted"}>{age >= 10 ? `Waiting ${fmtSecs(age)}. The game server may be stopped.` : "Waiting…"}</span>{" "}
        <ActionButton run={async () => {
          try {
            const r = await cliAs(shape({ cancelled: opt(isBool), result: optNul(isStr) }), "queue", "cancel", String(c.id), "--json");
            toast(r.cancelled ? `Cancelled: ${actionName(c.verb, c.arg)}` : `It already ran. ${resultText(c.verb, r.result)}`, !r.cancelled);
          } catch (e) { toast(errText(e), true); }
          void refreshQueue();
        }}>Cancel This Action</ActionButton>
      </span>
    );
  };
  return (
    <Card loading={raw === undefined && !rawError} title="Sysop Actions" help={help.actions} about="sysop actions" id="actions-card" hint="Every change made from this console, newest first, and whether it worked.">
      <div className="bar"><Button onClick={() => void refreshQueue()}>Reload</Button></div>
      {raw === undefined && rawError && <p className="error">{`Could not read the sysop actions. ${rawError}`}</p>}
      <ZoneNote lead="Days and times in" />
      {oldest >= 10 && (
        <p className="warnbox">{`${plural(waiting.length, "action")} waiting for ${fmtSecs(oldest)}. The game server picks up actions every second, so it may be stopped: check that it is running.`}</p>
      )}
      {!rows.length && raw !== undefined && <p className="muted">No actions yet.</p>}
      {days.map((d, i) => {
        const nFailed = d.rows.filter(failed).length;
        const n = plural(d.rows.length, "action");
        const partial = mayHaveMore && i === days.length - 1;
        return (
          <Day<QueueRow> key={d.key} label={d.label} open={i === 0} rows={foldRepeats(d.rows, sameAction)} weight={(f) => f.count}
            summary={[partial ? `${n} loaded so far` : n, ...(nFailed ? [`${nFailed} failed`] : [])].join(" · ")}
            render={(f) => (
              <div key={f.row.id} className="lg-row actions">
                <span className="lg-time">{clock(timeMs(f.row.created_at))}</span>
                <span className="lg-kind">{actionKind(f.row.verb)}</span>
                <span className="lg-kind lg-from" title={f.row.origin === "server" ? "Typed on the game server's command line" : undefined}>{originWord(f.row.origin)}</span>
                <span className="lg-text">{actionName(f.row.verb, f.row.arg)}<Count n={f.count} since={clock(timeMs(f.oldest.created_at))} /></span>
                <span className="lg-detail">{result(f.row)}</span>
              </div>
            )} />
        );
      })}
      {mayHaveMore && <div className="bar"><Button onClick={() => void loadEarlier()}>Load Earlier Actions</Button></div>}
      <p className="muted small">Repeated actions fold into one.</p>
    </Card>
  );
}

const RANGES = { day: ["Last 24 hours", 86_400_000], week: ["Last 7 days", 7 * 86_400_000], all: ["Everything", 0] } as const;
type RangeKey = keyof typeof RANGES;

/** A row of buttons where one is on. */
function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} className={value === v ? "on" : undefined} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

function Logs() {
  const [source, setSource] = useState("game");
  const [filter, setFilter] = useState("");
  const [level, setLevel] = useState<LogLevel>("all");
  const [range, setRange] = useState<RangeKey>("all");
  const [auto, setAuto] = useState(false);
  const [rows, setRows] = useState<LogRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [earlier, setEarlier] = useState<LogRow[]>([]);
  const [more, setMore] = useState(true);
  const [fail, setFail] = useState<string>();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [counts, setCounts] = useState<Record<string, DayCounts>>();
  /** The start of the Range, asked of the server (undefined = everything). */
  const rangeFrom = () => (RANGES[range][1] ? Date.now() - RANGES[range][1] : undefined);
  const fetchLines = (until?: number) => api(isLogRead,
    `/api/logs?${rangeQuery(source, rangeFrom(), "all")}&tail=${LOAD_LINES}${until === undefined ? "" : `&until=${encodeURIComponent(new Date(until).toISOString())}`}`);
  // every day's true count over the whole log; a server that cannot count the whole log (partial) leaves the loaded count
  const loadCounts = async () => {
    try {
      const r = await api(shape({ code: isNum, days: opt(arrOf(isDayCounts)), partial: opt(isBool) }), `/api/logs/days?${rangeQuery(source, rangeFrom(), "all")}`);
      setCounts(r.code === 0 && r.days && !r.partial ? Object.fromEntries(r.days.map((d) => [d.day, d])) : undefined);
    } catch { setCounts(undefined); }
  };
  const load = async () => {
    void loadCounts();
    try {
      const r = await fetchLines();
      setEarlier([]);
      if (r.code !== 0) { setFail(r.stderr || "Could not read the log. Press Reload to try again."); setRows([]); return; }
      setFail(undefined);
      const text = `${r.stdout}${r.stderr}`;
      setRows(parseLogLines(text, "", "all"));
      setMore(text.split("\n").filter(Boolean).length >= LOAD_LINES); // a short read means nothing older is kept
    } catch (e) { toast(errText(e), true); } finally { setLoaded(true); }
  };
  const all = [...rows, ...earlier];
  const loadEarlier = async () => {
    const oldest = all.findLast((r) => r.at !== undefined)?.at;
    if (oldest === undefined) { setMore(false); return; }
    try {
      const r = await fetchLines(oldest);
      if (r.code !== 0) { toast(r.stderr || "Could not read the earlier lines. Try again.", true); return; }
      const text = `${r.stdout}${r.stderr}`;
      setEarlier((e) => [...e, ...parseLogLines(text, "", "all")]);
      if (text.split("\n").filter(Boolean).length < LOAD_LINES) setMore(false);
    } catch (e) { toast(errText(e), true); }
  };
  const loadRef = useRef(load);
  loadRef.current = load;
  // the list loads when the page opens and when the log changes
  useEffect(() => { void loadRef.current(); }, [source, range]);
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => { if (!document.hidden) void loadRef.current(); }, 5000);
    return () => clearInterval(t);
  }, [auto]);
  const now = Date.now();
  const cutoff = RANGES[range][1] ? now - RANGES[range][1] : undefined;
  const shown = filterRows(all, filter, level, cutoff);
  const oldestAt = all.findLast((r) => r.at !== undefined)?.at;
  // older lines are worth loading unless the range already ends inside what is loaded
  const canLoadMore = more && !fail && !(cutoff !== undefined && oldestAt !== undefined && oldestAt < cutoff);
  const days = groupByDay(shown, (r) => r.at, now);
  // Without Find, the server writes the file (the whole Range and Level, streamed). With Find, the lines on the page are the file.
  const download = () => {
    if (!filter.trim()) {
      Object.assign(document.createElement("a"), { href: `/api/logs/download?${rangeQuery(source, cutoff, level)}` }).click();
      return;
    }
    const url = URL.createObjectURL(new Blob([logFileText(shown)], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${source}-log-${dayKey(now)}.txt` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(k)) n.add(k); return n; });
  const line = (f: Folded<LogRow>, k: string): ReactNode => {
    const r = f.row;
    const lv = levelOf(r);
    const when = f.count > 1 && f.oldest.time && r.time ? (f.oldest.time === r.time ? r.time : `${f.oldest.time}–${r.time}`) : r.time ?? "";
    const key = `${k}|${r.time}|${r.line ?? r.raw}`;
    const expanded = f.count > 1 && open.has(key);
    const details = r.line !== undefined && (lv !== "info") && open.has(`d|${key}`);
    return (
      <div key={key} className={`lg-group${lv === "info" ? "" : ` ${lv}`}`}>
        <div className="lg-row" title={r.line}>
          {/* A folded run's range takes two lines, so it never runs into the level badge (s428 sweep). */}
          <span className="lg-time">{when.includes("–") ? <>{when.split("–")[0]}–<br />{when.split("–")[1]}</> : when}</span>
          <Badge level={lv} />
          <span className="lg-text">{r.raw !== undefined ? r.raw : <b>{r.words}</b>}<Count n={f.count} since={f.oldest.time ?? ""} /></span>
          <span className="lg-detail">
            {detailOfLine(r.line) ?? (r.line === undefined ? r.rest : undefined)}
            {f.count > 1 && <> <button type="button" className="linkish" aria-expanded={expanded} onClick={() => toggle(key)}>{expanded ? "Collapse" : "Expand"}</button></>}
            {f.count === 1 && r.line !== undefined && lv !== "info" && <> <button type="button" className="linkish" aria-expanded={details} onClick={() => toggle(`d|${key}`)}>Details</button></>}
          </span>
        </div>
        {details && <pre className="lg-raw">{r.line}</pre>}
        {expanded && f.all.map((x, i) => (
          <div key={i} className="lg-row sub"><span className="lg-time">{x.time}</span><Badge level={levelOf(x)} /><span className="lg-text">{x.words}</span><span className="lg-detail">{detailOfLine(x.line) ?? (x.line === undefined ? x.rest : undefined)}</span></div>
        ))}
      </div>
    );
  };
  return (
    <Card loading={!loaded} title="Logs" help={help.logs} about="logs" id="logs-card" hint="What the game server, the watchdog, and this console write as they run.">
      <div className="bar lg-bar">
        <Seg label="Source" value={source} onChange={setSource} options={[["game", "Game Server"], ["watchdog", "Watchdog"], ["console", "Console"]]} />
        <Seg label="Level" value={level} onChange={setLevel} options={[["all", "All"], ["warn", "Warnings"], ["error", "Errors"]]} />
        <label className="lg-range">Range <select value={range} onChange={(e) => setRange(e.target.value as RangeKey)} style={{ width: "auto" }}>
          {Object.entries(RANGES).map(([k, [text]]) => <option key={k} value={k}>{text}</option>)}
        </select></label>
        <label><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Live</label>
        <label className="lg-find">Find <TextInput id="logs-find" type="search" value={filter} placeholder="backup" onChange={(e) => setFilter(e.target.value)} /></label>
        <Button onClick={() => void load()}>Reload</Button>
      </div>
      <ZoneNote lead="Days and times in" />
      {fail && <div className="log"><div className="error">{fail}</div></div>}
      {!fail && !shown.length && <p className="muted">{filter || level !== "all" || range !== "all" ? "No lines match." : "No lines yet."}</p>}
      {days.map((d, i) => (
        <Day<LogRow> key={d.key} label={d.label} open={i === 0} rows={foldRepeats(d.rows, sameLogLine)} weight={(f) => f.count}
          summary={daySummary(d.rows, canLoadMore && i === days.length - 1, counts?.[d.key] && !filter.trim() ? countsAt(counts[d.key]!, level) : undefined)} render={(f, j) => line(f, `${d.key}${j}`)} />
      ))}
      {canLoadMore && <div className="bar"><Button onClick={() => void loadEarlier()}>Load Older Lines</Button></div>}
      <div className="bar lg-foot">
        <span className="muted small">Older lines load when you press Load Older Lines, and repeated lines fold into one.</span>
        <Button onClick={download} disabled={!shown.length || !!fail}>Download Log</Button>
      </div>
    </Card>
  );
}

/** How far back the drop list looks (the server filters the whole window: console-drop-list-reach). */
const DROP_DAYS = 7; // cap: screen drop list look-back, the server filters the window

/** Server > Activity & logs > Dropped connections (SYS-platform-beta/console-keepalive-drop-list): the log's keepalive drops. */
function Drops() {
  const [drops, setDrops] = useState<KeepaliveDrop[]>();
  const [fail, setFail] = useState<string>();
  const load = async () => {
    try {
      const from = new Date(Date.now() - DROP_DAYS * 86_400_000).toISOString();
      const r = await api(isLogRead, `/api/logs/drops?from=${encodeURIComponent(from)}`);
      if (r.code !== 0) { setFail(r.stderr || "Could not read the log. Press Reload to try again."); return; }
      setFail(undefined);
      setDrops(keepaliveDrops(`${r.stdout}${r.stderr}`));
    } catch (e) { toast(errText(e), true); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card title="Dropped Connections" help={help.drops} about="dropped connections" id="drops-card" hint="Connections the game server closed because the player's browser went silent, newest first.">
      <div className="bar"><Button onClick={() => void load()}>Reload</Button></div>
      <ZoneNote lead="Times in" />
      {fail && <div className="log"><div className="error">{fail}</div></div>}
      {!fail && drops && (
        <DataTable<KeepaliveDrop> sortKey="console.activity.drops.sort" rows={drops} rowKey={(d, i) => `${d.at}${d.account}${i}`} empty="No dropped connections in the last 7 days."
          columns={[
            { key: "when", head: "When", sort: (d) => d.at, cell: (d) => fmtWhenShort(d.at) },
            { key: "who", head: "Player", sort: (d) => d.player ?? d.account, cell: (d) => <>{d.player ? <b>{d.player}</b> : d.unlinked ? "Character not known (game server was down)" : "No character"} <span className="muted">{d.account}</span></> },
            { key: "silent", head: "Last Heard from the Browser", sort: (d) => d.silentMs ?? null, cell: (d) => `${span(d.silentMs)} ago` },
            { key: "pong", head: "Last Reply to a Check", sort: (d) => d.pongMs ?? null, cell: (d) => `${span(d.pongMs)} ago` },
            { key: "up", head: "Connected for", sort: (d) => d.upMs ?? null, cell: (d) => span(d.upMs) },
            { key: "page", head: "What the Page Said", wrap: true, sort: (d) => pageWords(d).text, cell: (d) => {
              const w = pageWords(d);
              return <><span className={w.frozen ? "warntext" : w.frozen === null ? "muted" : ""}>{w.text}</span>{d.page && <span className="muted"> · gone {span(d.page.goneMs)}</span>}</>;
            } },
          ]} />
      )}
      {!fail && !drops && <Skeleton />}
      <p className="muted small">Only drops the game server closed for silence are listed: the last 50 drops from the last 7 days.</p>
    </Card>
  );
}

/** Activity's tabs: each is a route (#/server/activity/logs), so a "Check Logs." link opens Logs directly. */
export const ACTIVITY_TABS: TabDef[] = [
  { slug: "actions", title: "Sysop Actions" },
  { slug: "logs", title: "Logs" },
  { slug: "drops", title: "Dropped Connections" },
];

export default function Activity({ sub }: { sub?: string }) {
  return (
    <Page title="Activity & Logs" hint="What was changed from the console, and what the programs wrote.">
      <PageTabs base="/server/activity" tabs={ACTIVITY_TABS} sub={sub} label="Activity & Logs">
        {(tab) => tab === "logs" ? <Logs /> : tab === "drops" ? <Drops /> : <RecentActions />}
      </PageTabs>
    </Page>
  );
}
