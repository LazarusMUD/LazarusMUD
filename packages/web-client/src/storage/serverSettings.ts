import { useEffect, useRef, useState } from "react";
import { parseServerMessage } from "@lazarus/protocol/serverMessage";
import type { SettingsServerMessage } from "@lazarus/protocol/clientSettings";
import { profileKey } from "../automation/profile.js";
import { automationKey } from "../automation/useAutomation.js";
import { pathsKey } from "@lazarus/automation/automation/paths";
import { loadTravel, travelKey } from "../nav/travelStore.js";
import { actionsKey, loadStore } from "../actions/layout.js";
import { shareSave, subscribeSaves } from "./storeSync.js";
import { meetWorld } from "./worldReset.js";
import { notices } from "../announcements/announcements.js";
import { keybindsKey, loadBindings } from "../keybinds/bindings.js";
import { ranksKey } from "../companions/useRanks.js";
import { mapStyleKey } from "../components/mapFloors.js";
import { actionModeKey, interfaceKey } from "../interface/mode.js";
import { vellumKey } from "../interface/vellum/vellum.js";
import { onboardingKey } from "../onboarding/useOnboarding.js";
import { pricesKey, yieldKey } from "@lazarus/automation/nav/yield";
import { DANGER_KEY } from "../nav/danger.js";
import { FOUND_KEY } from "../nav/secrets.js";
import { QUEST_KEY } from "../nav/questStore.js";
import { KEY_DROPS_KEY } from "../nav/keyDropsStore.js";
import { DEATH_KEY, GEAR_KEY } from "../death/recovery.js";

/**
 * SYS-platform-beta/automation-settings-server-sync (owner s314, decision 1): a character's automation settings live on the
 * server and follow the player to any device; this browser's stores stay as the cache the hooks read. The engine keeps each
 * part as JSON text (engine `net/clientSettings.ts`).
 *
 * - The socket asks for its character's parts and the account's once the character is named. A part this browser changed
 *   and the server has not yet confirmed ("owed", kept in storage so it outlives a reload) is sent; any other part takes the
 *   server's copy; a part only this browser has is sent (the move-over of settings kept before the server store).
 * - Every save on the same-tab bus (`storeSync.ts`) is a local change: the part is marked owed and sent after a short pause.
 * - A server copy is written to the store and announced on the bus, so every mounted view takes it.
 * - A world reset between two visits (`worldReset.ts`): the characters' parts kept here, owed ones too, are forgotten first.
 * - A part larger than one socket frame goes in pieces; sends are paced under the engine's message rate limit.
 */

export type Scope = "character" | "account";

