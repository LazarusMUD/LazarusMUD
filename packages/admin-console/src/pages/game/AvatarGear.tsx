// Game > Avatar gear (old Avatar gear tab, SYS-platform-beta/avatar-gear-review): tick each item right or pick its fix;
// saved beside the data. The item list is kept between visits (as the old tab did).
import { useEffect, useMemo, useState } from "react";
import { api, errText } from "../../lib/api";
import { arrOf, either, isBool, isNum, isStr, lit, opt, optNul, recordOf, shape, type Guard } from "../../lib/reply";
import { plural } from "../../lib/format";
import { gearTodo } from "../../lib/gearBadge";
import { setBadge } from "../../lib/store";
import { ask, Button, Card, Icon, Page, TextInput, toast, type HelpEntry } from "../../kit";

export const help = {
  gear: {
    guide: "avatar-gear",
    what: <>
      <p>An avatar is the small picture of a character that the client draws, dressed in what the character wears. Players see avatars when the Avatars option is on in Game Options and the avatar files are installed.</p>
      <p>This page lists how the server draws each item on avatars: its shape, material, and colours. The server works out each item's picture from the item's name, description and armour type by fixed rules, so some pictures come out wrong. A wrong picture only changes how the item looks, never what it does in the game.</p>
      <p>Click a picture that looks wrong. Then pick what it should be:</p>
      <ul>
        <li>Shape: the kind of item drawn, such as a helm or a sword.</li>
        <li>Material: what it looks made of.</li>
        <li>Main colour and Trim colour: its two colours.</li>
        <li>Glow: a light around it.</li>
        <li>Mark: spikes, a skull, or a rune drawn on it.</li>
        <li>Held in both hands: for a weapon held with two hands.</li>
      </ul>
      <p>Each list starts with the choice as drawn now. <b><i>This One Is Right</i></b> marks a picture as checked. <b><i>Undo My Fix</i></b> puts back the drawn picture.</p>
      <p><b><i>Show</i></b> picks the pictures you still have to check, the ones you fixed, or all of them. <b><i>Find</i></b> takes an item's name or its number. The number shows under each picture, like #1042.</p>
      <p>When the rest of a section looks right, press <b><i>Mark the Rest as Right</i></b>. It marks only the pictures now on screen that are still to check, in the section you have open, and it asks first. Hover over a picture to see the item's description.</p>
      <p>Your fix is saved at once, into your game data, and players see it after the next restart of the game server.</p>
    </>,
    trouble: <p>If the page says no game data was found, the game data has not been added to this server yet. Add it as in the install steps in the sysop guide, then reload this page.</p>,
  },
} satisfies Record<string, HelpEntry>;

interface Look { slot: string; piece: string; mat: string; main?: string; trim?: string; glow?: string; decal?: string; two?: boolean }
export interface GearItem { id: number; name: string; description: string; look: Look; override?: Partial<Look>; verdict?: "ok" | "fixed" | null }
/** engine admin/gearReview.ts GearReview.list() (GET /api/gear); the route answers `{ configured: false }` until the game data is added. */
interface Catalogue { items: GearItem[]; pieces: Record<string, string[]>; materials: string[]; colours: Record<string, string> }
const isLook: Guard<Look> = shape({ slot: isStr, piece: isStr, mat: isStr, main: opt(isStr), trim: opt(isStr), glow: opt(isStr), decal: opt(isStr), two: opt(isBool) });
const isGearItem: Guard<GearItem> = shape({
  id: isNum, name: isStr, description: isStr, look: isLook,
  override: opt(shape({ slot: opt(isStr), piece: opt(isStr), mat: opt(isStr), main: opt(isStr), trim: opt(isStr), glow: opt(isStr), decal: opt(isStr), two: opt(isBool) })),
  verdict: optNul(lit("ok", "fixed")),
});
const isCatalogue: Guard<Catalogue | { configured: false }> = either(
  shape({ configured: lit(false) }),
  shape({ items: arrOf(isGearItem), pieces: recordOf(arrOf(isStr)), materials: arrOf(isStr), colours: recordOf(isStr) }),
);
type Show = "todo" | "fixed" | "all";
type Form = { piece: string; mat: string; main: string; trim: string; glow: string; decal: string; two: boolean };

export const gearRead = (l: Look) => `${l.piece} · ${l.mat}${l.two ? " · 2H" : ""}`;

