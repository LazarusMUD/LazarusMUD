// Copies the text data files that sit beside engine modules into dist/ (tsc emits only .js). Listed here, one per file.
import { copyFileSync } from "node:fs";
for (const f of ["net/commonPasswords.txt"]) copyFileSync(new URL(`../src/${f}`, import.meta.url), new URL(`../dist/${f}`, import.meta.url));
