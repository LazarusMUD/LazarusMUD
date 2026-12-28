import { roleLine } from "@lazarus/automation/model/originals";
export interface FormFieldValues {
  givenName: string;
  familyName: string;
  race: string;
  className: string;
  stats: {
    str: { min: number; max: number; current: number };
    int: { min: number; max: number; current: number };
    wil: { min: number; max: number; current: number };
    agi: { min: number; max: number; current: number };
    hea: { min: number; max: number; current: number };
    cha: { min: number; max: number; current: number };
  };
  hairLength: string;
  hairColour: string;
  eyeColour: string;
  cpLeft: number;
}

export type FormMode = null | "creation" | "training";

const FIELD_POSITIONS: Record<string, { row: number; col: number; field: string }> = {
  "4;20": { row: 4, col: 20, field: "givenName" },
  "5;20": { row: 5, col: 20, field: "familyName" },
  "6;20": { row: 6, col: 20, field: "race" },
  "7;20": { row: 7, col: 20, field: "className" },
  "16;22": { row: 16, col: 22, field: "hairLength" },
  "17;22": { row: 17, col: 22, field: "hairColour" },
  "18;22": { row: 18, col: 22, field: "eyeColour" },
  "20;14": { row: 20, col: 14, field: "exit" },
};

const STAT_ROWS: Record<number, keyof FormFieldValues["stats"]> = {
  9: "str",
  10: "int",
  11: "wil",
  12: "agi",
  13: "hea",
  14: "cha",
};

export function createEmptyFormValues(): FormFieldValues {
  const emptyStat = { min: 0, max: 0, current: 0 };
  return {
    givenName: "",
    familyName: "",
    race: "",
    className: "",
    stats: {
      str: { ...emptyStat },
      int: { ...emptyStat },
      wil: { ...emptyStat },
      agi: { ...emptyStat },
      hea: { ...emptyStat },
      cha: { ...emptyStat },
    },
    hairLength: "none",
    hairColour: "black",
    eyeColour: "black",
    cpLeft: 0,
  };
}

const CURSOR_POS_RE = /\x1b\[(\d+);(\d+)f/g;
const STRIP_ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;

export class FormDetector {
  private _mode: FormMode = null;
  private _values: FormFieldValues = createEmptyFormValues();
  private _buffer = "";
  private _onFormDetected: ((mode: FormMode, values: FormFieldValues) => void) | null = null;
  private _onFormDismissed: (() => void) | null = null;
  private _formSent = false;
  private _lastCommand = "";
  private _cpParsed = false;

  get mode() { return this._mode; }
  get values() { return this._values; }

  onFormDetected(cb: (mode: FormMode, values: FormFieldValues) => void) {
    this._onFormDetected = cb;
  }

  onFormDismissed(cb: () => void) {
    this._onFormDismissed = cb;
  }

  notifyCommand(cmd: string) {
    this._lastCommand = cmd.trim().toLowerCase();
  }

  processRawData(data: string) {
    this._buffer += data;

    if (!this._mode) {
      if (this._buffer.includes("M A J O R  M U D") && this._buffer.includes("Character Creation")) {
        const isTraining = this._lastCommand === "train stats" || this._lastCommand === "train stat";
        this._mode = isTraining ? "training" : "creation";
        this._values = createEmptyFormValues();
        this._formSent = false;
        this._cpParsed = false;
      }
    }

    if (this._mode) {
      this._parseFieldUpdates();

      if (!this._formSent && this._cpParsed) {
        this._formSent = true;
        this._onFormDetected?.(this._mode, { ...this._values });
      }

      // Creation's last line (originals role `validatingName`); the room and the prompt close it too when the set lacks it.
      const validating = roleLine("validatingName")?.trim();
      if ((validating !== undefined && this._buffer.replace(STRIP_ANSI_RE, "").includes(validating)) ||
          this._buffer.includes("Newhaven,") ||
          (this._buffer.includes("[MAJORMUD]:") && this._formSent)) {
        this._mode = null;
        this._formSent = false;
        this._buffer = "";
        this._onFormDismissed?.();
      }
    }

    if (this._buffer.length > 8000) {
      this._buffer = this._buffer.slice(-4000);
    }
  }

  private _parseFieldUpdates() {
    let match: RegExpExecArray | null;
    CURSOR_POS_RE.lastIndex = 0;

    while ((match = CURSOR_POS_RE.exec(this._buffer)) !== null) {
      const row = parseInt(match[1]);
      const col = parseInt(match[2]);
      const afterPos = this._buffer.slice(match.index + match[0].length);
      const textAfter = afterPos.replace(STRIP_ANSI_RE, "").trimStart();
      const value = textAfter.split(/[\x1b\r\n]/)[0].trim();

      if (!value) continue;

      const key = `${row};${col}`;
      const fieldInfo = FIELD_POSITIONS[key];

      if (fieldInfo) {
        switch (fieldInfo.field) {
          case "givenName": this._values.givenName = value; break;
          case "familyName": this._values.familyName = value; break;
          case "race": this._values.race = value; break;
          case "className": this._values.className = value; break;
          case "hairLength": this._values.hairLength = value.toLowerCase(); break;
          case "hairColour": this._values.hairColour = value.toLowerCase(); break;
          case "eyeColour": this._values.eyeColour = value.toLowerCase(); break;
        }
      }

      if (row === 20 && col === 33) {
        const num = parseInt(value);
        if (!isNaN(num)) {
          this._values.cpLeft = num;
          this._cpParsed = true;
        }
      }

      const statKey = STAT_ROWS[row];
      if (statKey) {
        const num = parseInt(value);
        if (isNaN(num)) continue;
        if (col === 19) this._values.stats[statKey].min = num;
        else if (col === 27) this._values.stats[statKey].max = num;
        else if (col === 34) this._values.stats[statKey].current = num;
      }
    }
  }
}

export function cpCost(pointsAboveMin: number): number {
  if (pointsAboveMin <= 0) return 0;
  let cost = 0;
  let remaining = pointsAboveMin;
  let bracket = 1;
  while (remaining > 0) {
    const inBracket = Math.min(10, remaining);
    cost += inBracket * bracket;
    remaining -= inBracket;
    bracket++;
  }
  return cost;
}

export function totalCpBudget(values: FormFieldValues): number {
  let spent = 0;
  for (const stat of Object.values(values.stats)) {
    spent += cpCost(stat.current - stat.min);
  }
  return values.cpLeft + spent;
}
