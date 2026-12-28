// Server > Add-ons (SYS-platform-beta/addon-host-core H2, ADR-0042 rule 9): words and shapes for the page. The routes are
// the console's /api/addons* (engine addons/consoleAddons.ts); every change takes effect at the console's restart, except
// an add-on's settings (H2b), which it reads on use.
import { arrOf, either, isBool, isNum, isStr, lit, nul, opt, shape, type Guard } from "./reply";

export type AddonState = "running" | "off" | "starts" | "stops" | "failed" | "blocked";
export interface AddonRow {
  name: string;
  title: string;
  description: string | null;
  version: string;
  previous: string | null;
  on: boolean;
  state: AddonState;
  reason: string | null;
  mount: string | null;
  permissions: string[];
  signer: { principal: string; fingerprint: string };
  installedAt: string;
  settings: AddonSettingRow[];
}
export type SettingValue = string | number | boolean;
/** One setting an add-on declares (H2b), and its value now (saved, else its default; null = neither). A `secret` (addon-api
 * 2.15.0) never comes with its value: `set` says whether one is saved. */
export interface AddonSettingRow { key: string; label: string; type: "text" | "number" | "switch" | "secret"; value: SettingValue | null; default: SettingValue | null; set?: boolean }
/** An add-on removed while it runs: it stops when the console restarts. */
export interface RemovedAddon { name: string; title: string; version: string }
/** A running add-on's nav entry: a link to one of its pages. */
export interface AddonNavLink { addon: string; label: string; href: string }
export interface AddonKey { principal: string; fingerprint: string; source: "release" | "dev" | "sysop" }
/** The switch for all add-ons: `on` as saved; `restartDue` = this console started with the other. */
export interface AddonsSwitch { on: boolean; restartDue: boolean; canRestart: boolean }
export type AddonsState =
  /** Off; `problem` = turned on but could not start, and why. */
  | { configured: false; problem?: string; switch?: AddonsSwitch }
  | { configured?: true; core: { hostApi: string; release: string }; addons: AddonRow[]; removed: RemovedAddon[]; keys: AddonKey[]; restartDue: boolean; canRestart: boolean; nav: AddonNavLink[]; switch?: AddonsSwitch };
export interface Inspected {
  name: string;
  title: string;
  description: string | null;
  version: string;
  kinds: string[];
  mount: string | null;
  permissions: string[];
  signer: { principal: string; fingerprint: string };
  /** The installed version this updates, or null for a new add-on. */
  update: string | null;
  /** The installed version was signed by another key. */
  signerChanged: { from: string } | null;
}

const isSigner = shape({ principal: isStr, fingerprint: isStr });
const isSettingValue: Guard<SettingValue> = either(isStr, isNum, isBool);
const isAddonSettingRow: Guard<AddonSettingRow> = shape({
  key: isStr, label: isStr, type: lit("text", "number", "switch", "secret"), value: nul(isSettingValue), default: nul(isSettingValue), set: opt(isBool),
});
const isAddonRow: Guard<AddonRow> = shape({
  name: isStr, title: isStr, description: nul(isStr), version: isStr, previous: nul(isStr), on: isBool,
  state: lit("running", "off", "starts", "stops", "failed", "blocked"), reason: nul(isStr), mount: nul(isStr), permissions: arrOf(isStr),
  signer: isSigner, installedAt: isStr, settings: arrOf(isAddonSettingRow),
});
const isSwitch: Guard<AddonsSwitch> = shape({ on: isBool, restartDue: isBool, canRestart: isBool });
export const isAddonsState: Guard<AddonsState> = either(
  shape({ configured: lit(false), problem: opt(isStr), switch: opt(isSwitch) }),
  shape({
    configured: opt(lit(true)), core: shape({ hostApi: isStr, release: isStr }), addons: arrOf(isAddonRow),
    removed: arrOf(shape({ name: isStr, title: isStr, version: isStr })),
    keys: arrOf(shape({ principal: isStr, fingerprint: isStr, source: lit("release", "dev", "sysop") })),
    restartDue: isBool, canRestart: isBool, nav: arrOf(shape({ addon: isStr, label: isStr, href: isStr })), switch: opt(isSwitch),
  }),
);
export const isInspected: Guard<Inspected> = shape({
  name: isStr, title: isStr, description: nul(isStr), version: isStr, kinds: arrOf(isStr), mount: nul(isStr), permissions: arrOf(isStr),
  signer: isSigner, update: nul(isStr), signerChanged: nul(shape({ from: isStr })),
});
/** The `{ message }` an add-on route answers with. */
export const isMessage: Guard<{ message: string }> = shape({ message: isStr });

export const isOn = (s: AddonsState): s is Exclude<AddonsState, { configured: false }> => s.configured !== false;

