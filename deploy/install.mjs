#!/usr/bin/env node
// One guided installer for LazarusMUD on Mac, Linux and Windows: node deploy/install.mjs  (from the repo root, after pnpm install).
// It automates the sysop guide's quick start (deploy/guide/index.html: install-*, settings-*, console-install). Every step
// looks for work already done and skips it, so it is safe to run again.
// Flags: --yes (accept the defaults, ask nothing), --tools (only check the tools and offer the missing ones; runs before pnpm install), --data DIR,
// --example-world (go back to Tallowmere, the example world that ships with the game and that a new server starts with), --reset-players (a world switch under --yes),
// --address https://host (or http://localhost:PORT for just this computer), --port N, --engine-image FILE (a release's game server image file, when it is not next to the game folder), --dry-run (print every command and file write, do nothing). Hidden (testing): --project NAME (compose project, default lazarusmud), --skip 4,8,9.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import fs from "node:fs";
import net from "node:net";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installerTrust } from "./release-signature.mjs";
import { offerTools, showCommands } from "./tools.mjs";
import { waitForStart, crashCheck } from "./start-wait.mjs";
import { startedDirectly } from "./started-directly.mjs";
import { finishSwap, gameDataSwap, switchLeft, undoLeftSwap } from "./game-data-swap.mjs";

/** SYS-platform-beta/installer-helper-images-pinned: the outside image the installer runs (Alpine, for a chown), pinned by digest like compose's images; bumped by scripts/pin-images.mjs. */
export const HELPER_IMAGES = JSON.parse(fs.readFileSync(new URL("./helper-images.json", import.meta.url), "utf8"));

const GUIDE = "deploy/guide/index.html";
// The editor's sandbox play page, beside the web page in the data folder (packages/engine/src/admin/console.ts PLAY_CLIENT_DIR
// reads $LAZARUSMUD_DATA/client-play) and inside the release's page file (deploy/Dockerfile.client).
export const PLAY_DIR = "client-play";
/** Make `to` hold exactly `from`'s entries (less `skip`), keeping the folder itself so a running proxy still sees it. */
export function replaceDirContents(from, to, skip) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(to)) fs.rmSync(path.join(to, e), { recursive: true, force: true });
  for (const e of fs.readdirSync(from)) if (e !== skip) fs.cpSync(path.join(from, e), path.join(to, e), { recursive: true });
}
/** A host job's record in the state folder says it runs, and its process is there (update.mjs runningJob). */
const jobAlive = (stateDir, name) => {
  try {
    const st = JSON.parse(fs.readFileSync(path.join(stateDir, name), "utf8"));
    if (st.status !== "running" || !st.pid) return false;
    process.kill(st.pid, 0);
    return true;
  } catch (e) { return e.code === "EPERM"; }
};
const TOTAL = 12;
const REQUIRED_DATA = ["races", "classes", "monsters", "items", "rooms", "spells"];

// ---------------------------------------------------------------------------------------------------------------------
// Pure helpers (exported for node --test)
// ---------------------------------------------------------------------------------------------------------------------

/** Set NAME=value in env-file text: replaces the live line, else the first commented `# NAME=` line, else appends. */
export function setEnvLine(text, name, value) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const live = new RegExp(`^${name}=`);
  const commented = new RegExp(`^#\\s*${name}=`);
  let i = lines.findIndex((l) => live.test(l));
  if (i < 0) i = lines.findIndex((l) => commented.test(l));
  if (i >= 0) lines[i] = `${name}=${value}`;
  else {
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    lines.push(`${name}=${value}`, "");
  }
  return lines.join(eol);
}

/** The value of a live NAME=value line, or undefined. */
export function getEnvLine(text, name) {
  const m = new RegExp(`^${name}=(.*)$`, "m").exec(text);
  return m ? m[1].replace(/\r$/, "") : undefined;
}

/** "https://host" or "https://host:port" with no path, query or login, or "http://localhost:port" (the "just this computer"
 *  mode): the normalised origin, else null. Plain http is only for localhost; anything players reach goes through TLS. */
export function validateOrigin(s) {
  let u;
  try { u = new URL(String(s).trim()); } catch { return null; }
  if (u.pathname !== "/" || u.search || u.hash || u.username || u.password) return null;
  if (u.protocol === "http:") return u.hostname === "localhost" && u.port ? u.origin : null;
  if (u.protocol !== "https:" || !u.hostname.includes(".") && u.hostname !== "localhost") return null;
  return u.origin;
}

/** The game's port when the origin is the "just this computer" mode (http://localhost:N), else null. */
export function localPort(origin) {
  let u;
  try { u = new URL(String(origin)); } catch { return null; }
  return u.protocol === "http:" && u.hostname === "localhost" && u.port ? Number(u.port) : null;
}

/** deploy/.env text with the local-mode lines set (game published on 127.0.0.1:port via compose.local.yaml) or removed.
 *  docker compose reads deploy/.env on every run in deploy/, so the installer, the watchdog and a by-hand `docker compose
 *  up -d` all see the same files. The separator is ";" on Windows (COMPOSE_PATH_SEPARATOR's default). */
export function syncLocalDotenv(text, port, { win = process.platform === "win32", build = false, desktop = isDockerDesktop(win) } = {}) {
  const files = composeFiles({ port, build, win, desktop });
  if (files !== "compose.yaml") text = setEnvLine(text, "COMPOSE_FILE", files);
  if (port) return setEnvLine(text, "LAZARUSMUD_LOCAL_PORT", String(port));
  const drop = files === "compose.yaml" ? /^(COMPOSE_FILE|LAZARUSMUD_LOCAL_PORT)=/ : /^LAZARUSMUD_LOCAL_PORT=/;
  return text.split(/(?<=\n)/).filter((l) => !drop.test(l)).join("");
}

/** Docker runs in a VM here (Docker Desktop on macOS and Windows): a Unix socket in a bind mount does not connect across it. */
export function isDockerDesktop(win = process.platform === "win32") {
  return win || process.platform === "darwin";
}

/** The compose files for a mode: always compose.yaml; compose.local.yaml for "just this computer"; compose.build.yaml when
 *  the engine image is built from this checkout (a dev checkout) rather than loaded from a release's image file;
 *  compose.desktop.yaml on Docker Desktop (SYS-platform-beta/console-instant-reads: the console channel on 127.0.0.1:3410
 *  instead of the Unix socket). */
export function composeFiles({ port = null, build = false, win = process.platform === "win32", desktop = isDockerDesktop(win) } = {}) {
  return ["compose.yaml", ...(port ? ["compose.local.yaml"] : []), ...(build ? ["compose.build.yaml"] : []), ...(desktop ? ["compose.desktop.yaml"] : [])].join(win ? ";" : ":");
}

/** The image platform name for this machine (Node's process.arch), or null when no image is made for it. */
export function imageArch(arch = process.arch) { return arch === "x64" ? "amd64" : arch === "arm64" ? "arm64" : null; }

/** A release's engine-image.json, checked: { version, name, platforms: { amd64|arm64: { digest, file, sha256 } },
 *  client: { file, sha256 } } (the built web page, SYS-platform-beta/release-prebuilt-client). */
export function parseEngineLock(text) {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error("deploy/engine-image.json is not valid JSON."); }
  if (!j || typeof j.version !== "string" || !/^v\d+\.\d+\.\d+/.test(j.version) || typeof j.name !== "string" || !/^[a-z0-9][a-z0-9._-]*$/.test(j.name) || !j.platforms)
    throw new Error("deploy/engine-image.json is missing the version, name or platforms.");
  for (const [a, p] of Object.entries(j.platforms))
    if (!p || !/^sha256:[0-9a-f]{64}$/.test(p.digest) || !/^[0-9a-f]{64}$/.test(p.sha256) || !/^[\w.-]+\.tar$/.test(p.file ?? ""))
      throw new Error(`deploy/engine-image.json has a bad entry for ${a}.`);
  if (!j.client || !/^[0-9a-f]{64}$/.test(j.client.sha256) || !/^[\w.-]+\.tar\.gz$/.test(j.client.file ?? ""))
    throw new Error("deploy/engine-image.json has no web page file (client), or a bad one.");
  // engineInput (SYS-platform-beta/update-client-only-narrower): optional, an older release has none.
  if (j.engineInput !== undefined && !/^[0-9a-f]{64}$/.test(j.engineInput)) throw new Error("deploy/engine-image.json has a bad engineInput.");
  // edgeHash, linkVersion (SYS-platform-beta/edge-deploy): optional, a release from before the edge has neither.
  if (j.edgeHash !== undefined && !/^[0-9a-f]{64}$/.test(j.edgeHash)) throw new Error("deploy/engine-image.json has a bad edgeHash.");
  if (j.linkVersion !== undefined && !(Number.isInteger(j.linkVersion) && j.linkVersion > 0)) throw new Error("deploy/engine-image.json has a bad linkVersion.");
  // sbom (SYS-platform-beta/release-image-digests): optional, the CycloneDX files beside the images; nothing installs them.
  if (j.sbom !== undefined) {
    if (!j.sbom || typeof j.sbom !== "object") throw new Error("deploy/engine-image.json has a bad sbom.");
    for (const [k, b] of Object.entries(j.sbom))
      if (!b || !/^[0-9a-f]{64}$/.test(b.sha256) || !/^[\w.-]+\.cdx\.json$/.test(b.file ?? "")) throw new Error(`deploy/engine-image.json has a bad sbom entry for ${k}.`);
  }
  return j;
}

/** The exact image a release runs on this machine: "name:tag@sha256:...". Null when the release has none for this arch. */
export function enginePin(lock, platform) {
  const p = lock.platforms[platform];
  return p ? `${lock.name}:${lock.version}@${p.digest}` : null;
}

/** deploy/.env text with ENGINE_IMAGE set to the pin (so the console's and a person's later `docker compose` use the same
 *  image), or removed when there is no pin (a dev checkout builds its own). */
export function syncEngineImage(text, pin) {
  if (pin) return setEnvLine(text, "ENGINE_IMAGE", pin);
  return text.split(/(?<=\n)/).filter((l) => !/^ENGINE_IMAGE=/.test(l)).join("");
}

/** The release tag in an image reference ("lazarusmud-engine:v1.2.3@sha256:..." -> "v1.2.3"), or null. */
export function imageTag(imageRef) {
  const m = /:(v\d+\.\d+\.\d+)(?:@|$)/.exec(String(imageRef ?? ""));
  return m ? m[1] : null;
}

/**
 * The installer's step 7 edge pin on this host (SYS-platform-beta/edge-c4-test-gaps: was inline): the running EDGE_IMAGE from
 * deploy/.env's text, the lock of the release it came from (`git show <tag>:deploy/engine-image.json` in the checkout) and
 * whether Docker still has that image (`docker image inspect`), then edgePinFor. `run(cmd, args, {cwd})` -> {status, stdout}.
 */
export function edgePinOnHost({ pin, lock, dotenvText, repo, run }) {
  if (!pin) return null;
  const current = getEnvLine(dotenvText, "EDGE_IMAGE") || null;
  if (!current || current === pin) return pin;
  let curLock = null;
  const curTag = imageTag(current);
  const shown = curTag ? run("git", ["show", `${curTag}:deploy/engine-image.json`], { cwd: repo }) : null;
  if (shown?.status === 0) { try { curLock = parseEngineLock(shown.stdout); } catch { curLock = null; } }
  const present = run("docker", ["image", "inspect", "-f", "{{.Id}}", current.split("@")[0]]).stdout.trim() === current.split("@")[1];
  return edgePinFor({ pin, newLock: lock, current, curLock, present });
}

