// Players › Notices (old Email tab, minus its first card): two tabs (SYS-platform-beta/console-long-pages, owner s424):
// Send a notice, and Sent & problems (Notices sent, Mail problems). The mail
// settings (the first card) are Server › Settings › Email; this page only reads the mail status, so a notice
// cannot be sent while Email is off.
import { useEffect, useState } from "react";
import { useLoad } from "../../app/useLoad";
import { errText } from "../../lib/api";
import { ask, ActionButton, Button, Card, Field, Page, PageTabs, TextArea, TextInput, toast, type HelpEntry } from "../../kit";
import { fmtTime, plural, sortTime } from "../../lib/format";
import { cliJson, cliJsonAs, cliJsonStdin } from "../../lib/players-api";
import { arrOf, isAny, isNum, isStr, shape, type Guard } from "../../lib/reply";
import {
  NOTICES_MORE, NOTICES_SHOWN, isMailStatus, isNotice, isNoticeFailure, hasKeptFailures, noticeCount, noticeProgress, noticeState, problemText, problemWhen, sendConfirm,
  type MailProblem, type MailStatus, type Notice, type NoticeFailure,
} from "../../lib/players-mail";
import { LoadError, RowTable } from "./parts";

export const help = {
  send: {
    guide: "send-a-notice",
    what: <>
      <p>A notice is an email to players. Use it for news that matters to players who are not online, such as a planned outage.</p>
      <p>A notice goes to every player who confirmed an address and ticked <b><i>Email me server notices</i></b> in their account settings. That option is off until they tick it, and each notice email has a link to stop getting notices.</p>
      <p><b><i>Preview Notice</i></b> shows the email here. <b><i>Send Test Copy</i></b> emails the notice only to the address in <b><i>Test Copy To</i></b>, so players get nothing until you press <b><i>Send Notice</i></b>.</p>
      <p><b><i>Send Notice</i></b> starts sending. <b><i>Stop This Notice</i></b>, under Notices Sent, stops the emails not yet sent, but emails already sent cannot be called back.</p>
      <p>The game server sends it in small batches by itself, so you can close this page, and sending carries on after a restart.</p>
      <p>Write plain text. A blank line starts a new paragraph.</p>
    </>,
    blankTitle: "If Off",
    blank: <p>If Email is off, no notice can be sent. Set Email to Optional or Required on the Email card under Server › Settings › Email.</p>,
  },
  sent: {
    guide: "notices-sent",
    what: <>
      <p>Each notice you sent, with how many emails went out, were skipped, or failed.</p>
      <p>Skipped means that after you sent the notice, the player turned notices off, changed or removed their address, or asked to delete their account.</p>
      <p>The list shows the five newest notices. Press <b><i>Show Older Notices</i></b> to see 20 more.</p>
      <p>You can try a failed address again, because the failed addresses are kept for 30 days after a notice ends.</p>
    </>,
    trouble: <p>Many failures at once usually mean the SMTP settings are wrong. Check Mail Problems, then the Mail Server card under Server › Settings › Mail Server.</p>,
  },
  problems: {
    guide: "mail-problems",
    what: <>
      <p>This list shows emails the server could not send yet.</p>
      <p>The server sends waiting emails every 15 seconds. It tries most failed emails again by itself, after 1 minute, 5 minutes, 15 minutes, 1 hour, and 4 hours. Then it gives up.</p>
      <p>The server gives up sooner on emails that confirm an address or reset a password. Their link works for only 1 hour, so it stops trying before then. A restart also discards these emails, but the player can ask for a new one.</p>
      <p>Emails that went out are not listed.</p>
    </>,
    trouble: <p>A long list usually means the SMTP settings are wrong, and an email the game server has given up on never reaches the player, so check the Mail Server card under Server › Settings › Mail Server.</p>,
  },
} satisfies Record<string, HelpEntry>;

