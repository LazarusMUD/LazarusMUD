// Server > Settings (SYS-platform-beta/console-settings-subnav, owner s416): one sub-page per job instead of one long
// scrolling page. A sub-page is a route (#/server/settings/integrations), so the ? links, a push, and Back all land on it.
import type { ComponentType } from "react";
import { go } from "../../../app/router";
import { Page } from "../../../kit";
import General from "./General";
import Domain from "./Domain";
import EmailDelivery, { MailServer } from "./EmailDelivery";
import SignUp, { SecurityCheckPage } from "./SignUp";
import Integrations from "./Integrations";
import RemoteAccess from "./RemoteAccess";

export const SETTINGS_PAGES: { slug: string; title: string; hint: string; component: ComponentType<{ sub?: string }> }[] = [
  { slug: "general", title: "General", hint: "The game's name, banner, the console's time zone, and the settings this server runs with.", component: General },
  { slug: "domain", title: "Domain & Tunnel", hint: "Where players find the game on the internet.", component: Domain },
  { slug: "mail-server", title: "Mail Server", hint: "The SMTP server the game sends its mail through.", component: MailServer },
  { slug: "email", title: "Email", hint: "Whether players need an email address, and where their requests go.", component: EmailDelivery },
  { slug: "sign-up", title: "Sign-Up", hint: "The privacy notice new players agree to, and invite codes.", component: SignUp },
  { slug: "security-check", title: "Security Check", hint: "The Cloudflare check that stops scripts making accounts.", component: SecurityCheckPage },
  { slug: "integrations", title: "Integrations", hint: "Services the server sends reports and alerts to.", component: Integrations },
  { slug: "remote-access", title: "Remote Access", hint: "Open this console from any browser, away from this computer.", component: RemoteAccess },
];

export default function Settings({ sub }: { sub?: string }) {
  // "sign-up/invites": the first segment is the sub-page, the rest is that page's own tab
  const [slug, ...rest] = (sub ?? "").split("/");
  const cur = SETTINGS_PAGES.find((p) => p.slug === slug) ?? SETTINGS_PAGES[0]!;
  const Body = cur.component;
  return (
    <div className="with-subnav">
      <nav className="subnav" aria-label="Settings">
        <div className="subnav-title">Settings</div>
        {SETTINGS_PAGES.map((p) => (
          <a key={p.slug} href={`#/server/settings/${p.slug}`} className={p === cur ? "on" : undefined} aria-current={p === cur ? "page" : undefined}
            onClick={(e) => { e.preventDefault(); go(`/server/settings/${p.slug}`); }}>{p.title}</a>
        ))}
      </nav>
      <Page title={cur.title} hint={cur.hint}>
        <Body sub={rest.join("/") || undefined} />
      </Page>
    </div>
  );
}
