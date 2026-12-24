import { FormFieldValues, FormMode } from "./form-detector.js";

/**
 * The world's appearance lists, in the server's order (the FSD MULTICHOICE order: SPACE steps to the next word). They come
 * from the server (the creation/stat-editor message's `appearance`), never a fixed copy: a world edits them
 * (SYS-platform-beta/appearance-words-editable).
 */
export interface AppearanceLists {
  hairLength: readonly string[];
  hairColor: readonly string[];
  eyeColor: readonly string[];
}

/** A word as the form draws it and as the server lists it compare equal ("Dark-Brown" = "dark brown"). */
export function sameWord(a: string, b: string): boolean {
  const n = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, "-");
  return n(a) === n(b);
}

const EXIT_OPTIONS = ["save", "edit", "quit"];

const BS = "\x08";
const CR = "\r";
const SPACE = " ";
const DOWN = "\x1b[B";

interface ScribeStep {
  data: string;
  delay: number;
}

function clearField(currentText: string): string {
  return BS.repeat(currentText.length);
}

function cycleCount(options: readonly string[], current: string, target: string): number {
  const currentIdx = options.findIndex((w) => sameWord(w, current));
  const targetIdx = options.findIndex((w) => sameWord(w, target));
  if (currentIdx === -1 || targetIdx === -1) return 0;
  let presses = targetIdx - currentIdx;
  if (presses < 0) presses += options.length;
  return presses;
}

export function buildFormScript(
  mode: FormMode,
  initial: FormFieldValues,
  desired: FormFieldValues,
  lists: AppearanceLists,
): ScribeStep[] {
  const steps: ScribeStep[] = [];
  const FIELD_DELAY = 50;
  const TYPE_DELAY = 30;

  const isTraining = mode === "training";

  if (!isTraining) {
    const nameClear = clearField(initial.givenName);
    if (nameClear) steps.push({ data: nameClear, delay: TYPE_DELAY });
    steps.push({ data: desired.givenName + CR, delay: FIELD_DELAY });
  } else {
    steps.push({ data: CR, delay: FIELD_DELAY });
  }

  const familyClear = clearField(initial.familyName);
  if (familyClear) steps.push({ data: familyClear, delay: TYPE_DELAY });
  steps.push({ data: desired.familyName + CR, delay: FIELD_DELAY });

  // Race/class are skipped — cursor jumps from family name to strength
  const statKeys: (keyof FormFieldValues["stats"])[] = ["str", "int", "wil", "agi", "hea", "cha"];
  for (const key of statKeys) {
    const currentStr = String(initial.stats[key].current);
    const desiredVal = desired.stats[key].current;
    const clear = clearField(currentStr);
    if (clear) steps.push({ data: clear, delay: TYPE_DELAY });
    steps.push({ data: String(desiredVal) + CR, delay: FIELD_DELAY });
  }

  const hlCount = cycleCount(lists.hairLength, initial.hairLength, desired.hairLength);
  for (let i = 0; i < hlCount; i++) steps.push({ data: SPACE, delay: TYPE_DELAY });
  steps.push({ data: DOWN, delay: FIELD_DELAY });

  const hcCount = cycleCount(lists.hairColor, initial.hairColour, desired.hairColour);
  for (let i = 0; i < hcCount; i++) steps.push({ data: SPACE, delay: TYPE_DELAY });
  steps.push({ data: DOWN, delay: FIELD_DELAY });

  const ecCount = cycleCount(lists.eyeColor, initial.eyeColour, desired.eyeColour);
  for (let i = 0; i < ecCount; i++) steps.push({ data: SPACE, delay: TYPE_DELAY });
  steps.push({ data: DOWN, delay: FIELD_DELAY });

  steps.push({ data: CR, delay: FIELD_DELAY });

  return steps;
}

export async function executeFormScript(
  ws: WebSocket,
  steps: ScribeStep[],
): Promise<void> {
  for (const step of steps) {
    if (ws.readyState !== WebSocket.OPEN) break;
    ws.send(step.data);
    await sleep(step.delay);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
