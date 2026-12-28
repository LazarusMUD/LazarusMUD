// A live verb (SYS-platform-beta/console-command-queue), from the old console.js live()/watchWaiting(): queue it, wait
// for the game server (the CLI's --wait), and say the result in plain words. If the game does not pick it up, say so and
// offer to cancel it; keep watching until it runs or is cancelled (5 minutes at most).
import { cliAs, errText } from "./api";
import { either, isQueued, isStr, opt, optNul, isBool, shape } from "./reply";
import { refreshQueue } from "./store";
import { resultText, sentenceAnswer } from "./words";

export type SayKind = "" | "wait" | "ok" | "err";
export interface SayExtra { label: string; run: () => void }
/** Show one line of an action's progress: its text, its kind, and at most one button (Cancel This Action). */
export type Say = (text: string, kind?: SayKind, extra?: SayExtra) => void;

const FAILED = /^(failed|No reset was |bad |unknown |no such|no character|no open|no closed|ambiguous|name taken|kick the|Gang .+ not found|You cannot|missing |[A-Z][A-Z0-9_]+ must be )/;

/** Say what the game server answered: a whole sentence as it stands, anything else after the action's name. */
function sayResult(label: string, verb: string, result: string | null | undefined, say: Say, kind: SayKind) {
  const answer = sentenceAnswer(verb, result);
  if (answer) say(answer.text, answer.ok ? "ok" : "err");
  else say(`${label}: ${resultText(verb, result)}`, kind);
}

/** Resolves with the server's raw result (null if it has not run, or on an error, which `say` has shown). */
export async function runLive(label: string, args: string[], say: Say): Promise<string | null> {
  const verb = args[0]!;
  say(`${label}: working…`, "wait");
  const slow = setTimeout(() => say(`${label}: waiting for the game server to pick this up…`, "wait"), 4000);
  try {
    const r = await cliAs(either(isQueued, isStr), ...args, "--wait");
    clearTimeout(slow);
    if (r && typeof r === "object" && "result" in r) {
      if (r.result === null) {
        watchWaiting(r.id, label, verb, say);
        return null;
      }
      sayResult(label, verb, r.result, say, FAILED.test(r.result) ? "err" : "ok");
      void refreshQueue();
      return r.result;
    }
    say(`${label}: ${typeof r === "string" && r ? r : "done"}`, "ok");
  } catch (e) {
    clearTimeout(slow);
    say(`${label}: ${errText(e)}`, "err");
  }
  return null;
}

function watchWaiting(id: number, label: string, verb: string, say: Say) {
  let stop = false;
  const cancel = async () => {
    stop = true;
    try {
      const r = await cliAs(shape({ cancelled: opt(isBool), result: optNul(isStr) }), "queue", "cancel", String(id), "--json");
      say(r.cancelled ? `${label}: cancelled` : `${label}: it ran before you could cancel it. ${resultText(verb, r.result)}`, r.cancelled ? "ok" : "err");
    } catch (e) {
      say(`${label}: ${errText(e)}`, "err");
    }
    void refreshQueue();
  };
  say(`${label}: the game server has not acted on this yet, so it may be stopped. The action runs when the game server starts, unless you cancel it first. A restart is the exception: it is dropped if the game server has not acted on it within 3 minutes.`, "wait", { label: "Cancel This Action", run: () => void cancel() });
  void refreshQueue();
  const started = Date.now();
  const tick = async () => {
    if (stop) return;
    try {
      const row = await cliAs(shape({ done_at: optNul(isStr), result: optNul(isStr) }), "queue", "show", String(id), "--json");
      if (row && row.done_at) {
        if (!stop) sayResult(label, verb, row.result, say, "ok");
        void refreshQueue();
        return;
      }
    } catch {
      /* keep waiting */
    }
    if (Date.now() - started < 5 * 60_000) setTimeout(() => void tick(), 3000);
  };
  setTimeout(() => void tick(), 3000);
}
