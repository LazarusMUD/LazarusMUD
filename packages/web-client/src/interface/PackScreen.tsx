import { useState } from "react";
import type { PackMessage, PackItemNumbers } from "@lazarus/protocol/messages";
import { Bar } from "../modules/Bar.js";
import { ItemNumbers, PackNumbersToggle, usePackNumbersOptIn, usePackNumbersShown } from "./PackNumbers.js";
import type { OpenScreen, ScreenEnv } from "./screen.js";
import { fillSource, itemFill, useEndsUndoOnClose } from "./dragFill.js";
import { isCurrencyName } from "@lazarus/automation/model/currency";
import { ownerOf } from "../actions/layout.js";
import { ItemButton, ItemDescs, ItemName } from "./ItemCard.js";
import "./packScreen.css";

/**
 * SYS-platform-beta/v15-pack-screen (A1, owner s698/s699: L2 A slots placed like a body, no drawing; M3 it replaces the Pack panel
 * under Lazarus). Drawn from the `pack` frame, which is what `i` prints as data (D1 C): worn things in their slots, carried things
 * below with their counts, coins, keys, wealth and Encumbrance. Every verb sends the line a player would type, so it prints in the
 * terminal as typed; the game answers (and refuses) as it always does. The item numbers (v15-pack-item-numbers-screen, layout A)
 * sit under each carried item while shown.
 */
type PackFrame = Omit<PackMessage, "type">;
type PackItem = PackFrame["items"][number];

/** The body's slot areas (grid-template-areas in packScreen.css), each with the bracket tag `i` prints for it. */
export const DOLL_AREAS: readonly { area: string; label: string; tags: readonly string[]; slots: readonly number[] }[] = [
  { area: "head", label: "Head", tags: ["Head"], slots: [2] },
  { area: "neck", label: "Neck", tags: ["Neck"], slots: [8] },
  { area: "ears", label: "Ears", tags: ["Ears"], slots: [15] },
  { area: "arms", label: "Arms", tags: ["Arms"], slots: [6] },
  { area: "torso", label: "Torso", tags: ["Torso"], slots: [11] },
  { area: "back", label: "Back", tags: ["Back"], slots: [7] },
  { area: "hands", label: "Hands", tags: ["Hands"], slots: [3] },
  { area: "waist", label: "Waist", tags: ["Waist"], slots: [10] },
  { area: "wrist", label: "Wrist", tags: ["Wrist"], slots: [14, 17] },
  { area: "fing", label: "Finger", tags: ["Finger"], slots: [4, 13] },
  { area: "legs", label: "Legs", tags: ["Legs"], slots: [9] },
  { area: "fing2", label: "Finger", tags: ["Finger"], slots: [4, 13] },
  { area: "wpn", label: "Weapon Hand", tags: ["Weapon Hand", "Two handed"], slots: [] },
  { area: "feet", label: "Feet", tags: ["Feet"], slots: [5] },
  { area: "off", label: "Off-Hand", tags: ["Off-Hand"], slots: [12] },
  { area: "ready", label: "Readied", tags: ["Readied"], slots: [] },
  { area: "worn", label: "Worn", tags: ["Worn"], slots: [1, 16] },
];

/** The tag without a light's "/N" ("Readied/80" -> "Readied"). */
const tagOf = (slot: string): string => slot.split("/")[0]!;

/** Whether a worn item belongs in a body area: by its slot number, else by its tag. */
const fits = (a: (typeof DOLL_AREAS)[number], item: PackItem): boolean => (item.wornOn !== undefined ? a.slots.includes(item.wornOn) : a.tags.includes(tagOf(item.slot ?? "")));

/** The body area a worn item belongs in (both rings: "fing"); null for a slot the body has no area for, and for a carried item. */
export const slotArea = (item: PackItem): string | null => (item.slot && DOLL_AREAS.find((a) => fits(a, item))?.area) || null;

/**
 * Each body area's item: worn items in `i`'s order fill the first free area that takes them, so both rings take fing then fing2
 * as printed. A worn item carries its slot number (`wornOn`, item wornOn = wornlocs index), so it is placed by
 * that number whatever the world calls the slot (SYS-platform-beta/client-pack-worn-slot-by-number); the weapon and the readied
 * light carry none and are placed by their tag, as is any item from an older server. A slot the body has no area for (Eyes, Face)
 * is left out of the doll and listed with the carried items.
 */