/**
 * SYS-platform-beta/edge-deploy: the image the edge runs (EDGE_IMAGE). The edge holds every player's connection, so it is
 * recreated only when it would run differently: the new release's pin when there is no current edge image, it is gone from
 * Docker (`present` false), or the release it came from (`curLock`, read from its tag) has a different `edgeHash` (the
 * bundle, the image's run settings and compose's edge service: scripts/edge-hash.mjs) or `linkVersion`, or lacks either
 * (unknown = moved); else the current one, so an engine-only release never restarts it.
 * Null when there is no pin (a dev checkout: the edge follows the engine's own build).
 */
export function edgePinFor({ pin, newLock, current, curLock, present = true }) {
  if (!pin) return null;
  if (!current || current === pin || !present || !curLock || !newLock) return pin;
  const same = (k) => newLock[k] !== undefined && newLock[k] === curLock[k];
  return same("edgeHash") && same("linkVersion") ? current : pin;
}

/**
 * SYS-platform-beta/release-image-prune (R2, owner s498): every release leaves its ~860 MB engine image behind. After a good
 * start, delete this install's old `name:*` images except the ones in `keep` (ENGINE_IMAGE, EDGE_IMAGE and update.json's
 * rollback pair; "name:tag@sha256:..." or "name:tag"): an image is kept when its tag or its id matches one. `docker image rm`
 * without --force, so an image any container still uses (even a stopped one) is never removed; a failure is reported, never
 * fatal. The release image files the sysop copied to the host are the host's files and are left alone.
 * SYS-platform-beta/release-image-prune-other-projects: only a tag in `owned` (the tags this install itself loaded, from
 * owned-images.json: ownedImages) is a candidate; other installs, test builds and images from before the record are never
 * touched, and no record means nothing is removed. `absent` lists owned tags no longer on the host, for the record to forget.
 */
export function pruneReleaseImages(run, name, keep, owned) {
  const refs = keep.filter(Boolean).map(String);
  const keepTags = new Set(refs.map((r) => r.split("@")[0]));
  const keepIds = new Set(refs.map((r) => r.split("@")[1]).filter(Boolean));
  const ownTags = new Set((Array.isArray(owned) ? owned : []).filter((r) => typeof r === "string" && r).map((r) => r.split("@")[0]));
  const out = { removed: [], failed: [], absent: [] };
  // nothing to anchor on, or nothing proven ours: never prune blind
  if (keepTags.size === 0 || ownTags.size === 0) return out;
  const ls = run("docker", ["image", "ls", "--no-trunc", "--format", "{{.Repository}}:{{.Tag}} {{.ID}}", name]);
  if (ls.status !== 0) return { ...out, failed: [`docker image ls: ${String(ls.stderr || ls.stdout).trim()}`] };
  const listed = new Set();
  for (const line of ls.stdout.split("\n")) {
    const [ref, id] = line.trim().split(/\s+/);
    if (!ref || !ref.startsWith(`${name}:`) || ref.endsWith(":<none>")) continue;
    listed.add(ref);
    if (!ownTags.has(ref) || keepTags.has(ref) || keepIds.has(id)) continue;
    const r = run("docker", ["image", "rm", ref], { mutate: true });
    if (r.status === 0) out.removed.push(ref);
    else out.failed.push(`${ref}: ${String(r.stderr || r.stdout).trim().split("\n").pop()}`);
  }
  out.absent = [...ownTags].filter((t) => t.startsWith(`${name}:`) && !listed.has(t));
  return out;
}

/**
 * SYS-platform-beta/release-image-prune-other-projects: the images this install loaded itself, kept in
 * `<state>/owned-images.json` as { "<compose project>": ["name:tag", ...] } (keyed by project, so two installs that share
 * ~/.lazarusmud keep apart). Written only where this install's own `docker load` ran (installer step 7, update.mjs
 * loadImage); an image that was already on the host belongs to whoever loaded it. A missing or broken file owns nothing.
 */
export const OWNED_IMAGES_FILE = "owned-images.json";
const readOwned = (stateDir) => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(stateDir, OWNED_IMAGES_FILE), "utf8"));
    return j && typeof j === "object" && !Array.isArray(j) ? j : {};
  } catch {
    return {};
  }
};
export function ownedImages(stateDir, project) {
  const l = readOwned(stateDir)[project];
  return Array.isArray(l) ? l.filter((r) => typeof r === "string" && r) : [];
}
/** Add (by tag, digest dropped) and drop tags in this project's list; written atomically. */
export function recordOwnedImages(stateDir, project, { add = [], drop = [] } = {}) {
  const all = readOwned(stateDir);
  const gone = new Set(drop.map((r) => String(r).split("@")[0]));
  const list = [...new Set([...ownedImages(stateDir, project), ...add.filter(Boolean).map((r) => String(r).split("@")[0])])].filter((t) => !gone.has(t));
  all[project] = list;
  fs.mkdirSync(stateDir, { recursive: true });
  const f = path.join(stateDir, OWNED_IMAGES_FILE);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(all, null, 2) + "\n");
  fs.renameSync(`${f}.tmp`, f);
}
/**
 * SYS-platform-beta/release-image-prune-shared-pin: installs on one Docker host each keep their own state folder, so the
 * owned-images.json record cannot show that another install still needs a tag this one loaded (its ENGINE_IMAGE, EDGE_IMAGE
 * or rollback pair, with no container using it after a `down` or an update). Each install therefore keeps a pin on Docker
 * itself: one container per kept tag, created and never started (labels lazarusmud.pin.project / lazarusmud.pin.image, name
 * `<project>-pin-<tag>`). A pin is host-wide (any user, any state folder sees it) and costs no disk beyond an empty layer.
 * The labels are the guard: Docker refuses to remove a tag a container uses only while it is the image's last tag (with a
 * second tag it just untags; checked s687), so that refusal is a backstop for an older install's prune, not the rule. Before a
 * prune the install brings its own pins to the keep set (stale ones removed first, so they never hold its own old tags), then
 * spares every tag another install pins. An install from before the pins pins nothing until its own next install or update.
 */
export const PIN_PROJECT_LABEL = "lazarusmud.pin.project";
export const PIN_IMAGE_LABEL = "lazarusmud.pin.image";
const pinName = (project, tag) => `${project}-pin-${tag.replace(/[^A-Za-z0-9_.-]/g, "-")}`;
/** Every pin on the host as { id, project, tag }, or { error } when Docker cannot list them. */
export function listImagePins(run) {
  const r = run("docker", ["ps", "-a", "--no-trunc", "--filter", `label=${PIN_IMAGE_LABEL}`, "--format", `{{.ID}} {{.Label "${PIN_PROJECT_LABEL}"}} {{.Label "${PIN_IMAGE_LABEL}"}}`]);
  if (r.status !== 0) return { error: `docker ps: ${String(r.stderr || r.stdout).trim()}` };
  return { pins: r.stdout.split("\n").map((l) => l.trim().split(/\s+/)).filter(([id, , tag]) => id && tag).map(([id, project, tag]) => ({ id, project, tag })) };
}
/** Bring this install's pins to `keep` (tags; digests dropped): failures are reported, never fatal. */
export function syncImagePins(run, project, keep, pins) {
  const want = new Set(keep.filter(Boolean).map((r) => String(r).split("@")[0]));
  const failed = [];
  const mine = pins.filter((p) => p.project === project);
  for (const p of mine) {
    if (want.has(p.tag)) continue;
    const r = run("docker", ["rm", p.id], { mutate: true });
    if (r.status !== 0) failed.push(`pin ${p.tag}: ${String(r.stderr || r.stdout).trim().split("\n").pop()}`);
  }
  const held = new Set(mine.map((p) => p.tag));
  for (const tag of want) {
    if (held.has(tag)) continue;
    const r = run("docker", ["create", "--pull", "never", "--name", pinName(project, tag), "--label", `${PIN_PROJECT_LABEL}=${project}`, "--label", `${PIN_IMAGE_LABEL}=${tag}`, tag], { mutate: true });
    if (r.status !== 0) failed.push(`pin ${tag}: ${String(r.stderr || r.stdout).trim().split("\n").pop()}`);
  }
  return failed;
}

/**
 * Pin this install's keep set, prune with its record sparing every tag another install pins, then forget what went or is
 * gone. Both deploy scripts call this. `pinned` lists the owned tags spared for another install.
 */
export function pruneOwnedImages(run, name, keep, stateDir, project) {
  const none = { removed: [], failed: [], absent: [], pinned: [] };
  if (!keep.some(Boolean)) return none; // nothing to anchor on: no pins changed, nothing pruned
  const ls = listImagePins(run);
  if (ls.error) return { ...none, failed: [ls.error] }; // cannot see the other installs' pins: never prune blind
  const pinFailed = syncImagePins(run, project, keep, ls.pins);
  const theirs = [...new Set(ls.pins.filter((p) => p.project !== project).map((p) => p.tag))];
  const owned = ownedImages(stateDir, project);
  const pr = pruneReleaseImages(run, name, [...keep, ...theirs], owned);
  if (pr.removed.length || pr.absent.length) recordOwnedImages(stateDir, project, { drop: [...pr.removed, ...pr.absent] });
  const keepTags = new Set(keep.filter(Boolean).map((r) => String(r).split("@")[0]));
  const ownSet = new Set(owned);
  const pinned = theirs.filter((t) => ownSet.has(t) && !keepTags.has(t)).sort();
  return { ...pr, failed: [...pinFailed, ...pr.failed], pinned };
}

/**
 * The install's state folder, as update.mjs's installPaths finds it: WATCHDOG_STATE's folder, ~/.lazarusmud for a
 * watchdog.env without one; before step 8 has written watchdog.env (`watchdogEnvText` null), the folder it will name.
 */
export function installStateDir({ watchdogEnvText, watchdogDir, home = os.homedir() }) {
  if (watchdogEnvText == null) return watchdogDir;
  const wd = getEnvLine(watchdogEnvText, "WATCHDOG_STATE");
  return wd ? path.dirname(path.resolve(wd)) : path.join(home, ".lazarusmud");
}

/** The rollback pair an update keeps in update.json (`oldImage`, `oldEdgeImage`), from the state folder; [] when none. */
export function rollbackImages(stateDir) {
  try {
    const st = JSON.parse(fs.readFileSync(path.join(stateDir, "update.json"), "utf8"));
    return [st.oldImage, st.oldEdgeImage].filter((x) => typeof x === "string" && x);
  } catch {
    return [];
  }
}

/** deploy/.env text with EDGE_IMAGE set to the image, or removed when there is none (the edge then runs ENGINE_IMAGE). */
export function syncEdgeImage(text, image) {
  if (image) return setEnvLine(text, "EDGE_IMAGE", image);
  return text.split(/(?<=\n)/).filter((l) => !/^EDGE_IMAGE=/.test(l)).join("");
}

/**
 * SYS-platform-beta/edge-link-auth: deploy/.env text with LAZARUSMUD_LINK_SECRET, the secret the edge and the engine prove
 * to each other on the link (compose refuses to start without it). Kept when present and long enough (the engine needs 16
 * characters), else a new random one. Nobody ever types or sees it.
 */
export function syncLinkSecret(text, make = () => randomBytes(32).toString("base64url")) {
  const cur = getEnvLine(text, "LAZARUSMUD_LINK_SECRET");
  if (cur && cur.trim().length >= 16) return text;
  return setEnvLine(text, "LAZARUSMUD_LINK_SECRET", make());
}

/**
 * SYS-platform-beta/console-instant-reads: deploy/.env text with LAZARUSMUD_CONSOLE_SECRET, the secret the admin console and
 * the engine prove to each other on the console channel (db/run/console.sock). Same rules as the link's. Without it the
 * engine opens no channel and the console uses the command line as before.
 */