/** The items the filters show: a search overrides the slot; then the To check / Fixed / All switch. */
export function visibleGear(items: GearItem[], slot: string | null, show: Show, find: string): GearItem[] {
  const q = find.trim().toLowerCase();
  const num = q.replace(/^#/, ""); // the cards show the number as #1042; accept it typed either way
  return items.filter((it) => (q ? it.name.toLowerCase().includes(q) || String(it.id) === num : it.look.slot === slot)
    && (show === "all" || (show === "fixed" ? it.verdict === "fixed" : !it.verdict)));
}

let cache: Catalogue | null = null;

export default function AvatarGear() {
  const [cat, setCat] = useState<Catalogue | null>(cache);
  const [off, setOff] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [slot, setSlot] = useState<string | null>(null);
  const [show, setShow] = useState<Show>("todo");
  const [find, setFind] = useState("");
  const [stamp, setStamp] = useState(() => Date.now());
  const [editing, setEditing] = useState<GearItem | null>(null);
  const items = cat?.items ?? [];
  const img = (id: number, o?: unknown) => `/api/gear/svg?id=${id}${o ? `&o=${encodeURIComponent(JSON.stringify(o))}` : ""}&t=${stamp}`;

  useEffect(() => {
    if (cache) return;
    void (async () => {
      try {
        const r = await api(isCatalogue, "/api/gear");
        if ("configured" in r) { setOff(true); return; }
        cache = r;
        setCat(r);
      } catch (e) { setFailed(`Could not load the item list. ${errText(e)}`); }
    })();
  }, []);
  const todo = gearTodo(items);
  useEffect(() => { if (cat) setBadge("gear", todo); }, [cat, todo]);

  const slots = useMemo(() => [...new Set(items.map((it) => it.look.slot))], [items]);
  // keep a slot with something left to check when the current one is gone
  const curSlot = slots.includes(slot ?? "") ? slot : (slots.find((s) => items.some((it) => it.look.slot === s && !it.verdict)) ?? slots[0] ?? null);
  const vis = visibleGear(items, curSlot, show, find);

  const replace = (list: GearItem[]) => {
    if (!cat) return;
    cache = { ...cat, items: cat.items.map((x) => list.find((n) => n.id === x.id) ?? x) };
    setCat(cache);
  };
  const post = async (path: string, body: unknown) => {
    try {
      replace([await api(isGearItem, path, body)]);
      setStamp(Date.now());
      setEditing(null);
    } catch (e) { toast(`Could not save the change. ${errText(e)}`, true); }
  };
  const rest = async () => {
    const left = vis.filter((it) => !it.verdict);
    if (!left.length || !await ask(`Mark these ${plural(left.length, "item")} as right?`, { yes: "Mark as Right", kind: "primary" })) return;
    try {
      const r = await api(shape({ items: arrOf(isGearItem) }), "/api/gear/mark", { ids: left.map((it) => it.id) });
      replace(r.items);
    } catch (e) { toast(`Could not mark the items. ${errText(e)}`, true); }
  };

  return (
    <Page title="Avatar Gear" hint={cat ? `${items.length - todo} of ${items.length} checked` : undefined}>
      <Card loading={!cat && !off && !failed} title="Avatar Gear" help={help.gear} about="avatar gear" hint="Checks the look of every worn item and weapon on avatars.">
        {failed && !cat && <p className="error">{failed}</p>}
        {off && <p className="muted">No game data found. Add the game data to this server as in <a href="/guide/#install-data" target="_blank" rel="noreferrer">the install steps</a>, then reload this page.</p>}
        <div className="bar">
          {slots.map((s) => {
            const left = items.filter((it) => it.look.slot === s && !it.verdict).length;
            return <Button key={s} kind={s === curSlot ? "primary" : "plain"} onClick={() => { setSlot(s); setFind(""); }}>{left ? `${s} (${left})` : <>{s} <Icon name="check" size={12} /></>}</Button>;
          })}
        </div>
        <div className="bar">
          <div className="row choice" role="radiogroup" aria-label="Show">
            <span>Show:</span>
            {([["todo", "To check"], ["fixed", "Fixed by you"], ["all", "All"]] as const).map(([v, l]) => (
              <label className="small" key={v}><input type="radio" name="gear-show" checked={show === v} onChange={() => setShow(v)} /> {l}</label>
            ))}
          </div>
          <label className="inline-label">Find <TextInput type="search" className="find" placeholder="Iron Helm" title="An item's name, or its number such as 1042" value={find} onChange={(e) => setFind(e.target.value)} /></label>
          <Button kind="primary" disabled={!vis.some((it) => !it.verdict)} onClick={() => void rest()}>Mark the Rest as Right</Button>
        </div>
        <div className="gear-grid">
          {vis.length ? vis.map((it) => (
            <div key={it.id} className={`gear-cell ${it.verdict ?? ""}`} title={it.description} role="button" tabIndex={0}
              onClick={() => setEditing(it)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setEditing(it); } }}>
              <img src={img(it.id)} alt={it.name} loading="lazy" />
              <div>{it.name}</div>
              <div className="gear-tag">{`#${it.id} · ${gearRead(it.look)}${it.verdict === "fixed" ? " · fixed" : ""}`}{it.verdict === "ok" && <> · <Icon name="check" size={12} /></>}</div>
            </div>
          )) : <p className="muted gear-empty">{show === "todo" ? "Nothing left to check here." : "Nothing here."}</p>}
        </div>
      </Card>
      {editing && cat && <FixDialog item={editing} cat={cat} img={img} onClose={() => setEditing(null)} post={post} />}
    </Page>
  );
}