export function placeWorn(items: readonly PackItem[]): { placed: Map<string, PackItem>; unplaced: PackItem[] } {
  const placed = new Map<string, PackItem>();
  const unplaced: PackItem[] = [];
  for (const item of items) {
    if (!item.slot) continue;
    const area = DOLL_AREAS.find((a) => fits(a, item) && !placed.has(a.area));
    if (area) placed.set(area.area, item);
    else unplaced.push(item);
  }
  return { placed, unplaced };
}

/**
 * The lines a verb sends for an item, as typed. A worn item comes off; a carried one goes on, gets used, dropped or given. A key on
 * the ring is dropped, looked at or given: it has no slot to go on, and `use` wants the door's direction too.
 */
export function verbLines(item: PackItem, key = false): { verb: string; line: string }[] {
  const name = item.name;
  if (item.slot) return [{ verb: "Remove", line: `remove ${name}` }, { verb: "Look", line: `look ${name}` }];
  if (key) return [{ verb: "Drop", line: `drop ${name}` }, { verb: "Look", line: `look ${name}` }];
  return [
    { verb: "Wear", line: `wear ${name}` },
    { verb: "Use", line: `use ${name}` },
    { verb: "Drop", line: `drop ${name}` },
    { verb: "Look", line: `look ${name}` },
  ];
}

/** `give <item> to <player>`: the game's own form (give.ts: the word after the item must start "to"). */
export const giveLine = (item: string, player: string): string => `give ${item} to ${player}`;

