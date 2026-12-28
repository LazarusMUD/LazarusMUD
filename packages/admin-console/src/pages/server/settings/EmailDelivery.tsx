// Server › Settings › Mail Server (the Mail Server card: host, sign-in, sender, its own test of the typed values before a save)
// and Server › Settings › Email (the mail status card, the old Email tab's first card: Off / Optional / Required, one
// account per address, request mails, the running game server's test mail, remove an address). Two sub-pages for length
// (SYS-platform-beta/console-long-pages, owner s424). The notices and mail problems are under Players › Notices.
import { useCallback, useEffect, useState } from "react";
import { cli, cliAs, errText } from "../../../lib/api";
import { hinted } from "../../../lib/words";
import { contactLine, isMailStatus, mailBad, MAIL_MODE_MEANS, MAIL_MODE_NAME, missingLine, modeOf, stateLine, type MailMode, type MailStatus } from "../../../lib/server-mail";
import { ask, Button, Card, ErrorLine, Field, TextInput, Toggle, toast, type HelpEntry } from "../../../kit";
import SettingsGroup from "./SettingsGroup";
import { SettingsTop } from "./PendingBar";

export const help = {
  mailSettings: {
    guide: "settings-email",
    what: <>
      <p>SMTP is how the game sends mail: sign-up codes, password resets, notices, and your replies. Any mail service that offers SMTP works, such as Brevo, Mailgun, or SendGrid.</p>
      <p><b><i>Send Test Mail</i></b> sends one message to the address you type, using what is in the boxes, saved or not.</p>
      <p>After you save, restart from the restart bar at the bottom of the page to start using it.</p>
    </>,
    getTitle: "Where to Get It",
    get: <p>Your mail service's SMTP settings page. It lists the host, port, username, and password. Some services call the password an SMTP key or API key.</p>,
    example: <p>From Address: the sender players see, like <code>My Game &lt;noreply@mygame.com&gt;</code>. It should be an address on a domain your mail service lets you send from.</p>,
  },
  mail: {
    guide: "email",
    what: <>
      <p>Email lets players confirm their address with a code, reset a forgotten password, and get your notices and replies.</p>
      <ul>
        <li>Off: the game never asks for an address, and no mail goes to players. Password reset mails stop too. A notice that is still being sent to players pauses.</li>
        <li>Optional: players may add an address at sign-up or later.</li>
        <li>Required: players must give an address to create an account. The account is made only once they type the code mailed to that address. Accounts made earlier get the code at their next sign-in.</li>
      </ul>
      <p>A choice applies as soon as you click it, but Optional and Required need the Mail Server card set up first.</p>
      <p>Can Accounts Share an Address? Turn on One Account per Email Address so a confirmed address can be on one account only. Accounts that already share one keep it, and the card lists them.</p>
      <p>Address for Player Requests: the game mails each new player request there. Blank means requests only show on Players › Reports. The other way to hear of a request is the chat webhook on Server › Settings › Integrations.</p>
      <p>Two tests: the Mail Server card's test checks the values in its boxes, before you save. <b><i>Send Test from the Game</i></b> here sends through the running game server, so it proves the settings that server is using. Saved changes reach the game server only when it restarts.</p>
      <p>Remove Email Address: use it when an address has a typo, or the player lost the mailbox or asks you to. Type the account name, not a character name. It asks you to confirm first.</p>
    </>,
    blankTitle: "If Off",
    blank: <p>A player who forgets their password needs you to reset it.</p>,
  },
} satisfies Record<string, HelpEntry>;

/** The rule in words: the rule is on or off, so "Off" never reads as "sharing is off". */
const sharedLine = (st: MailStatus): string => !st.pack ? "Needs the Mail Server card set up first, on Mail Server."
  : st.onePerAddress ? "On: a confirmed address can be on one account only." : "Off: several accounts can share one address.";

