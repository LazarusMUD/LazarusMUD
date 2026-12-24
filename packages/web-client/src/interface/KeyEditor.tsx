import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useEscapeLayer } from "../components/escapeLayer.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { ITEM_VERBS } from "@lazarus/automation/model/actions/catalog";
import { hereList } from "@lazarus/automation/model/occupants";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { COMMAND_MAX, LABEL_MAX, ownerOf } from "../actions/layout.js";
import { setList, setSlot, slotKind, SEQUENCE_MAX, type Bars, type BarSlot, type SlotAt, type SpellOn } from "./bars.js";
import { findChoices, keyChoices, pickOnto, TAB_NAMES, typedSlot, type KeyChoice, type Tab } from "./keyChoices.js";
import { castsOnChoices, relabel, SPELL_ON_NAMES } from "./slotKinds.js";
import { slotIcon, type WorldSpellIcons } from "./spellIcons/slotIcon.js";
import { PICKABLE, type GlyphId } from "./spellIcons/glyphs.js";
import { KeyFace } from "./spellIcons/KeyFace.js";
import { Icon } from "../components/Icon.js";
import { useScreenSocket } from "./screen.js";
import { useQuery } from "./useQuery.js";
import { useTrip } from "./tripContext.js";
import { chooseHelp, helpCandidates, setHelp, useHelp } from "./helpTarget.js";

/**
 * SYS-platform-beta/v15-slot-editor-redesign (Action Bar v2 P1, owner s756 pick A "pick from a list"): clicking an empty slot
 * (Bars unlocked) opens a list of everything that can go there, with its icon: this character's spells, the items in their
 * pack, game actions, screens, travel, Bar Sets, a typed line or a sequence. One click makes the key, saved at once, and the
 * key's card shows the filled-in label and icon, plus who a spell casts on. Nothing waits on a Save: Done, Esc, Lock Bars or
 * another slot never throw work away (the five losses of the old form, U.md s755). A typed line saves as it is typed.
 *
 * A label or icon the player set stays theirs when the pick changes (`labelSet`, `relabel`); "Use Filled-In Label" puts the
 * filled-in label back. Buttons are full size, with no primary here (the window's Done is the one primary).
 */

interface EditorEnv {
  state: GameState;
  bars: Bars;
  update(next: Bars): void;
  setEditing(at: SlotAt | null): void;
  /** The icons the world's spells name (client-spell-icon-from-world); null until loaded or when none. */
  worldIcons?: WorldSpellIcons | null;
}

export function KeyEditor({ at, env, slotName }: { at: SlotAt; env: EditorEnv; slotName: string }) {
  const current = env.bars.bars.find((b) => b.id === at.bar)?.slots[at.index] ?? null;
  const [picking, setPicking] = useState(current === null);
  const put = (next: BarSlot | null) => env.update(setSlot(env.bars, at, next));
  const close = () => env.setEditing(null);
  // Esc closes the key editor only (a Settings window around it stays), wherever focus is: WebKit leaves focus on the page after
  // a click on a slot, so a keydown read here alone missed it (owner s803; escapeLayer.ts).
  const escRef = useRef<HTMLElement>(null);
  useEscapeLayer(close, { ref: escRef });
  return (
    <section ref={escRef} className="lz-key-edit" aria-label={`${slotName}: what this key does`}>
      <div className="lz-key-head">
        <span className="lz-key-title">{slotName}</span>
        <button type="button" className="lz-key-btn lz-key-x" aria-label="Close" onClick={close}><Icon name="x" size={16} /></button>
      </div>
      {picking || !current
        ? <KeyPicker before={current} env={env} put={put} onPicked={() => setPicking(false)} />
        : <KeyCard key={slotKind(current)} slot={current} env={env} put={put} onRepick={() => setPicking(true)} onEmpty={() => { put(null); close(); }} />}
    </section>
  );
}

