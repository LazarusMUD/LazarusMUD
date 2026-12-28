// SYS-platform-beta/host-maintenance-restart: deploy/host-restart.mjs's record (host-restart.json, sent as the `update`
// topic's hostRestart) and the lines the Updates page's "Restarts for System Updates" card makes of it.
import { isStep, type Step } from "./server-backups";
import { arrOf, isBool, isNum, isStr, opt, optNul, shape, type Guard } from "./reply";
import { fmtWhen } from "./format";

export interface HostRestartCheck {
  checkedAt: string;
  supported: boolean;
  needed: boolean;
  packages: string[];
  settings?: { schedule: string; warn: number; cleanup?: string; zone: string } | null;
  window?: { due: boolean; opensAt: string; restartAt: string; closesAt?: string } | null;
  blockers: string[];
  canRestart?: boolean;
  off?: boolean;
}
export interface HostRestartLast { at: string; ok: boolean; dryRun?: boolean; packages?: string[] }
export interface HostRestartView {
  status: string;
  dryRun?: boolean;
  message?: string;
  steps?: Step[];
  last?: HostRestartLast | null;
  check?: HostRestartCheck | null;
}
const isCheck: Guard<HostRestartCheck> = shape({
  checkedAt: isStr, supported: isBool, needed: isBool, packages: arrOf(isStr),
  settings: optNul(shape({ schedule: isStr, warn: isNum, cleanup: opt(isStr), zone: isStr })),
  window: optNul(shape({ due: isBool, opensAt: isStr, restartAt: isStr, closesAt: opt(isStr) })),
  blockers: arrOf(isStr), canRestart: opt(isBool), off: opt(isBool),
});
export const isHostRestartView: Guard<HostRestartView> = shape({
  status: isStr, dryRun: opt(isBool), message: opt(isStr), steps: opt(arrOf(isStep)),
  last: optNul(shape({ at: isStr, ok: isBool, dryRun: opt(isBool), packages: opt(arrOf(isStr)) })), check: optNul(isCheck),
});

export interface Line { text: string; bad?: boolean }

/** The card's lines, top to bottom: the setting, pending or not (and when), what holds it, a run under way, the last run. */
export function hostRestartLines(v: HostRestartView | null | undefined): Line[] {
  if (!v) return [{ text: "Not set up on this computer. On a Linux host, run deploy/linux/install-host-restart.sh once." }];
  const c = v.check;
  const out: Line[] = [];
  if (c && !c.supported) out.push({ text: "Only a Linux computer reports when it needs a restart. This one does not, so it never restarts by itself." });
  else if (c && c.canRestart === false) out.push({ text: "Restarts are not allowed yet: run deploy/linux/install-host-restart.sh once (it asks for sudo).", bad: true });
  if (c?.settings) {
    out.push({ text: c.off ? "Weekly restart: off. Restart the computer by hand after system updates."
      : `Weekly restart: ${c.settings.schedule} (${c.settings.zone}), after a ${c.settings.warn}-minute countdown, only when the system needs it.` });
  } else if (c) out.push({ text: "The game server did not answer, so the weekly time is not known.", bad: true });
  if (c?.supported) {
    if (!c.needed) out.push({ text: "No restart is pending." });
    else {
      const why = c.packages.length ? ` for ${c.packages.join(", ")}` : "";
      const when = c.window && !c.off ? (c.window.due ? " The weekly restart time has come, so it runs soon." : ` It runs ${fmtWhen(c.window.restartAt)}.`) : "";
      out.push({ text: `A restart is pending${why}.${when}` });
    }
    if (c.needed && c.window?.due && c.blockers.length) out.push({ text: `Waiting: ${c.blockers.join(" ")}` });
  }
  if (v.status === "running" || v.status === "rebooting") out.push({ text: v.status === "rebooting" ? "Restarting the computer now, and the game opens again once it is back." : "A restart for system updates is under way." });
  else if ((v.status === "failed" || v.status === "skipped") && v.message) out.push({ text: `Last try${v.dryRun ? " (dry run)" : ""}: ${v.message}`, bad: v.status === "failed" });
  const l = v.last;
  out.push(l ? { text: `Last restart: ${fmtWhen(l.at)}${l.dryRun ? " (a dry run: the computer did not restart)" : ""}${l.ok ? "." : ", and the game did not come back by itself."}`, bad: !l.ok }
    : { text: "No restart for system updates has run here yet." });
  return out;
}