/** One synced part: where it lives in this browser's stores. */
interface PartDef {
  scope: Scope;
  part: string;
  /** The bus and storage key whose saves change the part (`raw`: the name as the game shows it, for stores keyed by it). */
  key(account: string, character: string, raw: string): string;
  /** The part out of the key's whole stored value (raw JSON); undefined = this browser has none. */
  extract(whole: unknown, character: string): unknown;
  /** The key's whole value with the part put in (`whole` = the raw stored value, or null). */
  merge(whole: unknown, character: string, part: unknown): unknown;
  /** The bus value the key's views take, from its whole raw value. */
  announce(account: string, whole: unknown): unknown;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const fromRaw = (raw: unknown) => () => ({ getItem: () => JSON.stringify(raw) }) as unknown as Storage;

/** A part that is the key's whole value (the key is the character's own, or the account's). */
const whole = (scope: Scope, part: string, key: PartDef["key"]): PartDef => ({
  scope, part, key,
  extract: (w) => (w === null || w === undefined ? undefined : w),
  merge: (_w, _c, p) => p,
  announce: (_a, w) => w,
});

/** A whole part whose clearing is a change too (a death marker recovered): a cleared save goes as null. */
const clearable = (part: string, key: PartDef["key"]): PartDef => ({
  ...whole("character", part, key),
  extract: (w) => (w === undefined ? undefined : w),
});

/** A character's slice of an account store kept by lower-cased name (loop yields, shop quotes). */
const slice = (part: string, key: (account: string) => string): PartDef => ({
  scope: "character",
  part,
  key: (a) => key(a),
  extract: (w, c) => obj(w)[c],
  merge: (w, c, p) => {
    const out = { ...obj(w) };
    if (p && typeof p === "object") out[c] = p;
    else delete out[c];
    return out;
  },
  announce: (_a, w) => w,
});

/** The account's key bindings: the bus carries the list, the store `{ v: 1, bindings }`. */
const keybinds: PartDef = {
  scope: "account",
  part: "keybinds",
  key: (a) => keybindsKey(a),
  extract: (w) => (Array.isArray(w) ? w : obj(w).bindings),
  merge: (_w, _c, p) => ({ v: 1, bindings: p }),
  announce: (a, w) => loadBindings(a, fromRaw(w)),
};

/** A character's slice of the account's travel store: its behaviour profile and its pins. */
const travel: PartDef = {
  scope: "character",
  part: "travel",
  key: (a) => travelKey(a),
  extract: (w, c) => {
    const profile = obj(obj(w).profiles)[c];
    const pins = obj(obj(w).pins)[c];
    return profile === undefined && pins === undefined ? undefined : { profile: profile ?? null, pins: pins ?? null };
  },
  merge: (w, c, p) => {
    const out = { ...obj(w) };
    const { profile, pins } = obj(p);
    const profiles = { ...obj(out.profiles) };
    const allPins = { ...obj(out.pins) };
    if (profile) profiles[c] = profile;
    else delete profiles[c];
    if (pins) allPins[c] = pins;
    else delete allPins[c];
    return { ...out, profiles, pins: allPins };
  },
  announce: (a, w) => loadTravel(a, fromRaw(w)),
};

/** The account's saved loops (generator + recorded), in the travel store. */
const loops: PartDef = {
  scope: "account",
  part: "loops",
  key: (a) => travelKey(a),
  extract: (w) => obj(w).loops,
  merge: (w, _c, p) => ({ ...obj(w), loops: p }),
  announce: (a, w) => loadTravel(a, fromRaw(w)),
};

/** The account's saved places (Save This Place), in the travel store. */
const places: PartDef = {
  scope: "account",
  part: "places",
  key: (a) => travelKey(a),
  extract: (w) => obj(w).places,
  merge: (w, _c, p) => ({ ...obj(w), places: p }),
  announce: (a, w) => loadTravel(a, fromRaw(w)),
};

/** The character's Actions layout, in the account's actions store. */
const actions: PartDef = {
  scope: "character",
  part: "actions",
  key: (a) => actionsKey(a),
  extract: (w, c) => obj(obj(w).characters)[c],
  merge: (w, c, p) => ({ ...obj(w), v: 1, characters: { ...obj(obj(w).characters), [c]: p } }),
  announce: (a, w) => loadStore(a, fromRaw(w)),
};

export const PARTS: readonly PartDef[] = [
  whole("character", "profile", (a, c) => profileKey(a, c)),
  whole("character", "runner", (a, c) => automationKey(a, c)),
  whole("character", "paths", (a, c) => pathsKey(a, c)),
  travel,
  actions,
  loops,
  places,
  // settings-sync-scope-rest (owner s318): what the character has learned, and the account's keys and ranks.
  whole("character", "danger", (_a, _c, raw) => DANGER_KEY + raw),
  whole("character", "found", (_a, c) => FOUND_KEY + c),
  // nav-quest-step-earned (owner s638): the quest stages Travel has seen this character reach.
  whole("character", "quest", (_a, c) => QUEST_KEY + c),
  // travel-key-detour (owner s643): the keys this character has seen monsters drop (LOOPDROPS seen).
  whole("character", "keyDrops", (_a, c) => KEY_DROPS_KEY + c),
  clearable("death", (_a, _c, raw) => DEATH_KEY + raw),
  clearable("gear", (_a, _c, raw) => GEAR_KEY + raw),
  slice("yields", yieldKey),
  slice("prices", pricesKey),
  keybinds,
  whole("account", "ranks", (a) => ranksKey(a)),
  // client-onboarding (owner s324): whether the account has seen the welcome card, so a player sees it once on any device.
  whole("account", "onboarding", (a) => onboardingKey(a)),
  // client-map-style-server-sync (owner s627): the large map's Flat/Angled look, for the whole account.
  whole("account", "mapStyle", (a) => mapStyleKey(a)),
  // vellum-prefs-server-sync (main s794): the interface choice, Action Mode and the book's own settings, for the whole account.
  whole("account", "interface", (a) => interfaceKey(a)),
  whole("account", "actionMode", (a) => actionModeKey(a)),
  whole("account", "vellum", (a) => vellumKey(a)),
];

/** Characters per piece of a part: 3 bytes a character at worst (UTF-8), escaped, stays under the 16 KB frame. */
export const PIECE_CHARS = 5000;
/** Sends per pacing tick, and the tick: 10 a second, half the engine's rate limit, so typed commands keep room. */
const SENDS_PER_TICK = 4;
// cap: internal 10 sends a second, half the engine's rate limit
export const TICK_MS = 400;
/** The pause after a local change before the part goes (a slider drag sends once). */
// cap: engineering pause so a slider drag sends once
export const SEND_DELAY_MS = 800;

export const owedKey = (account: string) => `lazarusmud.sync.${account}`;

/** What the player calls each part, for the notice when the server will not keep it. */
const PART_LABELS: Record<string, string> = {
  profile: "automation settings",
  runner: "loop runner settings",
  paths: "saved paths",
  travel: "travel settings and pins",
  actions: "Action Bar",
  loops: "saved loops", places: "saved places",
  danger: "danger rooms",
  found: "found secret exits",
  quest: "quest steps seen",
  keyDrops: "keys seen dropped",
  death: "death marker",
  gear: "records of the gear you wore",
  yields: "loop run results",
  prices: "quoted shop prices",
  keybinds: "keyboard shortcuts",
  ranks: "group ranks",
  onboarding: "tour seen",
  mapStyle: "map look",
  interface: "interface settings",
  actionMode: "Action Mode settings",
  vellum: "book settings",
};

/** What a player can delete to shrink a part that is too large (only the parts with a delete in the client). */
const SHRINK_HINTS: Record<string, string> = {
  paths: "Delete some to make room.",
  loops: "Delete some to make room.",
  actions: "Remove some to make room.",
  keybinds: "Remove some to make room.",
};

/**
 * SYS-platform-beta/settings-sync-full-notice: the player's notice when the server will not keep a part because of its size
 * (a part over 256 KiB, or the account's 2 MiB used up), or null for any other refusal (those stay in the console). The part
 * stays owed on this device, so the next connect offers it again.
 */
export function refusedNoticeText(part: string | null, reason: string): string | null {
  const label = (part && PART_LABELS[part]) || "settings";
  if (reason === "too large") {
    const fix = SHRINK_HINTS[part ?? ""];
    return `Your ${label} are too large for the server: kept on this device only.${fix ? ` ${fix}` : ""}`;
  }
  if (reason === "Settings storage full.") {
    return `Server space for settings is full: your ${label} stay on this device only. Delete saved paths or loops to make room.`;
  }
  return null;
}

/** The Notices id of a part's refusal: one entry per part (negative, below the request notices' range). */
export const refusedNoticeId = (part: string | null) => -2_000_000 - Math.max(0, PARTS.findIndex((d) => d.part === part));

/** The server's settings replies (@lazarus/protocol). */
export type SettingsReply = SettingsServerMessage;

export interface SyncDeps {
  send(message: object): void;
  storage(): Storage;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** A part the server would not store (its reason); the client keeps it owed. */
  onRefused?(part: string | null, reason: string): void;
  /** The server's copy has been applied: from here a local value is a real answer, not a fresh device's default. */
  onReady?(): void;
  /** How long a changed part waits for more changes before it is sent (default SEND_DELAY_MS; the headless runner sends at once). */
  delayMs?: number;
  /**
   * SYS-platform-beta/automation-stealth-tick-lost: this page already synced this character (a new socket after a drop or a
   * resume), so a save before the server's reply is the player's edit, owed like one made while offline. Without it (a page's
   * first sync) such a save is a fresh device's default and the server's copy wins.
   */
  editsBeforeReady?: boolean;
}

/** One character socket's sync. */
export class SettingsSync {
  private readonly character: string;
  /** The name as given (stores keyed by it: danger, death, gear). */
  private readonly raw: string;
  /** The JSON text the server holds (or was sent) per part id: a save that leaves it unchanged sends nothing. */
  private known = new Map<string, string>();
  private timers = new Map<string, unknown>();
  /** Uploads per part id the server has not answered yet. */
  private inFlight = new Map<string, number>();
  private queue: object[] = [];
  private pacer: unknown = null;
  /** True once the server's copy arrived: before it, a bus save is not a change (a fresh device's defaults). */
  private ready = false;
  /** The server's `lastReset`, repeated with a character's parts: the engine takes none from a page that does not know its world. */
  private world: string | undefined;
  private offs: (() => void)[] = [];
  /** No socket (`recordOffline`): saves are only marked owed, never sent. */
  private offline = false;
  /** This sync's bus origin, so its own announcements never come back as local changes. */
  readonly origin = {};
  /** The next "get" after a refused one (the socket's character not attached yet), and how many went before. */
  private retry: unknown = null;
  private retries = 0;

