// Players › Online Now (old Connections tab): everyone connected, with a bulk Disconnect / ban for the ticked ones.
import { useEffect, useState } from "react";
import { runLive } from "../../lib/actions";
import { ActionButton, Button, Card, Page, InputField, Select, loadSort, type HelpEntry } from "../../kit";
import { fmtSecs, fmtTime, plural } from "../../lib/format";
import { words } from "../../lib/players-api";
import { refreshStatus, useShared } from "../../lib/store";
import type { OnlinePlayer } from "../../lib/types";
import { LineList, RowTable, nextSort, sayInto, sortRows, type Col, type ResultLine, type SortState } from "./parts";

export const help = {
  connections: {
    guide: "connections-list",
    what: <>
      <p>Everyone connected to the game right now, with their character and account. Use it to see who is on and to deal with a player causing trouble.</p>
      <p>To act on players, tick their rows, pick an action, and press <b><i>Run on Ticked</i></b>. You confirm before anything happens.</p>
      <p>The list refreshes every 5 seconds while this page is open, and your ticks stay.</p>
      <p>Connected is how long since they signed in. If a player's connection drops and comes back by itself, the time keeps counting from their sign-in. Idle is how long since they last typed.</p>
      <p>Lag is the time a message takes to reach the player and come back. It is measured every 10 seconds. The column shows the latest time and the worst one of the last 10 minutes. A player marked <b>slower than the others</b> has a slow connection of their own. If everyone is slow, the problem is the server: look at Server › Performance.</p>
      <p>IP addresses are masked to the last two parts. A chip such as "Same IP · 2" marks a character that shares an IP address with 2 other characters. Hover or tap the chip to see their names. Characters on one IP address can belong to one household, not one person. Bots never get the chip.</p>
      <p><b><i>Disconnect</i></b> saves the character and takes it out of the game at once, and the player sees that the sysop disconnected them but can sign in again.</p>
      <p><b><i>On autopilot</i></b> marks a character that plays by itself while its player is away. The player turned it on in their game page, and the server now plays the character for them. Hover or tap the chip to see the travel loop or destination the player picked, like a grinding loop. <b><i>Stop Autopilot</i></b> ends that run. The character walks out of danger and quits.</p>
      <p>A ban from here lasts until you lift it. To ban for a set number of days, open the account on Players › Accounts, then its Moderation tab.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

/** The online list's player, with the fields Online now reads. */
export interface Online extends OnlinePlayer {
  className?: string;
  classId?: number;
  room?: string;
  connectedSec?: number;
  idleSec?: number;
  ip?: string;
  ipGroup?: number | string;
  /** ADR-0031 d3: a character the server plays (status rows carry `bot: true`). */
  bot?: boolean;
  offline?: { startedAt?: string; target?: string; stopping?: boolean };
  /** SYS-platform-beta/lag-meter: round trip now and the worst in 10 minutes; null before the first measure. */
  lag?: { lastMs: number; worstMs: number } | null;
}

/**
 * The Lag cell: now and the worst in 10 minutes. A player well above everyone else's middle value is marked, so one bad
 * link stands out: over twice the middle and 100 ms more (lag is judged against this server, never a fixed line).
 */
export function lagCell(p: Online, all: Online[]): { text: string; slow: boolean } {
  if (!p.lag) return { text: "…", slow: false };
  const now = all.flatMap((o) => (o.lag ? [o.lag.lastMs] : [])).sort((a, b) => a - b);
  const mid = now.length ? now[Math.floor((now.length - 1) / 2)]! : p.lag.lastMs;
  const slow = now.length > 1 && p.lag.lastMs > mid * 2 && p.lag.lastMs > mid + 100;
  return { text: `${p.lag.lastMs} ms, worst ${p.lag.worstMs} ms`, slow };
}

export type BulkAction = "kick" | "ban" | "banip";
export const BULK_VERB: Record<BulkAction, string> = { kick: "Disconnect", ban: "Ban the account of", banip: "Ban the IP address of" };
/** The confirm box's yes button: the action's verb (copy standard §6). */
export const CONFIRM_YES: Record<BulkAction, string> = { kick: "Disconnect", ban: "Ban accounts", banip: "Ban IP addresses" };

/** The confirm box's title, such as "Ban the account of 2 characters?" */
export const bulkTitle = (action: BulkAction, n: number) => `${BULK_VERB[action]} ${plural(n, "character")}?`;

/** The ban words after the account: `--show-reason` first, then the reason's words (old cn-yes handler). */
export const banWords = (reason: string, show: boolean): string[] => [...(show ? ["--show-reason"] : []), ...words(reason)];

/** The character's level and class, as the table shows it: "L12 Warrior". */
/** The same-IP badge names the others on that address (s427 cold read: "same IP, group 1" was unexplained). */
/** The other characters connected from the same address as `p` (bots never carry a group, so they never appear). */
export function sameIpWith(p: Online, all: Online[]): string[] {
  return all.filter((o) => o !== p && o.ipGroup === p.ipGroup).map((o) => o.name);
}

/** "Same IP · N": short so it fits any column; the names show on hover (title) and on tap or click (a note under the chip). */
export function SameIpView({ names, open, onToggle }: { names: string[]; open: boolean; onToggle: () => void }) {
  const list = names.length ? names.join(", ") : "another character";
  return <span className="ip-chip">
    <button type="button" className="badge ip-chip-btn" title={`Same IP as ${list}`} aria-expanded={open} onClick={onToggle}>Same IP · {names.length}</button>
    {open && <span className="ip-chip-names" role="note">Same IP as {list}</span>}
  </span>;
}

function SameIpChip({ p, all }: { p: Online; all: Online[] }) {
  const [open, setOpen] = useState(false);
  return <SameIpView names={sameIpWith(p, all)} open={open} onToggle={() => setOpen(!open)} />;
}

export const levelClass = (p: Online): string => `L${p.level}${p.className ? ` ${p.className}` : p.classId !== undefined ? ` class ${p.classId}` : ""}`;

/** The Character cell: name, a Bot marker for a server-played character, then level and class. */
export function CharacterCell({ p }: { p: Online }) {
  return <><b>{p.name}</b>{p.bot && <> <span className="badge accent" title="A character the server plays">Bot</span></>} <span className="muted">{levelClass(p)}</span>{p.offline && <OfflineNote p={p} />}</>;
}

function OfflineNote({ p }: { p: Online }) {
  const o = p.offline!;
  const since = o.startedAt ? ` since ${fmtTime(o.startedAt)}` : "";
  return (
    <div className="small">
      <span className="badge" title={`Route: ${o.target || "a run"}${since}`}>{o.stopping ? "Stopping autopilot" : "On autopilot"}</span>
      {!o.stopping && <> <ActionButton run={async (say) => { await runLive(`Stop ${p.name}'s Autopilot`, ["offline-stop", p.name], say); void refreshStatus(); }}>Stop Autopilot</ActionButton></>}
    </div>
  );
}

const SORT_KEY = "console.online.sort";
/** Equal values are ordered by character name. */
export const byName = (a: Online, b: Online): number => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

function Connections() {
  const status = useShared((s) => s.status);
  const live = useShared((s) => s.live);
  const players = (status?.players ?? []) as Online[];
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [action, setAction] = useState("");
  const [pending, setPending] = useState<{ action: BulkAction; names: string[] } | null>(null);
  const [reason, setReason] = useState("");
  const [showReason, setShowReason] = useState(false);
  const [lines, setLines] = useState<ResultLine[]>([]);
  const [problem, setProblem] = useState("");
  const [sort, setSort] = useState<SortState>(() => loadSort(SORT_KEY));
  const onSort = (key: string) => setSort((cur) => {
    const n = nextSort(cur, key);
    try { localStorage.setItem(SORT_KEY, JSON.stringify(n)); } catch { /* not remembered */ }
    return n;
  });

  // While the live stream is down, poll every 5 seconds (not while a confirm is open); the ticks stay.
  useEffect(() => {
    void refreshStatus();
    const t = setInterval(() => { if (!live && !pending && !document.hidden) void refreshStatus(); }, 5000);
    return () => clearInterval(t);
  }, [live, pending]);

  const here = new Set(players.map((p) => p.name));
  const ticked = [...picked].filter((n) => here.has(n));
  const allOn = players.length > 0 && ticked.length === players.length;
  const tick = (name: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(name); else n.delete(name); return n; });

  const apply = () => {
    setProblem("");
    if (!action) return setProblem("Choose an action first.");
    if (!ticked.length) return setProblem("Tick at least one character.");
    setLines([]);
    setReason("");
    setShowReason(false);
    setPending({ action: action as BulkAction, names: ticked });
  };

  const confirm = async () => {
    if (!pending) return;
    const chosen = pending.names.map((n) => players.find((p) => p.name === n)).filter((p): p is Online => !!p);
    const why = banWords(reason, showReason);
    setPending(null);
    const done = new Set<string>();
    for (const p of chosen) {
      const id = `${pending.action}-${p.name}`;
      if (pending.action === "kick") await runLive(`Disconnect ${p.name}`, ["kick-char", p.name], sayInto(setLines, id));
      else if (pending.action === "ban") {
        if (!p.account || done.has(p.account)) continue;
        done.add(p.account);
        await runLive(`Ban ${p.account}`, ["ban", p.account, ...why], sayInto(setLines, id));
      } else await runLive(`Ban the Address of ${p.name}`, ["ban-ip", p.name, ...why], sayInto(setLines, id));
    }
    setPicked(new Set());
    await refreshStatus();
  };

  const columns: Col<Online>[] = [
          { key: "pick", head: "", label: "Select", cell: (p) => <input type="checkbox" aria-label={`Select ${p.name}`} checked={picked.has(p.name)} onChange={(e) => tick(p.name, e.target.checked)} /> },
          { key: "char", head: "Character", sort: (p) => p.name, cell: (p) => <CharacterCell p={p} /> },
          { key: "acct", head: "Account", sort: (p) => p.account ?? null, cell: (p) => p.account ?? "" },
          { key: "room", head: "Room", sort: (p) => p.room ?? null, cell: (p) => p.room ?? "" },
          { key: "conn", head: "Connected", sort: (p) => p.connectedSec ?? 0, cell: (p) => fmtSecs(p.connectedSec ?? 0) },
          { key: "idle", head: "Idle", sort: (p) => p.idleSec ?? 0, cell: (p) => fmtSecs(p.idleSec ?? 0) },
          { key: "lag", head: "Lag", wrap: true, sort: (p) => p.lag?.lastMs ?? null, cell: (p) => { const l = lagCell(p, players); return <span className={l.slow ? "warn" : undefined}>{l.text}{l.slow && <> <span className="badge">slower than the others</span></>}</span>; } },
          { key: "ip", head: "IP", sort: (p) => p.ip ?? null, cell: (p) => <>{p.bot ? "" : p.ip ?? ""}{p.ipGroup ? <> <SameIpChip p={p} all={players} /></> : ""}</> },
  ];
  const pendingPlayers = pending ? pending.names.map((n) => players.find((p) => p.name === n)).filter((p): p is Online => !!p) : [];
  return (
    <Card title="Players in the Game" about="online now" help={help.connections} loading={!status}
      hint="Disconnect or ban the characters you tick. An account ban is lifted on the account's Moderation tab, an IP ban on Players › Bans.">
      <div className="pickrow">
        <label className="chk"><input type="checkbox" checked={allOn} onChange={(e) => setPicked(e.target.checked ? new Set(players.map((p) => p.name)) : new Set())} /> Select all</label>
        <Select aria-label="Bulk action" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">For the Ticked Characters…</option>
          <option value="kick">Disconnect</option>
          <option value="ban">Ban Their Account</option>
          <option value="banip">Ban Their IP Address</option>
        </Select>
        <Button kind="primary" onClick={apply}>Run on Ticked</Button>
        <Button onClick={() => void refreshStatus()}>Reload</Button>
        <span className="muted">{players.length} online</span>
      </div>
      {problem && <p className="bad small" role="alert">{problem}</p>}
      {pending && (
        <div className="confirmbox">
          <p><b>{bulkTitle(pending.action, pendingPlayers.length)}</b></p>
          <ul>
            {pendingPlayers.map((p) => (
              <li key={p.name}>{pending.action === "ban" ? `${p.name}, account ${p.account}` : pending.action === "banip" ? `${p.name}, IP address ${p.ip}` : p.name}</li>
            ))}
          </ul>
          {pending.action !== "kick" && (
            <>
              <InputField label="Reason" optional value={reason} placeholder="Spamming trade chat" onChange={(e) => setReason(e.target.value)} />
              <label className="small chk"><input type="checkbox" checked={showReason} onChange={(e) => setShowReason(e.target.checked)} /> Show the reason to the player</label>
            </>
          )}
          {pending.action === "banip" && <p className="small muted">Everyone signing in from that IP address is turned away until you unban it on Players › Bans.</p>}
          <div className="actions">
            <Button kind="danger" onClick={() => void confirm()}>{CONFIRM_YES[pending.action]}</Button>
            <Button onClick={() => setPending(null)}>Cancel</Button>
          </div>
        </div>
      )}
      <LineList lines={lines} />
      <RowTable<Online>
        sort={sort}
        onSort={onSort}
        columns={columns}
        rows={sortRows(players, columns.find((c) => c.key === sort.key), sort.dir, byName)}
        rowKey={(p) => p.name}
        // SYS-platform-beta/console-online-now-load-flash (s481): before the first status arrives, say so, not "Nobody".
        empty={status ? "Nobody is online." : "Loading…"}
      />
    </Card>
  );
}

export default function OnlineNow() {
  return (
    <Page title="Online Now" hint="Everyone connected to the game right now.">
      <Connections />
    </Page>
  );
}
