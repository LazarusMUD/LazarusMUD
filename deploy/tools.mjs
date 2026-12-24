// SYS-platform-beta/installer-tool-install (owner s382): the installer offers to install a missing git, Node.js or pnpm, one
// y/N each, with the exact command shown first. Docker's command is shown for the person to run (an app window, a licence and
// a first start are theirs to click through), then the installer waits and looks again. No yes, no install: under --yes,
// --dry-run or without a terminal nothing is installed. Used by install.mjs step 1 and `install.mjs --tools`; a computer
// without Node.js starts with get-tools.sh or windows/get-tools.ps1, which offer only Node.js and then come here.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** The oldest Node.js the console's and the watchdog's jobs start on (`--env-file`, linux/install-watchdog.sh and its kin). */
const JOBS_NODE_MAJOR = 22;
export const TOOL_ORDER = ["git", "node", "pnpm", "docker"];
const NAMES = { git: "git", node: "Node.js", pnpm: "pnpm", docker: "Docker" };

/** The versions this copy of the game is made with: Node.js from .nvmrc, pnpm from the game server's Dockerfile (where
 *  linux/install-prereqs.sh reads it too). A version that cannot be read is null, and that tool is then not offered. */
export function pinnedVersions(repo) {
  const read = (f) => { try { return fs.readFileSync(path.join(repo, f), "utf8"); } catch { return ""; } };
  return {
    node: /^\s*v?(\d+\.\d+\.\d+)\s*$/.exec(read(".nvmrc"))?.[1] ?? null,
    pnpm: /^RUN npm install -g pnpm@([0-9.]+)/m.exec(read("deploy/Dockerfile.engine"))?.[1] ?? null,
  };
}

/** The first `cmd` on the PATH, or null: shown to the person, so they know which copy a question is about. */
export function whereIs(cmd, { env = process.env, platform = process.platform } = {}) {
  const names = platform === "win32" ? [`${cmd}.exe`, `${cmd}.cmd`] : [cmd];
  for (const dir of (env.PATH || "").split(platform === "win32" ? ";" : ":")) {
    for (const n of names) if (dir && fs.existsSync(path.join(dir, n))) return path.join(dir, n);
  }
  return null;
}

/** The version manager a Node.js at `file` belongs to: "nvm", "nvm-windows", "fnm", "volta", "other" (known, not offered) or null. */
export function versionManager(file, { platform = process.platform, env = process.env } = {}) {
  const p = String(file).replaceAll("\\", "/");
  if (/\/\.?volta\//i.test(p)) return "volta";
  if (/\/\.?fnm\/|\/fnm_multishells\//i.test(p)) return "fnm";
  if (platform === "win32") return env.NVM_HOME ? "nvm-windows" : null;
  if (/\/\.?nvm\//.test(p)) return "nvm";
  return /\/\.?(asdf|mise|nodenv|n)\//.test(p) ? "other" : null;
}

/** True when Node.js `have` has the first number of `pin` and is no older: the rule scripts/prod-smoke.sh has too. */
export function nodeFits(have, pin) {
  if (!pin) return true;
  const [a, b] = [have, pin].map((v) => v.split(".").map(Number));
  return a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] >= b[2]));
}

/** Which package manager can be used here: "brew", "winget", "apt" (Ubuntu and Debian, through install-prereqs.sh) or null. */
export function packageManager({ platform = process.platform, found, osRelease = "/etc/os-release" }) {
  if (platform === "darwin") return found("brew") ? "brew" : null;
  if (platform === "win32") return found("winget") ? "winget" : null;
  let text = "";
  try { text = fs.readFileSync(osRelease, "utf8"); } catch { return null; }
  return /^ID="?(ubuntu|debian)"?\s*$/m.test(text) && found("apt-get") ? "apt" : null;
}

/** The commands that install one tool, as [[cmd, ...args], ...] run in order, or null when there is no way to offer it.
 *  `npm`: "own" (npm's global folder is this user's), "system" (it is /usr, as with apt's Node.js), "root" (another folder
 *  that needs sudo) or null (no npm). `vm`: the version manager the Node.js found belongs to. */
