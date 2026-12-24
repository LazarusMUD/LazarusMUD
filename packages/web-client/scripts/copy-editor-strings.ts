// SYS-platform-beta/copy-editor-pass (owner s759): list the player-facing strings a change adds or rewrites, so the
// independent copy editor (mmud/docs/copy-editor-brief.md) sees the strings and nothing of the writer's reasoning.
//
//   npx tsx scripts/copy-editor-strings.ts [base]      base defaults to dev; compares base...working tree
//
// Covers the web client's src (tests excluded), the automation package's src and the CHANGELOG's top section.
// Prints one line per new string: path:line<TAB>text. A string that only moved (same text elsewhere in the old
// file) is not listed. Game text never reaches this list's rewrite step: the brief says to leave it alone.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { strings } from "../src/copy/clientStrings";

const base = process.argv[2] ?? "dev";
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });

const isClient = (p: string) =>
  /^packages\/(web-client|automation)\/src\/.*\.tsx?$/.test(p) && !/\.(test|spec)\.tsx?$|\.d\.ts$/.test(p);
/** A string a player could read: has a letter and a space, no code-looking characters. */
export const playerLike = (t: string) => /[A-Za-z]/.test(t) && /\s/.test(t.trim()) && !/[{}<>=;$]|^\.|\/\//.test(t);

const changed = git("diff", "--name-only", base, "--").split("\n").filter(Boolean);
const tmp = mkdtempSync(join(tmpdir(), "copy-editor-"));
const out: string[] = [];
for (const p of changed.filter(isClient)) {
  const abs = join(root, p);
  if (!existsSync(abs)) continue;
  let old = new Set<string>();
  try {
    const f = join(tmp, p.replace(/\//g, "_"));
    writeFileSync(f, git("show", `${base}:${p}`));
    old = new Set(strings(f).map((s) => s.text.replace(/\s+/g, " ").trim()));
  } catch { /* new file: every string is new */ }
  for (const s of strings(abs)) {
    const t = s.text.replace(/\s+/g, " ").trim();
    if (playerLike(t) && !old.has(t)) out.push(`${p}:${s.line}\t${t}`);
  }
}
if (changed.includes("CHANGELOG.md")) {
  const top = (txt: string) => (txt.split(/\n## /)[1] ?? "").split("\n").filter((l) => /^\s*[-*] /.test(l)).map((l) => l.trim());
  let oldTop = new Set<string>();
  try { oldTop = new Set(top(git("show", `${base}:CHANGELOG.md`))); } catch { /* none */ }
  top(readFileSync(join(root, "CHANGELOG.md"), "utf8")).forEach((l) => { if (!oldTop.has(l)) out.push(`CHANGELOG.md\t${l}`); });
}
console.log(out.length ? out.join("\n") : "(no new player-facing strings)");