function ChoiceTile({ slot, state, world }: { slot: BarSlot; state: GameState; world?: WorldSpellIcons | null }) {
  const face = slotIcon(slot, state.spells, null, world ?? null);
  if (!face) return <KeyFace glyph="line" fx="act" />;
  return <KeyFace glyph={face.glyph} fx={face.fx} />;
}

function KeyPicker({ before, env, put, onPicked }: { before: BarSlot | null; env: EditorEnv; put(next: BarSlot | null): void; onPicked(): void }) {
  const { state, bars } = env;
  const travel = useTrip();
  useQuery(useScreenSocket(), "pack");
  const all = useMemo(() => keyChoices(state, travel?.choices ?? [], bars), [state, travel, bars]);
  const tabs = (Object.keys(TAB_NAMES) as Tab[]).filter((t) => t === "line" || t === "sequence" || all.some((c) => c.tab === t));
  const [tab, setTab] = useState<Tab>(() => (before ? tabOf(before) : tabs[0]!));
  const [query, setQuery] = useState("");
  const found = findChoices(all, query);
  const shown = query.trim() ? found : all.filter((c) => c.tab === tab);
  const sets = setList(bars);
  const pick = (c: KeyChoice) => { put(pickOnto(before, c.slot, sets)); onPicked(); };
  return (
    <div className="lz-key-pick">
      <input
        className="lz-key-search"
        type="search"
        aria-label="Find a spell, item or action"
        placeholder="Find a spell, item or action…"
        value={query}
        // cap: budget search text of 40 characters, longer than any spell, item or action name the list shows; a taste limit
        maxLength={40}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && found[0]) { e.preventDefault(); pick(found[0]); } }}
      />
      {!query.trim() && (
        <div className="lz-key-tabs" role="tablist" aria-label="What to put on the key">
          {tabs.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className="lz-key-tab" onClick={() => setTab(t)}>{TAB_NAMES[t]}</button>
          ))}
        </div>
      )}
      {!query.trim() && tab === "line" ? (
        <TypedLine kind="line" before={before} put={put} sets={sets} />
      ) : !query.trim() && tab === "sequence" ? (
        <TypedLine kind="sequence" before={before} put={put} sets={sets} />
      ) : shown.length > 0 ? (
        <div className="lz-key-choices">
          {shown.map((c) => (
            <button key={c.id} type="button" className="lz-key-choice" onClick={() => pick(c)}>
              <ChoiceTile slot={c.slot} state={state} world={env.worldIcons} />
              <span className="lz-key-choice-words"><span>{c.title}</span><small>{c.sub}</small></span>
            </button>
          ))}
        </div>
      ) : (
        <p className="hint">{query.trim() ? "No matches" : emptyTab(tab)}</p>
      )}
    </div>
  );
}

const tabOf = (s: BarSlot): Tab => {
  const k = slotKind(s);
  return k === "spell" ? "spells" : k === "item" ? "items" : k === "screen" ? "screens" : k === "travel" ? "travel" : k === "set" ? "sets" : k === "line" ? "line" : k === "sequence" ? "sequence" : "actions";
};

const emptyTab = (t: Tab): ReactNode =>
  t === "spells" ? "" : t === "items" ? "" : t === "travel" ? <>Pin a place or loop in <b>Travel</b></> : "";

/**
 * A Typed Line or Sequence, saved as it is typed (so Done or Esc keep it); emptied, the slot goes back to what it held when
 * the list opened.
 */
function TypedLine({ kind, before, put, sets }: { kind: "line" | "sequence"; before: BarSlot | null; put(next: BarSlot | null): void; sets: readonly { id: string; name: string }[] }) {
  const original = useRef(before);
  const [text, setText] = useState(() => (before && slotKind(before) === kind ? (kind === "line" ? (before as { line: string }).line : (before as { lines: string[] }).lines.join("\n")) : ""));
  const change = (v: string) => {
    setText(v);
    const made = typedSlot(kind, v);
    put(made ? pickOnto(original.current, made, sets) : original.current);
  };
  return kind === "line" ? (
    <div className="lz-key-field">
      <label className="lz-key-field">Sends
        <input value={text} maxLength={COMMAND_MAX} onChange={(e) => change(e.target.value)} autoComplete="off" spellCheck={false} autoFocus placeholder="Type a command" />
      </label>
      <span className="hint"><code>{"{target}"}</code>: the monster you attack</span>
    </div>
  ) : (
    <label className="lz-key-field">Sends, one per line (up to {SEQUENCE_MAX})
      <textarea aria-label="Lines" value={text} rows={3} onChange={(e) => change(e.target.value)} autoComplete="off" spellCheck={false} autoFocus />
    </label>
  );
}

