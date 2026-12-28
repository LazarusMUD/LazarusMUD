/**
 * SYS-platform-beta/addon-host-core H2: which server release this is, for an add-on's `core` range (ADR-0042 rule 5).
 * A release install is a git checkout of a signed tag (deploy/update.mjs moves it tag to tag), so the release is the
 * nearest `v<semver>` tag: `git describe --tags --abbrev=0 --match v*`. A checkout with no such tag (a fresh clone of a
 * branch, a source tree without git) is `0.0.0`, so an add-on that names a release range is refused with that reason
 * rather than loaded on a guess. The engine package's own version (0.1.0) is not the release and is never used.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isDevInstall } from "./devSigner.js";
import { parseVersion } from "./semver.js";

/** The fallback when no release tag can be read. */
export const UNKNOWN_RELEASE = "0.0.0";

/** `v0.1.33` (or `0.1.33`) -> `0.1.33`; anything else -> undefined. */
export function releaseOfTag(tag: string): string | undefined {
  const t = tag.trim().replace(/^v/, "");
  return parseVersion(t) ? t : undefined;
}

export type GitRun = (args: string[], cwd: string) => string;

const runGit: GitRun = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 });

/** The release the install at `repoDir` is: its nearest `v*` tag, else `0.0.0`. Read once at the console's start. */
export function coreRelease(repoDir: string, git: GitRun = runGit): string {
  try {
    return releaseOfTag(git(["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*"], repoDir)) ?? UNKNOWN_RELEASE;
  } catch {
    return UNKNOWN_RELEASE;
  }
}

/** The newest released version a CHANGELOG names (`## v0.1.43`; `## Unreleased` skipped), else undefined. */
export function changelogRelease(text: string): string | undefined {
  for (const m of text.matchAll(/^## (v?\d+\.\d+\.\d+)\s*$/gm)) {
    const r = releaseOfTag(m[1]!);
    if (r) return r;
  }
  return undefined;
}

/**
 * The release the console checks add-ons' `core` ranges against. A release install: `coreRelease` (its tag). A dev install
 * (devSigner.ts `isDevInstall`, the same one check; editor-addon-move part 5b-ii) has no release tags (they live in the
 * release repo), so without one it is the newest release its CHANGELOG.md names: the code it holds is at least that.
 */
export function installRelease(repoDir: string, git: GitRun = runGit): string {
  const tagged = coreRelease(repoDir, git);
  if (tagged !== UNKNOWN_RELEASE || !isDevInstall(repoDir)) return tagged;
  const log = path.join(repoDir, "CHANGELOG.md");
  return (fs.existsSync(log) && changelogRelease(fs.readFileSync(log, "utf8"))) || UNKNOWN_RELEASE;
}
