// Server › Settings › Sign-up: the security check and privacy notice words (ported from the old console.js).
import { plural } from "./format";
import { arrOf, either, isBool, isNum, isStr, opt, shape, type Guard } from "./reply";

export const TS_WHEN: Record<string, string> = {
  signups: "create an account or reset a password",
  signin: "create an account, reset a password, or sign in",
  "every-visit": "create an account, reset a password, sign in, or return on a saved device",
};

export interface Turnstile { setting?: boolean; when: string; keysSet?: boolean; on?: boolean; failedOpen?: number }
export const isTurnstile: Guard<Turnstile> = shape({ setting: opt(isBool), when: isStr, keysSet: opt(isBool), on: opt(isBool), failedOpen: opt(isNum) });

/** The When to check players card's line: only what its switch and its Check players at list do not already show (s421 cold read: the
 *  old "On. Players are checked when…" repeated both). Empty while the check simply works or is simply off. */
export function turnstileState(st: Turnstile): string {
  const head = st.on ? ""
    : st.setting ? "Not working: the Turnstile keys are missing. Fill in the Security Check card above, then restart."
      : st.keysSet ? ""
        : "Needs the Security Check card above, then a restart.";
  const failed = st.failedOpen ? `${plural(st.failedOpen, "check")} let players through since the game server started, because Cloudflare could not be reached.` : "";
  return [head, failed].filter(Boolean).join(" ");
}

/** The When to check players line names a fault (switched on with the keys missing, or checks let through): shown as an error. */
export const turnstileBad = (st: Turnstile): boolean => (!!st.setting && !st.on) || !!st.failedOpen;

export interface Privacy {
  operator?: string; contact?: string; testNote?: string; idleYears?: number; accepted: number; accounts: number; version: number | string;
  idleBlocked?: boolean; warned?: { account: string; eraseOn: string; warnings: number }[]; unwarnable?: number;
}
export const isPrivacy: Guard<Privacy> = shape({
  operator: opt(isStr), contact: opt(isStr), testNote: opt(isStr), idleYears: opt(isNum), accepted: isNum, accounts: isNum, version: either(isNum, isStr),
  idleBlocked: opt(isBool), warned: opt(arrOf(shape({ account: isStr, eraseOn: isStr, warnings: isNum }))), unwarnable: opt(isNum),
});

export const privacyState = (st: Privacy): string =>
  `${st.accepted} of ${st.accounts} accounts have accepted version ${st.version} of the privacy notice.${st.idleBlocked ? " Erasing idle accounts does nothing until Email is on." : ""}`;

export function privacyWarned(st: Privacy): string {
  if (st.warned && st.warned.length) {
    return `Idle accounts warned: ${st.warned.length}. ${st.warned.map((w) => `${w.account}: erase on ${w.eraseOn}. ${plural(w.warnings, "warning")} sent.`).join(" ")}`;
  }
  return st.idleYears ? "No idle account has been warned." : "";
}

export function unwarnableLine(n: number | undefined): string {
  return n ? `${plural(n, "idle account")} ${n === 1 ? "has" : "have"} no confirmed email address, so ${n === 1 ? "it" : "they"} cannot be warned and ${n === 1 ? "is" : "are"} never erased automatically. You can delete ${n === 1 ? "it" : "them"} by hand if you want.` : "";
}

/** Invite count the sysop typed: a whole number 1 to 50. */
export const validInviteCount = (n: string): boolean => /^\d+$/.test(n) && Number(n) >= 1 && Number(n) <= 50;