function MailStatusCard() {
  const [st, setSt] = useState<MailStatus>();
  const [err, setErr] = useState<string>();
  const [sysop, setSysop] = useState("");
  const [test, setTest] = useState("");
  const [rm, setRm] = useState("");
  const paint = useCallback((s: MailStatus) => { setSt(s); setSysop(s.sysop || ""); setErr(undefined); }, []);
  const load = useCallback(async () => { try { paint(await cliAs(isMailStatus, "mail")); } catch (e) { setErr(errText(e)); } }, [paint]);
  useEffect(() => { void load(); }, [load]);
  const verb = async (label: string, ...args: string[]) => {
    try { paint(await cliAs(isMailStatus, "mail", ...args)); toast(label); } catch (e) { toast(errText(e), true); void load(); }
  };
  const mode = st ? modeOf(st) : "off";
  const missing = st ? missingLine(st) : null;
  const shared = st?.shared ?? [];
  return (
    <Card loading={!st && !err} title="Email" help={help.mail} about="email" id="em-card" hint="Lets players confirm an address, reset a password, and get your notices by mail.">
      <ErrorLine text={err} />
      {!err && <p className={st && mailBad(st) ? "bad small" : "small muted"} role={st && mailBad(st) ? "alert" : undefined}>{st ? stateLine(st) : "Loading…"}</p>}
      {missing && <p className="small muted">{missing}</p>}
      <Field label="Email for Players" hint={`${(["off", "optional", "required"] as MailMode[]).map((m) => MAIL_MODE_MEANS[m]).join(" ")} Optional and Required need the Mail Server card set up first, on Mail Server.${st?.smtpConfigured ? " It is set up." : ""}`}>
        <div className="row choice" role="radiogroup" aria-label="Email for Players">
          {(["off", "optional", "required"] as MailMode[]).map((m) => (
            <label key={m}><input type="radio" name="em-mode" checked={mode === m} disabled={!st || (!st.smtpConfigured && m !== "off")}
              onChange={() => void verb(`Email for Players set to ${MAIL_MODE_NAME[m]}.`, "mode", m)} /> {MAIL_MODE_NAME[m]}</label>
          ))}
        </div>
      </Field>
      <Field label="Can Accounts Share an Address?" hint={st ? sharedLine(st) : undefined}>
        <Toggle checked={!!st?.onePerAddressSetting} disabled={!st || (!st.pack && !st.onePerAddressSetting)} label="One Account per Email Address"
          onChange={(on) => void verb(on ? "One Account per Email Address is on." : "One Account per Email Address is off.", "one-per-address", on ? "on" : "off")} />
      </Field>
      {shared.length > 0 && (
        <ul className="small muted">
          <li>These accounts share a confirmed address. They keep it.</li>
          {shared.map((g) => <li key={g.email}>{`${g.email}: ${g.accounts.join(", ")}`}</li>)}
        </ul>
      )}
      <Field label="Address for Player Requests" optional htmlFor="em-sysop" hint={st ? contactLine(st) : undefined}>
      <div className="box-actions">
        <TextInput id="em-sysop" type="email" value={sysop} placeholder="you@example.com" onChange={(e) => setSysop(e.target.value)} />
        <Button kind="primary" disabled={!st?.smtpConfigured} onClick={() => {
          const to = sysop.trim();
          if (!to) { toast("Type the address to mail requests to.", true); return; }
          void verb(`Each new player request will be mailed to ${to}.`, "sysop", to);
        }}>Save</Button>
        <Button disabled={!st?.sysop} onClick={() => void verb("Request mails stopped.", "sysop", "clear")}>Stop Mailing Me Requests</Button>
      </div>
      </Field>
      <Field label="Test the Running Game's Mail" htmlFor="em-test" hint="Sends through the running game server, with the settings from the last restart. To try new SMTP values before you save, use Send Test Mail on Mail Server.">
      <div className="box-actions">
        <TextInput id="em-test" type="email" value={test} placeholder="you@example.com" onChange={(e) => setTest(e.target.value)} />
        <Button disabled={!st?.smtpConfigured} onClick={async () => {
          const to = test.trim();
          if (!to) { toast("Type the address to send the test mail to.", true); return; }
          try { await cli("mail", "test", to); toast(`Test mail handed to the SMTP host. Check ${to} and its spam folder.`); }
          catch (e) { toast(`Test mail failed. ${hinted(errText(e), "mail", "The mail service said:")}`, true); }
        }}>Send Test from the Game</Button>
      </div>
      </Field>
      <Field label="Remove an Account's Email" htmlFor="em-rm" hint="Type the account name, not a character name. It asks you to confirm first.">
      <div className="box-actions">
        <TextInput id="em-rm" value={rm} placeholder="jane" onChange={(e) => setRm(e.target.value)} />
        <Button onClick={async () => {
          const name = rm.trim();
          if (!name) { toast("Type the account name first.", true); return; }
          if (!await ask(`Remove the email address from the account ${name}? Links already mailed to them stop working, and they get no more mail until they add an address again.`, { yes: "Remove Email Address" })) return;
          try { await cli("mail", "remove", name); toast(`Email address removed from ${name}.`); setRm(""); void load(); } catch (e) { toast(errText(e), true); }
        }}>Remove Email Address</Button>
      </div>
      </Field>
    </Card>
  );
}

export default function EmailDelivery() {
  return (
    <>
      <SettingsTop />
      <MailStatusCard />
    </>
  );
}

/** Server › Settings › Mail Server: the Mail Server card. */
export function MailServer() {
  return (
    <>
      <SettingsTop />
      <SettingsGroup id="email" title="Mail Server" help={help.mailSettings} about="mail server" hint="The mail server the game sends through." testLabel="Send Test Mail" emailTo
        testHint="Checks the values in the boxes above, saved or not." />
    </>
  );
}
