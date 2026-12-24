// Players › Reports (old Moderation tab, first half): three tabs (SYS-platform-beta/console-long-pages, owner s424):
// Bug reports, Player requests, and Tester issues from GitHub. The nav and tab counts come from lib/badges.ts too, so
// they show before a tab is ever opened.
import { useEffect, useRef, useState } from "react";
import { useLoad } from "../../app/useLoad";
import { cli, cliAs, errText } from "../../lib/api";
import { arrOf, either, isStr, optNul, shape } from "../../lib/reply";
import { ActionButton, Button, Card, Page, PageTabs, Skeleton, TextArea, TextInput, ZoneNote, type HelpEntry, type TabDef } from "../../kit";
import { go } from "../../app/router";
import { fmtTime, plural, sortTime } from "../../lib/format";
import { cliJsonAs, firstLine, queuedText } from "../../lib/players-api";
import {
  isBugRow, isRequestRow, loadBugData, loadIssuesData, loadRequestCount,
  type BugAutomation, type BugRow, type BugStateView, type IssuesReply, type RequestRow,
} from "../../lib/players-reports";
import { setBadge, useShared, useZone } from "../../lib/store";
import { resultText } from "../../lib/words";
import { LoadError, RowTable } from "./parts";

export const help = {
  issues: {
    guide: "tester-issues",
    what: <>
      <p>Testers are people you ask to try your game and report problems on your GitHub repository. A tester issue is an issue that someone opened there by hand.</p>
      <p>The game server also puts issues on the same repository: one for each bug report, one for each player request, and one for each alert from the watchdog. The watchdog is the small program that checks the game server every minute and restarts it when it stops answering. All three kinds are left out of this list.</p>
      <p>Bug Reports and Player Requests have their own tabs on this page, and open watchdog alerts show on the Open Watchdog Alerts tile on the Overview.</p>
      <p>This list is read-only. To label, comment on, or close an issue, do it on GitHub.</p>
    </>,
    blankTitle: "If Not Set Up",
    blank: <p>Without GitHub this list stays empty. GitHub is optional: to set it up, fill in the GitHub card under Server › Settings › Integrations.</p>,
    trouble: <p>An error here usually means a wrong repository or token, so check the GitHub card, then test it there. Bug reports still arrive in the Bug Reports tab.</p>,
  },
  bugs: {
    guide: "bug-reports",
    what: <>
      <p>Players send bug reports from the game, and every one is kept here, whether or not GitHub is set up. They tell you what is broken, and closing one tells the player you saw it.</p>
      <p>A player can write a report while the game is down. It is sent when they reconnect, and its details then say when it was written.</p>
      <p>With GitHub set up, the game server also puts each report on GitHub as an issue. Those issues are not listed under Tester Issues.</p>
      <p>The GitHub issue holds what the player typed, with their own lines and the game&apos;s lines from their screen. Other players&apos; chat is not sent to GitHub: it is kept only in the report on this page. In the issue, other players&apos; names show as [player].</p>
      <p>Player requests also go to GitHub as issues. Until a request reaches GitHub, it is listed in this tab too, as a Player request. Pressing its row opens it in the Player Requests tab, where you answer it.</p>
      <p>The State column says where each one is, and red means it has not reached GitHub yet. View on GitHub opens its issue.</p>
      <p><b><i>Send Waiting Reports to GitHub</i></b> sends whatever did not get through, and the server also tries every hour by itself.</p>
      <p><b><i>Close Report</i></b> once it is handled. The reporter sees that it is closed, with your reply if you wrote one, on the Contact the sysop page in the game.</p>
      <p>When Email is on, a reporter with a confirmed email address also gets a mail.</p>
      <p>Closing its issue on GitHub does the same within the hour.</p>
    </>,
  },
  requests: {
    guide: "player-requests",
    what: <>
      <p>Players send these from the Contact the sysop page in the game, to ask you for something.</p>
      <p>The player waits for your reply on that page.</p>
      <p><b><i>Close Request</i></b> sends your reply. The player sees it on that page, and gets a mail if Email is on and they have a confirmed email address.</p>
      <p><b><i>Reopen Request</i></b> tells the player the request is open again, the same way.</p>
      <p>The private note is never shown to the player.</p>
      <p>To hear about new requests at once, set up the request webhook under Server › Settings › Integrations.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

const GITHUB_SETUP = "Fill in the GitHub card under Server › Settings › Integrations.";

/** How old a GitHub issue is: "12 min", "3 h", "2 d". */
export function issueAge(iso: string, now: number = Date.now()): string {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} d`;
}

/** The count beside the Tester issues title ("2 open issues on GitHub"), or why there is none. Each card's count names
 *  its own thing, so the three counts on this page never read alike (s421 cold read). */
export function issuesCount(r: IssuesReply | undefined): string {
  if (!r) return "";
  if (!r.configured) return `Not set up. ${GITHUB_SETUP}`;
  if (!r.ok) return r.error ?? "";
  return `${r.open}${r.more ? "+" : ""} open ${r.open === 1 && !r.more ? "issue" : "issues"} on GitHub`;
}

/** The count beside the Bug reports title, such as "2 open reports, 1 not on GitHub yet". */
export function bugsCount(d: { open: number; waiting: number } | undefined, github: boolean): string {
  if (!d) return "";
  const open = `${plural(d.open, "open report")}`;
  return github && d.waiting ? `${open}, ${d.waiting} not on GitHub yet` : open;
}

/** The last GitHub pass in words. A pass with no failures says only what it sent: a report may have come in since. */
export function passLine(pass: { at: string; failed?: number; error?: string | null; closedFromGitHub?: number }, waiting: number, when: (iso: string) => string = fmtTime): string {
  if (pass.failed) return `The last try was ${when(pass.at)}, and ${plural(pass.failed, "item")} did not get through. ${pass.error ?? ""}`.trim();
  const closed = pass.closedFromGitHub ? ` ${plural(pass.closedFromGitHub, "report")} closed on GitHub ${pass.closedFromGitHub === 1 ? "is" : "are"} now closed here too.` : "";
  if (!waiting) return `The last check was ${when(pass.at)}, and everything is on GitHub.${closed} The game server checks every hour.`;
  return `The last check was ${when(pass.at)}, and nothing failed.${closed} Since then, ${plural(waiting, "item")} came in. ${waiting === 1 ? "It goes" : "They go"} to GitHub at the next check, within the hour.`;
}

// ---- Tester issues ----------------------------------------------------------------------------------------------------------

function Issues() {
  const issues = useLoad(() => loadIssuesData());
  const r = issues.data;
  return (
    <Card title="Tester Issues" help={help.issues} status={r && r.configured && !r.ok ? undefined : <span className="muted small">{issuesCount(r)}</span>}
      hint="Issues testers opened on GitHub by hand. Answer them on GitHub, not here.">
      <LoadError error={issues.error ?? (r && r.configured && !r.ok ? r.error : undefined)} />
      <div className="pickrow">
        <Button onClick={() => void issues.reload()}>Reload</Button>
        {r?.configured && r.repo && <a className="small" href={`https://github.com/${r.repo}/issues`} target="_blank" rel="noreferrer">{r.repo} on GitHub</a>}
      </div>
      <RowTable<NonNullable<IssuesReply["issues"]>[number]>
        loading={issues.first}
        sortKey="console.reports.issues.sort"
        columns={[
          { key: "n", head: "#", sort: (i) => i.number, cell: (i) => <a href={i.url} target="_blank" rel="noreferrer">#{i.number}</a> },
          { key: "t", head: "Title", wrap: true, sort: (i) => i.title, cell: (i) => <a href={i.url} target="_blank" rel="noreferrer">{i.title}</a> },
          { key: "r", head: "Reporter", sort: (i) => i.reporter, cell: (i) => i.reporter },
          { key: "a", head: "Age", sort: (i) => sortTime(i.createdAt), cell: (i) => <span title={fmtTime(i.createdAt)}>{issueAge(i.createdAt)}</span> },
          { key: "l", head: "Labels", sort: (i) => i.labels.join(", "), cell: (i) => i.labels.join(", ") },
        ]}
        rows={r?.configured ? (r.issues ?? []) : []}
        rowKey={(i) => i.number}
        empty={r?.configured ? "No open issues." : ""}
      />
    </Card>
  );
}

// ---- Bug reports ---------------------------------------------------------------------------------------------------------------

const StateCell = ({ s }: { s: BugStateView }) =>
  // One link, not "On GitHub" + "open issue" side by side (s427 cold read read them as one phrase).
  s.href ? <a href={s.href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>View on GitHub</a>
    : <span className={s.tone} title={s.title}>{s.text}</span>;

/** SYS-platform-beta/bug-report-automation-state: the reporter's drivers, one line each, in plain words. */
export function automationLines(a: BugAutomation): string[] {
  const out: string[] = [];
  const t = a.travel;
  if (t) {
    const what = t.kind === "loop" ? `the loop ${t.target ?? "?"}, lap ${t.lap ?? "?"}` : `a trip to ${t.target ?? "?"}`;
    out.push(`Travel: ${t.running ? "running" : "stopped"} ${what}. Note: ${t.note || "none"}.${t.notice ? ` Notice: ${t.notice}.` : ""}`);
  } else out.push("Travel: off.");
  if (a.travelBlocked) out.push(`Travel can't run: ${a.travelBlocked}`);
  if (a.runner) out.push(`Automation: ${a.runner.running ? "running" : "stopped"} ${a.runner.path ?? "?"}. Note: ${a.runner.note || "none"}.`);
  out.push(a.autoCombat ? `Auto-combat: ${a.autoCombat.on ? "on" : "off"}. Note: ${a.autoCombat.note || "none"}.` : "Auto-combat: off.");
  out.push(`Their game page showed them ${a.inCombat ? "in a fight" : "not in a fight"}.${a.resting ? " Resting." : ""}`);
  out.push(`Monsters seen here: ${a.monstersHere ?? "?"}.${a.roomDark ? " The room was dark." : ""}`);
  out.push(a.party ? `Party of ${a.party.size ?? "?"}, ${a.party.leading ? "leading" : "following"}.` : "No party.");
  return out;
}

/** SYS-platform-beta/bug-report-light-state: the light the reporter saw, and whether they carried a lit light. */
export function lightLines(s: NonNullable<BugRow["snapshot"]>): string[] {
  const l = s.room?.light;
  if (!l) return [];
  const ch = s.character as { activeLightSlot?: number | null } | undefined;
  const lit = typeof ch?.activeLightSlot === "number" && ch.activeLightSlot >= 0;
  const sight = l.canSee === false ? " It was too dark for them to see." : "";
  return [`Light: ${l.label ?? "unknown"} (level ${l.level ?? "?"}, room ${l.base ?? "?"}). ${lit ? "Carrying a lit light." : "No lit light."}${sight}`];
}

/** A report in plain lines (who, when, where, what they typed); the full snapshot sits behind "Show Technical Details". */
export function bugLines(r: BugRow, github: boolean, when: (iso: string) => string = fmtTime): string[] {
  const s = r.snapshot ?? {};
  const room = s.room ? `${s.room.name ?? "unknown"}, room ${s.room.key}` : "not in the game";
  const lines = [
    `#${r.id} from ${r.player_name ?? "no character"}. Account: ${r.account_name ?? "unknown"}. Sent: ${when(r.created_at)}`,
    ...(s.client?.queued && s.client.writtenAt ? [`Written while offline at ${when(String(s.client.writtenAt))}`] : []),
    `Where: ${room}`,
    ...lightLines(s),
    `Build ${s.build ?? "unknown"}. Game tick ${s.tick ?? "unknown"}.${s.client?.userAgent ? ` Browser: ${String(s.client.userAgent).slice(0, 80)}` : ""}`,
    r.closed_at ? `Closed ${when(r.closed_at)}.${r.closed_by === "github" ? " Its GitHub issue was closed." : ""}`
      : r.forwarded_url ? `On GitHub: ${r.forwarded_url}`
      : github ? `Not on GitHub yet.${r.forward_tried_at ? ` Tried ${when(r.forward_tried_at)}. Error: ${r.forward_error}` : ""}` : "Open",
    "", "What they wrote:", r.text,
  ];
  if (Array.isArray(s.recentInput) && s.recentInput.length) lines.push("", "Last commands they typed:", ...s.recentInput.slice(-10).map((c) => `  ${c}`));
  const auto = s.client?.automation;
  if (auto) lines.push("", "Helpers running on their game page:", ...automationLines(auto).map((l) => `  ${l}`));
  if (r.closed_at) lines.push("", r.reply ? `Reply the player sees: ${r.reply}` : "Closed without a reply.");
  if (r.issue_sync) lines.push("", "The GitHub issue still has to be closed, and the game server tries again every hour.");
  return lines;
}

function BugDetail({ id, github, onChanged }: { id: number; github: boolean; onChanged: () => void }) {
  const bug = useLoad(() => cliJsonAs(isBugRow, "bugs", "show", String(id), "--json"), [id]);
  const [reply, setReply] = useState("");
  useEffect(() => { setReply(""); }, [id]);
  const r = bug.data && bug.data.id === id ? bug.data : undefined;
  if (!r) return <div className="sub-panel"><LoadError error={bug.error} />{!bug.error && <Skeleton />}</div>;
  return (
    <div className="sub-panel">
      <pre className="pre-detail">{bugLines(r, github).join("\n")}</pre>
      {!r.closed_at && (
        <>
          <TextArea rows={3} maxLength={2000} /* cap: input reply length */ value={reply} placeholder="Thanks, fixed in the next update." aria-label="Reply to the reporter" onChange={(e) => setReply(e.target.value)} />
          <div className="actions">
            <ActionButton kind="primary" run={async (say) => {
              try {
                const q = await cli("bugs", "close", String(r.id), ...(reply.trim() ? ["--reply", reply.trim()] : []));
                say(queuedText(q, "bug-close") || `Bug report #${r.id} closed.`, "ok");
                await bug.reload();
                onChanged();
              } catch (e) { say(errText(e), "err"); }
            }}>Close Report</ActionButton>
          </div>
          <p className="muted small">The reporter sees your reply on the Contact the sysop page in the game. Leave it blank to close without one.</p>
        </>
      )}
      <details><summary className="small">Show Technical Details</summary><pre>{JSON.stringify(r.snapshot ?? {}, null, 2)}</pre></details>
    </div>
  );
}

function Bugs({ tick, onOpenRequest, onChanged }: { tick: number; onOpenRequest: (id: number) => void; onChanged: () => void }) {
  const [all, setAll] = useState(false);
  const [openBug, setOpenBug] = useState<number | null>(null);
  // the rows carry time words (lib/players-reports.ts bugState): a new zone writes them again
  const zone = useZone();
  const data = useLoad(() => loadBugData(all, fmtTime), [all, tick, zone]);
  const d = data.data;
  const github = d?.github ?? true;
  // A report that is no longer listed (closed, with "Show closed reports" off) closes its panel.
  useEffect(() => { if (d && openBug !== null && !all && !d.rows.some((r) => r.type === "bug" && r.id === openBug)) setOpenBug(null); }, [d, all, openBug]);
  const pass = d?.status?.lastPass;
  const count = bugsCount(d, github);
  return (
    <Card title="Bug Reports" help={help.bugs} status={<span className="muted small">{count}</span>}
      hint="Bug reports from players. Close them here, even when they are also on GitHub.">
      <LoadError error={data.error} />
      <ZoneNote />
      {d && (
        <p className="small">
          {!github
            ? <><strong>GitHub is not set up, so reports are kept here only.</strong> To send them to GitHub too, fill in the GitHub card under Server › Settings › Integrations.</>
            : !pass ? "Each report goes to GitHub as it comes in, and anything that did not get through is tried again every hour."
            : pass.failed ? <><span className="bad">{passLine(pass, d.waiting)}</span> The game server tries again every hour.</>
            : passLine(pass, d.waiting)}
          {d.erased ? <> <span className="bad">{plural(d.erased, "GitHub issue")} from erased accounts still {d.erased === 1 ? "has" : "have"} to be closed, with their title and text replaced.{github ? " The game server tries every hour." : " Set GitHub up again, or delete them on GitHub by hand."}</span></> : null}
        </p>
      )}
      <div className="pickrow">
        <Button onClick={() => void data.reload()}>Reload</Button>
        {github && (
          <ActionButton kind="primary" disabled={!d || d.waiting === 0} run={async (say) => {
            try {
              const r = await cliAs(either(shape({ result: optNul(isStr) }), isStr), "bugs", "forward");
              const result = r && typeof r === "object" ? r.result : null;
              if (result === null || result === undefined) say("The game server is sending them now, and this card updates when it is done.", "wait");
              else say(resultText("bugs-forward", result), /failed/.test(result) ? "err" : "ok");
            } catch (e) { say(errText(e), "err"); }
            void data.reload();
          }}>Send Waiting Reports to GitHub</ActionButton>
        )}
        <label className="small chk"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show closed reports</label>
      </div>
      <RowTable
        loading={data.first}
        sortKey="console.reports.bugs.sort"
        columns={[
          { key: "id", head: "#", sort: (r) => r.id, cell: (r) => r.id },
          { key: "type", head: "Type", sort: (r) => r.type, cell: (r) => (r.type === "bug" ? "Bug report" : "Player request") },
          { key: "when", head: "When", sort: (r) => sortTime(r.at), cell: (r) => fmtTime(r.at) },
          { key: "who", head: "Who", sort: (r) => r.who, cell: (r) => r.who },
          { key: "text", head: "Report", wrap: true, sort: (r) => r.text, cell: (r) => r.text },
          { key: "state", head: "State", sort: (r) => r.state.text, cell: (r) => <StateCell s={r.state} /> },
        ]}
        rows={d?.rows ?? []}
        rowKey={(r) => r.key}
        onRow={(r) => (r.type === "bug" ? setOpenBug(r.id) : onOpenRequest(r.id))}
        picked={(r) => r.type === "bug" && r.id === openBug}
        empty={all ? "No bug reports yet." : "Nothing open."}
      />
      {openBug !== null && <BugDetail id={openBug} github={github} onChanged={() => { void data.reload(); onChanged(); }} />}
    </Card>
  );
}

// ---- Player requests -------------------------------------------------------------------------------------------------------------

/** A request in plain lines (old showRequest). */
export function requestLines(r: RequestRow, when: (iso: string) => string = fmtTime): string[] {
  const lines = [
    `#${r.id}  ${r.kindLabel ?? r.kind}  from ${r.account}  ${when(r.createdAt)}  Status: ${r.status}`,
    `Reach them: ${r.contact || "None given"}`,
    r.forwardedUrl ? `On GitHub: ${r.forwardedUrl}` : "On GitHub: no",
    "", r.text,
  ];
  if (r.issueSync) lines.push("", `The GitHub issue still has to be ${r.issueSync === "open" ? "reopened" : "closed"}. Send Waiting Reports to GitHub tries again.`);
  if (r.status === "closed" && r.reply) lines.push("", `Reply the player sees: ${r.reply}`);
  else if (r.status === "closed") lines.push("", "Closed without a reply.");
  if (r.note) lines.push("", `Private note: ${r.note}`);
  return lines;
}

function RequestDetail({ id, onChanged }: { id: number; onChanged: () => void }) {
  const req = useLoad(() => cliJsonAs(isRequestRow, "requests", "show", String(id), "--json"), [id]);
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => { setReply(""); setNote(""); }, [id]);
  const r = req.data && req.data.id === id ? req.data : undefined;
  if (!r) return <div className="sub-panel"><LoadError error={req.error} />{!req.error && <Skeleton />}</div>;
  const done = async () => { setReply(""); setNote(""); await req.reload(); onChanged(); };
  return (
    <div className="sub-panel">
      <pre className="pre-detail">{requestLines(r).join("\n")}</pre>
      {r.status === "open" ? (
        <>
          <TextArea rows={3} maxLength={2000} /* cap: input reply length */ value={reply} placeholder="Sorted. Sign in again and it should be there." aria-label="Reply to the player" onChange={(e) => setReply(e.target.value)} />
          <div className="actions">
            <TextInput value={note} placeholder="Checked the logs, nothing wrong." aria-label="Private note" onChange={(e) => setNote(e.target.value)} />
            <ActionButton kind="primary" run={async (say) => {
              try {
                const q = await cli("requests", "close", String(r.id), ...(reply.trim() ? ["--reply", reply.trim()] : []), ...(note.trim() ? ["--note", note.trim()] : []));
                say(queuedText(q, "request-close") || `Player request #${r.id} closed.`, "ok");
                await done();
              } catch (e) { say(errText(e), "err"); }
            }}>Close Request</ActionButton>
          </div>
          <p className="muted small">The private note is for you: the player never sees it.</p>
        </>
      ) : (
        <div className="actions">
          <ActionButton run={async (say) => {
            try {
              say(queuedText(await cli("requests", "reopen", String(r.id)), "request-reopen") || `Player request #${r.id} reopened.`, "ok");
              await done();
            } catch (e) { say(errText(e), "err"); }
          }}>Reopen Request</ActionButton>
        </div>
      )}
    </div>
  );
}

function Requests({ tick, openId, setOpenId, onChanged }: { tick: number; openId: number | null; setOpenId: (id: number | null) => void; onChanged: () => void }) {
  const [closed, setClosed] = useState(false);
  const box = useRef<HTMLElement>(null);
  const data = useLoad(async () => {
    const all = await cliJsonAs(arrOf(isRequestRow), "requests", "list", "--json");
    const rows = Array.isArray(all) ? all : [];
    setBadge("requests", rows.filter((r) => r.status === "open").length);
    return rows;
  }, [tick]);
  const rows = (data.data ?? []).filter((r) => closed || r.status === "open").slice().sort((a, b) => b.id - a.id);
  const openCount = data.data ? plural((data.data ?? []).filter((r) => r.status === "open").length, "open request") : "";
  // A bug-report row for a player request opens it here.
  useEffect(() => { if (openId !== null) box.current?.scrollIntoView?.({ block: "nearest" }); }, [openId]);
  return (
    <section ref={box}>
      <Card title="Player Requests" help={help.requests} status={<span className="muted small">{openCount}</span>} hint="Messages players send you from the Contact the sysop page.">
        <LoadError error={data.error} />
        <ZoneNote />
        <div className="pickrow">
          <Button onClick={() => void data.reload()}>Reload</Button>
          <label className="chk"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> Show closed requests</label>
        </div>
        <RowTable<RequestRow>
        loading={data.first}
          sortKey="console.reports.requests.sort"
          columns={[
            { key: "id", head: "#", sort: (r) => r.id, cell: (r) => r.id },
            { key: "when", head: "When", sort: (r) => sortTime(r.createdAt), cell: (r) => fmtTime(r.createdAt) },
            { key: "acct", head: "Account", sort: (r) => r.account, cell: (r) => r.account },
            { key: "kind", head: "Kind", sort: (r) => r.kindLabel ?? r.kind, cell: (r) => r.kindLabel ?? r.kind },
            { key: "text", head: "Request", wrap: true, sort: (r) => firstLine(r.text), cell: (r) => firstLine(r.text) },
            { key: "state", head: "State", sort: (r) => r.status, cell: (r) => (r.status === "open" ? "Open" : <span className="muted">Closed {fmtTime(r.closedAt)}</span>) },
          ]}
          rows={rows}
          rowKey={(r) => r.id}
          onRow={(r) => setOpenId(r.id)}
          picked={(r) => r.id === openId}
          empty={closed ? "No requests yet." : "Nothing open."}
        />
        {openId !== null && <RequestDetail id={openId} onChanged={onChanged} />}
      </Card>
    </section>
  );
}

export default function Reports({ sub }: { sub?: string }) {
  // Closing a request changes the bug list too (an unsent request is listed there), so both reload.
  const [tick, setTick] = useState(0);
  const [openRequest, setOpenRequest] = useState<number | null>(null);
  const badges = useShared((s) => s.badges);
  const bump = () => { setTick((n) => n + 1); void loadRequestCount(); };
  const tabs: TabDef[] = [
    { slug: "bugs", title: "Bug Reports", count: badges.bugs, countTitle: "Bug reports waiting for you" },
    { slug: "requests", title: "Player Requests", count: badges.requests, countTitle: "Requests waiting for your reply" },
    { slug: "issues", title: "Tester Issues", count: badges.issues, countTitle: "Open tester issues" },
  ];
  return (
    <Page title="Reports" hint="What players and testers send you: bug reports, player requests, and GitHub issues.">
      <PageTabs base="/players/reports" tabs={tabs} sub={sub} label="Reports">
        {(tab) => tab === "issues" ? <Issues />
          : tab === "requests" ? <Requests tick={tick} openId={openRequest} setOpenId={setOpenRequest} onChanged={bump} />
          : <Bugs tick={tick} onOpenRequest={(id) => { setOpenRequest(id); go("/players/reports/requests"); }} onChanged={bump} />}
      </PageTabs>
    </Page>
  );
}