const EMAIL_OFF = "Email is off, so no notice can be sent. Turn it on under Server › Settings › Email.";

// ---- Send a notice -----------------------------------------------------------------------------------------------------------

function SendNotice({ st, reload }: { st: MailStatus | undefined; reload: () => void }) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [copyTo, setCopyTo] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [sent, setSent] = useState("");
  const [sending, setSending] = useState(false);
  useEffect(() => { if (st?.sysop && !copyTo) setCopyTo(st.sysop); }, [st?.sysop]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A `mail notice*` verb with the message on stdin; its one JSON answer. */
  const noticeCli = <T,>(g: Guard<T>, args: string[]): Promise<T> => {
    const s = subject.trim();
    if (!s || !body.trim()) return Promise.reject(new Error("Enter a subject and a message for the notice."));
    return cliJsonStdin(g, ["mail", ...args, s], body);
  };
  const off = !!st && !st.pack;
  return (
    <Card title="Send a Notice" help={help.send} hint="Emails your news to every player who asked for it.">
      {off && <p className="warntext small">{EMAIL_OFF}</p>}
      <Field label="Subject" htmlFor="notice-subject">
        <TextInput id="notice-subject" maxLength={200} /* cap: input notice subject length */ value={subject} placeholder="Planned outage on Saturday" onChange={(e) => setSubject(e.target.value)} />
      </Field>
      <Field label="Message" htmlFor="notice-body" hint="Plain text. A blank line starts a new paragraph.">
        <TextArea id="notice-body" className="notice-body" rows={6} maxLength={20000} /* cap: input notice body length */ value={body}
          placeholder={"The game is down for an update on Saturday from 6 pm to 8 pm.\n\nThanks for your patience."} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <Field label="Test Copy To" htmlFor="notice-copy" hint="By default this holds the address that gets player requests (set on the Email card). Send Test Copy emails the notice to this address only.">
        <TextInput id="notice-copy" value={copyTo} placeholder="jane@example.com" onChange={(e) => setCopyTo(e.target.value)} />
      </Field>
      <div className="actions">
        <ActionButton run={async (say) => {
          try {
            const p = await noticeCli(shape({ subject: isStr, text: isStr }), ["notice-preview"]);
            setPreview(`Subject: ${p.subject}\n\n${p.text}`);
          } catch (e) { say(errText(e), "err"); }
        }}>Preview Notice</ActionButton>
        <ActionButton disabled={!st?.smtpConfigured} run={async (say) => {
          const to = copyTo.trim();
          if (!to) return say("Enter the address for the test copy, like jane@example.com.", "err");
          try { await noticeCli(isAny, ["notice-copy", to]); say(`The test copy was handed to your mail server. Check ${to} and its spam folder.`, "ok"); } catch (e) { say(errText(e), "err"); }
        }}>Send Test Copy</ActionButton>
      </div>
      <div className="actions">
        <ActionButton kind="danger" disabled={off || sending} run={async (say) => {
          const s = subject.trim();
          const n = st?.counts ? st.counts.optedIn : 0;
          if (s && !await ask(sendConfirm(s, n), { yes: "Send Notice" })) return;
          setSending(true);
          try {
            const out = await noticeCli(shape({ recipients: isNum }), ["notice"]);
            setSent(out.recipients ? `Sending to ${plural(out.recipients, "address", "addresses")}. Progress is in Notices Sent.` : "Nobody to send it to. No player has asked for server notices.");
            say(out.recipients ? "Notice is going out." : "Nobody to send it to.", "ok");
            setPreview(null);
          } catch (e) { setSent(""); say(errText(e), "err"); }
          setSending(false);
          reload();
        }}>Send Notice</ActionButton>
      </div>
      {sent && <p className="small muted">{sent}</p>}
      {preview !== null && <pre>{preview}</pre>}
    </Card>
  );
}

// ---- Notices sent --------------------------------------------------------------------------------------------------------------

