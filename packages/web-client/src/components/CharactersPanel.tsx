import type { ReactNode } from "react";
import type { CharacterList } from "../hooks/useGameConnection.js";
import { joinState, leaveRows, panelRows, whoColor, type CharacterStatus, type Rank, type ViewEntry } from "../companions/companions.js";
import { givenName } from "@lazarus/automation/model/party";
import { useSkin } from "../skins/index.js";
import { Stamp, VellumSlip } from "../interface/vellum/VellumDialogs.js";

interface CharactersPanelProps {
  /** The account's list from the active character's socket; null while it is being fetched. */
  list: CharacterList | null;
  views: readonly ViewEntry[];
  statuses: Readonly<Record<number, CharacterStatus>>;
  activeKey: number | null;
  /** The last entry refused for a character entered from here (the server's text). */
  notice?: string | null;
  onSwitch: (key: number) => void;
  onLeave: (key: number) => void;
  onEnter: (slot: number) => void;
  onClose: () => void;
  /** Alts under Come to Me (by view key). */
  comeTo: ReadonlySet<number>;
  /** Join group in progress, by alt view key. */
  joining: Readonly<Record<number, unknown>>;
  /** Each character's group rank, by lower-cased given name. */
  ranks: Readonly<Record<string, Rank>>;
  onComeTo: (key: number) => void;
  onJoin: (key: number) => void;
  onRank: (key: number, rank: Rank) => void;
  /** The Deaths section (SYS-platform-beta/death-history), under the list, when this placement is on. */
  deaths?: ReactNode;
}

function vitals(s: CharacterStatus): string {
  const hp = `HP ${s.hp}/${s.maxHp}`;
  return s.ma !== null && s.maxMa !== null ? `${hp} · ${s.poolLabel ?? "MA"} ${s.ma}/${s.maxMa}` : hp;
}

/**
 * The panel's card: Original's `.card` with Close in its head, or, while the book is open, the book's paper slip
 * (SYS-platform-beta/vellum-characters-panel; VellumDialogs.tsx) with Close as its stamp. Same list and words in both.
 */
function Frame({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  if (useSkin().id === "vellum") {
    return <VellumSlip kind="chars" title="Characters" foot={<Stamp onClick={onClose}>Close</Stamp>}>{children}</VellumSlip>;
  }
  return (
    <div className="card characters-panel">
      <div className="characters-head">
        <h2>Characters</h2>
        <button type="button" className="tbtn" onClick={onClose} aria-label="Close">
          Close
        </button>
      </div>
      {children}
    </div>
  );
}

/**
 * The characters panel (companions.md §3.2, §8 steps 2-3): the account's characters with Enter / Leave / Switch up to the
 * server's online cap, and a status card for each one mounted in this window (only what its own session was shown).
 */
export function CharactersPanel({ list, views, statuses, activeKey, notice, onSwitch, onLeave, onEnter, onClose, comeTo, joining, ranks, onComeTo, onJoin, onRank, deaths }: CharactersPanelProps) {
  const rows = list ? panelRows(list, views, statuses, activeKey) : null;
  const primary = activeKey !== null ? statuses[activeKey] : undefined;
  const primaryName = primary?.name ? givenName(primary.name) : "";
  // The book keeps a character's colour as its row's edge only (a who-colour name on the paper is unreadable): characters.css
  const book = useSkin().id === "vellum";
  return (
    <div className="term-overlay controls-overlay" role="dialog" aria-label="Characters" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <Frame onClose={onClose}>
        {list?.onlineCap !== undefined && <p className="characters-cap">{list.onlineCap} in the realm at most</p>}
        {notice && <p className="error" role="alert">{notice}</p>}
        {!rows ? (
          <div className="spinner" />
        ) : (
          <ul className="characters-list">
            {rows.map((r) => {
              const status = r.view ? statuses[r.view.key] : undefined;
              return (
                <li key={r.slot} className="characters-row" data-active={r.active ? "" : undefined} style={{ borderColor: whoColor(r.slot) }}>
                  <div className="characters-info">
                    <strong style={book ? undefined : { color: whoColor(r.slot) }}>{r.name}</strong>
                    {r.detail && <span className="characters-detail">{r.detail}</span>}
                    {r.active && <span className="characters-tag">Playing</span>}
                    {!r.view && r.online && <span className="characters-tag">In the Realm</span>}
                    {status && (
                      <span className="characters-status">
                        {status.connected ? vitals(status) : "Disconnected"}
                        {status.inCombat && " · in combat"}
                        {status.room && <> · {status.room}</>}
                      </span>
                    )}
                    {status?.order && <span className="characters-order">{status.order}</span>}
                    {status?.quitting && r.view && <span className={status.quitting === "meditating" ? "characters-order" : "characters-note"}>{leaveRows([r.view.key], views, statuses)[0]?.text}</span>}
                    {r.note && <span className="characters-note">{r.note}</span>}
                  </div>
                  {r.view && !r.active && status?.name && (() => {
                    const key = r.view.key;
                    const group = joinState(primary, status);
                    const rank = ranks[givenName(status.name).toLowerCase()] ?? "mid";
                    return (
                      <div className="characters-orders">
                        {group !== "grouped" && (
                          <button type="button" className="tbtn" aria-pressed={comeTo.has(key)} onClick={() => onComeTo(key)} disabled={!primaryName} title={`${givenName(status.name)} walks to ${primaryName}`}>
                            {comeTo.has(key) ? "Stop Coming to Me" : "Come to Me"}
                          </button>
                        )}
                        {group === "join" && (
                          <button type="button" className="tbtn" onClick={() => onJoin(key)} disabled={key in joining}>
                            {key in joining ? "Joining…" : `Join ${primaryName}'s Group`}
                          </button>
                        )}
                        {group === "grouped" && <span className="characters-tag">In {primaryName}'s group</span>}
                        <label className="characters-detail">
                          Rank{" "}
                          <select value={rank} onChange={(e) => onRank(key, e.target.value as Rank)}>
                            <option value="front">Front</option>
                            <option value="mid">Mid</option>
                            <option value="back">Back</option>
                          </select>
                        </label>
                      </div>
                    );
                  })()}
                  <div className="characters-actions">
                    {r.actions.includes("switch") && r.view && (
                      <button type="button" className="tbtn primary" onClick={() => onSwitch(r.view!.key)}>
                        Switch to {r.name}
                      </button>
                    )}
                    {r.actions.includes("enter") && (
                      <button type="button" className="tbtn" onClick={() => onEnter(r.slot)}>
                        Enter {r.name}
                      </button>
                    )}
                    {r.actions.includes("leave") && r.view && (
                      <button type="button" className="tbtn" onClick={() => onLeave(r.view!.key)}>
                        Leave the Realm
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {deaths && <div className="characters-deaths">{deaths}</div>}
      </Frame>
    </div>
  );
}
