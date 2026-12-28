// Players › Notices: the `mail` verb's shapes and the words for a notice's progress and a mail problem (ported from
// console.js paintNotices / paintMailProblems). The mail settings themselves belong to Server › Settings › Email.
import { plural } from "./format";
import { providerHint } from "./words";
import { arrOf, isBool, isNum, isStr, opt, optNul, shape, type Guard } from "./reply";

/** engine platform/noticeJob.ts NoticeSummary. */
export interface Notice {
  id: number;
  subject: string;
  createdAt: string;
  finishedAt?: string | null;
  state: "sending" | "cancelled" | "done" | string;
  recipients: number;
  sent: number;
  failed: number;
  skipped: number;
  failedKept?: number;
}
export const isNotice: Guard<Notice> = shape({
  id: isNum, subject: isStr, createdAt: isStr, finishedAt: optNul(isStr), state: isStr, recipients: isNum, sent: isNum, failed: isNum, skipped: isNum,
  failedKept: opt(isNum),
});
/** engine platform/outbox.ts MailProblem. */
export interface MailProblem {
  id: number;
  createdAt: string;
  what: string;
  to: string;
  account?: string | null;
  tries: number;
  error: string;
  state: "retry" | "failed" | string;
  nextAt?: string | null;
}
const isMailProblem: Guard<MailProblem> = shape({
  id: isNum, createdAt: isStr, what: isStr, to: isStr, account: optNul(isStr), tries: isNum, error: isStr, state: isStr, nextAt: optNul(isStr),
});
/** `mail`: the status the Notices cards read. engine platform/emailPack.ts MailStatus plus problems, notices, noticeTotal (adminCommands.ts `mail`). */
export interface MailStatus {
  pack?: boolean;
  smtpConfigured?: boolean;
  sysop?: string | null;
  counts?: { withAddress: number; verified: number; optedIn: number };
  notices?: Notice[];
  noticeTotal?: number;
  problems?: MailProblem[];
}
export const isMailStatus: Guard<MailStatus> = shape({
  pack: opt(isBool), smtpConfigured: opt(isBool), sysop: optNul(isStr),
  counts: opt(shape({ withAddress: isNum, verified: isNum, optedIn: isNum })),
  notices: opt(arrOf(isNotice)), noticeTotal: opt(isNum), problems: opt(arrOf(isMailProblem)),
});
export interface NoticeFailure { account?: string | null; to: string; tries: number; error: string }
export const isNoticeFailure: Guard<NoticeFailure> = shape({ account: optNul(isStr), to: isStr, tries: isNum, error: isStr });

/** The newest notices the status carries, and how many more each "Show Older Notices" asks for (platform/noticeJob.ts). */
export const NOTICES_SHOWN = 5;
export const NOTICES_MORE = 20;

/** "3 of 10 sent. 1 failed. 2 skipped." */
export function noticeProgress(n: Notice): string {
  const parts = [`${n.sent} of ${n.recipients} sent`];
  if (n.failed) parts.push(`${n.failed} failed`);
  if (n.skipped) parts.push(`${n.skipped} skipped`);
  return `${parts.join(". ")}.`;
}

/** The small line under the progress: sending, cancelled or done, and the cleared failed addresses. `off` = Email is off. */
export function noticeState(n: Notice, off: boolean, when: (iso: string) => string): string {
  const done = n.sent + n.failed + n.skipped;
  const state = n.state === "sending"
    ? (off ? `Waiting. Email is off, so sending is paused. ${done} of ${n.recipients} done.` : `Sending. ${done} of ${n.recipients} done.`)
    : n.state === "cancelled" ? `Cancelled ${when(n.finishedAt ?? "")}` : `Done ${when(n.finishedAt ?? "")}`;
  // Failed addresses go 30 days after the notice ends (NOTICE_SENDS_KEEP_MS); the count stays.
  const gone = n.failed && !((n.failedKept ?? n.failed) > 0) ? " The failed addresses were cleared 30 days after the notice ended." : "";
  return state + gone;
}
/** Whether a notice still has failed addresses to show or retry. */
export const hasKeptFailures = (n: Notice): boolean => (n.failedKept ?? n.failed) > 0;

/** "Showing the newest 5 of 12." (empty when everything shows) */
export function noticeCount(shown: number, total: number): string {
  const older = Math.max(total - shown, 0);
  return older === 0 ? "" : `Showing the newest ${shown} of ${total}.`;
}

/** A mail problem's error in plain words: the hint for the mail service, then what it said. */
export function problemText(p: Pick<MailProblem, "error">): string {
  const hint = providerHint(p.error, "mail");
  return `${hint ? `${hint} The mail service said: ` : ""}${p.error.replace("; gave up: ", ". The game server stopped trying: ")}`;
}
/** The line under it: whether the game server will try again. */
export function problemWhen(p: Pick<MailProblem, "state" | "nextAt">, when: (iso: string) => string): string {
  return p.state === "failed" ? "The game server stopped trying, for one of three reasons: it ran out of tries, the link in the email expired, or a restart lost an email that carried a link." : p.nextAt ? `Will try again ${when(p.nextAt)}.` : "Will try again soon.";
}

/** The confirm text for Send Notice. */
export const sendConfirm = (subject: string, n: number): string =>
  `Send "${subject}" to ${plural(n, "address", "addresses")}? Mail that has gone out cannot be recalled.`;
