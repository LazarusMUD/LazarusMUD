// The "Test Tools" section of one character (SYS-platform-beta/console-test-tools, owner approved the Tabs layout s854): move it, give
// it an item, teach it a spell, set its stats, spawn a monster. Nothing is read until the section is open. The engine decides what is refused; a refusal shows under
// the button, as every action's result does.
import { useEffect, useState, type ReactNode } from "react";
import { useLoad } from "../../app/useLoad";
import { ActionButton, ask, Field, NumberInput, Select, Skeleton, Sub, TextInput } from "../../kit";
import { runLive, type Say } from "../../lib/actions";
import { errText } from "../../lib/api";
import { sentenceAnswer } from "../../lib/words";
import { findThings, showCharacter, wholeNumber, type Found, type Hit, type Shown, type ThingKind } from "../../lib/test-tools";

type Tool = "move" | "items" | "spells" | "stats" | "monster";
/** How long typing rests before a search is sent. */
// cap: engineering one search per pause, not per key
const SEARCH_WAIT_MS = 250;

/** The matches of a typed text, read after a pause; null while there is nothing to show yet. */
function useFound(name: string, kind: ThingKind | "room", text: string): { found: Found | null; error: string } {
  const [got, setGot] = useState<{ text: string; found: Found | null; error: string }>({ text: "", found: null, error: "" });
  useEffect(() => {
    if (!text.trim()) return;
    let alive = true;
    const t = setTimeout(() => {
      findThings(name, kind, text).then(
        (found) => { if (alive) setGot({ text, found, error: "" }); },
        (e: unknown) => { if (alive) setGot({ text, found: null, error: errText(e) }); });
    }, SEARCH_WAIT_MS);
    return () => { alive = false; clearTimeout(t); };
  }, [name, kind, text]);
  // an older text's matches stay up while the next search runs, but never once the box is empty
  return text.trim() ? got : { found: null, error: "" };
}

const Rows = ({ rows, none }: { rows: [string, string][]; none: string }) => (rows.length
  ? <ul className="tt-have">{rows.map(([n, v], i) => <li key={i}><span>{n}</span><span className="muted small">{v}</span></li>)}</ul>
  : <p className="muted small">{none}</p>);

/** Type part of a name, press one in the list. */
function Pick({ name, kind, what, example, value, onPick }: { name: string; kind: ThingKind; what: string; example: string; value: Hit | null; onPick: (t: Hit | null) => void }) {
  const [text, setText] = useState("");
  const { found, error } = useFound(name, kind, value ? "" : text);
  return (
    <div className="tt-pick">
      <TextInput value={text} maxLength={60} /* cap: input a typed part of a name */ placeholder={example} aria-label={`${what} name`} autoComplete="off" onChange={(e) => { setText(e.target.value); onPick(null); }} />
      {error && <span className="hint bad">{error}</span>}
      {found && (
        <ul className="md-rows" aria-label={`${what}s`}>
          {found.hits.length === 0 && <li className="muted small">{`No ${what.toLowerCase()} matches.`}</li>}
          {found.hits.map((t) => (
            <li key={t.id}><a href="#" onClick={(e) => { e.preventDefault(); onPick(t); setText(t.name); }}>
              <span className="md-name">{t.name}</span><span className="muted small">{t.line}</span>
            </a></li>
          ))}
          {found.more && <li className="muted small">There are more, so type more of the name.</li>}
        </ul>
      )}
      {value && <span className="hint">{value.line}{value.note && <><br />{value.note}</>}</span>}
    </div>
  );
}

/** A change that leaves the edited mark asks first; a character that already has it has nothing more to lose, so it is not asked again. */
const mayMark = async (name: string, marked: boolean, does: string, yes: string): Promise<boolean> => marked || ask(
  <>{does} marks {name} as edited. Players see "Immortal" when they look at {name}, and EDITED on the player list and rankings. The mark stays until the player starts a new character.</>,
  { title: `Mark ${name} as edited?`, yes, kind: "primary" });

