// Server › Settings › Integrations: GitHub (one repository and token, console-github-one-repo), the uptime check, and the
// Request webhook.
import { useCallback, useEffect, useState } from "react";
import { cli, cliAs, errText } from "../../../lib/api";
import { isBool, isNum, isStr, opt, optNul, shape, type Guard } from "../../../lib/reply";
import { fmtTime } from "../../../lib/format";
import { githubChip, githubState, uptimeChip, uptimeState } from "../../../lib/server-integrations";
import { webhookState } from "../../../lib/server-webhook";
import { hinted } from "../../../lib/words";
import { ActionButton, ask, Button, Card, Field, TextInput, toast, type HelpEntry } from "../../../kit";
import SettingsGroup from "./SettingsGroup";
import { SettingsTop } from "./PendingBar";

export const help = {
  github: {
    guide: "settings-github",
    what: <>
      <p>Each player bug report becomes an issue in one GitHub repository. If the game goes down, the watchdog opens an issue there too. Players › Reports also lists the issues your testers open there by hand.</p>
      <p><b><i>Test Connection</i></b> checks that the token can read and write the repository's issues, and that it reaches nothing else. It changes nothing on GitHub.</p>
    </>,
    getTitle: "Get a Token",
    get: <>
      <p>GitHub › your picture › Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate new token.</p>
      <p>Repository access: <i>Only select repositories</i>, then this one. Permissions: <i>Issues</i> › Read and write. Leave everything else at No access.</p>
      <p>The game keeps this token, so it must be a fine-grained one, starting <code>github_pat_</code>, and the console refuses any other kind. If it ever leaks, it reaches this repository's issues and nothing more.</p>
    </>,
    example: <p>Repository: <code>jane/mygame-bugs</code>, or the repository's URL. Token: <code>github_pat_11ABC…</code></p>,
    blank: <p>Bug reports stay in the console only, and the watchdog's alerts are not filed.</p>,
  },
  alerts: {
    guide: "settings-alerts",
    what: <>
      <p>The watchdog pings healthchecks.io, an outside service, once a minute while the game is healthy. If the pings stop, healthchecks.io emails you. That covers the whole computer going down, which the watchdog cannot report itself.</p>
      <p>No restart is needed, because the watchdog reads the new URL within a minute.</p>
    </>,
    getTitle: "Get the Ping URL",
    get: <p>healthchecks.io › your project › Add Check. healthchecks.io calls these two boxes Period and Grace Time: set Period to 1 minute and Grace Time to 10 minutes. Copy the ping URL it shows.</p>,
    blank: <p>Nobody tells you when the whole computer goes down.</p>,
  },
  webhook: {
    guide: "request-webhook",
    what: <>
      <p>The game posts one short line to a chat channel each time a player sends a request, so you hear about it without opening the console. The other way is Address for Player Requests on Server › Settings › Email.</p>
      <p><b><i>Send Test Post</i></b> posts one test line now. If it shows up in your channel, the webhook works.</p>
      <p>Treat the URL as a secret: the card shows only its site and last 4 characters.</p>
    </>,
    getTitle: "Get the Webhook URL",
    get: <p>Discord › your channel › Edit Channel › Integrations › Webhooks › New Webhook › Copy Webhook URL. Other chat services work too if they take a JSON post with a <code>content</code> field.</p>,
    blank: <p>No posts. Requests still show under Players › Reports.</p>,
    trouble: <p>A failed post is not tried again, but the request is still listed under Players › Reports.</p>,
  },
} satisfies Record<string, HelpEntry>;

/** engine adminCommands.ts `webhook --json` ({ url, last }; url is null when none is saved). */
interface Hook { url?: string | null; last?: { id?: number; ok?: boolean; test?: boolean; at: string; detail?: string } | null }
const isHook: Guard<Hook> = shape({
  url: optNul(isStr), last: optNul(shape({ id: opt(isNum), ok: opt(isBool), test: opt(isBool), at: isStr, detail: opt(isStr) })),
});

function RequestWebhook() {
  const [hook, setHook] = useState<Hook | null>(null);
  const [err, setErr] = useState<string>();
  const [url, setUrl] = useState("");
  const load = useCallback(async () => {
    try { setHook(await cliAs(isHook, "webhook", "--json")); setErr(undefined); } catch (e) { setErr(errText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const st = hook ? webhookState(hook, fmtTime) : null;
  return (
    <Card loading={hook === null && !err} title="Request Webhook" help={help.webhook} about="request webhook" hint="Posts a line to a chat channel for each new player request. To hear by email instead, use Address for Player Requests on Settings › Email.">
      <p className="small muted">
        {err ?? (st === null ? "Loading…" : st.text)}
        {st?.result && <span className={st.failed ? "bad" : undefined}>{st.result}</span>}
      </p>
      <Field label="Webhook URL" htmlFor="wh-url">
        <TextInput id="wh-url" value={url} placeholder="https://discord.com/api/webhooks/1234567890/AbCdEfGhIjKlMnOp" onChange={(e) => setUrl(e.target.value)} />
      </Field>
      <div className="row">
        <Button kind="primary" onClick={async () => {
          const u = url.trim();
          if (!/^https:\/\//i.test(u)) { toast("Paste the whole webhook URL, which starts with https://.", true); return; }
          try { await cli("webhook", u); setUrl(""); toast("Webhook saved."); } catch (e) { toast(errText(e), true); }
          void load();
        }}>Save Webhook</Button>
        <ActionButton run={async () => {
          try {
            const r = await cliAs(shape({ ok: opt(isBool), detail: opt(isStr) }), "webhook", "test", "--json");
            toast(r && r.ok ? "Test post sent. Check the channel for it." : `Test post failed. ${hinted((r && r.detail) || "no answer", "webhook", "The service said:")}`, !(r && r.ok));
          } catch (e) { toast(errText(e), true); }
          void load();
        }}>Send Test Post</ActionButton>
        <Button kind="danger" disabled={!hook?.url} onClick={async () => {
          if (!await ask("Remove the webhook? The channel gets no more posts about new requests.", { yes: "Remove Webhook" })) return;
          try { await cli("webhook", "clear"); toast("Webhook removed."); } catch (e) { toast(errText(e), true); }
          void load();
        }}>Remove Webhook</Button>
      </div>
    </Card>
  );
}

export default function Integrations() {
  return (
    <>
      <SettingsTop />
      <SettingsGroup id="github" title="GitHub" help={help.github} about="GitHub" hint="Where bug reports and the watchdog's alerts are filed as issues." state={githubState} chip={githubChip} />
      <SettingsGroup id="alerts" title="Uptime Check" help={help.alerts} about="uptime check" hint="Emails you when the server stops answering. Uses healthchecks.io, an outside service." state={uptimeState} chip={uptimeChip} />
      <RequestWebhook />
    </>
  );
}
