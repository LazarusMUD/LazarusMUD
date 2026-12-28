import { MemoryStorage } from "./memoryStorage.js";

/**
 * The browser globals the tab's stores use, for the headless worker (ADR-0027). Imported first by `worker.ts`, so they exist
 * before any store module runs its top-level code (`nav/danger.ts`, `nav/secrets.ts` subscribe to the save bus on load).
 * - `localStorage`: one in-memory store for the worker's life. Each character's server copy is loaded into it by the tab's own
 *   settings sync (`storage/serverSettings.ts` `SettingsSync`) and saved back the same way.
 * - `window`: only the same-tab save bus (`storage/storeSync.ts`) touches it; an `EventTarget` carries its events.
 */
const g = globalThis as Record<string, unknown>;
if (!g.localStorage) Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true, writable: true });
if (!g.window) Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true, writable: true });
