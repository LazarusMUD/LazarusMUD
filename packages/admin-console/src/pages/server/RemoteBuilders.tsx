// Server › Add-ons, under the Content editor (SYS-platform-beta/editor-settings-with-addon; editor-remote-builders part 2b,
// ADR-0039 Amendment 2): the builders' own address for the editor, and how many sandboxes may run. They are the console's
// settings, read when it starts, so unlike an add-on's own settings they need a restart. Blank address = the builders' door
// stays shut. Check: settingsTests.ts `buildersRoute`.
import type { ReactNode } from "react";
import type { HelpEntry } from "../../kit";
import SettingsGroup from "./settings/SettingsGroup";
import { useSettings } from "./settings/pending";
import { HostPicker } from "./settings/remoteParts";

export const help = {
  remoteBuilders: {
    guide: "builders-setup",
    guideLabel: "the Remote Builders steps",
    what: <>
      <p>Remote Builders lets the people you invite to the Content editor open it from their own browsers, at an address of its own such as <code>build.mygame.com</code>. They sign in to the editor with their own accounts, and nothing else on this console opens at that address.</p>
      <p>Builders' Address: type the first part, a new name you choose such as <code>build</code>, then pick your domain from the list. It must not be the console's address or the game domain. Press <b><i>Save</i></b>, then <b><i>Restart Console</i></b>, and players are not affected.</p>
      <p><b><i>Check</i></b> opens the editor at the address in the box, the way a builder's browser would, and says what is missing. Check does not save what you typed. The console answers at a new address only after you press Save and restart it, so until then Check fails for a new address.</p>
      <p>Invite links in the editor's emails use this address while it is set.</p>
      <p>Draft Playtests at Once: how many drafts builders can play at the same time with Play This Draft. Each one runs its own copy of the game and can use about 400 MB of memory, so raise it only on a server with memory to spare. Blank allows 2, and this also needs Save and a restart of the console.</p>
    </>,
    getTitle: "Where to Start",
    get: <p>Turn on the Content editor here and restart the console. Then, in Cloudflare, add a tunnel route for the builders' address. Do not put Cloudflare Access in front of that address: if an Access rule covers your whole domain, leave this address out of it. The guide has the steps.</p>,
    blank: <p>Builders cannot reach the editor from the internet, but you can still open it on this computer, or through Remote Access.</p>,
    trouble: <p>Read the message under Check. It says the one thing to fix, such as a missing tunnel route, an Access application in front of the address, or a restart this console still needs.</p>,
  },
} satisfies Record<string, HelpEntry>;

/** `restart`: the Restart Console button, or null when the page already shows one (or this console cannot restart itself). */
export default function RemoteBuilders({ canRestart, restart }: { canRestart: boolean; restart: ReactNode }) {
  const { data } = useSettings();
  const how = !canRestart ? " Run lazarusmud-admin restart on the server." : restart ? "" : " Press Restart Console on this page.";
  return (
    <SettingsGroup id="builders" title="Remote Builders" help={help.remoteBuilders} about="remote builders" testLabel="Check"
      hint="Builders open the Content editor at this address and sign in with their own accounts. Press Save, then restart the console to use a change. Check does not save."
      section={{ waiting: (names) => <><p className="small">{`Saved, not in use yet: ${names.join(", ")}. The console needs a restart.${how}`}</p>{restart}</> }}
      renderField={(f, value, set) => (f.key === "EDITOR_BUILDER_HOST" ? <HostPicker f={f} value={value} set={set} data={data} sample="build" prefill={false} /> : null)} />
  );
}
