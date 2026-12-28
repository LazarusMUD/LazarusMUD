/**
 * SYS-platform-beta/password-strength-nist: common and breached passwords of 12 characters or more, lower-cased, refused
 * as a new password (NIST SP 800-63B §3.1.1.2: check against a list of commonly used or compromised values). Shorter ones
 * are left out: the minimum (PASSWORD_MIN) refuses them anyway. Host/client surface, not game content (ADR-0021).
 *
 * Source (MIT, github.com/danielmiessler/SecLists, Passwords/Common-Credentials): 100k-most-used-passwords-NCSC.txt plus
 * the first 100,000 lines of xato-net-10-million-passwords-1000000.txt; kept: 12-128 printable ASCII characters, not a
 * `$hex[` or `@domain` artefact; lower-cased, sorted, de-duplicated. Built 2026-11-13 (s407).
 *
 * The words live in commonPasswords.txt (one per line, beside this file), read once when this module loads; `pnpm build`
 * copies the file next to the compiled module (scripts/copy-data.mjs).
 */
import { readFileSync } from "node:fs";

export const COMMON_PASSWORDS: ReadonlySet<string> = new Set(
  readFileSync(new URL("./commonPasswords.txt", import.meta.url), "utf8").split("\n").filter((w) => w !== ""),
);
