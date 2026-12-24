import { useEffect, useId, useRef, useState } from "react";
import { useEscapeLayer } from "./escapeLayer.js";
import { Icon } from "./Icon.js";
import { ACTIONS, CLIENT_ACTIONS } from "@lazarus/automation/model/actions/catalog";
import {
  cleanLine, COMMAND_MAX, DEFAULT_ACTION_LAYOUT, isActionHidden, LABEL_MAX, moveTo, nextCustomId, orderedIds, setActionShown,
  type ActionLayout,
} from "../actions/layout.js";
import { bareAttack, TARGET_TOKEN } from "../keybinds/bindings.js";
import type { KnownSpell } from "@lazarus/automation/model/stream/game-state";

interface ActionsEditorProps {
  layout: ActionLayout;
  onChange: (next: ActionLayout) => void;
  /** The character's known spells; null until the game has listed them. */
  spells: readonly KnownSpell[] | null;
  onClose: () => void;
  /** Drawn as a place inside the one Settings window (v15-settings-one-window): no overlay, title or Done of its own. */
  bare?: boolean;
}

/** When a built-in button shows at all (catalog `requires` / `when`): the editor lists them all. */
const SHOWS_WHEN: Record<string, string> = {
  stealth: "Stealth classes only",
  spells: "Casters only",
  picklock: "Pick-lock classes only",
  coinsOnGround: "Shows when coins are on the floor",
  monsterHere: "Shows when a monster is here",
};

/** The client buttons' hints. */
const CLIENT_HINT: Record<string, string> = { nextchar: "With two or more characters on", stepback: "After your first move" };

/** A real checkbox (keyboard, screen readers) drawn as a track and knob in `layout.css`. */
function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <span className="sw">
      <input type="checkbox" role="switch" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
    </span>
  );
}

/** How the Spells button casts it (the same split as `spellButtons`). */
function spellAimText(s: KnownSpell): string {
  if (s.attack === "room") return "cast at the room";
  const selfCast = s.selfCast ?? s.attack !== "monster";
  const onMonster = s.onMonster ?? s.attack === "monster";
  if (s.attack === "monster" || (onMonster && !selfCast)) return "cast at the monster";
  if (selfCast) return s.onUser ? "on you, or tap who" : "on you";
  return s.onUser ? "tap who" : "needs a target: type it";
}

/**
 * Settings → Actions (`SYS-platform-beta/client-actions-editor`, owner question #7): reorder the Actions buttons (drag or ↑/↓), hide
 * built-ins, add buttons that send one command line, and pick which known spells the Spells group shows. Saved per
 * character as it changes. Bound keys are off while it is open (CharacterView), so typing here never reaches the game.
 */