  constructor(private readonly account: string, characterName: string, private readonly deps: SyncDeps) {
    this.raw = characterName.trim();
    this.character = this.raw.toLowerCase();
  }

  private keyOf(def: PartDef): string {
    return def.key(this.account, this.character, this.raw);
  }

  private id(def: PartDef): string {
    return def.scope === "account" ? `\n${def.part}` : `${this.character}\n${def.part}`;
  }

  /** Listens to the bus and asks the server for its copy. */
  start(): void {
    const keys = new Set<string>();
    for (const def of PARTS) keys.add(this.keyOf(def));
    // A page that synced before: what storage holds now is what the next "all" is compared against, so an edit in between is owed.
    if (this.deps.editsBeforeReady) this.snapshotKnown();
    for (const key of keys) {
      this.offs.push(subscribeSaves(key, this.origin, (value) => this.onLocalSave(key, value)));
    }
    this.deps.send({ type: "settings", op: "get" });
  }

  /** Each part's text as this storage holds it now (`known`), so only a later change to it reads as an edit. */
  private snapshotKnown(): void {
    for (const def of PARTS) {
      const part = def.extract(this.readWhole(this.keyOf(def)), this.character);
      if (part !== undefined) this.known.set(this.id(def), JSON.stringify(part));
    }
  }