export function syncConsoleSecret(text, make = () => randomBytes(32).toString("base64url")) {
  const cur = getEnvLine(text, "LAZARUSMUD_CONSOLE_SECRET");
  if (cur && cur.trim().length >= 16) return text;
  return setEnvLine(text, "LAZARUSMUD_CONSOLE_SECRET", make());
}

/**
 * SYS-platform-beta/console-tunnel-socket-docker-desktop: deploy/.env text with LAZARUSMUD_DOORS_SECRET, the secret the
 * `doors` container and the admin console prove to each other (compose.desktop.yaml; Mac and Windows hosts only). Its own,
 * never the console channel's. Same rules as the link's. Without it Remote access and Remote builders stay shut there.
 */
export function syncDoorsSecret(text, make = () => randomBytes(32).toString("base64url")) {
  const cur = getEnvLine(text, "LAZARUSMUD_DOORS_SECRET");
  if (cur && cur.trim().length >= 16) return text;
  return setEnvLine(text, "LAZARUSMUD_DOORS_SECRET", make());
}

/** Starts the `doors` container (compose.desktop.yaml), which holds the sockets the tunnel's routes to the console open. Docker
 *  Desktop only, and its own command after the tunnel's: a doors container that cannot start (its port is taken) must never
 *  keep the tunnel, and so the game, offline. */
export const DOORS_UP = ["--profile", "tunnel", "up", "-d", "--no-deps", "doors"];

/** Writes the link secret and the console secret (Docker Desktop: and the doors' secret) into deploy/.env (0600) when it lacks one; true when it wrote. For the
 *  installer, update and restore, before anything runs compose (compose.yaml's `:?` fails every command, even `ps` and
 *  `stop`, without the link secret). */
export function ensureLinkSecret(deployDir, { dry = false, desktop = isDockerDesktop() } = {}) {
  if (!fs.existsSync(deployDir)) return false; // no compose folder, so no compose to run
  const dotenv = path.join(deployDir, ".env");
  const cur = fs.existsSync(dotenv) ? fs.readFileSync(dotenv, "utf8") : "";
  const shared = syncConsoleSecret(syncLinkSecret(cur));
  const next = desktop ? syncDoorsSecret(shared) : shared;
  if (next === cur) return false;
  if (!dry) { fs.writeFileSync(dotenv, next, { mode: 0o600 }); fs.chmodSync(dotenv, 0o600); }
  return true;
}

/**
 * SYS-platform-beta/deploy-proxy-caddyfile-recreate: a short hash of deploy/Caddyfile.tunnel, or null when there is none.
 * compose.yaml puts it on the proxy as a label, so a changed Caddyfile changes the proxy's config and `compose up -d`
 * recreates it. Without that, compose kept the running proxy: the bind mount still held the old file (git's checkout
 * writes a new inode) and Caddy never reads its config again on its own (C4 VPS pass, s498).
 */
export function caddyfileHash(deployDir) {
  const f = path.join(deployDir, "Caddyfile.tunnel");
  if (!fs.existsSync(f)) return null;
  return createHash("sha256").update(fs.readFileSync(f)).digest("hex").slice(0, 16);
}

/** Writes CADDYFILE_HASH into deploy/.env (0600) so every later compose run (console, watchdog, by hand) agrees with
 *  the file on disk; returns the hash (null: no Caddyfile). For the installer and an update's or rollback's engine start. */
export function ensureCaddyfileHash(deployDir, { dry = false } = {}) {
  const hash = caddyfileHash(deployDir);
  if (!hash) return null;
  const dotenv = path.join(deployDir, ".env");
  const cur = fs.existsSync(dotenv) ? fs.readFileSync(dotenv, "utf8") : "";
  const next = setEnvLine(cur, "CADDYFILE_HASH", hash);
  if (next !== cur && !dry) { fs.writeFileSync(dotenv, next, { mode: 0o600 }); fs.chmodSync(dotenv, 0o600); }
  return hash;
}

/** The ids the engine container runs as (compose `user:`, SYS-platform-beta/installer-linux-data-owner): on Linux the
 *  host user's, so the sysop can read the backups, the key and the logs the engine writes 0600; root keeps the image's own
 *  user. Null elsewhere: Docker Desktop's file sharing maps every container user to the host user. */
export function engineIds({ platform = process.platform, uid = process.getuid?.(), gid = process.getgid?.() } = {}) {
  if (platform !== "linux" || uid == null) return null;
  return uid === 0 ? { uid: 10001, gid: 10001 } : { uid, gid };
}

/** deploy/.env text with LAZARUSMUD_UID/GID set to the ids, or removed when there are none. */
export function syncEngineUser(text, ids) {
  if (ids) return setEnvLine(setEnvLine(text, "LAZARUSMUD_UID", String(ids.uid)), "LAZARUSMUD_GID", String(ids.gid));
  return text.split(/(?<=\n)/).filter((l) => !/^LAZARUSMUD_[UG]ID=/.test(l)).join("");
}

/** True when `docker info`'s DriverStatus shows the containerd image store (needed to keep both architectures' digests). */
export function usesContainerdStore(driverStatusJson) { return /io\.containerd\.snapshotter/.test(String(driverStatusJson)); }

export function parseArgs(argv) {
  const o = { yes: false, dryRun: false, tools: false, data: null, address: null, port: null, exampleWorld: false, resetPlayers: false, engineImage: null, project: "lazarusmud", skip: new Set(), fromBackup: null, backupKeyFile: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => argv[++i];
    if (a === "--yes" || a === "-y") o.yes = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--tools") o.tools = true;
    else if (a === "--data") o.data = val();
    else if (a === "--address") o.address = val();
    else if (a === "--originals") throw new Error("--originals is gone: the installer sets up the example world, and an importer add-on brings your own game files in afterwards (the guide, 'Your world'). Run this again without it.");
    else if (a === "--example-world") o.exampleWorld = true;
    else if (a === "--reset-players") o.resetPlayers = true;
    else if (a === "--engine-image") o.engineImage = val();
    else if (a === "--port") o.port = Number(val());
    else if (a === "--project") o.project = val();
    else if (a === "--skip") for (const n of String(val()).split(",")) o.skip.add(Number(n));
    else if (a === "--from-backup") o.fromBackup = val();
    else if (a === "--backup-key-file") o.backupKeyFile = val();
    else throw new Error(`Unknown option ${a}. Options: --yes --data DIR --example-world --reset-players --address https://host|http://localhost:PORT --port N --engine-image FILE --from-backup FILE --backup-key-file FILE --tools --dry-run`);
  }
  return o;
}

export function shQuote(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

/** A folder path as typed, pasted or dragged into a terminal: drops surrounding quotes, undoes a Mac/Linux terminal's
 *  backslash escapes (My\ Files), expands a leading ~. Empty string when nothing was given. */
export function cleanTypedPath(s, { win = process.platform === "win32", home = os.homedir() } = {}) {
  let p = String(s ?? "").trim();
  if (p.length >= 2 && (p[0] === '"' || p[0] === "'") && p.at(-1) === p[0]) p = p.slice(1, -1);
  else if (!win) p = p.replace(/\\(.)/g, "$1");
  if (p === "~" || p.startsWith("~/")) p = home + p.slice(1);
  return p;
}

// SYS-platform-beta/restore-onto-new-host (owner s552): "Start from a backup" on a fresh install brings back the whole game,
// server settings included (a console restore on a running server keeps the live ones instead). Fresh = no game server has
// ever started on this data folder: there is no players.db (nor a players.db-* beside it) yet. Nothing a player made can be
// lost, and no sqlite is needed on this computer to tell.
/** True when the data folder's db/ holds no player file yet (the install has never started a game server). */
export function isFreshInstall(dbDir) {
  return !fs.existsSync(dbDir) || !fs.readdirSync(dbDir).some((f) => f === "players.db" || f.startsWith("players.db-"));
}

/** A backup's file name as the game makes it (platform/backups.ts NAME; deploy/restore.mjs BACKUP_NAME, kept the same). */
export const BACKUP_FILE = /^players-\d{8}T\d{6}Z(?:\.db(?:\.age)?|-before-restore\.db)$/;

/** The file the sysop gave for "Start from a backup": its name and whether it needs the key, or the words to stop with. */
export function backupFilePlan(file, exists = fs.existsSync) {
  const name = path.basename(String(file));
  if (!exists(file)) return { error: `There is no file at ${file}.` };
  if (!BACKUP_FILE.test(name)) return { error: `${name} is not named like a backup (players-20261113T205600Z.db, or .db.age when encrypted). Use the file as the game made it, without renaming it.` };
  return { name, encrypted: name.endsWith(".age") };
}

/** The game server's last line when it refused a backup, as one sentence ending in a single full stop. */
export function refusalWords(output) {
  const line = String(output ?? "").trim().split("\n").at(-1)?.trim().replace(/\.+$/, "") || "the check failed";
  return `${line}.`;
}

/**
 * SYS-platform-beta/installer-min-memory-warn (s601 decision, measured in mmud/docs/ideas/update-slow-hosts-s599.md): under
 * 2 GB the game still installs, but an update has no room to prepare the next version beside the running game, and building
 * the map data alone takes about 1 GB. `bytes` is what Docker reports (`docker info` MemTotal): on a Mac or Windows PC that is
 * the share Docker's VM gets (Docker Desktop, OrbStack), not the computer's. Null when there is enough, or no figure to go on. A warning, never a refusal.
 */
/** The last `n` lines of a command's output (stdout then stderr). */
export function outputTail(r, n = 20) { return `${r.stdout}\n${r.stderr}`.trim().split("\n").slice(-n).join("\n"); }

/**
 * Linux: why this user's background jobs cannot be installed or cannot use Docker (deploy/linux/preflight.sh's own words, which
 * the job scripts print too), or null. `run(cmd, args)` returns { status, stderr }.
 */
export function jobsProblem(run, deployDir, platform = process.platform) {
  if (platform !== "linux") return null;
  const r = run("bash", ["-c", '. "$0" && need_user_systemd "watchdog" && need_user_manager_docker', path.join(deployDir, "linux", "preflight.sh")]);
  return r.status === 0 ? null : r.stderr.trim();
}

/**
 * Step 7's wait for the game server to say it started (SYS-platform-beta/installer-start-wait-test: was inline). Reads the
 * engine's log from `since` on only (a restarted container's log still holds the last start's engine_started). No progress
 * report comes before engine_started, so there is no stall rule: only a crash (crashCheck) or the 30-minute backstop ends
 * it, and then it prints the log tail and `stop`s. `compose`/`run` return { stdout, stderr }; `now`/`sleep` are injectable.
 */
export async function startWaitStep({ since, compose, run, say, stop, now, sleep }) {
  say("  Waiting for the game server to say it has started (a first start or a new release can take several minutes; it gives up only if the game server stops, or after 30 minutes)...");
  const seen = {};
  const w = await waitForStart({
    probe: () => {
      const l = compose(["logs", "--since", since, "engine"]);
      if (/engine_started/.test(l.stdout + l.stderr)) return { done: true };
      const id = compose(["ps", "-q", "engine"]).stdout.trim().split("\n")[0];
      const health = id ? run("docker", ["inspect", "-f", "{{.State.Status}} {{.RestartCount}}", id]).stdout : "exited 0";
      return crashCheck(health, seen, () => l) ?? { signal: "waiting" };
    },
    stallMs: Infinity,
    ...(now ? { now } : {}),
    ...(sleep ? { sleep } : {}),
  });
  if (!w.ok) {
    say(w.why === "crashed" ? `  The game server stopped (${w.detail}).` : "  30 minutes passed.");
    say(outputTail(compose(["logs", "--tail", "20", "engine"])));
    stop(`The game server did not report that it started. The last lines of its log are above. Help: ${GUIDE}#troubleshooting`);
    return;
  }
  say("  The game server is running.");
}

export const MIN_MEMORY_BYTES = 2 * 1024 ** 3;
export function memoryWarning(bytes, desktop = false) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0 || n >= MIN_MEMORY_BYTES * 0.97) return null; // "2 GB" hosts report a little under 2 GiB
  const gb = (n / 1024 ** 3).toFixed(1);
  const where = desktop ? "Docker has" : "This computer has";
  const fix = desktop ? " Give Docker more memory in its settings (Docker Desktop: Settings, under Resources)." : "";
  return `${where} ${gb} GB of memory. The game needs 2 GB: it installs and runs with less, but updates take longer and can fail.${fix}`;
}

