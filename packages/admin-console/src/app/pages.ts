// The console's pages and the grouped navigation (owner s416: Overview / Players / Game / Server / Danger zone). One
// table, so the nav, the router and the tests read the same list.
import { lazy, type ComponentType } from "react";
import type { BadgeKey } from "../lib/store";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";

// SYS-platform-beta/client-bundle-lazy-chunks: each page is its own chunk, fetched when first opened (uplot, age-encryption
// and the big forms load only with the page that uses them); App.tsx waits for it under Suspense.
const Overview = lazy(() => import("../pages/Overview"));
const OnlineNow = lazy(() => import("../pages/players/OnlineNow"));
const Accounts = lazy(() => import("../pages/players/Accounts"));
const Bots = lazy(() => import("../pages/players/Bots"));
const Reports = lazy(() => import("../pages/players/Reports"));
const Bans = lazy(() => import("../pages/players/Bans"));
const Gangs = lazy(() => import("../pages/players/Gangs"));
const Notices = lazy(() => import("../pages/players/Notices"));
const LiveOps = lazy(() => import("../pages/game/LiveOps"));
const GameOptions = lazy(() => import("../pages/game/GameOptions"));
const AvatarGear = lazy(() => import("../pages/game/AvatarGear"));
const Settings = lazy(() => import("../pages/server/settings/Settings"));
const Backups = lazy(() => import("../pages/server/Backups"));
const Updates = lazy(() => import("../pages/server/Updates"));
const Devices = lazy(() => import("../pages/server/Devices"));
const Addons = lazy(() => import("../pages/server/Addons"));
const Activity = lazy(() => import("../pages/server/Activity"));
const Performance = lazy(() => import("../pages/server/Performance"));
const Danger = lazy(() => import("../pages/Danger"));

export type Group = "top" | "players" | "game" | "server" | "danger";
export interface PageDef {
  path: string;
  title: string;
  group: Group;
  component: ComponentType<{ sub?: string }>;
  /** Nav badges: the store's counts that add up to this page's number. */
  badges?: BadgeKey[];
}

export const GROUP_TITLES: Record<Group, string | null> = { top: null, players: "Players", game: "Game", server: "Server", danger: null };

export const PAGES: PageDef[] = [
  { path: "/overview", title: "Overview", group: "top", component: Overview },
  { path: "/players/online", title: "Online Now", group: "players", component: OnlineNow },
  { path: "/players/accounts", title: "Accounts", group: "players", component: Accounts },
  { path: "/players/bots", title: "Bots", group: "players", component: Bots },
  { path: "/players/reports", title: "Reports", group: "players", component: Reports, badges: ["bugs", "requests"] },
  { path: "/players/bans", title: "Bans", group: "players", component: Bans },
  { path: "/players/gangs", title: "Gangs", group: "players", component: Gangs },
  { path: "/players/notices", title: "Notices", group: "players", component: Notices },
  { path: "/game/live-ops", title: "Live Ops", group: "game", component: LiveOps },
  { path: "/game/options", title: "Game Options", group: "game", component: GameOptions },
  // Parked (owner s869, mmud/docs/ideas/avatars-parked-s869.md): no Avatar Gear page while avatars are unavailable.
  ...(AVATARS_AVAILABLE ? [{ path: "/game/gear", title: "Avatar Gear", group: "game", component: AvatarGear, badges: ["gear"] } as PageDef] : []),
  { path: "/server/settings", title: "Settings", group: "server", component: Settings },
  { path: "/server/backups", title: "Backups", group: "server", component: Backups },
  { path: "/server/updates", title: "Updates", group: "server", component: Updates },
  { path: "/server/devices", title: "Devices & Alerts", group: "server", component: Devices },
  { path: "/server/addons", title: "Add-ons", group: "server", component: Addons },
  { path: "/server/performance", title: "Performance", group: "server", component: Performance },
  { path: "/server/activity", title: "Activity & Logs", group: "server", component: Activity },
  { path: "/danger", title: "Danger Zone", group: "danger", component: Danger },
];

/** The page a route shows, and the rest of the route under it (Settings' sub-page). */
export function pageFor(route: string): { page: PageDef; sub?: string } {
  for (const page of PAGES) {
    if (route === page.path) return { page };
    if (route.startsWith(`${page.path}/`)) return { page, sub: route.slice(page.path.length + 1) };
  }
  return { page: PAGES[0]! };
}