export function ActionsEditor({ layout, onChange, spells, onClose, bare = false }: ActionsEditorProps) {
  const titleId = useId();
  const doneRef = useRef<HTMLButtonElement>(null);
  const [label, setLabel] = useState("");
  const [command, setCommand] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  useEffect(() => {
    if (!bare) doneRef.current?.focus();
  }, [bare]);

  const ids = orderedIds(layout);
  const builtIn = new Map(ACTIONS.map((a) => [a.id, a]));
  const clientDef = new Map(CLIENT_ACTIONS.map((a) => [a.id, a]));
  const custom = new Map(layout.custom.map((c) => [c.id, c]));
  const hiddenSpells = new Set(layout.hiddenSpells);
  const toggle = (list: string[], id: string, on: boolean) => (on ? list.filter((x) => x !== id) : [...list, id]);

  const add = () => {
    const l = cleanLine(label, LABEL_MAX);
    const c = cleanLine(command, COMMAND_MAX);
    if (!l || !c) return;
    const id = nextCustomId(layout);
    onChange({ ...layout, custom: [...layout.custom, { id, label: l, command: c }], order: [...ids, id] });
    setLabel("");
    setCommand("");
    setAdding(false);
  };
  const setCustom = (id: string, change: { label?: string; command?: string }) =>
    onChange({ ...layout, custom: layout.custom.map((c) => (c.id === id ? { ...c, ...change } : c)) });
  const removeCustom = (id: string) => onChange({
    ...layout,
    custom: layout.custom.filter((c) => c.id !== id),
    order: layout.order.filter((x) => x !== id),
    hidden: layout.hidden.filter((x) => x !== id),
  });
  // Edits keep the typed text; an emptied field takes back its last good value when the row closes.
  const closeEdit = () => {
    if (editing) {
      const c = custom.get(editing);
      if (c) setCustom(editing, { label: cleanLine(c.label, LABEL_MAX) || "Button", command: cleanLine(c.command, COMMAND_MAX) || "l" });
    }
    setEditing(null);
  };

  const section = (members: readonly string[]) => ids.filter((id) => members.includes(id));
  // v15-shop-button: Shop is a Lazarus key (a bar's Game Action), so this editor (Original's Actions panel) doesn't list it.
  const gameIds = section(ACTIONS.filter((a) => a.id !== "shop").map((a) => a.id));
  const clientIds = section(CLIENT_ACTIONS.map((a) => a.id));
  const customIds = section(layout.custom.map((c) => c.id));

  /** One row: grip (reorderable sections), name over hint, ↑/↓ on hover or focus, then the switch at the right edge. */
  const row = (id: string, group: readonly string[] | null) => {
    const def = builtIn.get(id);
    const c = custom.get(id);
    const name = def?.label ?? clientDef.get(id)?.label ?? c?.label ?? id;
    const hint = def ? [def.requires, def.when].filter(Boolean).map((k) => SHOWS_WHEN[k!]).join(" · ") : CLIENT_HINT[id] ?? "";
    const at = group ? group.indexOf(id) : -1;
    const moveBy = (by: -1 | 1) => onChange(moveTo(layout, id, ids.indexOf(group![at + by])));
    return (
      <li key={id} data-action={id} data-over={overId === id && dragId !== id ? "1" : undefined} data-dragging={dragId === id ? "1" : undefined}
        onDragOver={(e) => {
          if (!dragId || !group?.includes(dragId)) return;
          e.preventDefault();
          if (overId !== id) setOverId(id);
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (dragId && group?.includes(dragId) && dragId !== id) onChange(moveTo(layout, dragId, ids.indexOf(id)));
          setDragId(null);
          setOverId(null);
        }}>
        {group ? (
          <span className="grip" draggable aria-hidden="true" title="Drag to reorder"
            onDragStart={(e) => {
              setDragId(id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", id);
              const li = (e.currentTarget as HTMLElement).closest("li");
              if (li) e.dataTransfer.setDragImage(li, 12, 12);
            }}
            onDragEnd={() => (setDragId(null), setOverId(null))}><Icon name="grip" size={14} /></span>
        ) : <span className="grip none" aria-hidden="true" />}
        {editing === id && c ? (
          <span className="actions-edit">
            <input type="text" aria-label={`Label of ${name}`} value={c.label} maxLength={LABEL_MAX} spellCheck={false}
              onChange={(e) => setCustom(id, { label: e.target.value })} />
            <input type="text" aria-label={`Command of ${name}`} value={c.command} maxLength={COMMAND_MAX} spellCheck={false}
              onChange={(e) => setCustom(id, { command: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && closeEdit()} />
          </span>
        ) : (
          <span className="actions-name" title={c ? `${name}: ${c.command}` : hint ? `${name}: ${hint}` : name}>
            <span className="actions-label">{name}</span>
            {c ? <code>{c.command}</code> : hint && <small>{hint}</small>}
          </span>
        )}
        <span className="row-btns">
          {c && (editing === id
            ? <button type="button" className="tbtn" onClick={closeEdit}>Done</button>
            : <button type="button" className="tbtn" aria-label={`Edit ${name}`} onClick={() => setEditing(id)}>Edit</button>)}
          {c && <button type="button" className="tbtn" aria-label={`Remove ${name}`} onClick={() => removeCustom(id)}><Icon name="x" size={16} /></button>}
          {group && group.length > 1 && (
            <span className="row-order">
              <button type="button" className="tbtn" aria-label={`Move ${name} Up`} disabled={at === 0} onClick={() => moveBy(-1)}><Icon name="up" size={16} /></button>
              <button type="button" className="tbtn" aria-label={`Move ${name} Down`} disabled={at === group.length - 1}
                onClick={() => moveBy(1)}><Icon name="down" size={16} /></button>
            </span>
          )}
        </span>
        <Switch label={`Show ${name}`} checked={!isActionHidden(layout, id)} onChange={(on) => onChange(setActionShown(layout, id, on))} />
      </li>
    );
  };

  const body = (
    <>
        <div className="rows">
          <h4>Built-in Actions</h4>
          <ul className="actions-list">{gameIds.map((id) => row(id, gameIds))}</ul>

          <h4>Characters</h4>
          <ul className="actions-list">{clientIds.map((id) => row(id, null))}</ul>

          <h4>Your Actions</h4>
          <ul className="actions-list">
            {customIds.map((id) => row(id, customIds))}
            <li className="actions-addrow">
              {adding ? (
                <span className="actions-add">
                  <input type="text" aria-label="New Action Label" placeholder="Label" value={label} maxLength={LABEL_MAX} spellCheck={false}
                    autoFocus onChange={(e) => setLabel(e.target.value)} />
                  <input type="text" aria-label="New Action Command" placeholder="Command, for example bs {target}" value={command}
                    maxLength={COMMAND_MAX} spellCheck={false} onChange={(e) => setCommand(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && add()} />
                  <button type="button" className="tbtn" disabled={!cleanLine(label, LABEL_MAX) || !cleanLine(command, COMMAND_MAX)}
                    onClick={add}>Add Action</button>
                </span>
              ) : (
                <button type="button" className="actions-add-btn" onClick={() => setAdding(true)}>Add Action…</button>
              )}
            </li>
          </ul>
          {adding && bareAttack(command) && (
            <p className="hint" role="note">Attacks your last target · Add <code>{TARGET_TOKEN}</code> for a new one</p>
          )}
          {adding && (
            <p className="hint">
              <code>{TARGET_TOKEN}</code>: the monster you fight, or the first one here
            </p>
          )}

          <div className="actions-sec">
            <h4>Spells</h4>
            <Switch label="Show a Spells Group" checked={layout.spells} onChange={(on) => onChange({ ...layout, spells: on })} />
          </div>
          {layout.spells && (spells === null ? null : spells.length === 0 ? (
            <p className="hint">No spells</p>
          ) : (
            <ul className="actions-list">
              {spells.map((s) => (
                <li key={s.short}>
                  <span className="grip none" aria-hidden="true" />
                  <span className="actions-name" title={`${s.name}: ${spellAimText(s)}`}>
                    <span className="actions-label">{s.name}</span>
                    <small>{spellAimText(s)}</small>
                  </span>
                  <Switch label={`Show ${s.name}`} checked={!hiddenSpells.has(s.short)}
                    onChange={(on) => onChange({ ...layout, hiddenSpells: toggle(layout.hiddenSpells, s.short, on) })} />
                </li>
              ))}
            </ul>
          ))}
        </div>
    </>
  );
  const reset = (
          <button type="button" className="tbtn" onClick={() => { setEditing(null); onChange({ ...DEFAULT_ACTION_LAYOUT }); }}>
            Reset to Defaults
          </button>
  );
  const escRef = useRef<HTMLDivElement>(null);
  useEscapeLayer(onClose, { ref: escRef, open: !bare }); // Esc closes it wherever focus is (escapeLayer.ts)
  if (bare) {
    return (
      <div className="controls actions-editor sw-embed">
        {body}
        <div className="card-btns">{reset}</div>
      </div>
    );
  }
  return (
    <div
      className="term-overlay controls-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={escRef}
    >
      <div className="card controls actions-editor">
        <p id={titleId}>Actions</p>
        {body}
        <div className="card-btns">
          {reset}
          <button ref={doneRef} type="button" className="tbtn primary" onClick={() => { closeEdit(); onClose(); }}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