interface PaneProps { full: string; name: string; now: Shown; online: boolean; done: () => void }

/** A map and a room number typed by hand: the two boxes, the room as "1/214" ("" until both are numbers), and its name once the engine knows it. */
function useTypedRoom(full: string, startMap: number, on: boolean): { typed: string; title: string; boxes: ReactNode } {
  const [map, setMap] = useState(String(startMap));
  const [room, setRoom] = useState("");
  const typed = wholeNumber(map) && wholeNumber(room) ? `${wholeNumber(map)}/${wholeNumber(room)}` : "";
  const hit = useFound(full, "room", on ? typed : "").found?.hits[0];
  return {
    typed,
    title: hit?.line === `Map ${typed.replace("/", " room ")}` ? hit.name : "", // an older number's answer is not this room's name
    boxes: (
      <div className="actions">
        <NumberInput before="Map" min={1} /* cap: input map numbers start at 1 */ placeholder="1" aria-label="Map number" value={map} onChange={(e) => setMap(e.target.value)} />
        <NumberInput before="Room" min={1} /* cap: input room numbers start at 1 */ placeholder="214" aria-label="Room number" value={room} onChange={(e) => setRoom(e.target.value)} />
      </div>
    ),
  };
}
const NO_ROOM = "Enter a map and a room number, like 1 and 214.";

function Move({ full, name, now, online, done }: PaneProps) {
  const [place, setPlace] = useState("");
  const { typed, title, boxes } = useTypedRoom(full, now.map, !place);
  const picked = now.places.find((p) => `${p.map}/${p.room}` === place);
  const hint = picked ? [picked.name === picked.title ? "" : `${picked.name}.`, picked.hint].filter(Boolean).join(" ") : title;
  const run = async (say: Say) => {
    const to = place || typed;
    if (!to) return say(NO_ROOM, "err");
    const [m, r] = to.split("/") as [string, string];
    if (online) {
      let there: string | undefined;
      try { there = (await findThings(full, "room", to)).hits[0]?.name; } catch (e) { return say(errText(e), "err"); }
      if (!there) return say(`Map ${m} has no room ${r}.`, "err");
      if (!await ask(<>{name} is playing now and will be moved to {there} immediately. If {name} is using Travel, resting, or hiding, that stops. If {name} is in a party or dragging someone, that ends too.</>,
        { title: `Move ${name}?`, yes: "Move", kind: "primary" })) return;
    }
    await runLive("Move", ["test-tools", "move", full, m, r], say);
    done();
  };
  return (
    <>
      <p className="small muted">{name} is in {now.roomName ? `${now.roomName}, ` : ""}map {now.map} room {now.room}.</p>
      <Field label="Destination" hint={hint || undefined}>
        <Select aria-label="Destination" value={place} onChange={(e) => setPlace(e.target.value)}>
          <option value="">Map and Room Number</option>
          {now.places.map((p) => <option key={p.title} value={`${p.map}/${p.room}`}>{p.title}</option>)}
        </Select>
        {!place && boxes}
      </Field>
      <ActionButton kind="primary" run={run}>Move {name}</ActionButton>
    </>
  );
}