/** What the filled-in label comes from, in the player's words. */
const FROM: Record<string, string> = { spell: "from the spell", item: "from the item", line: "from the line", sequence: "from the lines" };

function KeyCard({ slot, env, put, onRepick, onEmpty }: { slot: BarSlot; env: EditorEnv; put(next: BarSlot | null): void; onRepick(): void; onEmpty(): void }) {
  const { state, bars } = env;
  const sets = setList(bars);
  const face = slotIcon(slot, state.spells, null, env.worldIcons ?? null);
  const known = slot.kind === "spell" ? state.spells?.find((s) => s.short.toLowerCase() === slot.spell.toLowerCase()) ?? null : null;
  const [label, setLabel] = useState(slot.label);
  useEffect(() => setLabel(slot.label), [slot.label]);
  const [icons, setIcons] = useState(false);
  const labelId = useId();
  const kind = slotKind(slot);
  const title = known?.name ?? (face?.full || slot.label);
  return (
    <div className="lz-key-card">
      <div className="lz-key-row">
        {face && <KeyFace glyph={face.glyph} fx={face.fx} className="big" />}
        <span><b>{title}</b><br /><span className="hint" role="status">Saved</span></span>
      </div>
      <div className="lz-key-field">
        <label htmlFor={labelId}>Label</label>
        <span className="lz-key-inline">
          <input
            id={labelId}
            value={label}
            maxLength={LABEL_MAX}
            autoComplete="off"
            onChange={(e) => {
              setLabel(e.target.value);
              const v = e.target.value.trim();
              if (v) put({ ...slot, label: v, labelSet: true });
            }}
          />
          {slot.labelSet
            ? <button type="button" className="lz-key-btn" onClick={() => { const { labelSet: _, ...rest } = slot; put(relabel(rest as BarSlot, sets)); }}>Use Filled-In Label</button>
            : <span className="lz-key-auto">{FROM[kind] ?? "filled in"}</span>}
        </span>
      </div>
      {slot.kind === "item" && (
        <fieldset className="lz-key-verbs">
          <legend>Does</legend>
          {ITEM_VERBS.map((v) => (
            <label key={v.command} className="lz-key-verb"><input type="radio" name="key-verb" checked={slot.verb === v.command} onChange={() => put(relabel({ ...slot, verb: v.command }, sets))} />{v.label}</label>
          ))}
        </fieldset>
      )}
      {(kind === "line" || kind === "sequence") && <TypedLine key={kind} kind={kind as "line" | "sequence"} before={slot} put={put} sets={sets} />}
      {slot.kind === "spell" && known && <CastsOn slot={slot} known={known} state={state} put={put} />}
      {kind !== "set" && (
        <div className="lz-key-field">Icon
          <span className="lz-key-inline">
            <span>{slot.icon ? PICKABLE.find((p) => p.glyph === slot.icon)?.name ?? "Your choice" : `The ${kind === "spell" ? "spell" : kind === "item" ? "item" : "key"}'s own`}</span>
            <button type="button" className="lz-key-btn" aria-expanded={icons} onClick={() => setIcons(!icons)}>{icons ? "Close" : "Edit Icon"}</button>
          </span>
          {icons && <IconPicker value={slot.icon ?? ""} onChange={(icon) => { const { icon: _, ...rest } = slot; put(icon ? { ...rest, icon } as BarSlot : rest as BarSlot); }} />}
        </div>
      )}
      <div className="lz-key-foot">
        <button type="button" className="lz-key-btn" onClick={onRepick}>Change Key…</button>
        <button type="button" className="lz-key-btn" onClick={onEmpty}>Clear Slot</button>
      </div>
    </div>
  );
}