// SYS-platform-beta/editor-example-world-install-choice (ADR-0037 3; owner s614): a new server plays Tallowmere, the
// example world in packages/engine/worlds/example (original, ships with the game). Its files are copied into game-data with
// this mark beside them, so a later run knows which world is in place. A world from the operator's own game files comes from
// an importer add-on and lives in db/ (importer-addon-split I4); a game-data folder an older installer imported stays as it is.
export const EXAMPLE_MARK = ".example-world";
/** The mark's text (deploy/restore.mjs writes the same when a restore copies the example world back). */
export const EXAMPLE_MARK_TEXT = "Tallowmere, the example world (deploy/install.mjs). An importer add-on brings other worlds in.\n";
export const EXAMPLE_WORLD = path.join("packages", "engine", "worlds", "example");

/** Which world a game-data listing holds: none (not all the files the server needs), the example world, or your own. */
export function worldInPlace(names) {
  if (!REQUIRED_DATA.every((n) => names.includes(`${n}.json`))) return "none";
  return names.includes(EXAMPLE_MARK) ? "example" : "own";
}

/**
 * The world this run puts in place: "example" on a new data folder or when --example-world asks for it, else "keep" (what
 * is there stays, whoever made it).
 */
export function pickWorld({ exampleWorld = false, current }) {
  return exampleWorld || current === "none" ? "example" : "keep";
}

/** A hash of a game-data folder's files (names and bytes), to tell whether a step changed the world the server loads. */
export function folderHash(dir) {
  const h = createHash("sha256");
  if (fs.existsSync(dir)) for (const n of fs.readdirSync(dir).sort()) {
    const f = path.join(dir, n);
    if (fs.statSync(f).isFile()) h.update(`${n}\0`).update(fs.readFileSync(f)).update("\0");
  }
  return h.digest("hex");
}

/**
 * A switch to another world resets the characters (owner s614): the two worlds share ids, so a character would come back as
 * someone else. Accounts stay (`SYS-platform-beta/editor-world-switch-keep-accounts`). Only when the server has played (a
 * players.db): a fresh install has no one to reset.
 */
export function worldSwitchPlan({ current, want, fresh, yes = false, resetPlayers = false }) {
  const switching = current !== "none" && (want === "example" || want === "own") && want !== current;
  if (!switching) return { switching: false, reset: false };
  if (fresh) return { switching: true, reset: false };
  if (yes && !resetPlayers) return { switching: true, reset: true, error: "Changing worlds starts every character fresh (a backup is made first). To do that without questions, add --reset-players and run this again." };
  return { switching: true, reset: true, confirm: !yes };
}