  /**
   * automation-settings-server-sync-live-check (s361): the socket dropped after this character synced. Local saves from now
   * on are marked owed against what this storage held at the drop, so the next connect's sync offers them and they win.
   * Nothing is sent. `stop()` ends it.
   */
  recordOffline(): void {
    this.offline = true;
    this.ready = true;
    this.snapshotKnown();
    const keys = new Set(PARTS.map((def) => this.keyOf(def)));
    for (const key of keys) this.offs.push(subscribeSaves(key, this.origin, (value) => this.onLocalSave(key, value)));
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    for (const t of this.timers.values()) this.deps.clearTimer(t);
    this.timers.clear();
    if (this.retry !== null) this.deps.clearTimer(this.retry);
    this.retry = null;
    if (this.pacer !== null) this.deps.clearTimer(this.pacer);
    this.pacer = null;
    this.queue = [];
    this.inFlight.clear();
  }

  private readWhole(key: string): unknown {
    try {
      return JSON.parse(this.deps.storage().getItem(key) ?? "null");
    } catch {
      return null;
    }
  }

  private owed(): Set<string> {
    try {
      const raw = JSON.parse(this.deps.storage().getItem(owedKey(this.account)) ?? "[]");
      return new Set(Array.isArray(raw) ? raw.filter((s) => typeof s === "string") : []);
    } catch {
      return new Set();
    }
  }

  private setOwed(id: string, on: boolean): void {
    const all = this.owed();
    if (on === all.has(id)) return;
    if (on) all.add(id);
    else all.delete(id);
    try {
      this.deps.storage().setItem(owedKey(this.account), JSON.stringify([...all]));
    } catch {
      // Storage blocked: owed for this page only (the part is still sent).
    }
  }

  private onLocalSave(key: string, value: unknown): void {
    if (!this.ready && !this.deps.editsBeforeReady) return;
    for (const def of PARTS) {
      if (this.keyOf(def) !== key) continue;
      const part = def.extract(value, this.character);
      if (part === undefined) continue;
      const text = JSON.stringify(part);
      if (this.known.get(this.id(def)) === text) continue;
      this.setOwed(this.id(def), true);
      // Before the server's reply: owed only; the reply's sync sends it (it wins over the server's copy).
      if (this.offline || !this.ready) {
        this.known.set(this.id(def), text);
        continue;
      }
      const old = this.timers.get(this.id(def));
      if (old !== undefined) this.deps.clearTimer(old);
      this.timers.set(this.id(def), this.deps.setTimer(() => {
        this.timers.delete(this.id(def));
        this.upload(def, text);
      }, this.deps.delayMs ?? SEND_DELAY_MS));
    }
  }