export function PackVerbs({ item, onRing = false, send, players }: { item: PackItem; onRing?: boolean; send: (line: string) => void; players: readonly string[] }) {
  const [giving, setGiving] = useState(false);
  return (
    <div className="lz-pk-verbs" role="group" aria-label={`${item.name}: what to do`}>
      {verbLines(item, onRing).map(({ verb, line }) => (
        <button key={verb} type="button" className="tbtn" title={`Sends: ${line}`} onClick={() => send(line)}>
          {verb}
        </button>
      ))}
      {!item.slot && (
        <button type="button" className="tbtn" aria-expanded={giving} onClick={() => setGiving(!giving)}>
          Give
        </button>
      )}
      {giving && (
        <div className="lz-pk-give">
          {players.length === 0 ? (
            <span className="empty">No one here to give it to</span>
          ) : (
            players.map((p) => (
              <button key={p} type="button" className="tbtn" title={`Sends: ${giveLine(item.name, p)}`} onClick={() => send(giveLine(item.name, p))}>
                {p}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** The key ring (key-coin-description-cards): each key its own name, with its card and, picked, its verbs, as a carried item has. */
export function KeyRing({ keys, send, players }: { keys: PackFrame["keys"]; send: (line: string) => void; players: readonly string[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const at = keys.find((k) => k.name === picked);
  return (
    <>
      <span className="lz-pk-keys">
        {keys.map((k) => (
          <span key={k.name}>
            <ItemButton item={k.name} picked={picked === k.name} className="lz-pk-key" onClick={() => setPicked(picked === k.name ? null : k.name)}>
              {k.count > 1 ? `${k.count} ${k.name}` : k.name}
            </ItemButton>
          </span>
        ))}
      </span>
      {at && <PackVerbs item={{ name: at.name, slot: null, count: at.count }} onRing send={send} players={players} />}
    </>
  );
}

/** The drawn screen, without the socket opt-in (tests and the fixture draw this). */
export function PackScreenView({
  carriedFirst = false,
  pack,
  numbers,
  pool,
  players,
  send,
  shown,
  onToggle,
}: {
  pack: PackFrame | null;
  numbers: readonly PackItemNumbers[] | null;
  pool: string;
  players: readonly string[];
  send: (line: string) => void;
  shown: boolean;
  onToggle: () => void;
  /** The phone layout (owner pick C, U9): Carried, Encumbrance and coins first; the doll under Show Equipped. */
  carriedFirst?: boolean;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [wornShown, setWornShown] = useState(false);
  if (!pack) return <div className="empty">Opening your pack…</div>;
  const { placed, unplaced } = placeWorn(pack.items);
  const carried = [...unplaced, ...pack.items.filter((i) => !i.slot)];
  const numbersOf = (name: string) => numbers?.find((n) => n.name === name) ?? null;
  const pick = (key: string) => setPicked(picked === key ? null : key);
  const wornPicked = picked?.startsWith("w:") ? placed.get(picked.slice(2)) ?? null : null;
  const b = pack.burden;
  const doll = (
    <>
        <div className="lz-pk-doll" role="group" aria-label="Equipped">
          {DOLL_AREAS.map(({ area, label }) => {
            const item = placed.get(area);
            const key = `w:${area}`;
            return item ? (
              <ItemButton
                key={area}
                item={item.name}
                picked={picked === key}
                className="lz-pk-slot"
                style={{ gridArea: area }}
                onClick={() => pick(key)}
              >
                <span className="k">{item.slot!.startsWith("Readied/") ? item.slot : label}</span>
                <span className="nm">{item.name}</span>
              </ItemButton>
            ) : (
              <div key={area} className="lz-pk-slot lz-pk-empty" style={{ gridArea: area }}>
                <span className="k">{label}</span>
              </div>
            );
          })}
        </div>
        {wornPicked && <PackVerbs item={wornPicked} send={send} players={players} />}
    </>
  );
  const burden = (
      <div className="lz-pk-burden">
        <Bar label="Encumbrance" value={`${b.carried} / ${b.max} ${b.tier}`} percent={Math.max(0, Math.min(100, b.percent))} kind="xp" thin />
      </div>
  );
  const purse = (
      <dl className="lz-pk-purse">
        <div>
          <dt>Wealth</dt>
          <dd>{pack.wealth} copper</dd>
        </div>
        {pack.coins.length > 0 && (
          <div>
            <dt>Coins</dt>
            <dd>{pack.coins.map((c, i) => <span key={c.name}>{i > 0 && ", "}{c.count} <ItemName from="pack" name={c.name} /></span>)}</dd>
          </div>
        )}
        {pack.keys.length > 0 && (
          <div>
            <dt>Keys</dt>
            <dd><KeyRing keys={pack.keys} send={send} players={players} /></dd>
          </div>
        )}
      </dl>
  );
  const carriedList = (
      <div className="lz-pk-carried">
        <div className="lz-pk-carried-h">
          <h3 className="t">Carried</h3>
          {numbers && <PackNumbersToggle shown={shown} onToggle={onToggle} />}
        </div>
        {carried.length === 0 ? (
          <div className="empty">Nothing carried</div>
        ) : (
          <ul className="list lz-pk-list">
            {carried.map((item, i) => {
              const key = `c:${i}`;
              const n = numbersOf(item.name);
              return (
                <li key={key}>
                  {/* v15-bar-drag-to-fill: a carried item dragged onto a key makes its Use key (the Key Editor's Items pick). */}
                  <ItemButton item={item.name} picked={picked === key} className="lz-pk-item lz-fill-src" onClick={() => pick(key)} {...(isCurrencyName(item.name) ? {} : fillSource(itemFill(item.name), "pack"))}>
                    <span className="nm">
                      {item.count > 1 && `${item.count} `}
                      {item.name}
                    </span>
                    {item.slot && <i>{item.slot}</i>}
                  </ItemButton>
                  {shown && n && <ItemNumbers entry={n} pool={pool} />}
                  {picked === key && <PackVerbs item={item} send={send} players={players} />}
                </li>
              );
            })}
          </ul>
        )}
      </div>
  );
  if (carriedFirst)
    return (
      <div className="lz-pk" data-layout="carried-first">
        {carriedList}
        {burden}
        {purse}
        <button type="button" className="tbtn lz-pk-worn-toggle" aria-expanded={wornShown} onClick={() => setWornShown(!wornShown)}>
          {wornShown ? "Hide Equipped" : "Show Equipped"}
        </button>
        {wornShown && doll}
      </div>
    );
  return (
    <div className="lz-pk">
      {doll}
      {burden}
      {purse}
      {carriedList}
    </div>
  );
}

/** The live Pack: asks for its frames while open (`packNumbers` on; the `pack` frame rides it), off when it closes. */
export function PackScreen({ state, send, ws, phone }: ScreenEnv) {
  usePackNumbersOptIn(ws);
  const [shown, onToggle] = usePackNumbersShown();
  useEndsUndoOnClose(ownerOf(state.characterName ?? ""), "pack");
  return (
    <ItemDescs ws={ws}>
    <PackScreenView
      pack={state.pack}
      numbers={state.packNumbers}
      pool={state.poolLabel === "KAI" ? "Kai" : "Mana"}
      players={state.occupants?.players ?? []}
      send={send}
      shown={shown}
      onToggle={onToggle}
      carriedFirst={phone === true}
    />
    </ItemDescs>
  );
}

/** The Pack as an open screen (glossary: Pack). */
export const PACK_SCREEN: OpenScreen = { id: "pack", title: "Pack", body: (env) => <PackScreen {...env} /> };
