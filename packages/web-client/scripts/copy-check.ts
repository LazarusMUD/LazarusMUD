// SYS-platform-beta/copy-checks-whole-client (owner s759): the writing guide's machine checks (mmud/docs/writing-guide.md §8) on any file, for text the
// repo gate (src/copy/copyChecks.test.ts) can't reach: pick pages, brief drafts, a CHANGELOG line before it lands.
//
//   npx tsx scripts/copy-check.ts <file.html|file.md|file.txt>... [--skip <text>]...
//
// Checks: banned phrases and the em dash and "&" rules (§2 rules 3, 4 and 11), the word list (§2 rule 5), sentence length
// (§2 rule 2). Label budgets
// need the element kind, so they stay with labelBudgets.test.ts. A pick page's "before" column breaks the rules on
// purpose: mark it with `data-copy-skip` on its element (dropped here), or pass its text with --skip. Prints one line per
// hit; exits 1 when there is any.
import { readFileSync } from "node:fs";
import { bannedHits, glossaryNames, htmlText, longSentences, wordMisuses } from "../src/copy/copyRules";

const args = process.argv.slice(2);
const skip: string[] = [];
const files: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--skip") skip.push(args[++i] ?? "");
  else files.push(args[i]!);
}
if (!files.length) {
  console.error("usage: npx tsx scripts/copy-check.ts <file.html|file.md|file.txt>... [--skip <text>]...");
  process.exit(2);
}

/** Drop elements marked data-copy-skip (nesting of the same tag is not handled: mark the innermost block). */
const dropSkipped = (html: string) => html.replace(/<(\w+)\b[^>]*\bdata-copy-skip\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
const names = glossaryNames();
let hits = 0;
for (const file of files) {
  const raw = readFileSync(file, "utf8");
  const blocks = /\.html?$/i.test(file) ? htmlText(dropSkipped(raw)) : raw.split(/\n\s*\n|\n(?=\s*[-*] )/).map((b) => b.replace(/\s+/g, " ").trim());
  for (const block of blocks) {
    if (!block || skip.some((s) => s && block.includes(s))) continue;
    const found = [
      ...bannedHits(block).map((h) => `banned "${h}"`),
      ...wordMisuses(block, names).map((h) => `word ${h}`),
      ...longSentences(block).map((h) => `long ${h.slice(0, 160)}`),
    ];
    for (const f of found) console.log(`${file}\t${f}`);
    hits += found.length;
  }
}
console.log(hits ? `${hits} hit(s): mmud/docs/writing-guide.md §2` : "no hits");
process.exit(hits ? 1 : 0);
