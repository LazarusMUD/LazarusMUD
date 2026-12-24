// Small helpers the Players pages, Overview and Danger zone share (SYS-platform-beta/console-react-port): a CLI verb whose
// one JSON document may span several lines, a queued verb's reply in words, and the ban-days input rule.
import { api, errText, isCliRaw, verbName, type Queued } from "./api";
import { checked, type Guard } from "./reply";
import { resultText } from "./words";

/** A CLI verb whose output is one JSON document (possibly pretty-printed over several lines), unchecked: the old cliJson. */
export async function cliJson(...args: string[]): Promise<unknown> {
  const r = await api(isCliRaw, "/api/cli", { args });
  if (r.error) throw new Error(r.error);
  if (r.code === 2) throw new Error("The game server is older than this console and cannot do this. Update it on Server › Updates so they match.");
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "The command failed. Check Logs.").trim());
  return JSON.parse(r.stdout) as unknown;
}

/** cliJson with its reply checked by `g`. */
export async function cliJsonAs<T>(g: Guard<T>, ...args: string[]): Promise<T> {
  return checked(await cliJson(...args), g, verbName(args));
}

/** A CLI verb with the message on stdin (the notice verbs); its one JSON answer, checked by `g`. */
export async function cliJsonStdin<T>(g: Guard<T>, args: string[], stdin: string): Promise<T> {
  const r = await api(isCliRaw, "/api/cli", { args, stdin });
  if (r.error) throw new Error(r.error);
  if (r.code === 2) throw new Error("The game server is older than this console and cannot do this. Update it on Server › Updates so they match.");
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "The command failed. Check Logs.").trim());
  return checked(JSON.parse(r.stdout) as unknown, g, verbName(args));
}

/** A queued verb's `{id, result}` as the engine's result in words (old queuedText). */
export const queuedText = (r: unknown, verb: string): string => {
  if (r && typeof r === "object") {
    const q = r as Queued;
    return q.result == null ? `Queued as #${q.id}. The game server has not run it yet, so it may be stopped.` : resultText(verb, q.result);
  }
  return String(r ?? "");
};

/** Whole days for a ban (1 to 3650), `null` for until lifted, or `false` for anything else (old banDaysInput). */
export function parseBanDays(v: string | null | undefined): number | null | false {
  const t = String(v ?? "").trim();
  if (t === "") return null;
  if (/^\d+$/.test(t) && Number(t) >= 1 && Number(t) <= 3650) return Number(t);
  return false;
}
export const muteDaysError = (): string => "Days must be a whole number from 1 to 3650. Leave days blank to mute until you lift it.";
export const banDaysError = (): string => "Days must be a whole number from 1 to 3650. Leave days blank to ban until you lift it.";

/** Free text as the words a CLI verb takes after its fixed arguments (the old `.split(/\s+/).filter(Boolean)`). */
export const words = (s: string): string[] => s.trim().split(/\s+/).filter(Boolean);

/** The first line of a text, cut to `n` characters, for a table cell. */
export const firstLine = (t: unknown, n = 140): string => String(t ?? "").split("\n")[0]!.slice(0, n);

export { errText };
