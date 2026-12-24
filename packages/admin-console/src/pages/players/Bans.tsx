// Players › Bans (old Moderation tab, second half): what banned players see, and IP bans.
import { useState } from "react";
import { useLoad } from "../../app/useLoad";
import { runLive, type Say } from "../../lib/actions";
import { cli, cliAs, errText } from "../../lib/api";
import { arrOf, isBool, isNum, isStr, opt, optNul, shape, type Guard } from "../../lib/reply";
import { ask, ActionButton, Button, Card, Field, NumberInput, Page, PageTabs, Skeleton, Sub, TextInput, type HelpEntry, type TabDef } from "../../kit";
import { fmtTime, sortTime } from "../../lib/format";
import { banDaysError, cliJsonAs, parseBanDays, words } from "../../lib/players-api";
import { isMuteRows, type MuteRow } from "../../lib/players-accounts";
import { LoadError, RowTable } from "./parts";

export const help = {
  appeal: {
    guide: "what-banned-players-see",
    what: <>
      <p>The appeal line is added to what a banned player reads when they try to sign in. It tells them where to ask you to lift the ban.</p>
      <p>A banned player cannot sign in to send a request, so this line is their only pointer.</p>
      <p>They see the ban's reason only if you ticked <b><i>Show the reason to the player</i></b> on that ban.</p>
    </>,
    example: <p>Mail sysop@example.com, or a Discord invite.</p>,
    blank: <p>The player is told that their account or IP address is banned, and when the ban ends. The message does not say where to appeal.</p>,
  },
  ipBans: {
    guide: "ip-bans",
    what: <>
      <p>An IP address ban stops every account from signing in from that IP address, so use it when one person keeps making new accounts.</p>
      <p>To find the IP address, open the account on Players › Accounts, then its Sign-ins tab. You can ban it from there too.</p>
      <p>If days is blank, the ban lasts until you lift it with <b><i>Unban IP Address</i></b>.</p>
      <p>The list masks each IP address to its last two parts, like *.*.113.9. The Accounts Seen column lists the accounts that signed in from it in the last 7 days.</p>
    </>,
    trouble: <p>Many players can share one IP address, such as a household or a school, and a ban stops all of them.</p>,
  },
  mutes: {
    guide: "mutes",
    what: <>
      <p>A muted player can play, but the game refuses everything they type to other players and tells them when the mute ends. It covers every character on the account.</p>
      <p>To mute someone, open the account on Players › Accounts, then its Moderation tab.</p>
      <p>A mute with days ends by itself. <b><i>Unmute Account</i></b> ends it now.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

/** What a banned player reads, for the line the sysop typed (or none). */
export const appealPreview = (line: string): string =>
  `The sysop has banned this account until 2026-12-01 18:00 UTC. Reason: spamming trade.${line ? ` To appeal: ${line}` : ""}`;

/** The appeal card's state line. */
export const appealState = (line: string): string => (line ? `Appeal Line: ${line}` : "No appeal line. Ban messages do not say where to appeal.");

// ---- What banned players see -------------------------------------------------------------------------------------------------

function Appeal() {
  const [text, setText] = useState("");
  const appeal = useLoad(async () => { const r = await cliJsonAs(shape({ appeal: opt(isStr) }), "appeal"); return r && r.appeal ? r.appeal : ""; });
  const line = appeal.data ?? "";
  return (
    <Card title="What Banned Players See" about="banned players" help={help.appeal} hint="Tells banned players where to appeal.">
      <LoadError error={appeal.error} />
      {appeal.first && <Skeleton lines={1} />}
      {!appeal.error && !appeal.first && <p className="small muted">{appealState(line)}</p>}
      <Field label="Appeal Line" htmlFor="appeal-line" hint="Up to 120 characters. Leave it blank and ban messages do not say where to appeal.">
        <TextInput id="appeal-line" maxLength={120} /* cap: input appeal line length */ value={text} placeholder="mail sysop@example.com" onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="actions">
        <ActionButton kind="primary" run={async (say) => {
          const t = text.trim();
          if (!t) return say("Enter an appeal line first.", "err");
          try { await cli("appeal", ...words(t)); setText(""); say("Appeal Line saved.", "ok"); } catch (e) { say(errText(e), "err"); }
          void appeal.reload();
        }}>Save Appeal Line</ActionButton>
        <ActionButton kind="danger" disabled={!line} run={async (say) => {
          try { await cli("appeal", "clear"); say("Appeal Line removed.", "ok"); } catch (e) { say(errText(e), "err"); }
          void appeal.reload();
        }}>Remove Appeal Line</ActionButton>
      </div>
      {appeal.data !== undefined && <p className="small">A banned player sees: <span className="muted">{appealPreview(line)}</span></p>}
    </Card>
  );
}

// ---- IP bans ----------------------------------------------------------------------------------------------------------------------

interface IpBan { id: number; ip: string; reason?: string | null; reasonShown?: boolean; created_at: string; expires_at?: string | null; seenBy?: string[] }
const isIpBan: Guard<IpBan> = shape({ id: isNum, ip: isStr, reason: optNul(isStr), reasonShown: opt(isBool), created_at: isStr, expires_at: optNul(isStr), seenBy: opt(arrOf(isStr)) });

function IpBans() {
  const bans = useLoad(async () => { const l = await cliAs(arrOf(isIpBan), "ipbans", "list"); return l; });
  const [ip, setIp] = useState("");
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const [show, setShow] = useState(false);
  // s306 (audit gap 16): an address typed by hand (from a log line or a player's report)
  const ban = async (say: Say) => {
    const addr = ip.trim();
    if (!addr) return say("Enter an IP address, like 203.0.113.9.", "err");
    const n = parseBanDays(days);
    if (n === false) return say(banDaysError(), "err");
    if (!await ask(`Ban the IP address ${addr} ${n ? `for ${n} ${n === 1 ? "day" : "days"}` : "until you lift it"}? Anyone on it now is signed out.`, { yes: "Ban IP Address" })) return;
    const r = await runLive(`Ban ${addr}`, ["ban-ip", "--ip", addr, ...(n ? ["--days", String(n)] : []), ...(show ? ["--show-reason"] : []), ...words(reason)], say);
    if (r && r.startsWith("banned")) { setIp(""); setReason(""); setDays(""); setShow(false); }
    void bans.reload();
  };
  return (
    <Card title="IP Bans" help={help.ipBans} hint="Keeps players on one IP address out of the game.">
      <Field label="IP Address" htmlFor="ipban-ip" hint="The full address. Find it on an account's Sign-ins tab.">
        <TextInput id="ipban-ip" value={ip} placeholder="203.0.113.9" autoComplete="off" onChange={(e) => setIp(e.target.value)} />
      </Field>
      <Field label="Days" htmlFor="ipban-days" optional hint="The number of days the ban lasts, up to 3650 (10 years). Leave it blank to ban until you lift the ban.">
        <NumberInput id="ipban-days" min={1} max={3650} /* cap: input ban length, up to 10 years */ placeholder="30" after="days" value={days} onChange={(e) => setDays(e.target.value)} />
      </Field>
      <Field label="Reason" htmlFor="ipban-why" optional hint="For your records. The player sees it only if you tick Show the reason to the player.">
        <TextInput id="ipban-why" value={reason} placeholder="Spam accounts" onChange={(e) => setReason(e.target.value)} />
        <label className="small chk"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show the reason to the player</label>
      </Field>
      <div className="actions"><ActionButton kind="danger" run={ban}>Ban IP Address</ActionButton></div>
      {/* the list's own heading and Reload, apart from the ban form above (s421 layout) */}
      <Sub>Current IP Bans</Sub>
      <div className="pickrow"><Button onClick={() => void bans.reload()}>Reload</Button></div>
      <LoadError error={bans.error} />
      <RowTable<IpBan>
        loading={bans.first}
        sortKey="console.bans.ipbans.sort"
        columns={[
          { key: "id", head: "#", sort: (b) => b.id, cell: (b) => b.id },
          { key: "ip", head: "IP", sort: (b) => b.ip, cell: (b) => b.ip },
          { key: "reason", head: "Reason", wrap: true, sort: (b) => b.reason || null, cell: (b) => <>{b.reason ?? ""}{b.reason && b.reasonShown ? <span className="muted small"> Shown to players.</span> : null}</> },
          { key: "since", head: "Since", sort: (b) => sortTime(b.created_at), cell: (b) => fmtTime(b.created_at) },
          { key: "until", head: "Until", sort: (b) => (b.expires_at ? sortTime(b.expires_at) : Number.MAX_SAFE_INTEGER), cell: (b) => (b.expires_at ? fmtTime(b.expires_at) : "until lifted") },
          { key: "seen", head: "Accounts Seen (7 days)", wrap: true, sort: (b) => b.seenBy?.length ?? 0, cell: (b) => (b.seenBy?.length ? b.seenBy.join(", ") : <span className="muted">None in 7 days</span>) },
          { key: "act", head: "", label: "Unban", cell: (b) => (
            <ActionButton run={async (say) => { await runLive("Unban IP Address", ["unban-ip", String(b.id)], say); void bans.reload(); }}>Unban IP Address</ActionButton>
          ) },
        ]}
        rows={bans.data ?? []}
        rowKey={(b) => b.id}
        empty="No IP Bans."
      />
    </Card>
  );
}

// ---- mutes ------------------------------------------------------------------------------------------------------------------------

/** Every mute that holds now (SYS-platform-beta/chat-mute-account); muting itself is on Accounts › Moderation, as an account ban is. */
function Mutes() {
  const mutes = useLoad(async () => cliAs(isMuteRows, "mutes", "list"));
  return (
    <Card title="Mutes" help={help.mutes} hint="Players whose chat you stopped.">
      <div className="pickrow"><Button onClick={() => void mutes.reload()}>Reload</Button></div>
      <LoadError error={mutes.error} />
      <RowTable<MuteRow>
        loading={mutes.first}
        sortKey="console.bans.mutes.sort"
        columns={[
          { key: "account", head: "Account", sort: (m) => m.account, cell: (m) => <a href={`#/players/accounts/${encodeURIComponent(m.account)}`}>{m.account}</a> },
          { key: "reason", head: "Reason", wrap: true, sort: (m) => m.reason || null, cell: (m) => m.reason ? <span>{m.reason}{m.reasonShown ? <span className="muted small"> Shown to the player.</span> : null}</span> : null },
          { key: "since", head: "Since", sort: (m) => sortTime(m.at), cell: (m) => fmtTime(m.at) },
          { key: "until", head: "Until", sort: (m) => (m.until ? sortTime(m.until) : Number.MAX_SAFE_INTEGER), cell: (m) => (m.until ? fmtTime(m.until) : "until lifted") },
          { key: "act", head: "", label: "Unmute", cell: (m) => (
            <ActionButton label={`Unmute ${m.account}`} run={async (say) => { await runLive("Unmute Account", ["unmute", m.account], say); void mutes.reload(); }}>Unmute Account</ActionButton>
          ) },
        ]}
        rows={mutes.data ?? []}
        rowKey={(m) => m.account}
        empty="Nobody is muted."
      />
    </Card>
  );
}

/** Bans' tabs (SYS-platform-beta/console-long-pages, owner s424). Account bans are on Accounts › Moderation. */
export const BANS_TABS: TabDef[] = [
  { slug: "ip", title: "IP Bans" },
  { slug: "mutes", title: "Mutes" },
  { slug: "appeal", title: "What Banned Players See" },
];

export default function Bans({ sub }: { sub?: string }) {
  return (
    <Page title="Bans" hint="Keep trouble out, and tell banned players where to appeal.">
      <PageTabs base="/players/bans" sub={sub} label="Bans" tabs={BANS_TABS}>
        {(tab) => tab === "appeal" ? <Appeal /> : tab === "mutes" ? <Mutes /> : <IpBans />}
      </PageTabs>
    </Page>
  );
}