export function installCommands(tool, { manager, versions, repo, npm = null, vm = null }) {
  const prereqs = (only) => [["sudo", path.join(repo, "deploy/linux/install-prereqs.sh"), "--only", only]];
  const winget = (id, version) => [["winget", "install", "--exact", "--id", id, ...(version ? ["--version", version] : []), "--source", "winget"]];
  if (tool === "pnpm") {
    if (!versions.pnpm || !npm) return null;
    const cmd = ["npm", "install", "-g", `pnpm@${versions.pnpm}`];
    if (npm === "own") return [cmd];
    return manager === "apt" && npm === "system" ? prereqs("pnpm") : [["sudo", ...cmd]];
  }
  if (tool === "node") {
    if (!versions.node) return null;
    const v = versions.node;
    if (vm === "volta") return [["volta", "install", `node@${v}`]];
    if (vm === "fnm") return [["fnm", "install", v], ["fnm", "default", v]];
    if (vm === "nvm-windows") return [["nvm", "install", v], ["nvm", "use", v]];
    // nvm is a function of the shell, not a program.
    if (vm === "nvm") return [["bash", "-c", `. "\${NVM_DIR:-$HOME/.nvm}/nvm.sh" && nvm install ${v} && nvm alias default ${v}`]];
    if (vm) return null;
    const formula = `node@${versions.node.split(".")[0]}`;
    // Homebrew does not put an older major on the PATH by itself; linking one that already is there does nothing.
    if (manager === "brew") return [["brew", "install", formula], ["brew", "link", "--force", formula]];
    if (manager === "winget") return winget("OpenJS.NodeJS.LTS", versions.node);
  }
  if (tool === "git") {
    if (manager === "brew") return [["brew", "install", "git"]];
    if (manager === "winget") return winget("Git.Git");
  }
  if (tool === "docker") {
    if (manager === "brew") return [["brew", "install", "--cask", "docker-desktop"]];
    if (manager === "winget") return winget("Docker.DockerDesktop");
  }
  return manager === "apt" ? prereqs(tool) : null;
}

/** The commands as the person would type them. */
export function showCommands(cmds) {
  return cmds.map((c) => c.map((a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `'${a}'`)).join(" ")).join(" && ");
}

function defaultSpawn(cmd, args, { inherit = false } = {}) {
  // npm and pnpm are .cmd files on Windows, which only a shell can start. Their arguments are fixed words, never typed text.
  const shell = process.platform === "win32" && (cmd === "npm" || cmd === "pnpm");
  const r = spawnSync(cmd, args, { encoding: "utf8", shell, stdio: inherit ? "inherit" : "pipe" });
  return { status: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error };
}

/** What is wrong with one tool: null, or { why, text } with today's plain instruction. */
export function toolProblem(tool, { spawn = defaultSpawn, versions, nodeVersion = process.versions.node }) {
  const works = (cmd) => { const r = spawn(cmd, ["--version"]); return r.status === 0 && !r.error; };
  if (tool === "node") {
    if (nodeFits(nodeVersion, versions.node)) return null;
    return { why: "old", text: `Node.js ${nodeVersion} does not fit this version of the game. Install Node.js ${versions.node.split(".")[0]} (${versions.node} or newer) from nodejs.org.` };
  }
  if (tool === "git") return works("git") ? null : { why: "missing", text: "git is not installed. Install it from git-scm.com." };
  if (tool === "pnpm") {
    const r = spawn("pnpm", ["--version"]);
    if (r.error || r.status !== 0) return { why: "missing", text: "pnpm is not installed. Run: npm install -g pnpm   (or see pnpm.io/installation)." };
    const have = /^\d+\.\d+\.\d+/m.exec(r.stdout)?.[0];
    if (!have || !versions.pnpm || Number(have.split(".")[0]) >= Number(versions.pnpm.split(".")[0])) return null;
    return { why: "old", text: `pnpm ${have} is too old. Run: npm install -g pnpm@${versions.pnpm}` };
  }
  const d = spawn("docker", ["info"]);
  if (!d.error && d.status === 0) return null;
  if (d.error) return { why: "missing", text: "Docker is not installed. Install Docker Desktop (Mac, Windows) or Docker Engine (Linux)." };
  if (/permission denied/i.test(`${d.stdout}${d.stderr}`)) return { why: "group", text: "Docker needs sudo on this computer. Add yourself to the docker group (sudo usermod -aG docker $USER), log out and in, and run this again." };
  return { why: "stopped", text: "Docker is installed but not running. Start Docker Desktop (or the docker service) and run this again." };
}

/** Whether `npm install -g` works as this user ("own"), needs sudo ("system" for /usr, else "root"), or there is no npm (null). */
function npmAccess(spawn, platform) {
  const r = spawn("npm", ["prefix", "-g"]);
  if (r.error || r.status !== 0) return null;
  if (platform === "win32") return "own";
  const prefix = r.stdout.trim();
  const writable = (dir) => {
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; }
  };
  return writable(path.join(prefix, "lib/node_modules")) && writable(path.join(prefix, "bin")) ? "own" : prefix === "/usr" ? "system" : "root";
}

/** Windows: an installer changes the saved PATH, not this window's. Reads the saved one, so the next check finds the tool. */
function refreshWindowsPath() {
  const r = defaultSpawn("powershell", ["-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"]);
  if (r.status === 0 && r.stdout.trim()) process.env.PATH = `${process.env.PATH};${r.stdout.trim()}`;
}

