// The `options` verb (the original game's own settings): types, words, and the one confirmed change used by Game >
// Game options and by the Invites switch under Server › Settings › Sign-up (same option, same confirm).
import { cliAs, errText } from "./api";
import { arrOf, either, isBool, isNum, isQueued, isStr, opt, shape, type Guard } from "./reply";
import { toast } from "../kit/toasts";
import { ask } from "../kit/Ask";
import { choiceWords, resultText } from "./words";

export interface GameOption {
  name: string;
  title?: string;
  label: string;
  group?: string;
  value: string | number | boolean;
  default: string | number | boolean;
  choices?: string[];
  range?: [number, number];
  restartOnly?: boolean;
  inForce?: string | number | boolean;
}
const isOptionValue = either(isStr, isNum, isBool);
const isRange: Guard<[number, number]> = (v): v is [number, number] => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);
export const isGameOption: Guard<GameOption> = shape({
  name: isStr, title: opt(isStr), label: isStr, group: opt(isStr), value: isOptionValue, default: isOptionValue, choices: opt(arrOf(isStr)),
  range: opt(isRange), restartOnly: opt(isBool), inForce: opt(isOptionValue),
});

/** An option's value as words: yes/no, its choice's name, or the value. */
export function optionWords(o: Pick<GameOption, "default" | "choices">, v: unknown): string {
  return typeof o.default === "boolean" ? (v ? "yes" : "no") : Array.isArray(o.choices) ? choiceWords(o.choices[Number(v) - 1] ?? v) : String(v);
}

/** The confirm's wording for a change: "back to its default of 5" or "to 4". */
export function changeWords(o: Pick<GameOption, "default" | "choices">, raw: string): string {
  return raw === "default" ? `back to its default of ${optionWords(o, o.default)}`
    : `to ${typeof o.default === "boolean" ? raw : Array.isArray(o.choices) ? choiceWords(o.choices[Number(raw) - 1] ?? raw) : raw}`;
}

/** Groups in the order the verb sent them. */
export function groupOptions(options: GameOption[]): [string, GameOption[]][] {
  const groups = new Map<string, GameOption[]>();
  for (const o of options) {
    const g = o.group ?? "Other";
    groups.set(g, [...(groups.get(g) ?? []), o]);
  }
  return [...groups];
}

/**
 * Turning the invite gate off opens sign-up to anyone, so the confirm says so and says whether the robot check
 * (Turnstile) and email are on, the two guards an open server leans on.
 */
export async function openSignupWords(): Promise<string> {
  const ts = await cliAs(shape({ on: opt(isBool) }), "turnstile").catch(() => null);
  const mail = await cliAs(shape({ pack: opt(isBool) }), "mail").catch(() => null);
  const robot = !ts ? "The security check could not be read." : ts.on ? "The security check is on." : "The security check is off, so scripts can sign up too.";
  const email = !mail ? "Email could not be read." : mail.pack ? "Email is on." : "Email is off, so you have no way to email new players.";
  return `\n\nAnyone can sign up. ${robot} ${email}`;
}

/**
 * Send one `options` change (the verb takes pairs like XTRALVL 4 or MAXTOP default) after a confirm that says when it
 * applies. Resolves with the verb's JSON result on success, or null (cancelled, refused or not run; a toast says why).
 */
export async function applyOption(o: Pick<GameOption, "name" | "title" | "default" | "choices" | "restartOnly">, raw: string): Promise<string | null> {
  const name = o.title ?? o.name;
  const words = changeWords(o, raw);
  const when = o.restartOnly ? "It applies when the game server next restarts." : "It applies at once, for every player.";
  const extra = o.name === "INVITEGATE" && raw === "no" ? await openSignupWords() : "";
  if (!await ask(`Set ${name} ${words}? ${when}${extra}`, { yes: "Set Value" })) return null;
  let result: string | null | undefined;
  try {
    result = (await cliAs(isQueued, "options", o.name, raw))?.result;
  } catch (e) {
    toast(`Could not set ${name}. ${errText(e)}`, true);
    return null;
  }
  if (result === null || result === undefined) { toast(`${name}: the game server has not carried out the request yet. Check on Server › Updates that the game server is running.`, true); return null; }
  // plain-language UI: the refusal names the option by its title, not the original's option name
  if (!result.startsWith("{")) { toast(`Could not set ${name}. ${resultText("options", result).split(o.name).join(name)}`, true); return null; }
  toast(`${name} set ${words}.${o.restartOnly ? " It applies at the next restart." : ""}`);
  return result;
}
