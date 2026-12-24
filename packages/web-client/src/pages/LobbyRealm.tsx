import { useEffect, useState } from "react";
import { Icon } from "../components/Icon.js";
import { plainText } from "../components/RealmViews.js";
import type { GangRow, RealmView, RealmViewReply, ToptenRow, WhoRow } from "../hooks/useGameConnection.js";
import { inTurn } from "../hooks/socketTurns.js";
import { REALM_LABEL as LABEL, REALM_WIDE_WHO_LABEL, type RealmList } from "./realmLabels.js";

/**
 * SYS-platform-beta/lobby-hub (owner pick s786, "A, revised" with the gold): on a computer the Realm sits open beside the
 * characters; on a phone it is the bar's second screen (lobby-hub-phone, owner pick s801). Its three lists load with the page and refresh quietly while it is open (owner s769: no "last updated" copy).
 */
export type { RealmList };
export type RealmLists = Partial<Record<RealmList, RealmViewReply>>;

const LISTS: RealmList[] = ["who", "topten", "gangs"];
// cap: budget 60 s: three short menu sockets a minute while the character list is open; fresher would add load, not news
const REALM_REFRESH_MS = 60_000;

/** The page's visibility, as `document` gives it (a stand-in in tests). */
export type RealmPageView = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

/**
 * Loads the three lists now, every REALM_REFRESH_MS while the page is visible, and once more when a hidden page is shown again
 * (SYS-platform-beta/lobby-heroes-stale-after-hide: a tab left for the console kept the old Heroes until the next minute's turn).
 * A load already under way is not started twice. Returns the stop.
 */
export function startRealmRefresh(
  fetchView: (view: RealmView) => Promise<RealmViewReply>,
  update: (next: (cur: RealmLists) => RealmLists) => void,
  page: RealmPageView | undefined = typeof document !== "undefined" ? document : undefined,
): () => void {
  let live = true;
  let pending = 0;
  const load = () => {
    if (page?.hidden || pending > 0) return;
    for (const v of LISTS) {
      pending++;
      // One after another, never three sockets at once (hooks/socketTurns.ts); a list left before its turn is not asked for.
      void inTurn(() => (live ? fetchView(v) : Promise.resolve(null)))
        .then((reply) => {
          // A failed refresh keeps the list already shown; only a first failure shows the error.
          if (live && reply) update((cur) => (reply.ok || !cur[v]?.ok ? { ...cur, [v]: reply } : cur));
        })
        .catch(() => {})
        .finally(() => pending--);
    }
  };
  const shown = () => {
    if (!page?.hidden) load();
  };
  load();
  const id = setInterval(load, REALM_REFRESH_MS);
  page?.addEventListener("visibilitychange", shown);
  return () => {
    live = false;
    clearInterval(id);
    page?.removeEventListener("visibilitychange", shown);
  };
}

/** The three lists, kept fresh by startRealmRefresh; `seed` = a list already loaded (fixtures). */
export function useLobbyRealm(fetchView: ((view: RealmView) => Promise<RealmViewReply>) | undefined, seed?: { view: RealmView; reply: RealmViewReply }): RealmLists {
  const [lists, setLists] = useState<RealmLists>(() => (seed && seed.view !== "help" && seed.view !== "helpindex" ? { [seed.view]: seed.reply } : {}));
  useEffect(() => (fetchView ? startRealmRefresh(fetchView, setLists) : undefined), [fetchView]);
  return lists;
}

/** "1st", "2nd", "3rd", "4th", "11th", "22nd". */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}

/** The character's place in the Heroes list ("4th on the Heroes list"; owner s862 kept it, reworded from "Heroes #4", SYS-platform-beta/heroes-tag-wording),
 *  none outside the top ten (owner s786 ask 3). */
export function heroStanding(lists: RealmLists, name: string): string | undefined {
  const t = lists.topten;
  if (!t?.ok || t.rows?.view !== "topten") return undefined;
  const key = name.trim().toLowerCase();
  const hero = (t.rows.rows as ToptenRow[]).find((r) => r.name.trim().toLowerCase() === key);
  return hero ? `${ordinal(hero.rank)} on the Heroes list` : undefined;
}

/** People in the game now, bots left out (Who rows carry `bot`); null until Who has loaded. */
export function realmCount(lists: RealmLists): number | null {
  const w = lists.who;
  if (!w?.ok) return null;
  if (w.rows?.view !== "who") return w.rows ? null : 0;
  return w.rows.rows.filter((r) => !r.bot).length;
}