function NoticesSent({ st, notices, total, limit, setLimit, reload, loading }: {
  loading?: boolean;
  st: MailStatus | undefined; notices: Notice[]; total: number; limit: number; setLimit: (n: number) => void; reload: () => void;
}) {
  const [failFor, setFailFor] = useState<{ n: Notice; rows: NoticeFailure[] } | null>(null);
  const off = !!st && !st.pack;
  const verb = async (v: "notice-retry" | "notice-cancel", n: Notice, label: string) => {
    try { await cliJson("mail", v, String(n.id)); toast(label); } catch (e) { toast(errText(e), true); }
    setFailFor(null);
    reload();
  };
  return (
    <Card loading={loading} title="Notices Sent" help={help.sent} hint="Each notice you sent, and how it went.">
      <RowTable<Notice>
        sortKey="console.notices.sent.sort"
        columns={[
          { key: "when", head: "When", sort: (n) => sortTime(n.createdAt), cell: (n) => fmtTime(n.createdAt) },
          { key: "subject", head: "Subject", sort: (n) => n.subject, cell: (n) => n.subject },
          { key: "progress", head: "Progress", sort: (n) => n.recipients, cell: (n) => <>{noticeProgress(n)}<br /><span className="small muted">{noticeState(n, off, fmtTime)}</span></> },
          { key: "act", head: "", label: "Actions", cell: (n) => (
            <div className="actions">
              {hasKeptFailures(n) && (
                <Button aria-label={`Show failed addresses: ${n.subject}`} onClick={async () => {
                  try { setFailFor({ n, rows: await cliJsonAs(arrOf(isNoticeFailure), "mail", "notice-failures", String(n.id)) }); } catch (e) { toast(errText(e), true); }
                }}>Show Failed Addresses</Button>
              )}
              {hasKeptFailures(n) && <Button aria-label={`Try Failed Addresses Again: ${n.subject}`} onClick={() => void verb("notice-retry", n, "Failed addresses will be tried again shortly.")}>Try Failed Addresses Again</Button>}
              {n.state === "sending" && (
                <Button kind="danger" aria-label={`Stop This Notice: ${n.subject}`} onClick={async () => {
                  if (await ask(`Stop "${n.subject}"? Players not emailed yet will not get it.`, { yes: "Stop Notice" })) void verb("notice-cancel", n, "Notice stopped. Players not yet mailed will not get it.");
                }}>Stop This Notice</Button>
              )}
            </div>
          ) },
        ]}
        rows={notices}
        rowKey={(n) => n.id}
        empty="No notices yet."
      />
      <div className="pickrow">
        {total - notices.length > 0 && <Button onClick={() => setLimit(limit + NOTICES_MORE)}>Show Older Notices</Button>}
        {notices.length > NOTICES_SHOWN && <Button onClick={() => setLimit(NOTICES_SHOWN)}>Show Only the Newest</Button>}
        <span className="small muted">{noticeCount(notices.length, total)}</span>
      </div>
      {failFor && (
        <div className="sub-panel">
          <h3>Failed: "{failFor.n.subject}"</h3>
          <RowTable<NoticeFailure>
            sortKey="console.notices.failures.sort"
            columns={[
              { key: "acct", head: "Account", sort: (f) => f.account ?? "Erased account", cell: (f) => f.account ?? "Erased account" },
              { key: "to", head: "To", sort: (f) => f.to, cell: (f) => f.to },
              { key: "tries", head: "Tries", sort: (f) => f.tries, cell: (f) => String(f.tries) },
              { key: "err", head: "What Went Wrong", wrap: true, sort: (f) => f.error, cell: (f) => f.error },
            ]}
            rows={failFor.rows}
            rowKey={(f) => `${f.to}-${f.tries}-${f.error}`}
            empty="No failed addresses."
          />
        </div>
      )}
    </Card>
  );
}

// ---- Mail problems ---------------------------------------------------------------------------------------------------------------

