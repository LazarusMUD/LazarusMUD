/**
 * SYS-platform-beta/admin-console-cross-platform: the sysop's one command for the admin console on any OS.
 *
 *   lazarusmud-admin [open]   start the console if it isn't answering, then sign in (opens the browser; prints the link
 *                           on a Linux box with no desktop, for `ssh -L 3600:localhost:3600`)
 *   lazarusmud-admin url      print the sign-in link
 *   lazarusmud-admin status   up or down
 *   lazarusmud-admin start | stop | restart   the installed service (launchd / systemd --user / Task Scheduler)
 *
 * Run from packages/engine as `node --env-file=<watchdog.env> --import tsx src/admin/consoleCtl.ts <verb>`; the installers
 * write a `lazarusmud-admin` wrapper that does this. The token is read from the same place the console made it (consoleHost.ts).
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { consoleAnswers, consolePort, consoleTokenFile, hasDesktop, openerFor, serviceCommands, type HostCommand, type ServiceVerb } from "./consoleHost.js";

const env = process.env;
const PORT = consolePort(env);
const BASE = `http://127.0.0.1:${PORT}`;

function exec(c: HostCommand): Promise<{ code: number; out: string }> {
  return new Promise((res) => {
    execFile(c.cmd, c.args, { timeout: 30_000, windowsHide: true }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      res({ code, out: `${stdout}${stderr}`.trim() });
    });
  });
}

async function answering(): Promise<boolean> {
  try {
    const r = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(2_000), redirect: "manual" });
    return consoleAnswers(r.status);
  } catch {
    return false;
  }
}

async function waitUp(seconds: number): Promise<boolean> {
  for (let i = 0; i < seconds * 2; i++) {
    if (await answering()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function service(verb: ServiceVerb): Promise<number> {
  const cmds = serviceCommands(process.platform, verb, { uid: process.getuid?.(), port: PORT });
  let code = 0;
  for (const c of cmds) {
    const r = await exec(c);
    // Stopping something already stopped is not a failure, nor is loading a launchd job already loaded. A stop that can't
    // disable the Windows task is one: the task would start the console again (stopNeeds).
    if (r.code !== 0 && !c.mayFail && (verb !== "stop" || c.stopNeeds)) {
      code = r.code;
      console.error(`${c.cmd} ${c.args.join(" ")}: ${r.out || `exit ${r.code}`}`);
    }
  }
  return code;
}

function signInUrl(): string | undefined {
  const file = consoleTokenFile(env);
  if (!existsSync(file)) return undefined;
  const tok = readFileSync(file, "utf8").trim();
  return tok ? `${BASE}/login?token=${tok}` : undefined;
}

async function main(verb: string): Promise<number> {
  if (verb === "status") {
    const up = await answering();
    console.log(up ? `up: ${BASE}` : `down (nothing answering on ${BASE})`);
    return up ? 0 : 3;
  }
  if (verb === "start" || verb === "stop" || verb === "restart") {
    const code = await service(verb);
    if (code !== 0) return code;
    if (verb === "stop") {
      console.log("stopped");
      return 0;
    }
    const up = await waitUp(15);
    console.log(up ? `up: ${BASE}` : `the service started but nothing answers on ${BASE} yet; check the log (deploy/guide/index.html#console-install)`);
    return up ? 0 : 1;
  }
  if (verb !== "open" && verb !== "url") {
    console.error("usage: lazarusmud-admin [open | url | status | start | stop | restart]");
    return 2;
  }
  if (!(await answering())) {
    if (verb === "url") {
      console.error(`The console isn't answering on ${BASE}; run: lazarusmud-admin start`);
      return 1;
    }
    await service("start");
    if (!(await waitUp(15))) {
      console.error(`The console didn't come up on ${BASE}; see its log (deploy/guide/index.html#console-install).`);
      return 1;
    }
  }
  const url = signInUrl();
  if (!url) {
    console.error(`No sign-in token at ${consoleTokenFile(env)}. Is this the same env file the console runs with?`);
    return 1;
  }
  if (verb === "url" || !hasDesktop(process.platform, env)) {
    console.log(url);
    if (verb === "open") console.log(`No desktop here: from your own computer run  ssh -L ${PORT}:localhost:${PORT} <this host>  and open the link there.`);
    return 0;
  }
  const r = await exec(openerFor(process.platform, url));
  if (r.code !== 0) {
    console.error(`Couldn't open a browser (${r.out || `exit ${r.code}`}); open this link yourself:`);
    console.log(url);
  }
  return 0;
}

process.exitCode = await main(process.argv[2] ?? "open");