/** The Content editor's row: its builders' settings show under it. */
export const isEditor = (a: Pick<AddonRow, "name">): boolean => a.name === "editor";
export const hasEditor = (s: AddonsState): boolean => isOn(s) && s.addons.some(isEditor);

/** The add-on's status: one word, then the detail (copy standard §7). */
export function stateLine(a: Pick<AddonRow, "state" | "reason">): { text: string; bad: boolean } {
  switch (a.state) {
    case "running": return { text: "Running.", bad: false };
    case "off": return { text: "Off.", bad: false };
    case "starts": return { text: "On. It starts when the console restarts.", bad: false };
    case "stops": return { text: "Off. It stops when the console restarts.", bad: false };
    case "failed": return { text: `Failed: ${a.reason ?? "it did not start."}`, bad: true };
    case "blocked": return { text: `Cannot start: ${a.reason ?? "it does not fit this server."}`, bad: true };
  }
}

/** The switch's status: one word, then the detail. */
export const switchLine = (s: AddonsSwitch): string =>
  s.on
    ? s.restartDue ? "On. Add-ons start when the console restarts." : "On."
    : s.restartDue ? "Off. Add-ons stop when the console restarts." : "Off. No add-on runs, and each one is kept as it is until you turn this back on.";

/** The page's restart line, or null when nothing waits. */
export const restartLine = (s: { restartDue: boolean; canRestart: boolean }): string | null =>
  !s.restartDue ? null : s.canRestart ? "Your changes take effect when the console restarts." : "Your changes take effect when the console restarts. To restart it, run lazarusmud-admin restart on the server.";

const RESTART_POLL_MS = 1_000; // cap: internal one ask a second
const RESTART_WAIT_MS = 60_000; // cap: internal the service manager brings the console back in a few seconds
export const restartWaits = (s: AddonsState): boolean => Boolean(s.switch?.restartDue || (isOn(s) && s.restartDue));

/** After a restart was asked for (`waits` asks the console whether a change still waits for one): true once the new console answers with nothing waiting, false if it never did. The old
 *  one still answers at first, and then nothing does. */
export async function consoleRestarted(waits: () => Promise<boolean>, sleep: (ms: number) => Promise<void>): Promise<boolean> {
  for (let waited = 0; waited < RESTART_WAIT_MS; waited += RESTART_POLL_MS) {
    await sleep(RESTART_POLL_MS);
    try { if (!(await waits())) return true; } catch { /* between the two consoles */ }
  }
  return false;
}

/** What the install confirm says. */
export function installConfirm(i: Inspected): string {
  const what = i.update ? `Update ${i.title} from ${i.update} to ${i.version}?` : `Install ${i.title} ${i.version}?`;
  const may = i.permissions.length ? `\n\nWhat it can do:\n${i.permissions.map((p) => `• ${p}`).join("\n")}` : "";
  const after = i.update ? "\n\nThe version you have now is kept, so you can go back to it." : "\n\nIt is off until you turn it on.";
  const key = i.signerChanged ? `\n\nThis version is signed by a different key than the one you have: ${i.signer.fingerprint}. Install it only if you expected a new key. If you install it, it starts turned off.` : "";
  return `${what}${may}${after}${key}`;
}

/** A picked file as base64, for /api/addons/inspect and /install. */
export async function fileBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** A settings form's draft: text and number boxes hold text, switches hold a yes/no. */
export type SettingsDraft = Record<string, string | boolean>;

export const draftOf = (rows: AddonSettingRow[]): SettingsDraft =>
  Object.fromEntries(rows.map((r) => [r.key, r.type === "switch" ? r.value === true : r.value === null ? "" : String(r.value)]));

/** What Save sends: only the changed settings. An emptied box goes back to the default (null), except a secret's, which is
 * always drawn empty: an empty secret box keeps the saved one, a filled one replaces it. A number box that is not a number is
 * named, so the page says which. */
export function settingsChanges(rows: AddonSettingRow[], draft: SettingsDraft): { values: Record<string, SettingValue | null> } | { bad: string } {
  const values: Record<string, SettingValue | null> = {};
  const was = draftOf(rows);
  for (const r of rows) {
    const d = draft[r.key];
    if (d === undefined || d === was[r.key]) continue;
    if (r.type === "switch") values[r.key] = d === true;
    else if (r.type === "secret") values[r.key] = String(d).trim(); // the draft starts empty, so a change is a new secret
    else if (typeof d === "string" && d.trim() === "") values[r.key] = null;
    else if (r.type === "number") {
      const n = Number(d);
      if (!Number.isFinite(n)) return { bad: `${r.label} needs a number.` };
      values[r.key] = n;
    } else values[r.key] = String(d);
  }
  return { values };
}
