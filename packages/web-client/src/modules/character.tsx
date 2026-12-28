import { useContext, useEffect, useRef, useState } from "react";
import { useEscapeLayer } from "../components/escapeLayer.js";
import { createPortal } from "react-dom";
import { showPoolBar } from "../capabilities.js";
import { useNow } from "../hooks/useNow.js";
import { timeToLevel } from "@lazarus/automation/model/stream/rates";
import { useSkin } from "../skins/index.js";
import { Bar } from "./Bar.js";
import { ExpFigure } from "./expCard.js";
import { targetName } from "./target.js";
import { useInterface } from "../interface/mode.js";
import { ownerOf } from "../actions/layout.js";
import { givenName } from "@lazarus/automation/model/party";
import { helpWhere, useHelp } from "../interface/helpTarget.js";
import { HelpTag, TargetTag } from "../interface/HelpTag.js";
import { stripAttackTarget, visibleActions } from "../actions/filter.js";
import type { ModuleProps } from "./types.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { useAvatarsOn } from "../avatar/shown.js";
import { BuffStrip } from "../interface/BuffStrip.js";
import { Avatar, AvatarCosmeticsContext, AvatarPicksControls, pickFields, picksOf, type AvatarLook, type AvatarPicks } from "../avatar/Avatar.js";

/**
 * The Exp bar (SYS-platform-beta/client-exp-bar-banked, owner s470): with levels banked the bar is full and says how many,
 * else it shows the game's percent (the `exp` push). The exact percent past 100 stays in the `exp` command.
 * `short` is the phone strip's form (copy-glossary-banked-time, owner pick a s708: "2 to train" on every skin, the full
 * text in the cell's title), since "2 levels to train" overflows ansi's 141 px Exp cell at 390 px.
 */
export function xpBar(state: Pick<GameState, "xpPercent" | "xpBanked">): { text: string; short: string; percent: number; banked: boolean } {
  const n = state.xpBanked;
  if (n > 0) return { text: `${n} level${n === 1 ? "" : "s"} to train`, short: `${n} to train`, percent: 100, banked: true };
  const text = `${state.xpPercent}%`;
  return { text, short: text, percent: state.xpPercent, banked: false };
}

/**
 * Character: name, level/race/class, Hits, the pool (casters only, §4.2) and experience, with the time to
 * the next level at the recent rate (owner, 2026-10-22). Never scrolls.
 */
export function CharacterModule({ state, username, send }: ModuleProps) {
  const skin = useSkin();
  const now = useNow(10_000, gameNow);
  const eta = timeToLevel(state, now);
  const xp = xpBar(state);
  const xpValue = xp.banked ? xp.text : eta ? `${xp.text} · ${eta} to lvl` : xp.text;
  const hpPct = state.maxHp ? (state.hp / state.maxHp) * 100 : 0;
  const pool = showPoolBar(state.caps, state.ma);
  const sub = `Level ${state.level} ${state.race} ${state.className}`;
  const avatars = useAvatarsOn();
  return (
    <>
      <div className="c-row">
        {state.look && avatars ? (
          <PanelAvatar look={state.look} name={state.characterName || username} />
        ) : (
          <div className="sigil">{skin.icons.sigil}</div>
        )}
        <div style={{ minWidth: 0 }}>
          <div className="c-name">{state.characterName || username}</div>
          {state.className && (
            <div className="c-sub" title={sub}>
              {sub}
            </div>
          )}
        </div>
      </div>
      <div className="bars">
        <Bar label="Hits" value={`${state.hp} / ${state.maxHp || "?"}`} percent={hpPct} kind="hp" stat="hp" />
        {pool && (
          <Bar
            label={state.poolLabel ?? "MA"}
            value={`${state.ma} / ${state.maxMa || "?"}`}
            percent={state.maxMa ? ((state.ma ?? 0) / state.maxMa) * 100 : 0}
            kind="pool"
            stat="pool"
          />
        )}
        <Bar
          label="Exp"
          value={xpValue}
          valueSlot={<ExpFigure state={state} send={send} value={xpValue} now={now} />}
          percent={xp.percent}
          kind="xp"
          thin
          stat="xp"
        />
      </div>
      {/* v15-buff-strip (owner s758, Lazarus): the spells on you, under the bars. */}
      <BuffStrip state={state} />
    </>
  );
}

/** The look with the popover's picks over the host's, while it is open. */
const withPicks = (look: AvatarLook, picks: AvatarPicks | null): AvatarLook => {
  if (!picks) return look;
  const { beard: _b, ...rest } = look;
  return { ...rest, ...pickFields(picks) };
};

