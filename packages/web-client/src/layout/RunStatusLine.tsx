import { NO_AUTOPILOT_TIME } from "../components/travel/AutopilotSheet.js";
import type { Travel } from "../nav/useTravel.js";
import type { Automation } from "../automation/useAutomation.js";
import type { AutoCombatControl } from "../automation/useAutoCombat.js";
import { StatusLine, buttonFor } from "./StatusLine.js";
import { useEffect } from "react";
import { quietLine, staleDone, statusLine, type StatusLineModel } from "./statusModel.js";

type RunControls = { travel: Travel | null; automation: Automation | null; autoCombat: AutoCombatControl; combatButton?: boolean };

/** The line's model from the live controls. */
export function runLineModel({ travel, automation, autoCombat, combatButton }: RunControls): StatusLineModel {
  return statusLine({
    travel: travel?.status ?? null,
    canStepBack: !!travel?.canStepBack,
    steppedBack: !!travel?.steppedBack,
    autopilot: !!travel?.offline.status?.allowed,
    path: automation?.status ?? null,
    recording: automation?.recording ?? null,
    autoCombat: autoCombat.status,
    combatButton,
  });
}

/**
 * Closes a finished run's "Done:" once the other kind of run is going (`staleDone`), so it is gone for good, not only off the
 * line while that run lasts. Called where both controls meet (CharacterView, the fixture), not in the line: a phone leaves the
 * line out at times.
 */
export function useCloseStaleDone(travel: Travel | null, automation: Automation | null): void {
  const stale = staleDone(travel?.status, automation?.status);
  useEffect(() => {
    if (stale === "travel") travel?.dismissStatus();
    else if (stale === "path") automation?.dismissStatus();
  }, [stale]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The line has nothing to say (the phone leaves it out: `quietLine`). */
export const runLineQuiet = (c: RunControls): boolean => quietLine(runLineModel(c));

/**
 * P28g: the status line (desktop and phone) from the live controls (CharacterView, and the fixture with stand-ins). Each button calls the
 * same control its old chip did; Autopilot shows only when the server allows it (owner pick A, s691).
 */
export function RunStatusLine({ travel, automation, autoCombat, onAutopilot, combatButton }: {
  travel: Travel | null; automation: Automation | null; autoCombat: AutoCombatControl; onAutopilot: () => void; combatButton?: boolean;
}) {
  const t = travel?.status ?? null;
  const off = travel?.offline.status;
  const model = runLineModel({ travel, automation, autoCombat, combatButton });
  const loop = t?.kind === "loop" && !t.trip;
  const autopilotEmpty = off?.allowed && !off.unlimited && off.bankSec <= 0 ? NO_AUTOPILOT_TIME : undefined;
  return (
    <StatusLine
      model={model}
      button={(a) => buttonFor(a, { loop, autopilotEmpty })}
      on={{
        "travel-stop": () => travel?.stop(),
        "travel-autopilot": onAutopilot,
        "travel-resume": () => travel?.resume() ?? null,
        "travel-step-back": () => void travel?.stepBack(),
        "travel-close": () => travel?.dismissStatus(),
        "path-stop": () => automation?.stop(),
        "path-resume": () => automation?.resume() ?? null,
        "path-close": () => automation?.dismissStatus(),
        "rec-save": () => automation?.finishRecording(true),
        "rec-cancel": () => automation?.finishRecording(false),
        "combat-close": () => autoCombat.dismissStatus(),
      }}
    />
  );
}