function Items({ full, name, now, done }: PaneProps) {
  const [item, setItem] = useState<Hit | null>(null);
  const [count, setCount] = useState("1");
  const run = async (say: Say) => {
    if (!item) return say("Pick an item from the list.", "err");
    const n = wholeNumber(count);
    if (n === null || n > 100) return say("Quantity must be a whole number from 1 to 100.", "err");
    if (!await mayMark(name, now.marked, "Giving an item", "Give Item")) return;
    await runLive("Give Item", ["test-tools", "give", full, String(item.id), String(n)], say);
    done();
  };
  return (
    <>
      <Field label="Item"><Pick name={full} kind="item" what="Item" example="lantern" value={item} onPick={setItem} /></Field>
      <Field label="Quantity"><NumberInput min={1} max={100} /* cap: input the pack holds 100 items */ placeholder="1" aria-label="Quantity" value={count} onChange={(e) => setCount(e.target.value)} /></Field>
      <ActionButton kind="primary" run={run}>Give Item</ActionButton>
      <Sub>Carried by {name}</Sub>
      <p className="small muted">Weight {now.weight} of {now.maxWeight}</p>
      <Rows rows={now.carried.map((t) => [t.name, [t.note, t.count > 1 ? String(t.count) : ""].filter(Boolean).join(" · ")])} none="Nothing." />
    </>
  );
}

function Spells({ full, name, now, done }: PaneProps) {
  const [spell, setSpell] = useState<Hit | null>(null);
  const run = async (say: Say) => {
    if (!spell) return say("Pick a spell from the list.", "err");
    if (!await mayMark(name, now.marked, "Teaching a spell", "Teach Spell")) return;
    await runLive("Teach Spell", ["test-tools", "teach", full, String(spell.id)], say);
    done();
  };
  return (
    <>
      <Field label="Spell"><Pick name={full} kind="spell" what="Spell" example="frost" value={spell} onPick={setSpell} /></Field>
      <ActionButton kind="primary" run={run}>Teach Spell</ActionButton>
      <Sub>Spells {name} Knows</Sub>
      <Rows rows={now.spells.map((s) => [s.name, `level ${s.level}`])} none="None." />
    </>
  );
}

/** The boxes hold what the character has now; only the ones typed in are sent, so a value the game changed meanwhile is left alone. */
function Stats({ full, name, now, done }: PaneProps) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const run = async (say: Say) => {
    const changed = now.stats.filter((s) => typed[s.field] !== undefined && typed[s.field]!.trim() !== String(s.value));
    if (!changed.length) return say("Nothing has changed.", "err");
    const bad = changed.find((s) => !/^-?\d{1,9}$/.test(typed[s.field]!.trim()));
    if (bad) return say(`${bad.label} must be a whole number from ${bad.min} to ${bad.max}.`, "err");
    // the engine refuses these too; here it saves a question about the mark for a save that can't happen
    const out = changed.find((s) => Number(typed[s.field]) < s.min || Number(typed[s.field]) > s.max);
    if (out) return say(`${out.label} must be from ${out.min} to ${out.max}.`, "err");
    if (!await mayMark(name, now.marked, "Changing stats, mana, or evil points", "Save Stats")) return;
    const r = await runLive("Save Stats", ["test-tools", "set", full, ...changed.flatMap((s) => [s.field, typed[s.field]!.trim()])], say);
    if (sentenceAnswer("test-tools", r)?.ok) setTyped({});
    done();
  };
  return (
    <>
      <p className="small muted">These are {name}'s values now. Change any of them, then save.</p>
      <div className="tt-stats">
        {now.stats.map((s) => (
          <label key={s.field}><span>{s.label}</span>
            <NumberInput min={s.min} max={s.max} placeholder="50" value={typed[s.field] ?? String(s.value)} onChange={(e) => setTyped((t) => ({ ...t, [s.field]: e.target.value }))} />
          </label>
        ))}
      </div>
      <ActionButton kind="primary" run={run}>Save Stats</ActionButton>
      <Sub>Abilities</Sub>
      <p className="small muted">These come from race, class, gear, spells, and quests. You can't change them here.</p>
      <Rows rows={now.abilities.map((a) => [a.name, a.value ? String(a.value) : ""])} none="None." />
    </>
  );
}