  /** Sends a part's text, in pieces when it is larger than one frame. */
  private upload(def: PartDef, text: string): void {
    this.known.set(this.id(def), text);
    this.inFlight.set(this.id(def), (this.inFlight.get(this.id(def)) ?? 0) + 1);
    const count = Math.max(1, Math.ceil(text.length / PIECE_CHARS));
    for (let i = 0; i < count; i++) {
      const value = text.slice(i * PIECE_CHARS, (i + 1) * PIECE_CHARS);
      this.queue.push({
        type: "settings", op: "put", scope: def.scope, part: def.part, value,
        ...(this.world && def.scope === "character" ? { world: this.world } : {}), ...(count === 1 ? {} : { index: i, count }),
      });
    }
    this.pace();
  }

  private pace(): void {
    if (this.pacer !== null) return;
    const tick = () => {
      this.pacer = null;
      for (const m of this.queue.splice(0, SENDS_PER_TICK)) this.deps.send(m);
      if (this.queue.length) this.pacer = this.deps.setTimer(tick, TICK_MS);
    };
    tick();
  }

  /** Asks for the server's copy again after a refused "get", waiting longer each time. */
  private askAgain(): void {
    if (this.retry !== null) return;
    // cap: internal a refused get is retried at 1 s doubling to 30 s, for as long as the socket lasts (no player sees the pace)
    const ms = Math.min(30_000, 1_000 * 2 ** Math.min(this.retries, 5));
    this.retries++;
    this.retry = this.deps.setTimer(() => {
      this.retry = null;
      this.deps.send({ type: "settings", op: "get" });
    }, ms);
  }

  /** Writes the server's copy of a part into the store and hands it to the mounted views. */
  private apply(def: PartDef, text: string): void {
    this.known.set(this.id(def), text);
    let part: unknown;
    try {
      part = JSON.parse(text);
    } catch {
      return;
    }
    const key = this.keyOf(def);
    const before = this.readWhole(key);
    if (JSON.stringify(def.extract(before, this.character)) === text) return;
    const next = def.merge(before, this.character, part);
    try {
      this.deps.storage().setItem(key, JSON.stringify(next));
    } catch {
      // Storage blocked: the views still take it for this page.
    }
    shareSave(key, def.announce(this.account, next), this.origin);
  }

