// The console's two ways to the server (SYS-platform-beta/console-react-port, from the old console.js): JSON routes
// under /api, and admin CLI verbs on the running build through POST /api/cli. Every typed read passes a guard
// (lib/reply.ts, SYS-platform-beta/admin-console-reply-unchecked): `api(isX, path)`, `cliAs(isX, ...args)`.
import { checked, isNum, isStr, opt, optNul, parsedAs, shape, type Guard, type Queued } from "./reply";

export type CliRaw = { code: number; stdout: string; stderr: string; error?: string };
export const isCliRaw: Guard<CliRaw> = shape({ code: isNum, stdout: isStr, stderr: isStr, error: opt(isStr) });
export type { Queued };

/** GET (no body) or POST (a JSON body) an /api route, its reply checked by `g`; throws with the server's own error words. */
export async function api<T>(g: Guard<T>, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = body === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Requested-With": "lazarusmud-console" },
    body: JSON.stringify(body),
  };
  const res = await fetch(path, init);
  const data = (await res.json().catch(() => ({ error: "The console could not read the reply. Try again." }))) as unknown;
  if (res.status === 401) throw new Error("You are signed out. Open the LazarusMUD Admin app to sign in again.");
  const err = typeof data === "object" && data !== null ? (data as { error?: unknown }).error : undefined;
  if (err) throw new Error(String(err));
  return checked(data, g, path.split("?")[0]!);
}

/** A CLI result (from /api/cli or the live stream) as the verb's output, or the error it reports. */
export function cliReply(r: CliRaw, args: string[]): unknown {
  if (r.error) throw new Error(r.error);
  if (r.code === 2) throw new Error("The game server is older than this console and cannot do this. Update it on Server › Updates so they match.");
  if (r.code !== 0 && r.code !== 3) throw new Error((r.stderr || r.stdout || "The command failed. Check Logs.").trim());
  const out = r.stdout.trim();
  const lines = out.split("\n").filter(Boolean);
  try {
    return lines.length > 1 ? lines.map((l) => JSON.parse(l) as unknown) : (JSON.parse(out) as unknown);
  } catch {
    return out;
  }
}

/** The verb's name for a reply error: its first two words. */
export const verbName = (args: readonly string[]): string => args.slice(0, 2).join(" ");

/** Run an admin CLI verb on the running build; JSON output parsed when it is JSON, unchecked (narrow it, or use cliAs). */
export async function cli(...args: string[]): Promise<unknown> {
  return cliReply(await api(isCliRaw, "/api/cli", { args }), args);
}

/** Run an admin CLI verb; its reply checked by `g`. A plain-text reply the guard refuses is the verb's own words (a
 *  refusal printed with exit 0), so it is the error as it stands. */
export async function cliAs<T>(g: Guard<T>, ...args: string[]): Promise<T> {
  const v = await cli(...args);
  if (typeof v === "string" && v && !g(v)) throw new Error(v);
  return checked(v, g, verbName(args));
}

/** A `--json`-less verb whose queued reply carries a JSON `result`: the checked result, or null when it has not run. */
export async function cliResultAs<T>(g: Guard<T>, ...args: string[]): Promise<T | null> {
  const r = await cliAs(isQueuedLoose, ...args);
  return r.result ? parsedAs(r.result, g, verbName(args)) : null;
}
const isQueuedLoose = shape({ result: optNul(isStr) });

export const pj = (s: string | null | undefined): unknown => {
  try {
    return s == null ? null : (JSON.parse(s) as unknown);
  } catch {
    return null;
  }
};

/** An error's message, whatever was thrown. */
export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