// ---------------------------------------------------------------------------------------------------------------------
// The installer
// ---------------------------------------------------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const win = process.platform === "win32";
  // SYS-platform-beta/installer-umask: what the installer writes gets the usual modes whatever the sysop's umask is (077
  // once made the copied game data unreadable). Private files and folders get their own modes: put() creates a file
  // 0600 when asked, and db/ and watchdog/ are made 0700.
  if (!win) process.umask(0o022);
  const mac = process.platform === "darwin";
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const deployDir = path.join(repo, "deploy");
  // Opened at the first question only: an open reader takes everything on stdin, so under --yes inside a script piped to
  // `ssh server bash -s` it would swallow the script's remaining lines (SYS-platform-beta/sysop-guide-agent-live-check).
  let rl = null;
  const dry = opts.dryRun;
  let step = 0;
  // A release checkout carries engine-image.json (made by scripts/release-image.sh): the game server is loaded from an image
  // file, never built. A dev checkout has none and builds as before.
  const lockFile = path.join(deployDir, "engine-image.json");
  let lock = null, lockError = null;
  if (fs.existsSync(lockFile)) { try { lock = parseEngineLock(fs.readFileSync(lockFile, "utf8")); } catch (e) { lockError = e.message; } }
  const release = Boolean(lock) || Boolean(lockError);

  const say = (s = "") => console.log(s);
  const done = (s) => { if (!dry) say(s); }  // a "did it" line only when it was really done
  const stepHead = (title) => { step++; say(`\nStep ${step} of ${TOTAL}: ${title}`); return !opts.skip.has(step) || (say("  Skipped (asked to skip)."), false); };
  const stop = (msg) => { say(`\n${msg}`); rl?.close(); process.exit(1); };
  const ask = async (q, def) => {
    if (opts.yes) return def ?? "";
    rl ??= createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    const a = (await rl.question(`  ${q}${def ? ` [${def}]` : ""}: `)).trim();
    return a || def || "";
  };
  const yesNo = async (q, def = false) => {
    if (opts.yes) return def;
    const a = (await ask(`${q} (${def ? "Y/n" : "y/N"})`)).toLowerCase();
    return a ? a.startsWith("y") : def;
  };

  // Run a command. mutate=false probes always run; mutate=true commands are only printed under --dry-run.
  const exe = (cmd) => (win && cmd === "pnpm" ? "pnpm" : cmd);
  const run = (cmd, args, o = {}) => {
    const show = `${cmd} ${args.join(" ")}${o.cwd ? `   (in ${o.cwd})` : ""}`;
    if (o.mutate && dry) { say(`  [dry run] would run: ${show}`); return { status: 0, stdout: "", stderr: "", dry: true }; }
    const r = spawnSync(exe(cmd), args, {
      cwd: o.cwd, env: { ...process.env, ...(o.env || {}) }, encoding: "utf8", maxBuffer: 256 * 1024 * 1024,
      shell: win && cmd === "pnpm", stdio: o.inherit ? [opts.yes ? "ignore" : "inherit", "inherit", "inherit"] : "pipe", input: o.input,
    });
    return { status: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error };
  };
  const tail = outputTail;
  const mk = (dir, mode) => {
    if (fs.existsSync(dir)) return;
    if (dry) say(`  [dry run] would make folder ${dir}`);
    else { fs.mkdirSync(dir, { recursive: true, ...(mode ? { mode } : {}) }); if (mode && !win) fs.chmodSync(dir, mode); }
  };
  const put = (file, text, mode) => {
    if (dry) { say(`  [dry run] would write ${file}`); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Created with its mode, so a secret file is never readable by others even for a moment; chmod covers a file that
    // already existed with looser bits.
    fs.writeFileSync(file, text, mode ? { mode } : undefined);
    if (mode && !win) fs.chmodSync(file, mode);
  };

  // SYS-platform-beta/installer-tool-install: offers each missing tool, and stops with the plain instructions for what is left.
  const checkTools = async (tools) => {
    const left = await offerTools({
      repo, tools, say, again: showCommands([["node", "deploy/install.mjs", ...process.argv.slice(2)]]), interactive: !opts.yes && !dry && Boolean(process.stdin.isTTY),
      ask,
    });
    if (!left.length) return;
    say();
    for (const p of left) say(`  Problem: ${p}`);
    stop(`Fix the above, then run this again. Details: ${GUIDE}#install-prereqs`);
  };

  say("LazarusMUD installer. Press Ctrl+C at any time; you can run it again and it picks up where it left off.");
  if (dry) say("Dry run: nothing will be changed. Commands and file writes are printed instead.");
  // SYS-platform-beta/release-signed-tags: a release folder whose signers file names a key installs only a tag that key
  // signed (deploy/release-signature.mjs). Checked before anything is changed, dry run included.
  // Reads the tags with git, so a missing git comes first.
  if (release) {
    if (!opts.skip.has(1)) await checkTools(["git"]);
    const signersFile = path.join(repo, "deploy", "release-signers");
    const trust = installerTrust((args) => run("git", args, { cwd: repo }), fs.existsSync(signersFile) ? fs.readFileSync(signersFile, "utf8") : "");
    if (!trust.ok) stop(trust.message);
    if (trust.signed) say(`Release ${trust.tag} is signed by the LazarusMUD release key ${trust.fingerprint}. Check that it matches the key in the guide, under Get the game files: ${GUIDE}#install-files`);
  }

  // ---- Step 1: tools --------------------------------------------------------------------------------------------------
  if (stepHead("Check the tools you need")) {
    await checkTools();
    say(`  All tools found (Node.js ${process.versions.node}, git, pnpm, Docker).`);
    const low = memoryWarning(run("docker", ["info", "--format", "{{.MemTotal}}"]).stdout.trim(), mac || win);
    if (low) say(`  Warning: ${low} Details: ${GUIDE}#how-big`);
    if (opts.tools) {
      say("\nNext, in the game folder: pnpm install --frozen-lockfile, then node deploy/install.mjs");
      rl?.close();
      return;
    }
  }

  // SYS-platform-beta/installer-docker-group-check-early: what would stop the jobs at step 9, met before the first question.
  // The job scripts check again there: hours can pass at the questions. Under --yes (an update too) only they check, so a
  // running update is not stopped earlier than before.
  if (!opts.yes && !opts.skip.has(9)) {
    const problem = jobsProblem(run, deployDir);
    if (problem && !dry) stop(problem);
    if (problem) say(`\n  Problem: ${problem.replaceAll("\n", "\n  ")}`);
  }

  // ---- The plan, before anything changes ----------------------------------------------------------------------------
  const jobs = mac ? "login items (launchd)" : win ? "scheduled tasks that start when you sign in" : "user services (systemd --user)";
  say("\nHere is what happens next. Each step skips itself if it is already done.");
  say("  - Make one data folder (you pick where) for players, backups, logs, settings and your game data.");
  say("  - Put Tallowmere, the example world, in it, unless it already has a world.");
  say(opts.yes
    ? `  - Set up the game's files${opts.address ? ` for the web address ${opts.address}` : ""}.`
    : "  - Ask who will play (just you on this computer, or others over the internet) and set up the game's files.");
  say(release
    ? "  - Load the game server from its image file and put the web page in place. Nothing is built; Docker downloads the\n    web proxy (and the tunnel, if you use one) the first time."
    : "  - Build the web page and the game server. The first time takes a few minutes and downloads Docker images.");
  say("  - Start the game server in Docker. Nothing is opened to the internet. In the just-this-computer mode, only");
  say("    this computer can open the game.");
  say(`  - Install the watchdog (restarts the game if it gets stuck) and the admin console as ${jobs}.`);
  if (!opts.yes) say("  - Ask before it adds a line to your terminal profile.");
  say("  - Start the Cloudflare tunnel only if its token is already saved (you paste it in the console under Server › Settings › Domain & Tunnel).");
  say("  Nothing outside the data folder and this download is changed, except those background jobs and anything you say yes to.");
  if (!dry) say("  To see every command first without changing anything, stop here and run it again with --dry-run.");
  if (!dry && !(await yesNo("Go ahead?", true))) stop("Stopped. Nothing was changed.");

  // ---- Step 2: data folder --------------------------------------------------------------------------------------------
  const defaultData = win ? "C:\\lazarusmud-data" : path.join(os.homedir(), "lazarusmud-data");
  let data = opts.data;
  if (stepHead("Choose your data folder")) {
    say("  This one folder holds everything that must survive: players, backups, logs, your game data and settings.");
    data = path.resolve(data || (await ask("Data folder", defaultData)));
    for (const sub of ["db", "game-data", "watchdog", "console-socket"]) {
      const p = path.join(data, sub);
      if (fs.existsSync(p)) say(`  ${p} already done`);
      // The players' database, backups and logs (db) and the console's token (watchdog) are for your user alone.
      else { mk(p, sub === "db" || sub === "watchdog" ? 0o700 : undefined); done(`  Made ${p}`); }
    }
  } else data = path.resolve(data || defaultData);
  const dirs = { db: path.join(data, "db"), gameData: path.join(data, "game-data"), watchdog: path.join(data, "watchdog"), client: path.join(data, "client"), clientPlay: path.join(data, PLAY_DIR) };
  const engineEnv = path.join(data, "engine.env");
  const watchdogEnv = path.join(data, "watchdog.env");
  const stateDir = () => installStateDir({ watchdogEnvText: fs.existsSync(watchdogEnv) ? fs.readFileSync(watchdogEnv, "utf8") : null, watchdogDir: dirs.watchdog });

  // ---- Step 3: game data ----------------------------------------------------------------------------------------------
  // SYS-platform-beta/editor-example-world-install-choice: a new server starts with Tallowmere, the
  // example world (copied from EXAMPLE_WORLD). A switch to it from another world moves the old files aside and, on a server that has
  // played, resets the players at step 7, with the game server stopped (admin world switch-reset: a backup first).
  let gameDataChanged = false; // step 7 restarts a running game server so it loads the new world
  let resetPlayers = false;
  if (stepHead("Game data")) {
    // SYS-platform-beta/world-switch-killed-midway: a run that stopped after this step and before the reset at step 7 changed no world yet
    if (!dry && !jobAlive(stateDir(), "world-live.json") && undoLeftSwap(data)) done("  The last run stopped before it changed the world, so the world's game data went back as it was.");
    const listing = () => (fs.existsSync(dirs.gameData) ? fs.readdirSync(dirs.gameData) : []);
    const copyExample = () => {
      const src = path.join(repo, EXAMPLE_WORLD);
      const files = fs.readdirSync(src).filter((n) => n.endsWith(".json"));
      const same = files.every((n) => fs.existsSync(path.join(dirs.gameData, n)) && fs.readFileSync(path.join(src, n)).equals(fs.readFileSync(path.join(dirs.gameData, n))));
      if (same && listing().includes(EXAMPLE_MARK)) { say("  The example world is in place and up to date."); return; }
      if (dry) { say(`  [dry run] would copy the example world's ${files.length} files into ${dirs.gameData}`); return; }
      mk(dirs.gameData);
      for (const n of files) fs.copyFileSync(path.join(src, n), path.join(dirs.gameData, n));
      fs.writeFileSync(path.join(dirs.gameData, EXAMPLE_MARK), EXAMPLE_MARK_TEXT);
      done(`  Copied the example world, Tallowmere (${files.length} files).`);
    };
    const current = worldInPlace(listing());
    const want = pickWorld({ exampleWorld: opts.exampleWorld, current });
    if (want === "keep" && current === "example") say("  Game data already done (Tallowmere, the example world).");
    else if (want === "keep") say("  Game data already done: your own world stays as it is.");
    if (want !== "keep") {
      const before = folderHash(dirs.gameData);
      const plan = worldSwitchPlan({ current, want, fresh: isFreshInstall(dirs.db), yes: opts.yes, resetPlayers: opts.resetPlayers });
      if (plan.error) stop(plan.error);
      if (plan.reset) {
        say(`  Changing worlds starts every character fresh. The two worlds number their rooms, races and items the same way, so a`);
        say(`  character from your world would come back as someone else. Before the game starts again the installer`);
        say("  makes a backup of the players (Server › Backups can bring it back) and then clears every character.");
        say("  Accounts stay: players sign in as before and make a new character. Your settings, bans and bug reports stay too.");
        if (plan.confirm && !(await yesNo("Back up the players, then start every character fresh in the new world?", false))) stop("Stopped. Nothing was changed.");
        resetPlayers = true;
      }
      if (plan.switching) {
        // The old world's files go aside, never deleted (a console fix is saved into game data).
        const old = listing().filter((n) => n !== ".gitkeep");
        const aside = path.join(data, "old-game-data", new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z"));
        if (dry) say(`  [dry run] would move the ${old.length} files in ${dirs.gameData} to ${aside}`);
        else {
          // With players to reset the change counts only once they are (step 7): until then the note it leaves keeps the old
          // world running on its own database, and a run that stops before that is taken back.
          gameDataSwap(dirs.gameData, aside, () => ({ kind: "example", from: path.join(repo, EXAMPLE_WORLD) }), plan.reset ? data : null).swap();
          done(`  Moved the old world's files to ${aside}.`);
        }
      }
      copyExample();
      gameDataChanged = dry ? plan.switching : folderHash(dirs.gameData) !== before;
    }
  }

  // ---- Step 4: Linux file ownership -----------------------------------------------------------------------------------
  // SYS-platform-beta/installer-linux-data-owner: the engine runs as your own user (compose `user:` from deploy/.env), so
  // db/ stays yours. A folder an older install gave to the image's user (10001) is given back by a throwaway
  // container, so no host sudo is needed.
  const ids = engineIds();
  if (stepHead("Let the game server write to its folders")) {
    if (!ids) say("  Not needed on this computer.");
    else {
      // Made here, not by Docker's bind mount (that would make them root's).
      mk(dirs.db, 0o700);
      const dotenv = path.join(deployDir, ".env");
      const cur = fs.existsSync(dotenv) ? fs.readFileSync(dotenv, "utf8") : "";
      const next = syncEngineUser(cur, ids);
      if (next !== cur) { put(dotenv, next, 0o600); done(`  The installer saved your user id (${ids.uid}) in deploy/.env. The game server runs as you, so you can read its files.`); }
      // Any file in the folder another user owns (find stops at the first one). db/data is skipped: before s404 Docker
      // made it, as root, for the read-only game-data mount (now beside db), and the engine never writes there.
      const foreign = (dir) => run("find", [dir, "-path", path.join(dir, "data"), "-prune", "-o", "!", "-user", String(ids.uid), "-print", "-quit"]).stdout.trim() !== "";
      if (dry) say("  [dry run] would give the game server's folders to the game server's user if another user owns a file there");
      else if (!foreign(dirs.db)) say("  The game server's folders already belong to the game server's user.");
      else {
        const r = run("docker", ["run", "--rm", "-v", `${dirs.db}:/d`, HELPER_IMAGES.alpine, "chown", "-R", `${ids.uid}:${ids.gid}`, "/d"], { mutate: true });
        if (r.status !== 0) { say(tail(r)); stop("Could not give the game server access to the player folder. Check that Docker works without sudo, then run this again."); }
        done("  Gave the game server's folders to the game server's user.");
      }
    }
  }

  // ---- Step 5: engine.env ---------------------------------------------------------------------------------------------
  let origin = null;
  let engineText = null;
  if (stepHead("Game server settings (engine.env)")) {
    if (fs.existsSync(engineEnv)) {
      origin = getEnvLine(fs.readFileSync(engineEnv, "utf8"), "CLIENT_ORIGIN");
      say(`  ${engineEnv} already done; left alone. Its web address is ${origin ?? "(not set)"}.`);
    } else {
      let local = false;
      if (!opts.address) {
        say("  Who will play?");
        say("    1. Just me, on this computer. Nothing goes on the internet. Good for trying it out.");
        say("    2. Other people, over the internet. You need your own domain on Cloudflare.");
        for (;;) {
          const a = await ask("Type 1 or 2", "2");
          if (a === "1" || a === "2") { local = a === "1"; break; }
          say("  Type 1 or 2.");
        }
      }
      if (local) {
        let port = 8080;
        for (;;) {
          port = Number(await ask("Port for the game on this computer", String(port)));
          if (!Number.isInteger(port) || port < 1024 || port > 65535) { say("  The port must be a number from 1024 to 65535."); port = 8080; continue; }
          if ((await checkPort(port)) === "free") break;
          say(`  Port ${port} is in use by another program. Pick another.`);
        }
        origin = `http://localhost:${port}`;
        say(`  You will open the game at ${origin}`);
      } else {
        say("  The web address is where players will open the game, for example https://mud.example.com (no path after it).");
        for (;;) {
          const given = opts.address || (await ask("Web address (https://...)"));
          origin = validateOrigin(given);
          if (origin) break;
          if (opts.yes || opts.address) stop(`"${given}" is not a valid web address. Use the form https://mud.example.com (https, a host name, nothing after it), or http://localhost:8080 for just this computer, with --address.`);
          say("  That is not a valid web address. It must start with https:// and have no path after the host name.");
          opts.address = null;
        }
      }
      engineText = setEnvLine(fs.readFileSync(path.join(deployDir, "engine.env.example"), "utf8"), "CLIENT_ORIGIN", origin);
      // Just this computer: nobody else can reach the game, so the first boot needs no invite code (the console can turn it on).
      if (localPort(origin)) engineText = setEnvLine(engineText, "INVITE_GATE", "off");
      put(engineEnv, engineText, 0o600);
      done(`  Wrote ${engineEnv} with web address ${origin}.`);
    }
  }
  if (!origin && opts.address) origin = validateOrigin(opts.address);
  // The mode follows the address in engine.env, so a rerun (or a hand edit of CLIENT_ORIGIN) needs no other record.
  const gamePort = origin ? localPort(origin) : null;
  if (origin) {
    const dotenv = path.join(deployDir, ".env");
    const cur = fs.existsSync(dotenv) ? fs.readFileSync(dotenv, "utf8") : "";
    const next = release ? syncLocalDotenv(cur, gamePort, { win }) : syncEngineImage(syncLocalDotenv(cur, gamePort, { win, build: true }), null);
    if (next !== cur) {
      put(dotenv, next, 0o600);
      done(gamePort ? `  Saved the local game port in deploy/.env, so Docker shows the game only on this computer at port ${gamePort}.`
        : "  Removed the local game port from deploy/.env (the game now goes through the Cloudflare tunnel only).");
    }
  }

  // ---- Step 6: web page -----------------------------------------------------------------------------------------------
  const gitId = run("git", ["rev-parse", "--short", "HEAD"], { cwd: repo });
  // One version: a release's build id is its tag (web page and game server); a dev checkout uses the short commit id.
  const buildId = lock ? lock.version : (gitId.status === 0 && gitId.stdout.trim()) || "local";
  const composeBuildId = lock || opts.project === "lazarusmud" ? buildId : `${buildId}-${opts.project}`;
  // A release ships the page built (lock.client, made by scripts/release-image.sh): it is unpacked, never built.
  if (stepHead("Set up the web page players see")) {
    const versionFile = path.join(dirs.client, "version.json");
    if (fs.existsSync(versionFile) && fs.readFileSync(versionFile, "utf8").includes(buildId) && fs.existsSync(path.join(dirs.client, "index.html"))
      && fs.existsSync(path.join(dirs.clientPlay, "index.html"))) {
      say(`  Already done (the web page is built from version ${buildId}).`);
    } else {
      let dist = path.join(repo, "packages", "web-client", "dist");
      // SYS-platform-beta/dist-play-build-and-ignore: the editor's sandbox play client (the console reads dirs.clientPlay).
      // A release carries it in the page file's client-play/; a checkout builds it to dist-play.
      let distPlay = path.join(repo, "packages", "web-client", "dist-play");
      if (release) {
        if (lockError) stop(`${lockError} Get a fresh copy of the release.`);
        const file = [path.dirname(repo), repo, ...(opts.engineImage ? [path.dirname(path.resolve(opts.engineImage))] : [])]
          .map((d) => path.join(d, lock.client.file)).find((f) => fs.existsSync(f));
        if (!file) stop(`The web page file ${lock.client.file} was not found. It comes with the release. Put it next to the game folder (${path.dirname(repo)}), then run this again.`);
        say(`  Checking ${file}.`);
        if (createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== lock.client.sha256)
          stop(`${file} is not the file this release was made with (its checksum differs). Download it again.`);
        // Unpacked beside the client folder first, so a broken file never empties the page the proxy serves.
        dist = path.join(data, ".client-unpack");
        if (!dry) { fs.rmSync(dist, { recursive: true, force: true }); fs.mkdirSync(dist, { recursive: true }); }
        const t = run("tar", ["-xzf", file, "-C", dist], { mutate: true });
        if (t.status !== 0) { say(tail(t)); stop(`The web page file could not be unpacked. Download ${lock.client.file} again.`); }
        const unpacked = (f) => fs.existsSync(path.join(dist, f));
        if (!dry && !(unpacked("index.html") && unpacked("version.json") && fs.readFileSync(path.join(dist, "version.json"), "utf8").includes(buildId)))
          stop(`${file} does not hold the web page of version ${buildId}. Download it again.`);
        distPlay = path.join(dist, PLAY_DIR);
        if (!dry && !unpacked(path.join(PLAY_DIR, "index.html"))) stop(`${file} does not hold the editor's play page (${PLAY_DIR}/). Download it again.`);
      } else {
        say("  Building. This takes a minute or two.");
        const b = run("pnpm", ["--filter", "@lazarus/web-client", "build"], { cwd: repo, mutate: true, env: { VITE_BUILD_ID: buildId } });
        if (b.status !== 0) { say(tail(b)); stop("The web page build failed. Did pnpm install finish? Run it again from the game folder, then run this installer again."); }
        const bp = run("pnpm", ["--filter", "@lazarus/web-client", "build:play"], { cwd: repo, mutate: true, env: { VITE_BUILD_ID: buildId } });
        if (bp.status !== 0) { say(tail(bp)); stop("The editor's play page build failed. Run this installer again; if it fails again, run pnpm install from the game folder first."); }
      }
      if (dry) {
        say(`  [dry run] would copy ${dist} to ${dirs.client}, removing stale files (the folder itself is kept so a running proxy still sees it)`);
        say(`  [dry run] would copy ${distPlay} to ${dirs.clientPlay}, removing stale files`);
      } else {
        replaceDirContents(dist, dirs.client, release ? PLAY_DIR : undefined);
        replaceDirContents(distPlay, dirs.clientPlay);
        say(`  Copied the web page to ${dirs.client} and the editor's play page to ${dirs.clientPlay}.`);
        if (release) fs.rmSync(dist, { recursive: true, force: true });
      }
    }
  }

  // ---- Step 7: start the game server ----------------------------------------------------------------------------------
  const composeEnv = { LAZARUSMUD_DATA: data, LAZARUSMUD_ENV_FILE: engineEnv, BUILD_ID: composeBuildId,
    ...(ids ? { LAZARUSMUD_UID: String(ids.uid), LAZARUSMUD_GID: String(ids.gid) } : {}),
    // Same as deploy/.env says (syncLocalDotenv), but explicit so a COMPOSE_FILE left in the shell can't change the mode.
    COMPOSE_FILE: composeFiles({ port: gamePort, build: !release, win }),
    ...(gamePort ? { LAZARUSMUD_LOCAL_PORT: String(gamePort) } : {}) };
  // A release runs exactly the image its lock names for this machine; ENGINE_IMAGE is also saved in deploy/.env (step 7).
  const imgArch = imageArch();
  const pin = lock && imgArch ? enginePin(lock, imgArch) : null;
  if (pin) composeEnv.ENGINE_IMAGE = pin;
  // SYS-platform-beta/edge-link-auth: compose needs the link secret for every command, so it is made before the first one
  // (also on a rerun or an update's run of this installer that skips this step's work: an older install has none).
  const dotenvFile = path.join(deployDir, ".env");
  // release-image-prune (R2): the images this run replaces stay, so a hand-run update can still be undone by hand
  const replaced = (() => {
    const t = fs.existsSync(dotenvFile) ? fs.readFileSync(dotenvFile, "utf8") : "";
    return [getEnvLine(t, "ENGINE_IMAGE"), getEnvLine(t, "EDGE_IMAGE")];
  })();
  if (ensureLinkSecret(deployDir, { dry })) done(dry ? "  [dry run] would save new secrets in deploy/.env" : "  Saved new secrets in deploy/.env (the game server's links to its connection keeper and to the admin console).");
  // SYS-platform-beta/edge-deploy: the edge keeps its image unless its own code moved (edgePinFor), so players stay connected.
  const edgePin = edgePinOnHost({ pin, lock, dotenvText: fs.existsSync(dotenvFile) ? fs.readFileSync(dotenvFile, "utf8") : "", repo, run });
  if (edgePin) composeEnv.EDGE_IMAGE = edgePin;
  // deploy-proxy-caddyfile-recreate: a changed Caddyfile recreates the proxy at this step's `up -d`
  const caddyHash = ensureCaddyfileHash(deployDir, { dry });
  if (caddyHash) composeEnv.CADDYFILE_HASH = caddyHash;
  const compose =(args, o = {}) => run("docker", ["compose", "-p", opts.project, ...args], { cwd: deployDir, env: composeEnv, ...o });
  // A release: load the image file for this machine, check it is exactly the one the release was made with, pin it.
  const loadEngineImage = () => {
    if (lockError) stop(`${lockError} Get a fresh copy of the release.`);
    if (!pin) stop(`This release has no game server image for this kind of computer (${process.arch}). Supported: ${Object.keys(lock.platforms).join(", ")}.`);
    const ref = `${lock.name}:${lock.version}`;
    const digest = pin.slice(pin.indexOf("@") + 1);
    const present = () => run("docker", ["image", "inspect", ref, "--format", "{{.Id}}"]).stdout.trim() === digest;
    if (present()) say(`  The game server image ${ref} is already loaded.`);
    else {
      const ds = run("docker", ["info", "--format", "{{json .DriverStatus}}"]);
      if (!usesContainerdStore(ds.stdout)) stop(`Docker is not using its containerd image store, which the game server image needs. In Docker Desktop, open Settings > General and turn on "Use containerd for pulling and storing images", then run this again. Help: ${GUIDE}#install-prereqs`);
      const want = lock.platforms[imgArch];
      const candidates = opts.engineImage ? [path.resolve(opts.engineImage)]
        : [path.dirname(repo), repo].map((d) => path.join(d, want.file));
      const file = candidates.find((f) => fs.existsSync(f));
      if (!file) stop(`The game server image file ${want.file} was not found. It comes with the release. Put it next to the game folder (${path.dirname(repo)}) or give its place with --engine-image FILE, then run this again.`);
      say(`  Checking ${file}.`);
      const sum = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      if (sum !== want.sha256) stop(`${file} is not the file this release was made with (its checksum differs). Download it again.`);
      say("  Loading the game server image. This takes a minute.");
      const l = run("docker", ["load", "-i", file], { mutate: true });
      if (l.status !== 0) { say(tail(l)); stop(`Docker could not load the image file. Help: ${GUIDE}#troubleshooting`); }
      if (!dry && !present()) stop(`The loaded image is not the one this release was made with. Download ${want.file} again.`);
      // release-image-prune-other-projects: loaded here, so this install may remove it once a later release replaces it
      if (!dry) recordOwnedImages(stateDir(), opts.project, { add: [ref] });
    }
    savePin();
  };
  // Saved so the console's and your own later "docker compose" runs use this same image.
  const savePin = () => {
    const dotenv = path.join(deployDir, ".env");
    const cur = fs.existsSync(dotenv) ? fs.readFileSync(dotenv, "utf8") : "";
    const next = syncEdgeImage(syncEngineImage(cur, pin), edgePin);
    if (next !== cur) { put(dotenv, next, 0o600); done(`  Saved the game server image (${lock.version}), so Docker keeps running exactly this one.`); }
  };
  // SYS-platform-beta/restore-onto-new-host: on a fresh install, before the first start, the sysop may bring a game over from
  // another computer. The game server's own CLI checks the backup (whole, not from a newer version, decrypted with the key on
  // stdin), migrates it and closes it (`backup stage`), in a one-off container with the same folders; the staged file then
  // becomes players.db, settings and all. The game starts closed: the sysop checks it, then opens it in the console.
  let fromBackup = null;
  const startFromBackup = async () => {
    let file = opts.fromBackup;
    if (!file && !opts.yes) {
      say("  Is this a new game, or one you are moving from another computer?");
      file = await ask("To move one, type the path to its backup file. For a new game, press Enter");
    }
    file = cleanTypedPath(file ?? "", { win });
    if (!file) return;
    file = path.resolve(file);
    const plan = backupFilePlan(file);
    if (plan.error) stop(`${plan.error} Help: ${GUIDE}#move-computer`);
    let key;
    if (plan.encrypted) {
      key = opts.backupKeyFile ? fs.readFileSync(path.resolve(cleanTypedPath(opts.backupKeyFile, { win })), "utf8") : await ask("This backup is encrypted. Paste the backup key (it starts with AGE-SECRET-KEY-)");
      if (!key.trim()) stop(`An encrypted backup needs the backup key. ${opts.yes ? "Give it with --backup-key-file FILE." : "Run this again and paste it."} Help: ${GUIDE}#move-computer`);
    }
    const backupsDir = path.join(dirs.db, "backups");
    mk(backupsDir, 0o700);
    const copy = path.join(backupsDir, plan.name);
    // A copy made here goes again when the backup is refused, so a refusal leaves the folder as it was (start-from-backup-live-pass).
    const copied = path.resolve(copy) !== file && !fs.existsSync(copy);
    if (copied) { if (dry) say(`  [dry run] would copy ${file} to ${copy}`); else fs.copyFileSync(file, copy); }
    say("  Checking the backup...");
    const r = compose(["run", "--rm", "--no-deps", "-T", "engine", "node", "dist/admin/cli.js", "backup", "stage", plan.name, "Restoring a backup.", ...(key ? ["--key-stdin", "--save-key"] : []), "--json"],
      { mutate: true, input: key ? `${key.trim()}\n` : undefined });
    if (r.dry) return;
    const facts = r.status === 0 ? r.stdout.trim().split("\n").reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } }).find(Boolean) : null;
    if (!facts || facts.integrity !== "ok") {
      if (copied) fs.rmSync(copy, { force: true });
      stop(`The backup could not be used: ${refusalWords(r.stderr || r.stdout)} Nothing was put in place. Help: ${GUIDE}#move-computer`);
    }
    // players-db-wal-mode: a -wal/-shm/-journal left in the folder belongs to some older file; the engine's switch to WAL must
    // never meet it. Moved aside, never deleted (deploy/AGENTS.md).
    const stray = fs.readdirSync(dirs.db).filter((f) => f.startsWith("players.db-"));
    if (stray.length) {
      const aside = path.join(dirs.db, "restore-replaced", new Date().toISOString().replace(/[:.]/g, "-"));
      fs.mkdirSync(aside, { recursive: true });
      for (const f of stray) fs.renameSync(path.join(dirs.db, f), path.join(aside, f));
    }
    fs.renameSync(path.join(backupsDir, "restore-staged.db"), path.join(dirs.db, "players.db"));
    fromBackup = plan.name;
    done(`  The backup is in place, with its settings: ${facts.accounts} account${facts.accounts === 1 ? "" : "s"} and ${facts.players} character${facts.players === 1 ? "" : "s"}. The game starts closed.`);
  };
  if (stepHead("Start the game server")) {
    // Logs from `since` on only: a restarted container's log still holds the last start's engine_started.
    const waitStarted = async (since) => { if (!dry) await startWaitStep({ since, compose, run, say, stop }); };
    // SYS-platform-beta/editor-example-world-install-choice: a world switch on a server that has played resets the players
    // (step 3), with the game server stopped; a refusal leaves it stopped, never running the new world on the old players.
    const resetWorld = () => {
      if (!resetPlayers) return;
      say("  Stopping the game server to start the players fresh in the new world...");
      let r = compose(["stop", "engine"], { mutate: true });
      if (r.status !== 0) { say(tail(r)); stop(`The game server did not stop. Help: ${GUIDE}#troubleshooting`); }
      r = compose(["run", "--rm", "--no-deps", "-T", "engine", "node", "dist/admin/cli.js", "world", "switch-reset", "--yes", "--json"], { mutate: true });
      // a reset that began and stopped partway is finished by the start below (the engine's admin/switchJournal.ts)
      const left = r.status !== 0 && !r.dry ? switchLeft(data)?.result : undefined;
      if (r.status !== 0 && !left) {
        say(tail(r));
        stop(`The players were not reset: ${refusalWords(r.stderr || r.stdout)} Nothing was changed for them, and the game server is stopped. Fix the problem and run this again. Help: ${GUIDE}#change-world`);
      }
      if (r.dry) return;
      finishSwap(data);
      const j = left ?? JSON.parse(r.stdout.trim().split("\n").pop());
      say(`  Backed up ${j.accounts} account${j.accounts === 1 ? "" : "s"} and ${j.players} character${j.players === 1 ? "" : "s"} as ${j.backup}, then started the characters fresh (${j.keptAccounts} account${j.keptAccounts === 1 ? "" : "s"} kept). The old files are in ${path.join(dirs.db, j.movedTo)}.`);
    };
    let upToDate = false;
    const ps = compose(["ps", "-q", "engine"]);
    const cid = ps.stdout.trim().split("\n")[0];
    if (ps.status === 0 && cid) {
      const ins = run("docker", ["inspect", "-f", "{{.Config.Image}} {{.State.Running}}", cid]);
      upToDate = ins.stdout.trim() === `${pin ?? `lazarusmud-engine:${composeBuildId}`} true`;
    }
    if (upToDate) {
      say(gameDataChanged ? "  The game server runs this version; restarting it so it loads the new game data." : "  Already done (the game server is running this version).");
      if (pin) savePin();
      const since = new Date().toISOString();
      if (gameDataChanged) {
        resetWorld();
        const r = compose(["stop", "engine"], { mutate: true });
        if (r.status !== 0) { say(tail(r)); stop(`The game server did not stop. Help: ${GUIDE}#troubleshooting`); }
      }
      // Still apply the compose files, so a change of mode (just this computer, or the internet) reaches the proxy.
      // It changes nothing when nothing changed.
      const r = compose(["up", "-d"], { mutate: true });
      if (r.status !== 0) { say(tail(r)); stop(`The game server did not start. Help: ${GUIDE}#troubleshooting`); }
      if (gameDataChanged) await waitStarted(since);
    } else {
      let r;
      if (release) loadEngineImage();
      else {
        say("  Building the game server image. The first time this takes a few minutes.");
        r = compose(["build", "engine"], { mutate: true });
        if (r.status !== 0) { say(tail(r)); stop(`The game server image did not build. Fix the error above and run this again. Help: ${GUIDE}#troubleshooting`); }
      }
      if (isFreshInstall(dirs.db)) await startFromBackup();
      resetWorld();
      const since = new Date().toISOString();
      r = compose(["up", "-d"], { mutate: true });
      if (r.status !== 0) { say(tail(r)); stop(`The game server did not start. Help: ${GUIDE}#troubleshooting`); }
      await waitStarted(since);
    }
    // SYS-platform-beta/release-image-prune (R2): a release that started keeps only its own images, the ones it replaced and
    // update.json's rollback pair
    if (pin && !dry) {
      const sd = stateDir();
      const pr = pruneOwnedImages(run, lock.name, [pin, edgePin, ...replaced, ...rollbackImages(sd)], sd, opts.project);
      if (pr.removed.length) say(`  Removed ${pr.removed.length} old game server image${pr.removed.length === 1 ? "" : "s"}: ${pr.removed.join(", ")}.`);
      for (const f of pr.failed) say(`  Could not remove an old image (left in place): ${f}`);
      if (pr.pinned.length) say(`  Kept ${pr.pinned.join(", ")}: another game on this computer uses ${pr.pinned.length === 1 ? "it" : "them"}.`);
    }
  }

  // ---- Step 8: watchdog.env and console port --------------------------------------------------------------------------
  let port = 3600;
  if (stepHead("Settings for the watchdog and the admin console (watchdog.env)")) {
    let text;
    const existed = fs.existsSync(watchdogEnv);
    if (existed) {
      text = fs.readFileSync(watchdogEnv, "utf8");
      say(`  ${watchdogEnv} already exists; only the install folder and the console port are checked.`);
      const moved = syncComposeDir(text, deployDir);
      if (moved.from !== null) { text = moved.text; say(`  The install folder moved: the watchdog and updates now use ${deployDir} (was ${moved.from || "not set"}).`); }
    }
    else {
      text = fs.readFileSync(path.join(deployDir, "watchdog.env.example"), "utf8");
      const set = {
        LAZARUSMUD_COMPOSE_DIR: deployDir, COMPOSE_PROJECT: opts.project, LAZARUSMUD_DATA: data, LAZARUSMUD_ENV_FILE: engineEnv,
        WATCHDOG_STATE: path.join(dirs.watchdog, "state.json"), PUBLIC_HEALTH_URL: `${origin ?? "https://mud.example.com"}/healthz`,
      };
      for (const [k, v] of Object.entries(set)) text = setEnvLine(text, k, v);
    }
    const existingPort = Number(getEnvLine(text, "ADMIN_CONSOLE_PORT") || 0) || null;
    port = opts.port || existingPort || 3600;
    say("  The admin console is your control panel. It only answers on this computer.");
    for (;;) {
      if (!opts.port) port = Number(await ask("Console port", String(port)));
      if (!Number.isInteger(port) || port < 1024 || port > 65535) { say("  The port must be a number from 1024 to 65535."); if (opts.yes || opts.port) stop("Pass a valid --port."); continue; }
      const st = await checkPort(port);
      if (st === "free") { say(`  Port ${port} is free.`); break; }
      if (st === "ours") { say(`  Port ${port} is already answered by a LazarusMUD console (already done).`); break; }
      say(`  Port ${port} is in use by another program.`);
      if (opts.yes || opts.port) stop("Pick another port with --port and run this again.");
    }
    text = setEnvLine(text, "ADMIN_CONSOLE_PORT", String(port));
    if (existed && fs.readFileSync(watchdogEnv, "utf8") === text) say("  Nothing to change.");
    else { put(watchdogEnv, text, 0o600); done(`  ${existed ? "Updated" : "Wrote"} ${watchdogEnv}.`); }
  }

  // ---- Step 9: watchdog and console jobs ------------------------------------------------------------------------------
  let lingerOn = process.platform !== "linux";
  if (stepHead("Install the watchdog and the admin console")) {
    say("  The watchdog restarts the game if it gets stuck. The console is your control panel.");
    // LAZARUSMUD_INSTALLER: the Linux scripts leave the linger note to this installer (step below and the closing list).
    const sh = (file, args) => run(mac ? "/bin/zsh" : "bash", [file, ...args], { mutate: true, inherit: !dry, env: { LAZARUSMUD_INSTALLER: "1" } });
    const ps = (file) => run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file, watchdogEnv], { mutate: true, inherit: !dry });
    let r;
    if (mac) {
      const plistDest = path.join(os.homedir(), "Library", "LaunchAgents", "com.lazarusmud.watchdog.plist");
      const plist = fs.readFileSync(path.join(deployDir, "com.lazarusmud.watchdog.plist"), "utf8")
        .replaceAll("/path/to/lazarusmud/deploy/watchdog.sh", path.join(deployDir, "watchdog.sh"))
        .replaceAll("/path/to/lazarusmud-data/watchdog.env", watchdogEnv)
        .replaceAll("/path/to/lazarusmud-data/watchdog/watchdog.log", path.join(dirs.watchdog, "watchdog.log"));
      if (fs.existsSync(plistDest) && fs.readFileSync(plistDest, "utf8") === plist) say("  Watchdog already done.");
      else {
        put(plistDest, plist);
        const uid = String(process.getuid());
        r = relaunchAgent(run, uid, "com.lazarusmud.watchdog", plistDest);
        if (r.status !== 0) { say(tail(r)); stop(`The watchdog job did not start. Help: ${GUIDE}#watchdog`); }
        done("  Watchdog installed.");
      }
    } else if (win) {
      r = ps(path.join(deployDir, "windows", "install-watchdog.ps1"));
      if (r.status !== 0) stop(`The watchdog install failed (see above). Help: ${GUIDE}#watchdog`);
    } else {
      r = sh(path.join(deployDir, "linux", "install-watchdog.sh"), [watchdogEnv]);
      if (r.status !== 0) stop(`The watchdog install failed (see above). Help: ${GUIDE}#watchdog`);
    }
    // SYS-platform-beta/console-react-port: a release carries the console page built; a dev checkout builds it here.
    if (!release && !fs.existsSync(path.join(repo, "packages", "admin-console", "dist", "index.html"))) {
      say("  Building the console page.");
      const b = run("pnpm", ["--filter", "@lazarus/admin-console", "build"], { cwd: repo, mutate: true });
      if (b.status !== 0) { say(tail(b)); stop("The console page build failed. Did pnpm install finish? Run it again from the game folder, then run this installer again."); }
    }
    // SYS-platform-beta/installer-console-step-old-console (s755): a console answering the port is only this install's when the
    // installed job runs this tree with this watchdog.env; an old checkout's console on :3600 is replaced, not kept.
    if (!dry && (await checkPort(port)) === "ours" && consoleJobIsThisTree(consoleJobText(), { repo, watchdogEnv })) say(`  Console already done (it answers on port ${port}).`);
    else {
      if (win) r = ps(path.join(deployDir, "windows", "install-admin-console.ps1"));
      else r = sh(mac ? path.join(deployDir, "install-admin-console.sh") : path.join(deployDir, "linux", "install-admin-console.sh"), [watchdogEnv]);
      if (r.status !== 0) stop(`The console install failed (see above). Help: ${GUIDE}#console-install`);
    }
    // Linux user services stop at logout unless linger is on. It needs sudo, so it is asked, never assumed.
    if (process.platform === "linux") {
      const user = os.userInfo().username;
      lingerOn = /Linger=yes/.test(run("loginctl", ["show-user", user, "-p", "Linger"]).stdout);
      if (lingerOn) say("  The jobs keep running after you log out (already done).");
      else if (!opts.yes) {
        say("  On Linux these jobs stop when you log out, unless you turn on 'linger' for your user. That needs your password once.");
        if (await yesNo(`Run  sudo loginctl enable-linger ${user}  now?`, true)) {
          const r = run("sudo", ["loginctl", "enable-linger", user], { mutate: true, inherit: !dry });
          lingerOn = r.status === 0 && !dry;
          if (r.status !== 0) say("  That did not work. It is in the list at the end.");
        }
      }
    }
  }

  // ---- Step 10: remember the names ------------------------------------------------------------------------------------
  if (stepHead("Remember the folder names for later commands")) {
    const shFile = path.join(data, "lazarusmud-env.sh");
    const psFile = path.join(data, "lazarusmud-env.ps1");
    const shText = `export LAZARUSMUD_DATA=${shQuote(data)}\nexport LAZARUSMUD_ENV_FILE=${shQuote(engineEnv)}\n`;
    const psText = `$env:LAZARUSMUD_DATA = '${data.replaceAll("'", "''")}'\r\n$env:LAZARUSMUD_ENV_FILE = '${engineEnv.replaceAll("'", "''")}'\r\n`;
    for (const [f, t] of [[shFile, shText], [psFile, psText]]) {
      if (fs.existsSync(f) && fs.readFileSync(f, "utf8") === t) say(`  ${f} already done`);
      else { put(f, t); done(`  Wrote ${f}`); }
    }
    say(win ? `  To use the names in a PowerShell window: . '${psFile}'` : `  To use the names in a terminal: . ${shQuote(shFile)}`);
    let profile = null;
    if (win) { const r = run("powershell.exe", ["-NoProfile", "-Command", "$PROFILE"]); profile = r.stdout.trim() || null; }
    else profile = path.join(os.homedir(), mac ? ".zshrc" : ".bashrc");
    const line = win ? `. '${psFile}'` : `source ${shQuote(shFile)}`;
    if (!profile) say("  Could not find your PowerShell profile; load the file by hand when you need it.");
    else if (fs.existsSync(profile) && fs.readFileSync(profile, "utf8").includes(line)) say(`  ${profile} already loads it.`);
    else if (await yesNo(`Add a line to ${profile} so every new terminal has these names?`, false)) {
      if (dry) say(`  [dry run] would append to ${profile}: ${line}`);
      else { fs.mkdirSync(path.dirname(profile), { recursive: true }); fs.appendFileSync(profile, `\n# LazarusMUD folder names\n${line}\n`); done(`  Added to ${profile}.`); }
    } else say("  Left your profile alone.");
  }

  // ---- Step 11: tunnel ------------------------------------------------------------------------------------------------
  // SYS-platform-beta/console-settings: no person types a secret into a file or this installer. The tunnel token goes in
  // the console's Server › Settings › Domain & Tunnel page (Domain & Tunnel), which saves it in deploy/.env and starts the tunnel (Restart). A rerun
  // with a token already saved there starts the tunnel again, so an update keeps the game online.
  let tunnelUp = false;
  const tunnelStep = stepHead("Cloudflare tunnel (optional)");
  if (tunnelStep && gamePort) say("  Not needed: the game is only on this computer.");
  else if (tunnelStep) {
    const dotenv = path.join(deployDir, ".env");
    const saved = fs.existsSync(dotenv) ? getEnvLine(fs.readFileSync(dotenv, "utf8"), "TUNNEL_TOKEN") : undefined;
    if (!saved) {
      say("  The tunnel token goes in the console, not here.");
      say(`  Make the tunnel in the Cloudflare dashboard (${GUIDE}#install-internet).`);
      say("  Then open the console's Server › Settings › Domain & Tunnel page. Paste the token on the Domain & Tunnel card, press Save, and restart the tunnel from the bar at the bottom.");
    } else {
      // docker compose reads deploy/.env on every run in deploy/, so the saved token reaches cloudflared.
      say("  A tunnel token is already saved (the console, Server › Settings › Domain & Tunnel). Starting the tunnel.");
      // Only the tunnel (as the console's Apply does): a bare `up -d` would also recreate the engine whenever its image pin
      // or build id moved, which is how a web-page-only update (step 7 skipped) restarted the game unwarned (s403).
      const r = compose(["--profile", "tunnel", "up", "-d", "--no-deps", "tunnel"], { mutate: true });
      if (r.status !== 0) { say(tail(r)); say(`  The tunnel did not start. Help: ${GUIDE}#install-internet`); }
      else { tunnelUp = !dry; done("  The tunnel is starting. In the Cloudflare dashboard it should show Healthy within a minute."); }
      if (isDockerDesktop(win)) {
        const d = compose(DOORS_UP, { mutate: true });
        if (d.status !== 0) { say(tail(d)); say("  Remote Access and Remote Builders will not work: their doors container did not start. Another program may be using port 3411. The game is not affected."); }
      }
    }
  }

  // ---- Step 12: finish ------------------------------------------------------------------------------------------------
  stepHead("Finished");
  const todo = [];
  if (!lingerOn) todo.push(`Run once:  sudo loginctl enable-linger $USER  so the watchdog and console keep running after you log out.`);
  if (gamePort) todo.push(`Play: open ${origin} in your browser on this computer. Only this computer can reach it. ${process.platform === "linux" ? `On a rented server, open it from your own computer through an ssh tunnel (${GUIDE}#install-local). ` : ""}To let others play, see ${GUIDE}#install-internet.`);
  else todo.push(tunnelUp
    ? `Check the game from outside: open ${origin ?? "your web address"} and ${origin ?? "it"}/healthz (${GUIDE}#install-internet). For a closed test, add the Cloudflare sign-in wall there too.`
    : `Put the game on the internet: make a Cloudflare tunnel for your web address (${GUIDE}#install-internet). Paste its token in the console, on the Domain & Tunnel card (Server › Settings › Domain & Tunnel). Then press Save, and restart the tunnel from the bar at the bottom.`);
  todo.push(`Sign in to the console (${GUIDE}#console-sign-in): ${process.platform === "linux" ? "run  ~/.local/bin/lazarusmud-admin  and open the link it prints (the short name lazarusmud-admin works after your next sign-in). On a rented server, open it from your own computer through an ssh tunnel (" + GUIDE + "#console-remote)." : `open the LazarusMUD Admin app (${mac ? "Command+Space" : "Start menu"}).`}`);
  if (fromBackup) todo.push(`The game is closed, so you can check it first. Sign in to the console, look around, then press Open the Game on Server › Backups (${GUIDE}#move-computer).`);
  todo.push(`Set up off-site backups (${GUIDE}#offsite-backups).`);
  if (!gamePort) todo.push(`Make invite codes for your players in the console, under Server › Settings › Sign-Up (${GUIDE}#invites).`);
  todo.push(`Optional: email. Fill in the Mail Server card in the console, under Server › Settings › Mail Server (${GUIDE}#email-setup).`);
  say("\nDone. Still to do by hand:");
  todo.forEach((t, i) => say(`  ${i + 1}. ${t}`));
  rl?.close();
}

/** The installed console job's definition (launchd plist, systemd user unit, or the scheduled task's action); "" when none. */
export function consoleJobText(platform = process.platform) {
  try {
    if (platform === "darwin") return fs.readFileSync(path.join(os.homedir(), "Library", "LaunchAgents", "com.lazarusmud.admin-console.plist"), "utf8");
    if (platform === "win32") {
      return spawnSync("powershell.exe", ["-NoProfile", "-Command", "$t = Get-ScheduledTask -TaskName 'LazarusMUD Admin Console' -ErrorAction SilentlyContinue; if ($t) { $t.Actions[0].WorkingDirectory; $t.Actions[0].Arguments }"], { encoding: "utf8" }).stdout || "";
    }
    return fs.readFileSync(path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "systemd", "user", "lazarusmud-admin-console.service"), "utf8");
  } catch { return ""; }
}

