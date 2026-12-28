import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { usePackNumbersOptIn } from "../PackNumbers.js";
import { appraisalOf, appraiseLine, buyLine, markText, priceText, sellItems, sellLine, type ShopTab } from "../ShopScreen.js";
import type { ScreenEnv } from "../screen.js";
import { useStuckHead } from "./stuckHead.js";
import { hallSells, shopHere } from "./leaves.js";
import { sheetFresh, shopFresh, useQuery } from "../useQuery.js";
import { hallAt, trainingPage } from "./training.js";
import { TrainingView, useTrainingWorld } from "./TrainingLeaf.js";
import { ItemDescs, ItemName } from "../ItemCard.js";

/**
 * SYS-platform-beta/vellum-character-wares-leaves: the book's Shop leaf (mockup ui-study v2/vellum leaf3), in place of the 1.5 Shop
 * screen on the right page; the Character leaf is CharacterLeaf.tsx (SYS-platform-beta/vellum-character-tab-look). It keeps its screen's verbs (every button sends the line a
 * player would type, so it prints in the terminal as typed); nothing is worked out from the figures.
 */
type PackFrame = NonNullable<GameState["pack"]>;
type ShopFrame = NonNullable<GameState["shopList"]>;

/** A leaf's heading: its name, then a small note if given, then controls at its end. Never a staleness note (client-data-silent). */
export function Rub({ children, note, end }: { children: ReactNode; note?: ReactNode; end?: ReactNode }) {
  return (
    <h3 className="vl-rub">
      {children}
      {note && <small>{note}</small>}
      {end && <span className="vl-rub-end">{end}</span>}
    </h3>
  );
}

export function Coins({ pack }: { pack: PackFrame | null }) {
  if (!pack) return <div className="empty">Opening your pack…</div>;
  return (
    <>
      {pack.coins.length === 0 ? (
        <div className="empty">No coins</div>
      ) : (
        <ul className="vl-purse">
          {pack.coins.map((c) => (
            <li key={c.name}>
              <b>{c.count}</b> <ItemName from="pack" name={c.name} />
            </li>
          ))}
        </ul>
      )}
      <div className="vl-gline">Wealth: {pack.wealth} copper</div>
    </>
  );
}

/** The Shop leaf as drawn: For Sale from this room's last `list` (a Buy stamp per row), Sell from the pack, Coins beside. */
export type ShopVerb = "buy" | "sell";
export type ShopAsk = { verb: ShopVerb; name: string };

/** The question that replaces a row's Buy or Sell until it is answered (owner s862): the item and, where known, the shop's own price. */
export const shopQuestion = (ask: ShopAsk, price: string | null): string =>
  `${ask.verb === "buy" ? "Buy" : "Sell"} ${ask.name}${price ? ` for ${price}` : ""}?`;

export function ShopConfirm({ ask, price, onYes, onNo }: { ask: ShopAsk; price: string | null; onYes: () => void; onNo: () => void }) {
  const word = ask.verb === "buy" ? "Buy" : "Sell";
  return (
    <span className="vl-confirm" role="group" aria-label={`${word} ${ask.name}?`}>
      <span className="vl-confirm-q">{shopQuestion(ask, price)}</span>
      <span className="vl-row">
        <button type="button" className="vl-stamp on" aria-label={`Confirm ${word} ${ask.name}`} onClick={onYes}>{word}</button>
        <button type="button" className="vl-stamp" aria-label={`Cancel ${word} ${ask.name}`} onClick={onNo}>Cancel</button>
      </span>
    </span>
  );
}

