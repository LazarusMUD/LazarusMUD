import { useRef, useState, type ReactNode } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { PackItemNumbers } from "@lazarus/protocol/messages";
import { xpBar } from "../../modules/character.js";
import { ownerOf } from "../../actions/layout.js";
import { KeyRing, PackVerbs, slotArea } from "../PackScreen.js";
import { ItemNumbers, PackNumbersToggle, usePackNumbersOptIn, usePackNumbersShown } from "../PackNumbers.js";
import { sheetGroups, type SheetRow } from "../StatSheet.js";
import { fillSource, itemFill, useEndsUndoOnClose } from "../dragFill.js";
import { ItemButton, ItemDescs, ItemName } from "../ItemCard.js";
import { sheetFresh, useQuery } from "../useQuery.js";
import type { ScreenEnv } from "../screen.js";
import { SlotArt } from "./art/slotArt.js";
import { useStuckHead } from "./stuckHead.js";
import { carriedItems, fillable, wornItems } from "./leaves.js";
import { Rub } from "./VellumLeaves.js";

/**
 * The book's Character leaf (SYS-platform-beta/vellum-character-tab-look, owner pick D 2026-12-15): the six stats in boxes, Equipped
 * on a dark ground with a drawing of each body slot, Carried on plain paper beside it, the coins, keys and Encumbrance in a dark
 * strip, then the rest of `st` in its own groups. Every figure is one the game printed; every button sends the line a player would
 * type. The drawing is the slot's, never the item's. The phone stacks the same sections, Stats first.
 */
type PackFrame = NonNullable<GameState["pack"]>;
type PackItem = PackFrame["items"][number];
type Sheet = NonNullable<GameState["statSheet"]>;

export interface CharacterLeafProps {
  pack: PackFrame | null;
  sheet: Sheet | null;
  state: Pick<GameState, "xpPercent" | "xpBanked"> & { serverOptions?: Pick<GameState["serverOptions"], "kindNames"> };
  numbers: readonly PackItemNumbers[] | null;
  pool: string;
  players: readonly string[];
  send: (line: string) => void;
  shown: boolean;
  onToggle: () => void;
  /** The phone's leaf (V's `a-char`): a head row (name, race, class and level, then Stats / Equipped / Carried / Coins to jump to)
   * stays while the sections scroll under it, Stats first. */
  phone?: { who: string | null; race: string | null; level: number | null };
}

/** The phone Character leaf's jump chips, in the order the sections stand there. */
const JUMPS = ["Stats", "Equipped", "Carried", "Coins"] as const;

function StatValue({ row }: { row: SheetRow }) {
  return <dd>{row.value}{row.marked && <span className="vl-mark-star" aria-label="marked">*</span>}</dd>;
}

function Meter({ label, text, percent, kind }: { label: string; text: string; percent: number; kind?: string }) {
  return (
    <div className="vl-meter" role="group" aria-label={label}>
      <div className="vl-gline">{label}: <b>{text}</b></div>
      <div className={`vl-meter-rule${kind ? ` ${kind}` : ""}`}><i style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} /></div>
    </div>
  );
}