/**
 * A Spell key's Target (owner s756; "Casts on" until s758): the choices the spell's own target data allows (`castsOnChoices`). "Help Target"
 * lists the party right here so one can be picked; "A player you name" takes a name.
 */
function CastsOn({ slot, known, state, put }: { slot: Extract<BarSlot, { kind: "spell" }>; known: NonNullable<GameState["spells"]>[number]; state: GameState; put(next: BarSlot): void }) {
  const c = castsOnChoices(known);
  const owner = ownerOf(state.characterName ?? "");
  const help = useHelp(owner);
  const [who, setWho] = useState(slot.who ?? "");
  if ("fixed" in c) return <div className="lz-key-field">Target <span className="lz-key-fixed">{c.fixed}</span></div>;
  const on = slot.on && c.choices.includes(slot.on) ? slot.on : c.filled;
  const members = helpCandidates(state.party, state.characterName ?? "");
  // The Help Target set from Here (a name's ring) is offered too, though not in the party.
  const party = help.name && !members.some((n) => n.toLowerCase() === help.name!.toLowerCase()) ? [help.name, ...members] : members;
  const choose = (next: SpellOn) => {
    const { on: _o, who: _w, ...rest } = slot;
    put(next === c.filled ? rest : next === "name" ? (who.trim() ? { ...rest, on: next, who: who.trim() } : { ...rest, on: next }) : { ...rest, on: next });
  };
  return (
    <div className="lz-key-field">
      <label className="lz-key-field">Target
        <select aria-label="Target" value={on} onChange={(e) => choose(e.target.value as SpellOn)}>
          {c.choices.map((x) => <option key={x} value={x}>{SPELL_ON_NAMES[x]}</option>)}
        </select>
      </label>
      {on === "help" && (party.length > 0 ? (
        <span className="lz-key-inline" role="group" aria-label="Your Help Target">
          {party.map((n) => (
            <button key={n} type="button" className="lz-key-btn" aria-pressed={help.name?.toLowerCase() === n.toLowerCase()} onClick={() => setHelp(owner, chooseHelp(n, hereList(state).players, gameNow()))}>{n}</button>
          ))}
        </span>
      ) : <span className="hint">No party: casts on you</span>)}
      {on === "name" && (
        <label className="lz-key-field">Player
          <input
            value={who}
            maxLength={COMMAND_MAX}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setWho(e.target.value);
              const v = e.target.value.trim().split(/\s+/)[0] ?? "";
              const { who: _w, ...rest } = slot;
              put(v ? { ...rest, on: "name" as const, who: v } : { ...rest, on: "name" as const });
            }}
          />
        </label>
      )}
    </div>
  );
}

/**
 * v15-spell-icons: the icon picker. "Its Own" keeps the slot's own icon (a spell's reviewed one, an action's glyph); a pick
 * changes only the drawing and its colour. A radio group: arrow keys move, the name is each choice's label.
 */
function IconPicker({ value, onChange }: { value: GlyphId | ""; onChange(icon: GlyphId | ""): void }) {
  return (
    <fieldset className="lz-icon-pick">
      <legend className="lz-sr">Icon</legend>
      <label className="lz-icon-own"><input type="radio" name="slot-icon" checked={value === ""} onChange={() => onChange("")} />Its Own</label>
      {PICKABLE.map((p) => (
        <label key={p.glyph} title={p.name} className="lz-icon-choice">
          <input type="radio" name="slot-icon" checked={value === p.glyph} onChange={() => onChange(p.glyph)} aria-label={p.name} />
          <KeyFace glyph={p.glyph} fx={p.fx} />
        </label>
      ))}
    </fieldset>
  );
}

