// Server › Settings › Remote access: open this console from any browser, away from this computer (SYS-platform-beta/
// console-remote-access, owner s416: named as remote access to the console, not a phone feature; emails optional).
import type { HelpEntry } from "../../../kit";
import SettingsGroup from "./SettingsGroup";
import { SettingsTop } from "./PendingBar";
import { useSettings } from "./pending";
import { HostPicker, RemoteWarning } from "./remoteParts";

export const help = {
  remoteAccess: {
    guide: "phone-setup",
    guideLabel: "the remote access steps",
    what: <>
      <p>Remote Access lets you open this console from any browser, on a phone or another computer. Cloudflare Access asks for a sign-in first, so only people you allow get in. It needs your own domain on Cloudflare.</p>
      <p>Console Address: type the first part, a new name you choose such as <code>console</code>, then pick your domain from the list, or pick Another domain to type the whole address. Press Save. Save checks with Cloudflare and fills in two values by itself: the Team Domain (the address of your Cloudflare Access sign-in page) and the AUD tag (the ID Cloudflare gives the Access application that guards the console).</p>
      <p><b><i>Check</i></b> asks Cloudflare about the address in the box. It does not save what you typed, so use it after you fix something in Cloudflare.</p>
      <p>An Access policy is the rule in Cloudflare Access that says who may sign in, such as a list of email addresses. You make it with the Access application.</p>
      <p>Allowed Emails: optional. Blank lets in whoever your Access policy allows. A list allows only those addresses, even if the policy allows more.</p>
      <p>After you save, restart this console from the restart bar at the bottom of the page. That restarts this console only, and players are not affected.</p>
    </>,
    getTitle: "Where to Start",
    get: <p>In Cloudflare, add an Access application and a tunnel route for the console address. The guide has the steps.</p>,
    blank: <p>The console opens only on this computer.</p>,
    trouble: <p>If Team Domain or AUD tag stay Not found yet, read the message under Check. It says what Cloudflare is missing, such as a tunnel route or an Access application, so fix that, then press Check again.</p>,
  },
} satisfies Record<string, HelpEntry>;

export default function RemoteAccess() {
  const { data } = useSettings();
  return (
    <>
      <SettingsTop />
      <SettingsGroup id="server" title="Remote Access" help={help.remoteAccess} about="remote access" testLabel="Check"
        hint={<>Cloudflare Access asks for a sign-in before the console opens. Check does not save the address; Save does.<RemoteWarning data={data} /></>}
        renderField={(f, value, set) => (f.key === "ADMIN_CONSOLE_PHONE_HOST" ? <HostPicker f={f} value={value} set={set} data={data} /> : null)} />
    </>
  );
}