function MailProblems({ problems, reload, loading }: { problems: MailProblem[]; reload: () => void; loading?: boolean }) {
  const verb = async (v: "retry" | "dismiss", id: number, label: string) => {
    try { await cliJson("mail", v, String(id)); toast(label); } catch (e) { toast(errText(e), true); }
    reload();
  };
  return (
    <Card loading={loading} title="Mail Problems" help={help.problems} hint="Mail the server could not send.">
      <RowTable<MailProblem>
        sortKey="console.notices.problems.sort"
        columns={[
          { key: "when", head: "When", sort: (p) => sortTime(p.createdAt), cell: (p) => fmtTime(p.createdAt) },
          { key: "what", head: "Mail", sort: (p) => p.what, cell: (p) => p.what },
          { key: "to", head: "To", sort: (p) => p.to, cell: (p) => <>{p.to}{p.account ? <span className="muted"> · account {p.account}</span> : null}</> },
          { key: "tries", head: "Tries", sort: (p) => p.tries, cell: (p) => String(p.tries) },
          { key: "err", head: "What Went Wrong", wrap: true, sort: (p) => problemText(p), cell: (p) => <>{problemText(p)}<br /><span className="small muted">{problemWhen(p, fmtTime)}</span></> },
          { key: "act", head: "", label: "Actions", cell: (p) => (
            <div className="actions">
              {p.state === "retry" && <Button aria-label={`Try Again Now: ${p.what} to ${p.to}`} onClick={() => void verb("retry", p.id, "Trying again now. This takes up to 15 seconds.")}>Try Again Now</Button>}
              <Button aria-label={`Remove from List: ${p.what} to ${p.to}`} onClick={() => void verb("dismiss", p.id, "Removed from the list. The email is not sent.")}>Remove from List</Button>
            </div>
          ) },
        ]}
        rows={problems}
        rowKey={(p) => p.id}
        empty="No problems. No mail is waiting to be tried again, and no failed mail is listed."
      />
    </Card>
  );
}

export default function Notices({ sub }: { sub?: string }) {
  const [limit, setLimit] = useState(NOTICES_SHOWN);
  const [sending, setSending] = useState(false);
  // The status brings the newest 5; "Show Older Notices" asks `mail notices <count>` for more. While a notice is going
  // out the page refreshes every 5 seconds.
  const mail = useLoad(async () => {
    const st = await cliJsonAs(isMailStatus, "mail");
    const total = typeof st.noticeTotal === "number" ? st.noticeTotal : (st.notices ?? []).length;
    let notices = st.notices ?? [];
    if (limit > NOTICES_SHOWN) {
      try { notices = await cliJsonAs(arrOf(isNotice), "mail", "notices", String(limit)); } catch (e) { toast(errText(e), true); }
    }
    return { st, notices, total };
  }, [limit], sending ? 5000 : undefined);
  const d = mail.data;
  useEffect(() => { setSending(!!d?.notices.some((n) => n.state === "sending")); }, [d]);
  return (
    <Page title="Notices" hint="Mail news to players, and see what could not be sent.">
      <LoadError error={mail.error} />
      <PageTabs base="/players/notices" sub={sub} label="Notices" tabs={[
        { slug: "send", title: "Send a Notice" },
        { slug: "sent", title: "Sent & Problems", count: d?.st.problems?.length, countTitle: "Mail the server could not send" },
      ]}>
        {(tab) => tab === "sent"
          ? <>
            <NoticesSent st={d?.st} notices={d?.notices ?? []} total={d?.total ?? 0} limit={limit} setLimit={setLimit} reload={() => void mail.reload()} loading={mail.first} />
            <MailProblems problems={d?.st.problems ?? []} reload={() => void mail.reload()} loading={mail.first} />
          </>
          : <SendNotice st={d?.st} reload={() => void mail.reload()} />}
      </PageTabs>
    </Page>
  );
}