function Monster({ full, name, now, done }: PaneProps) {
  const [monster, setMonster] = useState<Hit | null>(null);
  const [where, setWhere] = useState<"here" | "number">("here");
  const { typed, title, boxes } = useTypedRoom(full, now.map, where === "number");
  const room = where === "here" ? now.roomName || `Map ${now.map} room ${now.room}` : title;
  const run = async (say: Say) => {
    if (!monster) return say("Pick a monster from the list.", "err");
    let to = typed;
    if (where === "here") {
      // the player may have walked on, or left, since this section was read
      let at: Shown;
      try { at = await showCharacter(full); } catch (e) { return say(errText(e), "err"); }
      if (!at.online) return say(`${name} is offline. Pick a room by number, or wait until ${name} signs in.`, "err");
      to = `${at.map}/${at.room}`;
    }
    if (!to) return say(NO_ROOM, "err");
    await runLive("Spawn Monster", ["spawn", String(monster.id), ...to.split("/")], say);
    done();
  };
  return (
    <>
      <Field label="Monster"><Pick name={full} kind="monster" what="Monster" example="troll" value={monster} onPick={setMonster} /></Field>
      <Field label="Room" hint={room ? `${room}. The monster may attack anyone there.` : undefined}>
        <Select aria-label="Room" value={where} onChange={(e) => setWhere(e.target.value as "here" | "number")}>
          <option value="here">{name}'s Room</option>
          <option value="number">Map and Room Number</option>
        </Select>
        {where === "number" && boxes}
      </Field>
      <ActionButton kind="primary" run={run}>Spawn Monster</ActionButton>
      <p className="small muted">A spawned monster is saved like any other monster, so it is still there after a restart.</p>
    </>
  );
}

const TOOLS: { id: Tool; tab: string; pane: (p: PaneProps) => ReactNode }[] = [
  { id: "move", tab: "Move", pane: (p) => <Move {...p} /> },
  { id: "items", tab: "Items", pane: (p) => <Items {...p} /> },
  { id: "spells", tab: "Spells", pane: (p) => <Spells {...p} /> },
  { id: "stats", tab: "Stats", pane: (p) => <Stats {...p} /> },
  { id: "monster", tab: "Monster", pane: (p) => <Monster {...p} /> },
];

function Open({ full, name, online, after }: { full: string; name: string; online: boolean; after: () => void }) {
  const [tool, setTool] = useState<Tool>("move");
  const { data: now, error, reload } = useLoad(() => showCharacter(full), [full]);
  if (!now) return error ? <p className="small bad">{error}</p> : <Skeleton />;
  const props: PaneProps = { full, name, now, online, done: () => { void reload(); after(); } };
  return (
    <>
      {!online && <p className="small">{name} is offline. Changes are saved and show at the next sign-in.</p>}
      <p className="small muted">{now.marked ? "Marked as edited. The mark stays until the player starts a new character." : `Items, spells, and stats mark ${name} as edited. Moving ${name} and spawning a monster do not.`}</p>
      <div className="tabs tt-tabs" role="tablist" aria-label={`Test tools for ${name}`}>
        {TOOLS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={t.id === tool} className={t.id === tool ? "on" : undefined} onClick={() => setTool(t.id)}>{t.tab}</button>)}
      </div>
      {/* every pane stays mounted, so a typed name or an action's answer is still there after a look at another tab */}
      {TOOLS.map((t) => <div key={t.id} className="tt-pane" role="tabpanel" aria-label={t.tab} hidden={t.id !== tool}>{t.pane(props)}</div>)}
    </>
  );
}

/** `full` is the character's whole name, which the engine finds it by; the words use the given name, as the game does. */
export function TestTools({ full, online, after }: { full: string; online: boolean; after: () => void }) {
  const [open, setOpen] = useState(false);
  const name = full.split(" ")[0]!;
  return (
    <details className="day tt" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><b>Test Tools</b> <span className="muted small">Move {name}, give items, teach spells, set stats, spawn monsters</span></summary>
      {open && <div className="tt-body"><Open full={full} name={name} online={online} after={after} /></div>}
    </details>
  );
}
