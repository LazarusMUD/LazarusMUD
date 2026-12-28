import { useLayoutEffect, useRef, useState } from "react";
import { useInterface } from "../interface/mode.js";
import { hereList } from "@lazarus/automation/model/occupants";
import { useNow } from "../hooks/useNow.js";
import { gameNow } from "@lazarus/automation/model/gameClock";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { givenName, type PartyMember } from "@lazarus/automation/model/party";
import { WHO_SEARCH_MIN, filterWho, humansFirst } from "./whoList.js";
import { PANEL_VIEW_TITLES, type PanelView } from "../layout/registry.js";
import { buffTags, fitCount, keptMissing, reportedClaims, useBuffNames, type MissingTag } from "../partyBuffs.js";
import { useTravelContext } from "../nav/travelContext.js";
import { windowTally } from "@lazarus/automation/nav/loopWindow";
import type { ModuleProps } from "./types.js";
import { partyControls, InvitesWaitingRows, CancelInvite, InvitePlayers, LeaveParty, RankChoice } from "../interface/PartyVerbs.js";
import { invitesWaiting } from "../interface/invitesWaiting.js";
import { KeyCardAbove } from "../interface/KeyCard.js";
import { partyCard } from "../interface/partyCard.js";
import { memberHelpHint, usePartyMemberTarget } from "../interface/partyMemberTarget.js";
import { useVerbRing } from "../interface/VerbRing.js";

/** The small BOT mark beside a character the server plays (ADR-0031 d3); shown only when the push says so. */
export const BotTag = () => <span className="bot-tag" title="A character the server plays">BOT</span>;

