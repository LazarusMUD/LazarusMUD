// Page tabs (SYS-platform-beta/console-long-pages, owner s424: "fine with tabs as long as it's obvious that they're
// there"). A page with two or three jobs shows one at a time. Each tab is its own route (#/game/live-ops/rates), so a
// ? link, a push, a shortcut and Back land on it; the bar is a boxed strip under the page title, not a bare underline.
// Settings keeps its side column: that is for many sub-pages, these are for a few views of one thing.
import type { ReactNode } from "react";
import { go } from "../app/router";
import { Badge } from "./Chip";

export interface TabDef {
  slug: string;
  title: string;
  /** A count beside the title (open reports, failed mail); hidden at 0. */
  count?: number;
  countTitle?: string;
}

/** The tab a route's sub-path names, else the first. */
export function currentTab<T extends TabDef>(tabs: readonly T[], sub: string | undefined): T {
  const slug = sub?.split("/")[0];
  return tabs.find((t) => t.slug === slug) ?? tabs[0]!;
}

/** The tab strip: links to `${base}/${slug}`; the open one is marked for screen readers with aria-current. */
export function TabBar({ base, tabs, cur, label }: { base: string; tabs: readonly TabDef[]; cur: TabDef; label: string }) {
  return (
    <nav className="tabs page-tabs" aria-label={label}>
      {tabs.map((t) => (
        <a key={t.slug} href={`#${base}/${t.slug}`} className={t === cur ? "on" : undefined} aria-current={t === cur ? "page" : undefined}
          onClick={(e) => { e.preventDefault(); go(`${base}/${t.slug}`); }}>
          {t.title}
          {!!t.count && <Badge n={t.count} title={t.countTitle} />}
        </a>
      ))}
    </nav>
  );
}

/** A tab strip and the open tab's body, for pages whose `sub` is the tab. */
export function PageTabs({ base, tabs, sub, label, children }: {
  base: string; tabs: readonly TabDef[]; sub: string | undefined; label: string; children: (slug: string) => ReactNode;
}) {
  const cur = currentTab(tabs, sub);
  return (
    <>
      <TabBar base={base} tabs={tabs} cur={cur} label={label} />
      <div className="tab-panel">{children(cur.slug)}</div>
    </>
  );
}