function FixDialog({ item, cat, img, onClose, post }: {
  item: GearItem; cat: Catalogue; img: (id: number, o?: unknown) => string; onClose: () => void; post: (path: string, body: unknown) => Promise<void>;
}) {
  const o = item.override ?? {};
  const [f, setF] = useState<Form>({
    piece: o.piece ?? "", mat: o.mat ?? "", main: o.main ?? "", trim: o.trim ?? "", glow: o.glow ?? "", decal: o.decal ?? "", two: Boolean(item.look.two),
  });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const body = (): Record<string, string | boolean> => {
    const r: Record<string, string | boolean> = {};
    for (const k of ["piece", "mat", "main", "trim", "glow", "decal"] as const) if (f[k]) r[k] = f[k];
    if (item.look.slot === "weapon" && f.two !== Boolean(item.look.two)) r.two = f.two;
    return r;
  };
  const colours = Object.entries(cat.colours).map(([w, hex]) => [hex, w] as const).filter(([hex], i, a) => a.findIndex(([h]) => h === hex) === i);
  const asDrawn = (k: "main" | "trim" | "glow") => {
    const now = Object.entries(cat.colours).find(([, h]) => h === item.look[k])?.[0] ?? (item.look[k] ? "its material's colour" : "none");
    return `As Drawn: ${now}`;
  };
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const pick = (k: "main" | "trim" | "glow", label: string) => (
    <label>{label} <select className="in" value={f[k]} onChange={set(k)}>
      <option value="">{asDrawn(k)}</option>
      {colours.map(([hex, w]) => <option key={hex} value={hex}>{w}</option>)}
    </select></label>
  );
  const preview = body();
  return (
    <div className="gear-fix" role="dialog" aria-modal="true" aria-labelledby="gf-name" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="card">
        <h2 id="gf-name">{`#${item.id} ${item.name}`}</h2>
        <div className="gear-fix-body">
          <div className="gear-pair">
            <figure><img src={img(item.id)} alt="As the rules draw it" /><figcaption className="small muted">Now</figcaption></figure>
            <figure><img src={img(item.id, Object.keys(preview).length ? preview : undefined)} alt="With your fix" /><figcaption className="small muted">With your fix</figcaption></figure>
          </div>
          <div className="gear-fields">
            <p className="small muted">{item.description || "No description"}</p>
            <label>Shape <select className="in" value={f.piece} onChange={set("piece")}>
              <option value="">{`As Drawn: ${item.look.piece}`}</option>
              {(cat.pieces[item.look.slot] ?? []).map((p) => <option key={p} value={p}>{p}</option>)}
            </select></label>
            <label>Material <select className="in" value={f.mat} onChange={set("mat")}>
              <option value="">{`As Drawn: ${item.look.mat}`}</option>
              {cat.materials.map((m) => <option key={m} value={m}>{m}</option>)}
            </select></label>
            {pick("main", "Main colour")}
            {pick("trim", "Trim colour")}
            {pick("glow", "Glow")}
            <label>Mark <select className="in" value={f.decal} onChange={set("decal")}>
              <option value="">As Drawn</option><option value="spike">Spikes</option><option value="skull">Skull</option><option value="rune">Rune</option>
            </select></label>
            {item.look.slot === "weapon" && <label><input type="checkbox" checked={f.two} onChange={(e) => setF((x) => ({ ...x, two: e.target.checked }))} /> Held in both hands</label>}
          </div>
        </div>
        <div className="row">
          <Button kind="primary" onClick={() => {
            const b = body();
            if (!Object.keys(b).length) { toast("Pick what should change first, or press This One Is Right.", true); return; }
            void post("/api/gear/fix", { id: item.id, override: b });
          }}>Save Fix</Button>
          <Button onClick={() => void post("/api/gear/mark", { id: item.id, verdict: "ok" })}>This One Is Right</Button>
          <Button disabled={!item.override} onClick={() => void post("/api/gear/fix", { id: item.id, override: null })}>Undo My Fix</Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </section>
    </div>
  );
}