/** Online: pushed by the server as players come and go (`online`), or the last typed `who`. Humans first, bots last. */
export function OnlineList({ state }: Pick<ModuleProps, "state">) {
  const [query, setQuery] = useState("");
  if (state.playersOnline.length === 0) return <div className="empty">No one online yet</div>;
  const all = humansFirst(state.playersOnline);
  const search = all.length > WHO_SEARCH_MIN;
  const shown = filterWho(all, search ? query : "");
  return (
    <>
      {search && (
        <input className="who-search" type="search" placeholder={`Search ${all.length} players`} aria-label="Search Online"
          value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      <ul className="list">
        {shown.map((p, i) => (
          <li key={i} title={`${p.name} ${p.title}`}>
            <span className="nm">{p.name}</span>{p.bot && <BotTag />} <i className="nm-title">{p.title}</i>
          </li>
        ))}
        {shown.length === 0 && <li className="empty">No match</li>}
      </ul>
    </>
  );
}

/**
 * The Online frame (`online`). Alone it is the list. While `panel` is set (in a party: Party and Online; also This
 * Session when the column is too short for it, `layout/registry.ts` `foldParty`, `SizedZone`) it holds those views behind a tab strip.
 */
export function OnlineModule(props: ModuleProps) {
  const { panel, state } = props;
  if (!panel || panel.views.length < 2) return <OnlineList state={state} />;
  const { views, view, setView } = panel;
  const body = view === "party" ? <PartyModule {...props} /> : view === "session" ? <SessionModule {...props} /> : <OnlineList state={state} />;
  return (
    <>
      <PanelTabs views={views} view={view} setView={setView} />
      <div role="tabpanel" id="panel-view" aria-label={PANEL_VIEW_TITLES[view]} data-view={view}>{body}</div>
    </>
  );
}

function PanelTabs({ views, view, setView }: { views: readonly PanelView[]; view: PanelView; setView(v: PanelView): void }) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = views[(i + d + views.length) % views.length];
    setView(next);
    (e.currentTarget.parentElement?.querySelector(`[data-tab="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div className="panel-tabs" role="tablist" aria-label="Panel Views">
      {views.map((v, i) => (
        <button key={v} type="button" role="tab" data-tab={v} aria-selected={v === view} aria-controls="panel-view" tabIndex={v === view ? 0 : -1}
          onClick={() => setView(v)} onKeyDown={(e) => move(e, i)}>
          {PANEL_VIEW_TITLES[v]}
        </button>
      ))}
    </div>
  );
}

const RANK = ["Mid", "Front", "Back"] as const;

/** A member's PARTY flags in words: poisoned, resting or meditating, and rank. */
export function memberFlags(m: PartyMember): string {
  const f: string[] = [];
  if (m.poisoned) f.push("poisoned");
  if (m.state === "R") f.push("resting");
  if (m.state === "M") f.push("meditating");
  f.push(RANK[m.rank]);
  return f.join(" · ");
}

/**
 * Party: what PARTY shows, pushed by the server as it changes (`party`, client-group-panel): the leader followed, then each
 * member's H% and M%/K% (percentages only, as PARTY prints them), P, R/M and rank, and invitees by name. Shown only while in
 * a party (`registry.ts` `partyOnly`). One HP bar and one mana/kai bar per member (client-party-panel-bars); no mana bar when
 * the push has none, as PARTY prints blanks for 0%. Exact HP/mana numbers are never shown: PARTY gives percentages only.
 */
export function PartyModule(props: ModuleProps) {
  return useInterface() === "lazarus" ? <LazarusParty {...props} /> : <OriginalParty {...props} />;
}

/**
 * Every row's figures take the widest a member here can show, so the bars all end at one place (owner s529,
 * party-panel-qc-renders). A hidden ruler in the same cell sizes it in the skin's own font.
 */
const figRuler = (members: readonly PartyMember[]) => (members.some((m) => !m.invited && m.mana) ? "H100 M100" : "H100");

function OriginalParty({ state, write }: ModuleProps) {
  // mudplay-party-buffs-glance (owner pick c): the member buffs this character's Buffs settings keep up.
  const kept = useTravelContext()?.settings.buffs;
  const party = state.party;
  if (!party || (party.members.length === 0 && !party.following)) return <div className="empty">Not in a party</div>;
  const ruler = figRuler(party.members);
  return (
    <div className="party">
      {party.following && <div className="c-sub">Following {party.following}</div>}
      {party.members.map((m) =>
        m.invited ? (
          <div key={m.name} className="c-sub" title={m.name}>
            {givenName(m.name)}{m.bot && <BotTag />} <i>({m.className}) invited</i>
          </div>
        ) : (
          <MemberRow key={m.name} m={m} state={state} ruler={ruler} kept={kept} write={write} />
        ),
      )}
    </div>
  );
}

/**
 * The Lazarus Party tab (party-tab-no-menu, owner s847 pick `card`): invites waiting with Join; your own card first, holding Your
 * Rank and Leave Party / Disband Party; the other members; your invitees with Cancel Invite; then Invite to Party, last, so a
 * crowded room never moves a member. PartyVerbs.tsx has the controls and what each sends. A click on a member's row makes them the
 * Help Target (v15-help-target, owner s732); a hold or right-click opens their verb ring (vellum-party-card-ring, owner s820).
 */
function LazarusParty({ state, send, write }: ModuleProps) {
  const kept = useTravelContext()?.settings.buffs;
  const party = state.party;
  const waiting = invitesWaiting(state); // empty while following: joining anyone clears it
  const can = partyControls(party, hereList(state).players, waiting);
  // vellum-phone-party-own-card: PARTY prints my own row last (engine `partyCommand`), but the `party` push lists only the slots
  // (`partyView`), so mine is added from my own Hits, pool, rest state and the push's rank, as PARTY's row computes them
  // (`partyRowFields`: truncated percentages; no mana figure at 0).
  const rows = party ? withOwnRow(party, state) : [];
  if (rows.length === 0 && !party?.following && waiting.length === 0) return <div className="empty">Not in a party</div>;
  const ruler = figRuler(rows);
  const mine = givenName(state.characterName ?? "").toLowerCase();
  const isMe = (m: PartyMember) => givenName(m.name).toLowerCase() === mine;
  const joined = rows.filter((m) => !m.invited);
  const row = (m: PartyMember) => <MemberRow key={m.name} m={m} state={state} ruler={ruler} kept={kept} write={write} />;
  return (
    <div className="party pv">
      <InvitesWaitingRows names={waiting} send={send} />
      {can.ranks && (
        <div className="pv-own">
          {joined.filter(isMe).map(row)}
          <div className="pv-own-do">
            <RankChoice ranks={can.ranks} send={send} />
            {can.end && <LeaveParty key={can.end.send} end={can.end} leader={party?.following ?? null} send={send} />}
          </div>
        </div>
      )}
      {party?.following && <div className="c-sub">Following {party.following}</div>}
      {joined.filter((m) => !isMe(m)).map(row)}
      {rows.filter((m) => m.invited).map((m) => (
        <div key={m.name} className="pv-invitee" title={m.name}>
          <span><b>{givenName(m.name)}</b>{m.bot && <BotTag />} is invited</span>
          <CancelInvite name={givenName(m.name)} send={send} />
        </div>
      ))}
      <InvitePlayers invite={can.invite} send={send} />
    </div>
  );
}

/**
 * One joined member's row (PARTY's row). Tap/click, hold/right-click and the keys are the shared member rule
 * (usePartyMemberTarget); the name carries the keyboard focus, since the row holds the buff tags' own buttons. With a ring
 * (Lazarus) the cards' Look and Telepath are on it; the Original keeps them as stamps (CardDo).
 */
function MemberRow({ m, state, ruler, kept, write }: { m: PartyMember; state: GameState; ruler: string; kept: Parameters<typeof keptMissing>[0]; write?: (line: string) => void }) {
  const t = usePartyMemberTarget(state, m.name, (h) => partyCard(m.name, m.className, memberFlags(m), h));
  const ring = useVerbRing() !== null;
  const given = givenName(m.name);
  const hint = memberHelpHint(t.help);
  const me = given.toLowerCase() === givenName(state.characterName ?? "").toLowerCase();
  return (
    <div className={`party-member ${t.className}`} data-rank={RANK[m.rank].toLowerCase()} {...t.row}>
      <div className="bar-l">
        <span title={`${m.name} (${m.className}) · ${memberFlags(m)}${hint ? ` · ${hint}` : ""}`} data-poisoned={m.poisoned ? "1" : undefined} {...t.focus}>
          {given}
          {m.bot && <BotTag />}
          {m.poisoned ? " (P)" : ""}
          {m.state ? ` (${m.state})` : ""} <i className="party-rank">{RANK[m.rank]}</i>
        </span>
        {/* Owner s756 (Action Bar v2 P1): no "Help Target" words on the party row; the outline and corner notch say it (the name and hover keep the words). */}
        <MemberBuffs who={given} report={state.partyBuffs[given.toLowerCase()]} spells={state.spells}
          learned={state.buffSources[given.toLowerCase()]} partyBuffs={state.partyBuffs} />
        {!me && <MissingBuffs who={given} tags={keptMissing(kept, state.spells, state.partyBuffs[given.toLowerCase()])} />}
      </div>
      <div className="party-bars">
        <div className="party-tracks">
          <div className="track thin" data-stat="party-hp">
            <div className="fill hp" style={{ width: `${Math.max(0, Math.min(100, m.hpPct ?? 0))}%` }} />
          </div>
          {m.mana && (
            <div className="track thin" data-stat="party-mana">
              <div className="fill pool" style={{ width: `${Math.max(0, Math.min(100, m.mana.pct))}%` }} />
            </div>
          )}
        </div>
        <b className="party-fig" title={`Hits ${m.hpPct ?? 0}%${m.mana ? `, ${m.mana.kind === "K" ? "kai" : "mana"} ${m.mana.pct}%` : ""}`}>
          <span>H{m.hpPct ?? 0}{m.mana ? ` ${m.mana.kind}${m.mana.pct}` : ""}</span>
          <span className="party-fig-ruler" aria-hidden="true">{ruler}</span>
        </b>
      </div>
      {write && !me && !ring && <CardDo name={given} write={write} />}
      {t.shown && <KeyCardAbove card={t.shown.card} rect={t.shown.rect} />}
    </div>
  );
}

/** The party's rows with my own added last (where PARTY prints it) when the push left it out and I am in a party (a member or following). */
export function withOwnRow(party: NonNullable<GameState["party"]>, state: GameState): PartyMember[] {
  const me = givenName(state.characterName ?? "").toLowerCase();
  const inParty = party.following !== null || party.members.some((m) => !m.invited);
  if (!me || !inParty || party.members.some((m) => givenName(m.name).toLowerCase() === me)) return party.members;
  const pct = (v: number | null, max: number | null) => (v !== null && max ? Math.trunc((100 * v) / max) : 0);
  const pool = pct(state.ma, state.maxMa);
  const own: PartyMember = {
    name: state.characterName,
    className: state.className,
    invited: false,
    hpPct: pct(state.hp, state.maxHp),
    mana: pool !== 0 ? { kind: state.poolLabel === "KAI" ? "K" : "M", pct: pool } : null,
    poisoned: party.poisoned === true, // party-own-card-poison-mark: the push's own flag (player+0xbe), PARTY's P on my row
    state: state.resting ? "R" : state.meditating ? "M" : null,
    rank: party.rank ?? 0,
  };
  return [...party.members, own];
}

/**
 * V's `a-party` cards (vellum-phone-layout): on another member's card Look and Telepath put `look <name>` or `/<name> ` on the
 * command line unsent, so the player finishes or sends it. Your own card has none.
 */
export function CardDo({ name, write }: { name: string; write(line: string): void }) {
  return (
    <div className="party-do">
      <button type="button" className="vl-stamp" title={`Writes: look ${name}`} onClick={() => write(`look ${name}`)}>Look</button>
      <button type="button" className="vl-stamp" title={`Writes: /${name}`} onClick={() => write(`/${name} `)}>Telepath</button>
    </div>
  );
}

/**
 * SYS-platform-beta/party-panel (owner pick E, s525): the buffs a member reported on the party channel (party-buff-reports),
 * as short names on its name row beside name and rank, "+N" for the ones that don't fit, and the full list (full spell
 * names) on hover or tap. Nothing for a member that never reported (not on the channel) or has none up. What its own `st`
 * shows, restyled (`buffTags`). One row per member keeps the panel from scrolling (look A's tag row made it scroll).
 * party-buff-names-from-casts: a tag takes the spell learned from the cast lines (`learned`: yours; the report's `names`).
 */
function MemberBuffs({ who, report, spells, learned, partyBuffs }: {
  who: string;
  report: GameState["partyBuffs"][string] | undefined;
  spells: GameState["spells"];
  learned: GameState["buffSources"][string] | undefined;
  partyBuffs: GameState["partyBuffs"];
}) {
  const names = useBuffNames();
  const tags = report ? buffTags(report.up, spells, names, { learned, reported: reportedClaims(who, partyBuffs), named: report.named }) : [];
  const [fit, setFit] = useState(tags.length);
  const [open, setOpen] = useState(false);
  // vellum-party-help-click-lost: a mouse over the tags already shows the list, so its click is the row's (Help Target); the
  // row reads `data-hover` (partyMemberTarget ownClick). A tap or the keys still open and close the list.
  const [hovered, setHovered] = useState(false);
  const hover = useRef(false);
  const box = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const key = tags.map((t) => t.short).join("|");
  useLayoutEffect(() => {
    const el = box.current;
    const r = ruler.current;
    if (!el || !r) return;
    const measure = () => setFit(fitCount(el.clientWidth, [...r.children].map((c) => (c as HTMLElement).offsetWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [key]);
  if (tags.length === 0) return null;
  const shown = Math.min(fit, tags.length);
  const more = tags.length - shown;
  return (
    <span
      ref={box}
      className="party-buffs"
      data-open={open ? "1" : undefined}
      data-hover={hovered ? "1" : undefined}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") { hover.current = true; setHovered(true); setOpen(true); } }}
      onPointerLeave={(e) => { if (e.pointerType === "mouse") { hover.current = false; setHovered(false); setOpen(false); } }}
    >
      <button type="button" className="party-buffs-row" aria-expanded={open} aria-label={`${who}'s buffs: ${tags.map((t) => t.full).join(", ")}`}
        onClick={() => setOpen((o) => hover.current || !o)} onBlur={() => setOpen(false)}>
        {tags.slice(0, shown).map((t, i) => <i key={`${t.short}${i}`}>{t.short}</i>)}
        {more > 0 && <i className="party-buffs-more">+{more}</i>}
      </button>
      {/* The ruler: every tag and the widest "+N", unseen, so the fit never depends on what is showing. */}
      <span ref={ruler} className="party-buffs-ruler" aria-hidden="true">
        {tags.map((t, i) => <i key={`${t.short}${i}`}>{t.short}</i>)}
        <i className="party-buffs-more">+{tags.length}</i>
      </span>
      {open && (
        <ul className="party-buffs-list" role="list">
          {tags.map((t, i) => <li key={`${t.full}${i}`}>{t.full}</li>)}
        </ul>
      )}
    </span>
  );
}

/**
 * SYS-platform-beta/mudplay-party-buffs-glance (owner pick c, s777): after a member's reported buffs, a dashed mark for each buff
 * this character keeps on party members that the member's own `st` doesn't show now (`keptMissing`). Nothing for a member that
 * never reported, nothing for buffs other casters keep, no timers (the game sends none). Hover: "Not on Brannoc now: bless".
 */
function MissingBuffs({ who, tags }: { who: string; tags: readonly MissingTag[] }) {
  if (tags.length === 0) return null;
  const words = `Not on ${who} now: ${tags.map((t) => t.full).join(", ")}`;
  return (
    <span className="party-buffs-missing" title={words} aria-label={words}>
      {tags.map((t) => <i key={t.short}>{t.short}</i>)}
    </span>
  );
}

export function formatDuration(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, "0")}m` : `${m}m`;
}

/** Experience per hour over the whole session; "—" for the first 10 s. */
export function xpPerHour(state: Pick<GameState, "sessionXp" | "sessionStartTime">, now: number): string {
  const elapsed = now - state.sessionStartTime;
  if (elapsed < 10_000 || state.sessionXp <= 0) return "—";
  return Math.round((state.sessionXp / elapsed) * 3_600_000).toLocaleString();
}

/** Wealth gained this session, in the largest unit that reads well (gold = 1 = 10 sp = 100 cp). */
export function formatGain(gold: number): string {
  if (!isFinite(gold) || gold === 0) return "—";
  if (Math.abs(gold) >= 1) return gold.toLocaleString(undefined, { maximumFractionDigits: 1 }) + " gp";
  if (Math.abs(gold) >= 0.1) return Math.round(gold * 10).toLocaleString() + " sp";
  return Math.round(gold * 100).toLocaleString() + " cp";
}

/**
 * Wealth gained and its rate per hour over the whole session, like experience/hr: "3.4 gp · 2.3 gp/hr". The
 * rate is always gold per hour, the standard measure (owner 2026-10-23), and is left off for the first 10 s.
 * It shares the row because the panel has no room for a fifth.
 */
export function wealthGained(state: Pick<GameState, "sessionGoldGain" | "sessionStartTime">, now: number): string {
  const total = formatGain(state.sessionGoldGain);
  const elapsed = now - state.sessionStartTime;
  if (elapsed < 10_000 || state.sessionGoldGain <= 0) return total;
  const rate = (state.sessionGoldGain / elapsed) * 3_600_000;
  return `${total} · ${rate.toLocaleString(undefined, { maximumFractionDigits: rate < 1 ? 2 : 1 })} gp/hr`;
}

/**
 * Session, trimmed to time played, experience/hr, kills and wealth gained (owner, 2026-10-11), plus
 * gold/hr (owner, 2026-10-22). Wealth counts coins picked up and the party's
 * shares of them (received added, given taken off), not sales, gifts or quest rewards.
 */
export function SessionModule({ state }: ModuleProps) {
  // The game clock, as the tallies are stamped (`sessionStartTime`, the This Loop window): the wall clock on a real host; on a fast
  // test rig (TEST_GAME_SPEED) a window opened after the speed-up would otherwise start in the future and read "—" (s642).
  const now = useNow(1000, gameNow);
  // This Loop (`SYS-platform-beta/loop-stats-per-loop`): the same two figures for the loop on the go, from where it started.
  const loop = useTravelContext()?.loopStats;
  const lap = loop?.onLoop ? windowTally(loop.window, state) : null;
  return (
    <dl className="kv">
      <dt>Time Played</dt>
      <dd>{formatDuration(now - state.sessionStartTime)}</dd>
      <dt>Exp per Hour</dt>
      <dd>{xpPerHour(state, now)}</dd>
      <dt>Kills</dt>
      <dd>{state.sessionKills}</dd>
      <dt>Wealth</dt>
      <dd>{wealthGained(state, now)}</dd>
      {loop && lap && (
        <>
          <dt className="kv-head">This Loop</dt>
          <dd className="kv-head">
            <button type="button" className="kv-reset" title="Restart This Loop&apos;s count" onClick={loop.reset}>Reset</button>
          </dd>
          <dt>Exp per Hour</dt>
          <dd data-loop="exp">{xpPerHour(lap, now)}</dd>
          <dt>Wealth</dt>
          <dd data-loop="wealth">{wealthGained(lap, now)}</dd>
        </>
      )}
    </dl>
  );
}