/**
 * Checks `tools` and offers what is missing. Returns the plain instructions still open ([] = everything is there); the
 * caller prints them and stops. `ask(question)` returns the typed answer; `interactive` false = install nothing, say so.
 */
export async function offerTools({
  repo, tools = TOOL_ORDER, interactive, ask, say, spawn = defaultSpawn, platform = process.platform,
  nodeVersion = process.versions.node, nodePath = process.execPath, again = "node deploy/install.mjs", osRelease, refreshPath = platform === "win32" ? refreshWindowsPath : () => {},
}) {
  const left = [];
  const versions = pinnedVersions(repo);
  const problem = (t) => toolProblem(t, { spawn, versions, nodeVersion });
  const reopen = `Open a new terminal, go to ${repo} and run: ${again}`;
  const found = (cmd) => { const r = spawn(cmd, ["--version"]); return r.status === 0 && !r.error; };
  let manager;  // looked up only once something is missing
  let unasked = false;
  for (const tool of tools) {
    let p = problem(tool);
    if (!p) continue;
    if (manager === undefined) manager = packageManager({ platform, found, osRelease });
    const cmds = p.why === "group" || p.why === "stopped" ? null
      : installCommands(tool, { vm: tool === "node" ? versionManager(nodePath, { platform }) : null, manager, versions, repo, npm: tool === "pnpm" ? npmAccess(spawn, platform) : null });
    if (!interactive) {
      // An update runs the installer with --yes on a server that already works: a newer pin in the new release must not
      // stop it halfway. So a version that still runs the jobs is a warning here, and a question only for a person.
      if (p.why === "old" && (tool !== "node" || Number(nodeVersion.split(".")[0]) >= JOBS_NODE_MAJOR)) { say(`  Warning: ${p.text}`); continue; }
      if (cmds) unasked = true;
      left.push(cmds ? `${p.text}\n    The command for this computer: ${showCommands(cmds)}` : p.text);
      continue;
    }

    if (tool === "docker") {
      const desktop = platform === "darwin" || platform === "win32";
      // Linux: the docker group counts only after a new sign-in, so waiting here could never see Docker work.
      if (!desktop) {
        left.push(cmds ? `Docker is not installed. Run this, then sign out everywhere, sign in again, and run the installer again:\n    ${showCommands(cmds)}` : p.text);
        continue;
      }
      if (left.length || (!cmds && p.why === "missing")) { left.push(p.text); continue; }
      say(cmds ? `\n  Docker is not installed. In another window, run:\n    ${showCommands(cmds)}\n  Then open Docker Desktop once and wait until it says it is running.`
        : "\n  Docker is installed but not running. Start it and wait until it says it is running.");
      while (p) {
        const a = (await ask("Press Enter when Docker is running, or type stop")).trim().toLowerCase();
        if (/^(s|stop|n|no|q|quit)$/.test(a)) { left.push(p.text); break; }
        refreshPath();
        p = problem("docker");
        if (p) say(p.why === "missing" ? "  This window does not find Docker yet. If Docker is running, type stop, open a new terminal and run this again." : p.why === "group" ? `  ${p.text}` : "  Docker is not running yet.");
      }
      continue;
    }

    if (!cmds) { left.push(p.text); continue; }
    if (p.why === "old") {
      say(`\n  ${p.text.split(". ")[0]}. It is at ${(tool === "node" ? nodePath : whereIs(tool, { platform })) ?? "an unknown place"}.`);
      say(`  Other programs that use it may get the new version too.\n    ${showCommands(cmds)}`);
    } else say(`\n  ${NAMES[tool]} is not installed. This command installs it:\n    ${showCommands(cmds)}`);
    if (!/^y(es)?$/i.test((await ask(`Install ${NAMES[tool]} now? (y/N)`)).trim())) { left.push(p.text); continue; }
    const ok = cmds.every(([cmd, ...args]) => { const r = spawn(cmd, args, { inherit: true }); return !r.error && r.status === 0; });
    refreshPath();
    if (!ok) { say(`  ${NAMES[tool]} was not installed.`); left.push(p.text); }
    // This program keeps running on the old Node.js until it is started again.
    else if (tool === "node") left.push(`Node.js is installed. ${reopen}`);
    else if (problem(tool)) left.push(`${NAMES[tool]} is installed, but this terminal does not find it yet. ${reopen}`);
    else say(`  ${NAMES[tool]} is installed.`);
  }
  if (unasked) say("  Nothing was installed. To be asked about each missing tool, run this in a terminal without --yes or --dry-run.");
  return left;
}
