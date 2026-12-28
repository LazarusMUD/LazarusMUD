import { useEffect, useMemo, useRef } from "react";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { CombatProfile } from "@lazarus/automation/automation/profile";
import { castsHeldBlindCures } from "@lazarus/automation/automation/profile";
import { BuffReporter, healsParty, REFRESH_MS as BUFF_REFRESH_MS } from "@lazarus/automation/automation/buffReport";
import { AilReporter, curesParty, curesSelf, HeldWatch } from "@lazarus/automation/automation/partyCure";
import { WaitSignal } from "@lazarus/automation/automation/partyProtocol";
import { cannotMove } from "@lazarus/automation/automation/cannotAct";
import { gameNow } from "@lazarus/automation/model/gameClock";
import type { PartySignal } from "@lazarus/automation/model/partySignal";
import { DeadlyReporter } from "@lazarus/automation/automation/deadlyReport";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import { lethalWho } from "../../nav/useTravel.js";

/**
 * party-buff-reports: this character's `st` lines go to its party when they change (`automation/buffReport.ts`), and its
 * held/blind state goes to the whole party (`ail`), saying whether it cures itself. The monsters deadly to it go to its leader
 * (`automation/deadlyReport.ts`, way-round-every-trip). `fights`: auto-combat is on. Split out of CharacterView (audit CA-4).
 */
export function usePartyReports(gameState: GameState, profile: CombatProfile, sendParty: (to: string | null, signal: PartySignal) => void, fights: boolean, catalog: NavCatalog | null): void {
  const buffReporter = useRef(new BuffReporter());
  // party-auto-aid-downed: the report says when this client heals members, so a leader knows the party has a healer.
  const heals = healsParty(profile, gameState.spells ?? []);
  // automation-cures-beyond-poison-review (b): the report says when this client frees members or cures blind ones.
  // U47 pick 2 D: with Cure Party Members and Cure Held and Blind both on.
  const cureOn = castsHeldBlindCures(profile);
  const { frees, clearsSight } = curesParty(cureOn, gameState.spells ?? []);
  const cures = useMemo(() => ({ frees, clearsSight }), [frees, clearsSight]);
  const reportState = useRef({ ...gameState, heals, cures });
  reportState.current = { ...gameState, heals, cures };
  useEffect(() => {
    const report = buffReporter.current.next({ ...gameState, heals, cures }, gameNow());
    if (report) sendParty(report.to, report.signal);
  }, [gameState.upLines, gameState.party, gameState.buffSources, heals, cures, sendParty]); // eslint-disable-line react-hooks/exhaustive-deps
  const deadlyReporter = useRef(new DeadlyReporter());
  const deadlyStep = useRef(() => {});
  deadlyStep.current = () => {
    const tell = deadlyReporter.current.next(gameState, catalog?.spawnTable, () => lethalWho(gameState), gameNow());
    if (tell) sendParty(tell.to, tell.signal);
  };
  useEffect(() => deadlyStep.current(), [gameState.party, gameState.partyBuffs, gameState.maxHp, gameState.guard, gameState.serverOptions, gameState.playersOnline, gameState.characterName, catalog]);
  // ...and this character's held/blind state goes to the whole party (`ail`), saying whether it cures itself.
  const ailReporter = useRef(new AilReporter());
  const heldWatch = useRef(new HeldWatch());
  const stuckSignal = useRef(new WaitSignal());
  const ailStep = useRef(() => {});
  ailStep.current = () => {
    const held = heldWatch.current.next(gameState, gameNow());
    const blind = gameState.blind === true;
    const spells = gameState.spells ?? [];
    const on = cureOn && profile.healSpells;
    const self = (held && curesSelf(on, "held", spells)) || (blind && curesSelf(on, "blind", spells));
    const tell = ailReporter.current.next({ party: gameState.party, held, blind, self });
    if (tell) sendParty(tell.to, tell.signal);
    // run-cannot-move-hold: a member who can't move asks its leader to wait, and to go on once it can. Auto-combat says it itself.
    if (fights) return;
    const stuck = stuckSignal.current.next(profile, gameState.party, gameState.hp > 0 && cannotMove(gameState, held));
    if (stuck) sendParty(stuck.to, stuck.signal);
  };
  useEffect(() => ailStep.current(), [gameState.heldMoves, gameState.freedLines, gameState.cannotAct, gameState.blind, gameState.party, gameState.spells, cureOn, profile.healSpells]);
  // The refresh (a member whose tab reloaded lost its reports) comes due with nothing changing too.
  useEffect(() => {
    const id = setInterval(() => {
      const report = buffReporter.current.next(reportState.current, gameNow());
      if (report) sendParty(report.to, report.signal);
      deadlyStep.current(); // a list held back by `RESEND_MS`
      ailStep.current(); // a hold with no wear-off line seen lapses (`HeldWatch`) with nothing changing
    }, BUFF_REFRESH_MS / 4);
    return () => clearInterval(id);
  }, [sendParty]);
}
