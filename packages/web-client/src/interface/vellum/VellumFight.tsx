import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { targetName } from "../../modules/target.js";
import { useHelpRow } from "../../modules/character.js";
import { HelpTag, TargetTag } from "../HelpTag.js";
import { stripAttackTarget, visibleActions } from "../../actions/filter.js";

/**
 * vellum-parity-leaves, owner pick 1A (s779): the 1.5 Target panel's book home, one line under Hits and Mana. The monster you
 * fight on the left (its condition word and health rule, as the Target panel shows them), your Help Target on the right
 * (PARTY's H%).
 * SYS-platform-beta/vellum-target-row-steady (owner 2026-12-15): always drawn, at one height in every state (vellum.css
 * `.vl-fight`), so the game text never resizes as a target comes and goes. No target says so, in Original's words.
 * SYS-platform-beta/vellum-gap-phone-hunt-attack (P s806): out of a fight, with a monster here that may attack the player, the
 * left side is Original's phone hunt button (CharacterStrip): its name and Attack, one tap sends the Attack action at it. Both
 * devices (style guide §2 1b). `send` absent (tests, fixtures) draws no button.
 */
export function VellumFight({ state, send }: { state: GameState; send?: (line: string) => void }) {
  const name = targetName(state);
  const help = useHelpRow(state);
  const attack = name || state.inCombat || !send ? null : visibleActions(state.caps, state).find((a) => a.def.id === "attack") ?? null;
  const hunt = attack ? stripAttackTarget(state) : null;
  return (
    <div className="vl-fight" role="group" aria-label="Target">
      <div className="vl-fight-side">
        {name && (
          <>
            <div className="vl-fight-nm">
              <span className="npc nm" title={name}>{name}</span>
              {state.enemyCondition && <em title={state.enemyCondition}>{state.enemyCondition}</em>}
              <TargetTag />
            </div>
            {/* Health not known yet: the rule's room is kept, so the name stays where it is when the rule comes. */}
            {state.enemyHealthPercent !== null
              ? <div className="vl-fight-rule"><i className="foe" style={{ width: `${state.enemyHealthPercent}%` }} /></div>
              : <div className="vl-fight-rule unknown" />}
          </>
        )}
        {attack && hunt && (
          <div className="vl-fight-nm vl-hunt">
            <span className="npc nm" title={hunt}>{hunt}</span>
            <button type="button" className="vl-stamp" title={`Sends: ${attack.def.command} ${hunt}`}
              onMouseDown={(e) => e.preventDefault()} onClick={() => send?.(`${attack.def.command} ${hunt}`)}>
              {attack.def.label}
            </button>
          </div>
        )}
        {!name && !hunt && <div className="vl-fight-none">No target</div>}
      </div>
      <div className="vl-fight-side">
        {help && (
          <>
            <div className="vl-fight-nm">
              <span className="nm" title={help.name}>{help.name}</span>
              <HelpTag away={help.away} />
            </div>
            <div className="vl-fight-rule"><i className="help" style={{ width: `${help.hpPct}%` }} /></div>
          </>
        )}
      </div>
    </div>
  );
}
