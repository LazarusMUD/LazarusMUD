// SYS-platform-beta/console-option-search (owner s669): one search box over every card, server setting and game option,
// matched by name, help text and group, that opens the page and scrolls to the thing. This file is the pure part: the
// card catalogue, the entries made from the server's settings and the game's options, and the ranking. The coverage test
// (option-search.test.ts) fails when a page gains a card that is not listed here.
import type { GameOption } from "./server-options";
import type { SettingsData } from "./server-settings";
import { SU_CARD_ALSO, SU_CARD_NAME, SU_ROUTE } from "./server-settings";
import { AVATARS_AVAILABLE } from "@lazarus/protocol/features";

export interface SearchEntry {
  /** What the sysop reads: the card title, the setting's label or the option's name. */
  name: string;
  /** Where it lives, as the nav reads: "Game › Game Options › Daily Restart". */
  where: string;
  /** The route to open. */
  route: string;
  /** The element to scroll to once the page has drawn it. */
  target: string;
  /** More words that match (a hint, the game's own description), shown as a short excerpt when they are the match. */
  help?: string;
  /** A game option's topic: the page opens it if it is folded. */
  group?: string;
}

/** A card's default element id (kit Card): "card-" and its title in lower-case words joined by dashes. */
export const cardId = (title: string): string => `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

/** The row id of one game option on Game › Game Options (pages/game/GameOptions.tsx). */
export const optionRowId = (name: string): string => `op-row-${name}`;

/** Every fixed card: title, route (a tabbed page's card names its tab: kit/Tabs draws one tab at a time), and the card's
 *  own id when it sets one (else `cardId(title)`). A card whose title is
 *  made at run time (one account's details) or that only frames a page (Settings' pending bar) is not listed. */
export const CARDS: { title: string; route: string; id?: string }[] = [
  { title: "Shortcuts", route: "/overview" },
  { title: "Players in the Game", route: "/players/online" },
  { title: "Accounts", route: "/players/accounts" },
  { title: "Locked-out Sign-ins", route: "/players/accounts" },
  { title: "Pending Deletions", route: "/players/accounts" },
  { title: "Bots", route: "/players/bots" },
  { title: "Bug Reports", route: "/players/reports/bugs" },
  { title: "Player Requests", route: "/players/reports/requests" },
  { title: "Tester Issues", route: "/players/reports/issues" },
  { title: "IP Bans", route: "/players/bans/ip" },
  { title: "Mutes", route: "/players/bans/mutes" },
  { title: "What Banned Players See", route: "/players/bans/appeal" },
  { title: "Fix a Gang", route: "/players/gangs" },
  { title: "Move a Character", route: "/players/gangs" },
  { title: "Send a Notice", route: "/players/notices/send" },
  { title: "Notices Sent", route: "/players/notices/sent" },
  { title: "Mail Problems", route: "/players/notices/sent" },
  { title: "Broadcast", route: "/game/live-ops/broadcast", id: "broadcast-card" },
  { title: "Restart", route: "/game/live-ops/restart", id: "restart-card" },
  { title: "Close the Game", route: "/game/live-ops/close" },
  { title: "Rates", route: "/game/live-ops/rates" },
  { title: "Events", route: "/game/live-ops/events", id: "ev-card" },
  { title: "Game Options", route: "/game/options" },
  { title: "World", route: "/game/options" },
  { title: "Worlds", route: "/game/options", id: "worlds-card" },
  ...(AVATARS_AVAILABLE ? [{ title: "Avatar Gear", route: "/game/gear" }] : []), // parked, owner s869
  { title: "System Name", route: "/server/settings/general", id: "sn-card" },
  { title: "Banner", route: "/server/settings/general", id: "bn-card" },
  { title: "Time Zone", route: "/server/settings/general", id: "tz-card" },
  { title: "Play Counts", route: "/server/settings/general", id: "play-counts-card" },
  { title: "Who Can Play", route: "/server/settings/domain", id: "mode-card" },
  { title: "Email", route: "/server/settings/email", id: "em-card" },
  { title: "When to Check Players", route: "/server/settings/security-check", id: "ts-card" },
  { title: "Privacy Notice", route: "/server/settings/sign-up/privacy", id: "pv-card" },
  { title: "Test Server Note", route: "/server/settings/sign-up/test-server", id: "pv-note-card" },
  { title: "Invites", route: "/server/settings/sign-up/invites" },
  { title: "Request Webhook", route: "/server/settings/integrations" },
  { title: "Backups", route: "/server/backups" },
  { title: "Backup List", route: "/server/backups", id: "rb-card" },
  { title: "Backup Key", route: "/server/backups" },
  { title: "Updates", route: "/server/updates", id: "up-card" },
  { title: "Restarts for System Updates", route: "/server/updates", id: "host-restart-card" },
  { title: "Game Server", route: "/server/updates" },
  { title: "Devices", route: "/server/devices", id: "phones-card" },
  { title: "Outage Emails", route: "/server/devices", id: "outage-card" },
  { title: "Add-ons", route: "/server/addons" },
  { title: "Use Add-ons", route: "/server/addons" },
  { title: "Install an Add-on", route: "/server/addons" },
  { title: "Trusted Keys", route: "/server/addons" },
  { title: "Logs", route: "/server/activity/logs", id: "logs-card" },
  { title: "Sysop Actions", route: "/server/activity/actions", id: "actions-card" },
  { title: "Dropped Connections", route: "/server/activity/drops", id: "drops-card" },
  { title: "World Reset", route: "/danger" },
];

/** Route → "Group › Page" (or "Server › Settings › Sub-page"), from the nav's own tables. */
export type WhereOf = (route: string) => string;

/** Sections that are not a card of their own, found by name all the same: each opens the card where a sysop starts for it. */
export const SECTIONS: { title: string; route: string; card: string }[] = [
  { title: "Test Tools: move a character, give items, teach spells, set stats, spawn a monster", route: "/players/accounts", card: "Accounts" }, // in an open account's Characters tab
];

export function cardEntries(where: WhereOf): SearchEntry[] {
  return [
    ...CARDS.map((c) => ({ name: c.title, where: where(c.route), route: c.route, target: c.id ?? cardId(c.title) })),
    ...SECTIONS.map((s) => ({ name: s.title, where: where(s.route), route: s.route, target: cardId(s.card) })),
  ];
}

/** Each settings card, and one entry per field in it, on its page. The builders' card is drawn only with the editor installed. */
export function settingEntries(data: SettingsData | undefined, where: WhereOf, editorInstalled = false): SearchEntry[] {
  // A server whose settings files are not set up (the local target) answers { configured: false } with no groups.
  if (!data?.configured || !Array.isArray(data.groups)) return [];
  return data.groups.flatMap((g) => {
    const route = SU_ROUTE[g.id];
    if (!route || (g.id === "builders" && !editorInstalled)) return [];
    const card = SU_CARD_NAME[g.id] ?? g.title;
    const page = where(route);
    // A card named as its page (Mail Server on Mail Server) is not said twice in the path.
    const inCard = page.endsWith(` › ${card}`) ? page : `${page} › ${card}`;
    return [
      { name: card, where: page, route, target: `su-${g.id}`, ...(SU_CARD_ALSO[g.id] ? { help: SU_CARD_ALSO[g.id] } : {}) },
      ...g.fields.map((f) => ({ name: f.label, where: inCard, route, target: `su-f-${f.key}`, help: f.hint })),
    ];
  });
}

/** Game › Game Options: one entry per option (its short title, as the row reads), under its topic, with the game's own
 *  description (`label`) as the help words. */
export function optionEntries(options: GameOption[] | undefined, where: WhereOf): SearchEntry[] {
  if (!options) return [];
  const route = "/game/options";
  return options.map((o) => {
    const group = o.group ?? "Other";
    const name = o.title ?? o.label;
    return { name, where: `${where(route)} › ${group}`, route, target: optionRowId(o.name), help: name === o.label ? undefined : o.label, group };
  });
}

export interface SearchHit { entry: SearchEntry; score: number; /** A few words of the help text around the match. */ excerpt?: string }

const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** How well one entry matches every typed word (0 = not at all). Name beats where beats help; a word that starts a name
 *  word beats one found inside it. */
function scoreOf(e: SearchEntry, q: string[]): number {
  const name = words(e.name), where = words(e.where), help = words(e.help ?? "");
  let total = 0;
  for (const w of q) {
    const inList = (list: string[], whole: number, start: number, inside: number): number =>
      list.includes(w) ? whole : list.some((x) => x.startsWith(w)) ? start : w.length >= 3 && list.some((x) => x.includes(w)) ? inside : 0;
    const s = Math.max(inList(name, 30, 20, 8), inList(where, 10, 7, 3), inList(help, 4, 3, 1));
    if (!s) return 0;
    total += s;
  }
  if (e.name.toLowerCase().startsWith(q.join(" "))) total += 15;
  return total;
}

/** Up to 18 words of `help` around the first typed word, with "…" where it is cut. */
export function excerptOf(help: string, q: string[]): string {
  const parts = help.split(/\s+/);
  const at = Math.max(0, parts.findIndex((p) => q.some((w) => p.toLowerCase().includes(w))));
  const from = Math.max(0, at - 6);
  const cut = parts.slice(from, from + 18).join(" ");
  return `${from > 0 ? "…" : ""}${cut}${from + 18 < parts.length ? "…" : ""}`;
}

/** The best `limit` entries for what was typed, best first; ties keep the entries' order (nav order). */
export function search(entries: SearchEntry[], typed: string, limit = 8): SearchHit[] {
  const q = words(typed);
  if (!q.length) return [];
  const hits = entries.map((entry, i) => ({ entry, score: scoreOf(entry, q), i })).filter((h) => h.score > 0);
  hits.sort((a, b) => b.score - a.score || a.i - b.i);
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const { entry, score } of hits) {
    const key = `${entry.route}#${entry.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const nameHit = q.every((w) => words(`${entry.name} ${entry.where}`).some((x) => x.includes(w)));
    out.push({ entry, score, ...(!nameHit && entry.help ? { excerpt: excerptOf(entry.help, q) } : {}) });
    if (out.length >= limit) break;
  }
  return out;
}
