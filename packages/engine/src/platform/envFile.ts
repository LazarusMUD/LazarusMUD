/**
 * SYS-platform-beta/console-settings: read, merge and write the sysop's env files (`engine.env`, `watchdog.env`,
 * `deploy/.env`). The console is their only writer besides the installer, so no person edits them by hand.
 *
 * Three readers parse these files: zsh `source` (watchdog.sh), node `--env-file`, and compose `env_file` (which
 * interpolates `$` in unquoted and double-quoted values). A value outside the safe set is written single-quoted, which
 * all three read literally. A value holding `'` or a line break is refused: no single-quoted form exists for it.
 */
import fs from "node:fs";
import path from "node:path";

/** Characters every reader takes literally without quotes. */
const SAFE = /^[A-Za-z0-9_./:@+,-]*$/;
const NAME = /^[A-Z][A-Z0-9_]*$/;

/** Why a value can't be stored, in plain words, or null when it can. */
export function envValueProblem(value: string): string | null {
  if (/[\r\n]/.test(value)) return "A setting can't contain a line break.";
  if (value.includes("'")) return "A setting can't contain a ' (single quote).";
  return null;
}

/** The text of the right-hand side of NAME=… for this value. */
export function quoteEnvValue(value: string): string {
  const problem = envValueProblem(value);
  if (problem) throw new Error(problem);
  return SAFE.test(value) ? value : `'${value}'`;
}

function unquote(raw: string): string {
  const v = raw.trim();
  if (v.length >= 2 && (v[0] === "'" || v[0] === '"') && v[v.length - 1] === v[0]) return v.slice(1, -1);
  return v;
}

/** Live NAME=value lines (comments and blanks skipped), values unquoted. A later line wins, as in every reader. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) out[m[1]] = unquote(m[2]);
  }
  return out;
}

/**
 * Apply changes to env-file text, keeping comments, unknown keys and line endings. A value replaces the live line, else
 * the first commented `# NAME=` line, else appends (the installer's `setEnvLine` rule). null removes the live line;
 * when a commented `# NAME=` line exists elsewhere the example's hint stays.
 */
export function mergeEnv(text: string, changes: Record<string, string | null>): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  for (const [name, value] of Object.entries(changes)) {
    if (!NAME.test(name)) throw new Error(`Not a setting name: ${name}`);
    const live = new RegExp(`^${name}=`);
    const i = lines.findIndex((l) => live.test(l));
    if (value === null) {
      if (i >= 0) lines.splice(i, 1);
      continue;
    }
    const line = `${name}=${quoteEnvValue(value)}`;
    const j = i >= 0 ? i : lines.findIndex((l) => new RegExp(`^#\\s*${name}=`).test(l));
    if (j >= 0) lines[j] = line;
    else {
      if (lines.length && lines[lines.length - 1] === "") lines.pop();
      lines.push(line, "");
    }
  }
  return lines.join(eol);
}

/** Write a private file in one step: temp file (mode 600) in the same folder, fsync, rename, then chmod 600. */
export function writeEnvAtomic(file: string, text: string): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  const fd = fs.openSync(tmp, "w", 0o600);
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  fs.chmodSync(file, 0o600);
}

/** Read a file (missing = empty), merge the changes, write it back privately. Returns the new parsed values. */
export function updateEnvFile(file: string, changes: Record<string, string | null>): Record<string, string> {
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const after = mergeEnv(before, changes);
  writeEnvAtomic(file, after);
  return parseEnv(after);
}
