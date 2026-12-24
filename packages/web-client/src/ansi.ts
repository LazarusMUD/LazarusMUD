/**
 * ANSI SGR text to styled runs, for the picker's realm views (the engine's `menuText` carries the game's own colour codes).
 * Handled: 0 (reset), 1 (bold = bright), 30-37, 39, 40-47, 49. Every other CSI sequence (cursor moves like `\x1b[79D`,
 * erase like `\x1b[K`) is dropped.
 */
export interface AnsiRun {
  text: string;
  /** Foreground colour (CSS), absent = the panel default. */
  fg?: string;
  /** Background colour (CSS); 40 (black) is the panel's own background, so it is absent. */
  bg?: string;
}

const NORMAL = ["#000000", "#cc4444", "#44aa44", "#bba033", "#4466cc", "#aa55aa", "#33aaaa", "#cccccc"];
const BRIGHT = ["#808080", "#ff6666", "#66dd66", "#ffee55", "#7799ff", "#ff77ff", "#55eeee", "#ffffff"];

// eslint-disable-next-line no-control-regex
const CSI = /\x1b\[([0-9;?]*)([@-~])/g;

export function parseAnsi(input: string): AnsiRun[] {
  const runs: AnsiRun[] = [];
  let fg: number | null = null;
  let bg: number | null = null;
  let bold = false;
  const push = (text: string) => {
    if (!text) return;
    const run: AnsiRun = { text };
    if (fg !== null) run.fg = (bold ? BRIGHT : NORMAL)[fg];
    else if (bold) run.fg = BRIGHT[7];
    if (bg !== null && bg !== 0) run.bg = NORMAL[bg];
    const last = runs[runs.length - 1];
    if (last && last.fg === run.fg && last.bg === run.bg) last.text += text;
    else runs.push(run);
  };
  let at = 0;
  for (const m of input.matchAll(CSI)) {
    push(input.slice(at, m.index));
    at = m.index! + m[0].length;
    if (m[2] !== "m") continue;
    const codes = m[1] === "" ? [0] : m[1]!.split(";").map((c) => (c === "" ? 0 : Number(c)));
    for (const c of codes) {
      if (c === 0) { fg = null; bg = null; bold = false; }
      else if (c === 1) bold = true;
      else if (c >= 30 && c <= 37) fg = c - 30;
      else if (c === 39) fg = null;
      else if (c >= 40 && c <= 47) bg = c - 40;
      else if (c === 49) bg = null;
    }
  }
  push(input.slice(at));
  return runs.map((r) => ({ ...r, text: r.text.replace(/\r/g, "") }));
}