/** The Character leaf as drawn (tests and the fixture draw this). */
export function CharacterLeafView({ pack, sheet, state, numbers, pool, players, send, shown, onToggle, phone }: CharacterLeafProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const jump = (id: string) => root.current?.querySelector(`[data-jump="${id}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  // vellum-phone-leaf-jump-chips-cover: the head row stays put, so the leaf body (the scroller) is told its height, kept as the
  // name line wraps. The "more above" fade then starts under the head, and a jump lands its heading clear of both.
  const phead = useRef<HTMLDivElement>(null);
  useStuckHead(phead, [!!phone]);
  const pick = (key: string) => setPicked(picked === key ? null : key);
  const opening = <div className="empty">Opening your pack…</div>;

  /** One item row: what it draws, then (picked) its verbs under it. */
  const row = (key: string, item: PackItem, inside: ReactNode, more?: { drag?: object; under?: ReactNode }) => (
    <li key={key} className="vl-irow">
      <ItemButton item={item.name} picked={picked === key} className={`vl-item${more?.drag ? " lz-fill-src" : ""}`} onClick={() => pick(key)} {...more?.drag}>
        {inside}
      </ItemButton>
      {more?.under}
      {picked === key && <PackVerbs item={item} send={send} players={players} />}
    </li>
  );

  const worn = pack && wornItems(pack);
  const equipped = (
    <section className="vl-ch-dark vl-ch-equipped" aria-label="Equipped" data-jump="Equipped">
      <Rub>Equipped</Rub>
      {!worn ? opening : worn.length === 0 ? <div className="empty">Nothing equipped</div> : (
        <ul className="vl-rows">
          {worn.map((item, i) => row(`w:${i}`, item, <><SlotArt area={slotArea(item)} /><span className="sl">{item.slot}</span><span className="nm">{item.name}</span></>))}
        </ul>
      )}
    </section>
  );

  const loose = pack && carriedItems(pack);
  const carried = (
    <section className="vl-ch-carried" aria-label="Carried" data-jump="Carried">
      <Rub end={numbers && <PackNumbersToggle shown={shown} onToggle={onToggle} />}>Carried</Rub>
      {loose && (loose.length === 0 ? <div className="empty">Nothing carried</div> : (
        <ul className="vl-rows">
          {loose.map((item, i) => {
            const n = shown ? numbers?.find((x) => x.name === item.name) : undefined;
            return row(`c:${i}`, item, <><span className="nm">{item.name}</span><span className="q">{item.count > 1 ? `×${item.count}` : ""}</span></>, {
              drag: fillable(item) ? fillSource(itemFill(item.name), "pack") : undefined,
              under: n && <ItemNumbers entry={n} pool={pool} />,
            });
          })}
        </ul>
      ))}
    </section>
  );

  const coins = (
    <section className="vl-ch-coins" aria-label="Coins" data-jump="Coins">
      <Rub>Coins</Rub>
      {!pack ? opening : (
        <div className="vl-ch-dark vl-ch-strip">
          {pack.coins.length === 0 ? <div className="empty">No coins</div> : (
            <ul className="vl-ch-purse">
              {pack.coins.map((c) => <li key={c.name}><b>{c.count}</b> <ItemName from="pack" name={c.name} /></li>)}
            </ul>
          )}
          <div className="vl-ch-line">Wealth: <b>{pack.wealth} copper</b></div>
          {pack.keys.length > 0 && <div className="vl-ch-line vl-ch-keys" role="group" aria-label="Keys">Keys: <KeyRing keys={pack.keys} send={send} players={players} /></div>}
          <Meter label="Encumbrance" text={`${pack.burden.carried} / ${pack.burden.max} ${pack.burden.tier}`} percent={pack.burden.percent} />
        </div>
      )}
    </section>
  );

  const groups = sheet ? sheetGroups(sheet, state.serverOptions?.kindNames) : [];
  const six = groups.find((g) => g.title === "Stats");
  const xp = xpBar(state);
  const stats = !sheet ? <div className="empty">Opening your Stat Sheet…</div> : (
    <dl className="vl-ch-six">
      {six?.rows.map((r) => <div key={r.label}><dt>{r.label}</dt><StatValue row={r} /></div>)}
    </dl>
  );
  const rest = (
    <>
      {sheet && (
        <div className="vl-ch-groups">
          {["Vitals", "Skills", "Character"].flatMap((t) => groups.filter((g) => g.title === t)).map((g) => (
            <section key={g.title} aria-label={g.title} data-group={g.title}>
              <h4>{g.title}</h4>
              <dl>{g.rows.map((r) => <div key={r.label} className="vl-st"><dt>{r.label}</dt><StatValue row={r} /></div>)}</dl>
            </section>
          ))}
        </div>
      )}
      {groups.some((g) => g.rows.some((r) => r.marked)) && <p className="vl-gline"><span className="vl-mark-star" aria-hidden="true">*</span>Not your base value</p>}
      {sheet && sheet.lines.length > 0 && <ul className="vl-lines" aria-label="Under the sheet">{sheet.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      <Meter label="Exp" text={xp.text} percent={xp.percent} kind={xp.banked ? "exp banked" : "exp"} />
    </>
  );

  return (
    <div className="vl-sheet vl-ch" ref={root} data-phone={phone ? "" : undefined}>
      {phone ? (
        <>
          <div className="vl-phead" ref={phead}>
            <Rub note={phone.race && phone.level !== null ? `${phone.race}, level ${phone.level}` : undefined}>{phone.who ?? sheet?.name ?? "Character"}</Rub>
            <span className="vl-row vl-jumps">
              {JUMPS.map((j) => <button key={j} type="button" className="vl-chip" onClick={() => jump(j)}>{j}</button>)}
            </span>
          </div>
          <section aria-label="Stat Sheet" data-jump="Stats"><Rub>Stats</Rub>{stats}{rest}</section>
          {equipped}
          {carried}
          {coins}
        </>
      ) : (
        <>
          <section aria-label="Stats" data-jump="Stats"><Rub>{sheet?.name ?? "Stat Sheet"}</Rub>{stats}</section>
          <div className="vl-ch-pair"><div>{equipped}{coins}</div>{carried}</div>
          <section aria-label="Stat Sheet">{rest}</section>
        </>
      )}
    </div>
  );
}

/** The live Character leaf: the pack frame while open; the sheet asked for silently as it opens and when the level or the pack changes. */
export function CharacterLeaf({ state, send, ws, phone }: ScreenEnv) {
  usePackNumbersOptIn(ws);
  const [shown, onToggle] = usePackNumbersShown();
  useEndsUndoOnClose(ownerOf(state.characterName ?? ""), "pack");
  useQuery(ws, "statSheet", sheetFresh(state), "socket");
  return (
    <ItemDescs ws={ws}>
      <CharacterLeafView
        pack={state.pack}
        sheet={state.statSheet}
        state={state}
        numbers={state.packNumbers}
        pool={state.poolLabel === "KAI" ? "Kai" : "Mana"}
        players={state.occupants?.players ?? []}
        send={send}
        shown={shown}
        onToggle={onToggle}
        phone={phone ? { who: state.characterName ?? null, race: state.race && state.className ? `${state.race} ${state.className}` : null, level: state.level || null } : undefined}
      />
    </ItemDescs>
  );
}