/**
 * True when the console job runs this checkout's console with this watchdog.env (SYS-platform-beta/installer-console-step-old-console).
 * The job files name both paths: the plist `<repo>/deploy/admin-console.sh <env>`, the unit `WorkingDirectory=<repo>/packages/engine`
 * and the env file (a `%` doubled, systemd's escape), the task its working folder and `-EnvFile "<env>"`. Symlinked paths match too.
 */
export function consoleJobIsThisTree(text, { repo, watchdogEnv }) {
  if (!text) return false;
  const forms = (p) => {
    const out = new Set([p]);
    try { out.add(path.join(fs.realpathSync(path.dirname(p)), path.basename(p))); } catch { /* not there */ }
    for (const f of [...out]) out.add(f.replaceAll("%", "%%"));
    return [...out];
  };
  // A whole path: after the start, a space, a quote, `=` or `>` (so /b/x/lazarus never passes for /x/lazarus).
  const names = (p) => forms(p).some((f) => new RegExp(`(^|[\\s"'=>])${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text));
  return names(watchdogEnv) && (names(path.join(repo, "deploy", "admin-console.sh")) || names(path.join(repo, "packages", "engine")));
}

/**
 * launchd: replace a user agent. `bootout` returns before the job is gone, so a `bootstrap` right after can fail with
 * "5: Input/output error" (s755). Waits until launchd no longer knows the label (up to 10 s), then bootstraps, retrying
 * a failed bootstrap up to 3 times a second apart. deploy/install-admin-console.sh does the same in zsh.
 */
export function relaunchAgent(run, uid, label, plist, { sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
  const out = run("launchctl", ["bootout", `gui/${uid}/${label}`], { mutate: true });
  for (let i = 0; !out.dry && i < 20 && run("launchctl", ["print", `gui/${uid}/${label}`]).status === 0; i++) sleep(500);
  let r;
  for (let i = 0; i < 3; i++) {
    r = run("launchctl", ["bootstrap", `gui/${uid}`, plist], { mutate: true });
    if (r.status === 0) break;
    sleep(1000);
  }
  return r;
}

/**
 * SYS-platform-beta/installer-watchdog-env-compose-dir (s755): an existing watchdog.env is kept as the sysop left it, except
 * LAZARUSMUD_COMPOSE_DIR, which names this install's deploy folder (update.mjs and the watchdog run compose from it). After a
 * move to a new install folder the old value pointed at the old tree. Returns the text with this folder set, and `from`: the
 * old value ("" when unset) or null when it already names this folder.
 */
export function syncComposeDir(text, deployDir) {
  const cur = getEnvLine(text, "LAZARUSMUD_COMPOSE_DIR");
  if (cur && path.resolve(cur) === path.resolve(deployDir)) return { text, from: null };
  return { text: setEnvLine(text, "LAZARUSMUD_COMPOSE_DIR", deployDir), from: cur || "" };
}

/** True when a bare GET / answer is the LazarusMUD console's: its signed-out page (401) or, signed in, its own page (200).
 *  Any other program's 200 or 401 is not (SYS-platform-beta/installer-preflight-fixes). */
export function isConsoleAnswer(status, body) {
  const b = String(body);
  return (status === 401 && b.includes("<title>LazarusMUD Admin")) || (status === 200 && b.includes("<title>LazarusMUD Console</title>"));
}

/** "free": nothing listens; "ours": a LazarusMUD console answers; "taken": something else holds the port. */
export function checkPort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => {
      const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: 3000 }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { if (body.length < 65536) body += c; });
        res.on("end", () => resolve(isConsoleAnswer(res.statusCode, body) ? "ours" : "taken"));
        res.on("error", () => resolve("taken"));
      });
      req.on("error", () => resolve("taken"));
      req.on("timeout", () => { req.destroy(); resolve("taken"); });
    });
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve("free")));
  });
}

if (startedDirectly(import.meta.url)) {
  main().catch((e) => { console.error(`\nThe installer stopped: ${e.message}`); process.exit(1); });
}
