// Players › Bots (SYS-platform-beta/bots-console-page, ADR-0031 d1): a read-only list of the characters the server plays,
// with the traits each was given. The data is `bots list --json`, answered by the running game server.
import { useLoad } from "../../app/useLoad";
import { go } from "../../app/router";
import { cliAs } from "../../lib/api";
import { arrOf, either, isBool, isNum, isStr, lit, nul, optNul, parsedAs, shape, type Guard } from "../../lib/reply";
import { Button, Card, Page, type HelpEntry } from "../../kit";
import { fmtClock, fmtDay, sortTime } from "../../lib/format";
import { RowTable, type Col } from "./parts";

export const help = {
  bots: {
    guide: "bots-list",
    what: <>
      <p>A bot is a character the server plays, as if it were a player. Bots play only while two options in Game Options are both on: Bots, and Automation (the client's helper that plans paths and walks a character somewhere on its own).</p>
      <p>Players see "(bot)" after a bot's name, and a BOT badge on the Online Now page.</p>
      <p>A bot hunts where the server finds monsters near its level. It picks the spot the fewest other bots are using, so bots spread out. Like a player, it rests when hurt, puts its coins in the bank, and trains when it has the experience for a level. Once it can afford them, it buys a weapon and body armour its class can use and puts them on. A class that fights with its hands buys armour only.</p>
      <p>A bot rests for 30 minutes between sessions.</p>
      <p>Bots under level 4 hunt only in the starting area, which has few monsters. So only a few of them play at once, and the others show "Waiting for a turn". A place opens when a bot reaches level 4, leaves the game, or goes 3 hours without a new level while others wait. Bots at level 4 or higher do not wait for a turn. In a world without a starting area closed to higher levels, there are no turns.</p>
      <p>Cap is the highest level the bot may train to. It is two levels above the median level of the human players from the last 7 days: half of those players are at or below that level. When no human has played in that time, the cap stays where it was. The cap is never under level 4, so bots can leave the Newhaven arena by the skiff. A bot at its cap hunts much weaker monsters for gold. A new bot shows a dash until its cap is first worked out.</p>
      <p>When Attacked is what the bot does if a player attacks it. There are four kinds: it fights and leaves when hurt, it leaves at once, it hangs up, or it fights to the death. Each bot gets one of these at random when it is made.</p>
      <p>The State column says what the bot is doing now, and "Coming in" means it is entering the game. The Home Time Zone column is the place the bot acts as if it lives in: it plays at times of day that suit that zone.</p>
      <p>This page only lists bots, so you cannot change them here. Bots are not on the Accounts page.</p>
      <p>Press a column heading to sort by it, and press it again to reverse the order. The page remembers your choice.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

export type BotState = "playing" | "entering" | "resting" | "waiting" | "queued" | "off" | "none";
export interface ActiveBot {
  account: string; name: string | null; level: number | null; race: string | null; className: string | null; cap: number | null;
  state: BotState; restUntil: string | null; homeTz: string; attacked: "fight" | "leave" | "hangup" | "death"; createdAt: string;
}
export interface RetiredBot { account_id: number; account_name: string; name: string | null; level: number | null; created_at: string; retired_at: string }
/** `newBotLimit`: how many bots under level 4 play at once; null when this world has no such limit. */
export interface BotList { on: boolean; newBotLimit: number | null; active: ActiveBot[]; retired: RetiredBot[] }
const isActiveBot: Guard<ActiveBot> = shape({
  account: isStr, name: nul(isStr), level: nul(isNum), race: nul(isStr), className: nul(isStr), cap: nul(isNum),
  state: lit("playing", "entering", "resting", "waiting", "queued", "off", "none"), restUntil: nul(isStr), homeTz: isStr,
  attacked: lit("fight", "leave", "hangup", "death"), createdAt: isStr,
});
const isRetiredBot: Guard<RetiredBot> = shape({ account_id: isNum, account_name: isStr, name: nul(isStr), level: nul(isNum), created_at: isStr, retired_at: isStr });
const isBotList: Guard<BotList> = shape({ on: isBool, newBotLimit: nul(isNum), active: arrOf(isActiveBot), retired: arrOf(isRetiredBot) });

/** The state in words; a resting bot says when it comes back. */
export function stateWords(b: Pick<ActiveBot, "state" | "restUntil">): string {
  switch (b.state) {
    case "playing": return "Playing";
    case "entering": return "Coming in";
    case "resting": return b.restUntil ? `Resting until ${fmtClock(b.restUntil)}` : "Resting";
    case "waiting": return "Waiting";
    case "queued": return "Waiting for a turn";
    case "off": return "Off";
    default: return "No character yet";
  }
}

export const attackedWords = (a: ActiveBot["attacked"]): string =>
  a === "fight" ? "Fights, then leaves when hurt" : a === "leave" ? "Leaves" : a === "hangup" ? "Hangs up" : a === "death" ? "Fights to the death" : String(a);

export const classWords = (b: Pick<ActiveBot, "race" | "className">): string => [b.race, b.className].filter(Boolean).join(" ") || "–";

const num = (n: number | null): string => (n === null ? "–" : String(n));
/** Equal values are ordered by name. */
const byBotName = (a: ActiveBot, b: ActiveBot): number => (a.name ?? a.account).localeCompare(b.name ?? b.account, undefined, { sensitivity: "base" });
const byRetiredName = (a: RetiredBot, b: RetiredBot): number => (a.name ?? a.account_name).localeCompare(b.name ?? b.account_name, undefined, { sensitivity: "base" });
// State sorts in the order a sysop reads it: who is playing first. A resting bot sorts by when it comes back.
const STATE_ORDER: Record<BotState, number> = { playing: 0, entering: 1, resting: 2, waiting: 3, queued: 4, off: 5, none: 6 };

export const BOT_COLUMNS: Col<ActiveBot>[] = [
  { key: "name", head: "Name", sort: (b) => b.name, cell: (b) => b.name ?? "–" },
  { key: "class", head: "Class", sort: (b) => classWords(b), cell: classWords },
  { key: "level", head: "Level", sort: (b) => b.level, cell: (b) => num(b.level) },
  { key: "cap", head: "Cap", sort: (b) => b.cap, cell: (b) => num(b.cap) },
  { key: "state", head: "State", wrap: true, sort: (b) => STATE_ORDER[b.state] * 1e14 + (sortTime(b.restUntil) ?? 0), cell: stateWords },
  { key: "tz", head: "Home Time Zone", sort: (b) => b.homeTz, cell: (b) => b.homeTz },
  { key: "att", head: "When Attacked", wrap: true, sort: (b) => attackedWords(b.attacked), cell: (b) => attackedWords(b.attacked) },
];

export const RETIRED_COLUMNS: Col<RetiredBot>[] = [
  { key: "name", head: "Name", sort: (r) => r.name ?? r.account_name, cell: (r) => r.name ?? r.account_name },
  { key: "level", head: "Level", sort: (r) => r.level, cell: (r) => num(r.level) },
  { key: "ret", head: "Retired", sort: (r) => sortTime(r.retired_at), cell: (r) => fmtDay(r.retired_at) },
];

export const BOTS_SORT_KEY = "console.bots.sort";
export const RETIRED_SORT_KEY = "console.bots.retired.sort";

/** The page's body for a loaded list (no loading state of its own, so a test can render it). */
export function BotsView({ list }: { list: BotList }) {
  return (
    <>
      {!list.on && (
        <p className="muted small">
          Bots are off. Turn them on in <a href="#/game/options" onClick={(e) => { e.preventDefault(); go("/game/options"); }}>Game Options › Bots</a>.
        </p>
      )}
      {list.newBotLimit !== null && list.active.some((b) => b.state === "queued") && (
        <p className="muted small">
          {list.newBotLimit === 0
            ? "Players under level 4 have the starting area to themselves: bots under level 4 wait."
            : `Bots under level 4 take turns, ${list.newBotLimit} at a time: the starting area has few monsters, and each player under level 4 takes one bot's place.`}
        </p>
      )}
      <RowTable<ActiveBot> sortKey={BOTS_SORT_KEY} tie={byBotName} columns={BOT_COLUMNS} rows={list.active} rowKey={(b) => b.account} empty="No bots yet." />
      <details className="small">
        <summary>Retired ({list.retired.length})</summary>
        <RowTable<RetiredBot> sortKey={RETIRED_SORT_KEY} tie={byRetiredName} columns={RETIRED_COLUMNS} rows={list.retired} rowKey={(r) => r.account_id} empty="No retired bots." />
      </details>
    </>
  );
}

export function Bots() {
  const rows = useLoad(async () => {
    const r = await cliAs(either(shape({ result: optNul(isStr) }), isStr), "bots", "list", "--json");
    if (!r || typeof r !== "object" || r.result === null || r.result === undefined) return null; // the game server is not running
    return parsedAs(r.result, isBotList, "bots list");
  });
  return (
    <Card loading={rows.first} title="Bots" about="bots" help={help.bots} hint="Characters the server plays. Read-only.">
      <div className="actions"><Button onClick={() => void rows.reload()}>Reload</Button></div>
      {rows.error && <p className="bad small" role="alert">{rows.error}</p>}
      {rows.data === null && <p className="muted small">The game server is not running.</p>}
      {rows.data && <BotsView list={rows.data} />}
    </Card>
  );
}

export default function BotsPage() {
  return (
    <Page title="Bots" hint="The characters the server plays.">
      <Bots />
    </Page>
  );
}