  onMessage(msg: SettingsReply): void {
    if (msg.op === "all") {
      this.world = msg.lastReset;
      if (meetWorld(msg.lastReset, this.deps.storage)) for (const def of PARTS) if (def.scope === "character") this.known.delete(this.id(def));
      const server = new Map(msg.entries.map((e) => [e.scope === "account" ? `\n${e.part}` : `${this.character}\n${e.part}`, e.value]));
      const owed = this.owed();
      for (const def of PARTS) {
        const id = this.id(def);
        const local = def.extract(this.readWhole(this.keyOf(def)), this.character);
        const theirs = server.get(id);
        // A missing store reads as null: nothing of this browser's to offer (a cleared marker goes on its save).
        if (local !== undefined && local !== null && (owed.has(id) || theirs === undefined)) {
          this.setOwed(id, true);
          this.upload(def, JSON.stringify(local));
        } else if (theirs !== undefined) {
          this.apply(def, theirs);
          this.setOwed(id, false);
        }
      }
      this.ready = true;
      this.deps.onReady?.();
      return;
    }
    const def = PARTS.find((d) => d.scope === msg.scope && d.part === msg.part);
    if (msg.op === "saved" || msg.op === "refused") {
      if (def) {
        const left = Math.max(0, (this.inFlight.get(this.id(def)) ?? 0) - 1);
        this.inFlight.set(this.id(def), left);
        // Saved and nothing newer on its way: no longer owed. Refused stays owed (the next connect tries again).
        if (msg.op === "saved" && left === 0 && !this.timers.has(this.id(def))) this.setOwed(this.id(def), false);
      }
    }
    if (msg.op === "saved") return;
    if (msg.op === "refused") {
      // The "get" itself was refused (no part: the socket's character is not in the game yet, e.g. an offline run's card or a
      // full realm on a resume): ask again, or no save of this socket would ever be sent.
      if (!def && !this.ready && !this.offline) return this.askAgain();
      this.deps.onRefused?.(msg.part, msg.reason);
      return;
    }
    if (msg.op === "changed" && def && this.ready) {
      if (def.scope === "character" && msg.character !== this.character) return;
      if (this.owed().has(this.id(def))) return; // this browser's change is on its way and will win
      this.apply(def, msg.value);
    }
  }
}

/**
 * Forgets what this storage holds for a character (and, with `account`, for its account): its parts are removed from their
 * stores and the stores' in-memory views are told (an empty save), so nothing of an earlier holder of the name reaches the
 * next sync, which would upload a local part the server lacks. The headless runner shares one storage between every offline
 * character (ADR-0027), so it forgets each one as its runner opens and closes.
 */
export function forgetLocal(storage: Storage, account: string, characterName: string, withAccount: boolean): void {
  const raw = characterName.trim();
  const character = raw.toLowerCase();
  const origin = {};
  const keys = new Set<string>();
  for (const def of PARTS) {
    if (def.scope === "account" && !withAccount) continue;
    const key = def.key(account, character, raw);
    if (keys.has(key)) continue;
    keys.add(key);
    let whole: unknown = null;
    try {
      whole = JSON.parse(storage.getItem(key) ?? "null");
    } catch {
      whole = null;
    }
    // A store of the account's (one key for every character) keeps the others': only this character's slice goes.
    const accountStore = def.key(account, "a", "a") === def.key(account, "b", "b");
    const next = whole === null || def.scope === "account" || !accountStore || withAccount ? null : def.merge(whole, character, null);
    try {
      if (next === null) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify(next));
    } catch {
      // storage blocked: nothing held
    }
    shareSave(key, next === null ? null : def.announce(account, next), origin);
  }
  try {
    if (withAccount) storage.removeItem(owedKey(account));
    else {
      const owed = JSON.parse(storage.getItem(owedKey(account)) ?? "[]");
      if (Array.isArray(owed)) storage.setItem(owedKey(account), JSON.stringify(owed.filter((id) => typeof id === "string" && !id.startsWith(`${character}\n`))));
    }
  } catch {
    // storage blocked or corrupt: nothing owed
  }
}

/**
 * The character socket's settings sync (`pages/CharacterView.tsx`): from the first `self` that names the character until
 * the socket goes.
 */
export function useServerSettings(ws: WebSocket | null, account: string | null, characterName: string): boolean {
  const character = characterName.trim();
  const [ready, setReady] = useState(false);
  // Whether this account + character synced during this page: only then is a save made while the socket is gone an edit
  // (before the first sync, a fresh device's defaults are not).
  const synced = useRef<string | null>(null);
  useEffect(() => {
    setReady(false);
    if (!account || !character) return;
    const who = `${account}\n${character.toLowerCase()}`;
    if (!ws) {
      if (synced.current !== who) return;
      const gap = new SettingsSync(account, character, { send: () => {}, storage: () => localStorage, setTimer: () => null, clearTimer: () => {} });
      gap.recordOffline();
      return () => gap.stop();
    }
    const sync = new SettingsSync(account, character, {
      editsBeforeReady: synced.current === who,
      send: (m) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
      },
      storage: () => localStorage,
      onReady: () => {
        synced.current = who;
        setReady(true);
      },
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      onRefused: (part, reason) => {
        console.warn(`settings not stored on the server (${part ?? "?"}): ${reason}`);
        const text = refusedNoticeText(part, reason);
        if (text) notices.add({ id: refusedNoticeId(part), text, at: Date.now() });
      },
    });
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string" || !event.data.includes('"settings"')) return;
      const msg = parseServerMessage(event.data);
      if (msg?.type === "settings") sync.onMessage(msg);
    };
    ws.addEventListener("message", onMessage);
    sync.start();
    return () => {
      ws.removeEventListener("message", onMessage);
      sync.stop();
    };
  }, [ws, account, character]);
  return ready;
}