export function ShopLeafView({
  shop,
  pack,
  appraisals,
  said = null,
  roomId,
  send,
  initialTab = "buy",
  write,
  initialAsk = null,
}: {
  shop: ShopFrame | null;
  pack: PackFrame | null;
  appraisals: GameState["appraisals"];
  /** The game's last answer to a buy, sell or appraise (lazarus-buy-sell-parity); shown on both tabs, only in the room it was said in. */
  said?: GameState["shopSaid"];
  roomId: string | null;
  send: (line: string) => void;
  initialTab?: ShopTab;
  /** The phone's leaf (V's `a-shop`): the head row (For Sale or Sell, the player's coins, the column heads) stays while the rows scroll.
   * Buy and Sell ask first on every device and then send (owner s862), so nothing is written to the command line here. */
  write?: (line: string) => void;
  /** Test seam: the row already asking. */
  initialAsk?: ShopAsk | null;
}) {
  const [tab, setTab] = useState<ShopTab>(initialTab);
  // The one row asking "Buy it?" or "Sell it?" (owner s862): a tab change, a new list or a new room puts the question away.
  const [ask, setAsk] = useState<ShopAsk | null>(initialAsk);
  const phone = !!write;
  // The column heads stick under the head row: its height, kept as it wraps (a fourth coin kind, a narrow phone).
  const head = useRef<HTMLDivElement>(null);
  const [headH, setHeadH] = useState(0);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeadH(el.offsetHeight));
    ro.observe(el);
    setHeadH(el.offsetHeight);
    return () => ro.disconnect();
  }, [phone]);
  // vellum-phone-leaf-sticky-head-fade: the leaf body's "more above" fade starts under the head row and the column heads.
  useStuckHead(head, [phone, tab], (body) => body.querySelector<HTMLElement>(".vl-wares[data-phone] thead"));
  const here = shopHere(shop, roomId);
  useEffect(() => { setAsk(null); }, [shop, roomId]);
  const saidHere = said && said.roomId === roomId ? said.line : null;
  // The game's own words, a printed line each: never reworded here.
  const shopSaid = saidHere && (
    <div className="vl-said" role="group" aria-label="Shopkeeper Said" aria-live="polite">
      <Rub>Shopkeeper Said</Rub>
      {saidHere.split("\n").map((l, i) => <div key={i} className="vl-gline">{l}</div>)}
    </div>
  );
  const tabs = (
    <span className="vl-row" role="tablist" aria-label="Shop">
      {(["buy", "sell"] as const).map((t) => (
        <button key={t} type="button" role="tab" aria-selected={tab === t} className={`vl-stamp${tab === t ? " on" : ""}`} onClick={() => { setAsk(null); setTab(t); }}>
          {t === "buy" ? "Buy" : "Sell"}
        </button>
      ))}
    </span>
  );
  const stamp = (label: string, line: string, name: string) => (
    <button type="button" className="vl-stamp" title={`Sends: ${line}`} aria-label={`${label} ${name}`} onClick={() => send(line)}>
      {label}
    </button>
  );
  // Buy and Sell from the interface ask first; Appraise is harmless and sends at once. A typed line is never asked.
  const asking = (verb: ShopVerb, name: string, price: string | null, line: string) =>
    ask && ask.verb === verb && ask.name === name ? (
      <ShopConfirm ask={ask} price={price} onYes={() => { setAsk(null); send(line); }} onNo={() => setAsk(null)} />
    ) : (
      <button type="button" className="vl-stamp" aria-label={`${verb === "buy" ? "Buy" : "Sell"} ${name}`} onClick={() => setAsk({ verb, name })}>
        {verb === "buy" ? "Buy" : "Sell"}
      </button>
    );
  let body: ReactNode;
  if (tab === "buy") {
    const rows = here && !here.bank ? here.rows : [];
    body = !here ? (
      <div className="empty">Opening the shop…</div>
    ) : here.none ? (
      <div className="empty">No shop here</div>
    ) : rows.length === 0 ? (
      <div className="empty">Nothing for sale</div>
    ) : (
      <table className="vl-ledger">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" className="num">Quantity</th>
            <th scope="col" className="num">Price</th>
            <th scope="col" aria-label="Buy" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>
                <ItemName from="shop" name={r.name} />
                {r.mark && <span className="vl-shmark"> {markText(r.mark)}</span>}
              </td>
              <td className="num">{r.quantity}</td>
              <td className="num">{priceText(r)}</td>
              <td>
                {asking("buy", r.name, priceText(r), buyLine(r.name))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else {
    const items = pack ? sellItems(pack) : [];
    // As on Buy: nothing is sold where there is no shop (the game would refuse each row), so the rows wait for this room's list.
    body = !here ? (
      <div className="empty">Opening the shop…</div>
    ) : here.none ? (
      <div className="empty">No shop here</div>
    ) : !pack ? (
      <div className="empty">Opening your pack…</div>
    ) : items.length === 0 ? (
      <div className="empty">Nothing to sell</div>
    ) : (
      <ul className="vl-rows">
        {items.map((it, i) => {
          const a = appraisalOf(appraisals, roomId, it.name);
          return (
            <li key={i} className="vl-irow vl-sellrow">
              <span className="nm">
                {it.count > 1 && `${it.count} `}
                <ItemName from="pack" name={it.name} />
                {it.slot && <small>{it.slot}</small>}
              </span>
              {a && <span className="num">{`${a.value} ${a.currency}`}</span>}
              <span className="vl-row">
                {!a && stamp("Appraise", appraiseLine(it.name), it.name)}
                {asking("sell", it.name, a ? `${a.value} ${a.currency}` : null, sellLine(it.name))}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }
  if (phone)
    return (
      <div className="vl-wares" data-phone="" style={{ "--vl-phead-h": `${headH}px` } as CSSProperties}>
        <section className="vl-col vl-wares-main" aria-label={tab === "buy" ? "For Sale" : "Sell"}>
          <div className="vl-phead" ref={head}>
            <Rub end={tabs}>{tab === "buy" ? "For Sale" : "Sell"}</Rub>
            {pack && pack.coins.length > 0 && (
              <ul className="vl-purse vl-purse-line" aria-label="Coins">
                {pack.coins.map((c) => (
                  <li key={c.name}><b>{c.count}</b> <ItemName from="pack" name={c.name} /></li>
                ))}
              </ul>
            )}
            {/* lazarus-buy-sell-parity gap 6: the computer's Wealth line, under the coins. */}
            {pack && <div className="vl-gline vl-purse-wealth">Wealth: {pack.wealth} copper</div>}
          </div>
          <div role="tabpanel" aria-label={tab === "buy" ? "Buy" : "Sell"}>
            {body}
          </div>
          {shopSaid}
        </section>
      </div>
    );
  return (
    <div className="vl-wares">
      <section className="vl-col vl-wares-main" aria-label={tab === "buy" ? "For Sale" : "Sell"}>
        <Rub end={tabs}>
          {tab === "buy" ? "For Sale" : "Sell"}
        </Rub>
        <div role="tabpanel" aria-label={tab === "buy" ? "Buy" : "Sell"}>
          {body}
        </div>
      </section>
      <section className="vl-col" aria-label="Coins">
        <Rub>Coins</Rub>
        <Coins pack={pack} />
        {shopSaid}
      </section>
    </div>
  );
}

/**
 * The live Shop leaf: asks for this room's list silently as it opens, on each new room and after a buy or a sell (client-data-silent).
 * In a training hall it is the Training page (TrainingLeaf.tsx, lazarus-training-panel), with For Sale under it when the hall also sells.
 */
export function ShopLeaf({ state, send, ws, phone, write }: ScreenEnv) {
  usePackNumbersOptIn(ws);
  useQuery(ws, "shop", shopFresh(state));
  const world = useTrainingWorld();
  const hall = hallAt(world?.trainers, state.currentRoomId);
  // CP comes with the stat sheet; asked for only in a hall, and again after a trained level (`sheetFresh` reads the level).
  // A stat editor Save needs no ask: the sheet the game prints after it comes framed (engine net/creation.ts `execStatus`).
  useQuery(hall ? ws : null, "statSheet", sheetFresh(state));
  const shop = (said: GameState["shopSaid"]) => (
    <ShopLeafView shop={state.shopList} pack={state.pack} appraisals={state.appraisals} said={said} roomId={state.currentRoomId} send={send} write={phone ? write : undefined} />
  );
  return (
    <ItemDescs ws={ws}>
      {hall ? (
        <TrainingView page={trainingPage(hall, state, world?.classes)} state={state} send={send} phone={!!phone}>
          {hallSells(state.shopList, state.currentRoomId) && shop(null)}
        </TrainingView>
      ) : shop(state.shopSaid)}
    </ItemDescs>
  );
}