/**
 * The panel's avatar, 32x48 drawn at x2 (owner s291; x1 cropped on the phone strip). In the game it opens the cosmetic picks
 * (colours, facial hair), saved on the host with the character (SYS-platform-beta/avatar-compositor, avatar-cosmetics-format).
 */
export function PanelAvatar({ look, name, scale = 2 }: { look: AvatarLook; name: string; scale?: number }) {
  const setPicks = useContext(AvatarCosmeticsContext);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  // Held here while the popover is open: the host's echo (`self`) lags a quick second pick, which must not lose the first.
  const [picks, setLocal] = useState(() => picksOf(look));
  const avatar = <Avatar look={withPicks(look, at ? picks : null)} name={name} size="base" scale={scale} />;
  const root = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  // Escape or a press outside the avatar and the popover closes it, like Done.
  useEffect(() => {
    if (!at) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!root.current?.contains(t) && !pop.current?.contains(t)) setAt(null);
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [at]);
  useEscapeLayer(() => setAt(null), { open: !!at, ref: pop, focus: false }); // the topmost layer closes on Esc (escapeLayer.ts)
  if (!setPicks) return <div className="c-avatar">{avatar}</div>;
  // The panel clips its overflow, so the picks open in a fixed layer under the avatar, kept on screen.
  const toggle = (e: { currentTarget: HTMLElement }) => {
    if (at) return setAt(null);
    const r = e.currentTarget.getBoundingClientRect();
    setLocal(picksOf(look));
    setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 200)), top: Math.min(r.bottom + 4, window.innerHeight - 190) });
  };
  return (
    <div className="c-avatar" ref={root}>
      <button className="c-avatar-btn" title="Avatar Look" aria-expanded={!!at} onClick={toggle}>
        {avatar}
      </button>
      {at &&
        createPortal(
          <div className="c-avatar-pop" ref={pop} role="dialog" aria-label="Avatar Look" style={{ left: at.left, top: at.top }}>
            <AvatarPicksControls picks={picks} onChange={(p) => (setLocal(p), setPicks(p))} />
            <button onClick={() => setAt(null)}>Done</button>
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * The phone's character + target strip (§7.4): Hits and the pool, then the fight's target in
 * combat or experience out of it. One fixed height whatever the state.
 */
export function CharacterStrip({ state, username, send, levelLine = false }: Pick<ModuleProps, "state" | "username" | "send"> & { levelLine?: boolean }) {
  const skin = useSkin();
  const hpPct = state.maxHp ? (state.hp / state.maxHp) * 100 : 0;
  const pool = showPoolBar(state.caps, state.ma);
  const foe = targetName(state);
  const fighting = !!foe;
  const avatars = useAvatarsOn();
  const now = useNow(10_000, gameNow);
  const help = useHelpRow(state); // v15-help-target: a line under Hits
  // Out of a fight with a monster here that may attack the player, the slot is the Attack button.
  const attack = fighting || state.inCombat ? null : visibleActions(state.caps, state).find((a) => a.def.id === "attack") ?? null;
  const target = attack ? stripAttackTarget(state) : null;
  return (
    <>
    {/* SYS-platform-beta/avatar-phone-strip: no character panel on a phone, so the avatar (and its picks) live here */}
    {state.look && avatars && (
      <div className="ph-avatar">
        <PanelAvatar look={state.look} name={state.characterName || username} scale={1} />
      </div>
    )}
    <div className="ph-strip-b" data-pool={pool ? "1" : "0"}>
      {help && (
        <div className="help-strip"><span className="help-nm">{help.name}</span><HelpTag away={help.away} />
          <div className="track"><div className="fill help" style={{ width: `${help.hpPct}%` }} /></div></div>
      )}
      <Bar label="Hits" value={`${state.hp} / ${state.maxHp || "?"}`} percent={hpPct} kind="hp" stat="hp" />
      {pool && (
        <Bar
          label={state.poolLabel ?? "MA"}
          value={`${state.ma} / ${state.maxMa || "?"}`}
          percent={state.maxMa ? ((state.ma ?? 0) / state.maxMa) * 100 : 0}
          kind="pool"
          stat="pool"
        />
      )}
      {fighting ? (
        <div className="ph-tgt" data-stat="target">
          <div className="bar-l">
            <span className="npc">{foe}</span>
            {state.enemyCondition && <b className="tgt-cond">{state.enemyCondition}</b>}
          </div>
          {(state.combatTarget || state.enemyHealthPercent !== null) && (
            <div className="track">
              <div className="fill hp" style={{ width: `${state.enemyHealthPercent ?? 100}%` }} />
            </div>
          )}
        </div>
      ) : attack && target ? (
        <button
          className="ph-tgt ph-hunt"
          data-stat="target"
          title={`Sends: ${attack.def.command} ${target}`}
          onMouseDown={(e) => {
            e.preventDefault();
            send(`${attack.def.command} ${target}`);
          }}
        >
          <div className="bar-l">
            <span className="npc">{target}</span>
            <b className="hunt-act">
              {skin.icons.attack}
              <span>{attack.def.label}</span>
            </b>
          </div>
          <div className="track" />
        </button>
      ) : (
        <Bar
          label={
            <>
              <span className="xp-name">{state.characterName.split(" ")[0] || username}</span>
              <span className="xp-word">Exp</span>
            </>
          }
          value={xpBar(state).short}
          // With the level line the figure lives there alone (owner s817 pick A2): the slot keeps its name, Exp and bar.
          valueSlot={levelLine ? <></> : <ExpFigure state={state} send={send} value={xpBar(state).short} now={now} />}
          title={xpBar(state).banked ? xpBar(state).text : undefined}
          percent={xpBar(state).percent}
          kind="xp"
          stat="xp"
        />
      )}
    </div>
    <BuffStrip state={state} phone />
    {levelLine && <LevelLine state={state} send={send} now={now} />}
    </>
  );
}

/** "Level 27 Half-Ogre Missionary": the parts the game has given so far, so a fresh login shows no stray "Level 0". */
export function levelWords(state: Pick<GameState, "level" | "race" | "className">): string {
  return [state.level > 0 ? `Level ${state.level}` : "", state.race, state.className].filter(Boolean).join(" ");
}

/**
 * SYS-platform-beta/original-phone-exp-level-race (owner s817 pick A2): Original's phone strip ends in a thin line, always shown,
 * with the level, race and class on the left and the Exp figure on the right, which opens Time to Level as the computer's panel
 * does. It is there whatever holds the strip's third slot, so the figure stays one tap away with Attack showing. Only the words
 * give way on a narrow line; the figure never does (phone.css `.ph-lvl`).
 */
function LevelLine({ state, send, now }: { state: GameState; send(command: string): void; now: number }) {
  const xp = xpBar(state);
  const eta = timeToLevel(state, now);
  const figure = xp.banked ? xp.short : eta ? `${xp.text} · ${eta} to lvl` : xp.text;
  const words = levelWords(state);
  return (
    <div className="ph-lvl" title={xp.banked ? xp.text : undefined}>
      <span className="ph-lvl-who" title={words}>{words}</span>
      <ExpFigure state={state} send={send} value={figure} now={now} />
    </div>
  );
}

/** Target: the current fight, or a quiet empty state that keeps its height (§4.2). */
export function TargetModule({ state }: ModuleProps) {
  const name = targetName(state);
  const help = useHelpRow(state);
  if (!name && !help) return <div className="empty">No target</div>;
  return (
    <>
      {help && (
        <div className="help-row">
          <div className="tgt-name"><span className="nm help-nm" title={help.name}>{help.name}</span><HelpTag away={help.away} /></div>
          <div className="track" style={{ marginTop: 6 }}><div className="fill help" style={{ width: `${help.hpPct}%` }} /></div>
        </div>
      )}
      {name && <TargetRows state={state} name={name} tagged={!!help} />}
    </>
  );
}

/** v15-help-target: the Help Target as the Target panel and the phone strip show them (PARTY's H%), or null with none. */
export function useHelpRow(state: GameState): { name: string; hpPct: number; away: boolean } | null {
  const help = useHelp(ownerOf(state.characterName ?? ""));
  const lazarus = useInterface() === "lazarus";
  if (!help.name || !lazarus) return null;
  const m = state.party?.members.find((x) => givenName(x.name).toLowerCase() === help.name!.toLowerCase());
  return m ? { name: help.name, hpPct: Math.max(0, Math.min(100, m.hpPct ?? 0)), away: helpWhere(help, gameNow()) === "away" } : null;
}

function TargetRows({ state, name, tagged }: { state: GameState; name: string; tagged: boolean }) {
  return (
    <>
      <div className="tgt-name">
        <span className="npc nm" title={name}>{name}</span>
        {state.enemyCondition && <span className="tgt-cond">{state.enemyCondition}</span>}
        {tagged && <TargetTag />}
      </div>
      {state.enemyHealthPercent !== null && (
        <div className="track" style={{ marginTop: 6 }}>
          <div className="fill hp" style={{ width: `${state.enemyHealthPercent}%` }} />
        </div>
      )}
    </>
  );
}