/** Who's in the Realm as a page table (owner pick s786): the fields `who` prints, people first, bots marked. */
function WhoTable({ rows }: { rows: WhoRow[] }) {
  const sorted = [...rows].sort((a, b) => Number(!!a.bot) - Number(!!b.bot));
  return (
    <table className="lobby-hub-table">
      <thead><tr><th>Name</th><th>Title</th><th>Gang</th></tr></thead>
      <tbody>
        {sorted.map((r, i) => (
          <tr key={`${r.name}-${i}`}>
            <td>
              {r.word && <span className="lobby-hub-word">{r.word} </span>}
              <b>{r.name}</b>
              {r.bot && <span className="lobby-hub-chip lobby-hub-bot">Bot</span>}
              {r.edited && <span className="lobby-hub-chip">Edited</span>}
              {r.gossipOff && <span className="lobby-hub-chip">Gossip off</span>}
            </td>
            <td>{r.title}</td>
            <td className="lobby-hub-mute">{r.gang || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function HeroesTable({ rows }: { rows: ToptenRow[] }) {
  return (
    <table className="lobby-hub-table">
      <thead><tr><th className="num">#</th><th>Name</th><th>Class</th><th>Gang</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.rank}>
            <td className="num lobby-hub-mute">{r.rank}</td>
            <td><b>{r.name}</b>{r.bot && <span className="lobby-hub-chip lobby-hub-bot">Bot</span>}{r.edited && <span className="lobby-hub-chip">Edited</span>}</td>
            <td>{r.className}</td>
            <td className="lobby-hub-mute">{!r.gang || r.gang === "None" ? "—" : r.gang}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function GangsTable({ rows }: { rows: GangRow[] }) {
  return (
    <table className="lobby-hub-table">
      <thead><tr><th className="num">#</th><th>Gang</th><th>Leader</th><th className="num">Members</th><th>Created</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.rank}>
            <td className="num lobby-hub-mute">{r.rank}</td>
            <td><b>{r.name}</b></td>
            <td>{r.leader}</td>
            <td className="num">{r.members}</td>
            <td className="lobby-hub-mute">{r.created}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * An empty list as part of the page (owner s802: web-native in every state, never a terminal box): an icon and the game's own
 * sentence (e.g. Top Gangs with none) in the hub's type. Restyle only (ADR-0021): the words are the game's.
 */
function EmptyList({ text }: { text: string }) {
  return (
    <div className="lobby-hub-empty">
      <Icon name="people" size={28} />
      <p>{text}</p>
    </div>
  );
}

/** One list: its table, the game's own line when it sent no rows (nobody online, no gang), or why it could not load. */
function ListBody({ list, reply, title }: { list: RealmList; reply: RealmViewReply | undefined; title?: string }) {
  const head = title && <h3 className="lobby-hub-sub">{title}</h3>;
  if (!reply) return <>{head}<p className="lobby-hub-status">Loading…</p></>;
  if (!reply.ok) return <>{head}<p className="lobby-hub-status lobby-hub-error" role="alert">{reply.error}</p></>;
  const rows = reply.rows;
  if (!rows || rows.view !== list) return <>{head}<EmptyList text={plainText(reply.text) || "Nobody is listed yet."} /></>;
  if (rows.rows.length === 0) return <>{head}<EmptyList text="Nobody is listed yet." /></>;
  return (
    <div>
      {head}
      {rows.view === "who" && <WhoTable rows={rows.rows} />}
      {rows.view === "topten" && <HeroesTable rows={rows.rows} />}
      {rows.view === "gangs" && <GangsTable rows={rows.rows} />}
    </div>
  );
}

/** The Realm pane: the count over the tabs; Who with Heroes under it plus Top Gangs on a wide screen, three tabs on a tablet. */
/** `together`: the computer's pane, Heroes under Who in the first tab (owner pick s786); a phone keeps one list per tab. */
export function LobbyRealmPane({ lists, initial, together = false }: { lists: RealmLists; initial?: RealmList; together?: boolean }) {
  const wide = together;
  const [picked, setPicked] = useState<RealmList>(initial ?? "who");
  const tab: RealmList = wide && picked === "topten" ? "who" : picked;
  const tabs: RealmList[] = wide ? ["who", "gangs"] : LISTS;
  const count = realmCount(lists);
  const label = (v: RealmList) => (wide && v === "who" ? REALM_WIDE_WHO_LABEL : LABEL[v]);
  return (
    <section className="lobby-hub-realm" aria-label="The Realm">
      <div className="lobby-hub-realm-head">
        {count !== null && (
          <p className="lobby-hub-count">
            <b>{count}</b> {count === 1 ? "person" : "people"} in the Realm now
          </p>
        )}
        <div className="lobby-hub-tabs" role="tablist" aria-label="Realm lists">
          {tabs.map((v) => (
            <button key={v} type="button" role="tab" id={`lobby-tab-${v}`} aria-selected={tab === v} aria-controls="lobby-realm-list" className="lobby-hub-tab" onClick={() => setPicked(v)}>
              {label(v)}
            </button>
          ))}
        </div>
      </div>
      <div className="lobby-realm-panel lobby-hub-list" id="lobby-realm-list" role="tabpanel" aria-labelledby={`lobby-tab-${tab}`} aria-live="polite">
        <ListBody list={tab} reply={lists[tab]} />
        {wide && tab === "who" && <ListBody list="topten" reply={lists.topten} title={LABEL.topten} />}
      </div>
    </section>
  );
}
