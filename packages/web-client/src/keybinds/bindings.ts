/**
 * The player's key bindings (client-requests-2026-10-22 item 6). One key sends one command line,
 * exactly as typed. Multi-command macros would bypass the movement queue and wait on an owner
 * ruling (`mmud/docs/ideas/client-requests-2026-10-22.md`). Stored per account in browser storage,
 * like the skin (client-ui-spec §7.3), until `SYS-platform-beta/save-compat` gives it an account column.
 */

export interface Binding {
  /** A combo from `comboFromEvent`; "" while the player hasn't pressed one yet. */
  key: string;
  /** One command line. `{target}` becomes the attack target (`attackTarget`), or drops out when there is none. */
  command: string;
}

export const TARGET_TOKEN = "{target}";

/** Numpad movement. NumpadSubtract (−) = up and NumpadAdd (+) = down: − sits higher (owner 2026-10-22). */
export const DEFAULT_BINDINGS: readonly Binding[] = [
  { key: "Numpad8", command: "n" },
  { key: "Numpad2", command: "s" },
  { key: "Numpad4", command: "w" },
  { key: "Numpad6", command: "e" },
  { key: "Numpad7", command: "nw" },
  { key: "Numpad9", command: "ne" },
  { key: "Numpad1", command: "sw" },
  { key: "Numpad3", command: "se" },
  { key: "NumpadSubtract", command: "u" },
  { key: "NumpadAdd", command: "d" },
];

/**
 * The line a binding sends. `bs {target}` with nobody here sends a bare `bs`, which only restarts
 * autocombat (`_CMD_ANY_ATTACK` MARGC<2, F-162): silent when there's nothing to fight.
 */
export function resolveCommand(command: string, target: string | null): string {
  return command.split(TARGET_TOKEN).join(target ?? "").replace(/\s+/g, " ").trim();
}

/**
 * An attack verb with no target (`a`, `attack`, `bs`, `backstab`): the engine's bare attack only restarts the remembered
 * fight (`_CMD_ANY_ATTACK` MARGC<2, F-162), silent when there is none, so a key bound to it looks dead
 * (`SYS-platform-beta/client-help-text-audit`). The Controls dialog offers `{target}`.
 */
export function bareAttack(command: string): boolean {
  return /^(a|attack|bs|backstab)$/i.test(command.trim());
}

/** The binding for `combo`; incomplete rows (no key, no command) never fire. */
export function findBinding(bindings: readonly Binding[], combo: string): Binding | undefined {
  return bindings.find((b) => b.key === combo && b.command.trim() !== "");
}

export const keybindsKey = (account: string) => `lazarusmud.keybinds.${account}`;

const isBinding = (v: unknown): v is Binding =>
  typeof v === "object" && v !== null &&
  typeof (v as Binding).key === "string" && typeof (v as Binding).command === "string";

/** The saved bindings for `account`; defaults when there are none, or storage is unreadable or malformed. */
export function loadBindings(account: string | null, storage: () => Storage = () => localStorage): Binding[] {
  if (!account) return [...DEFAULT_BINDINGS];
  try {
    const raw = storage().getItem(keybindsKey(account));
    if (raw === null) return [...DEFAULT_BINDINGS];
    const parsed: unknown = JSON.parse(raw);
    const list = (parsed as { bindings?: unknown })?.bindings;
    if (!Array.isArray(list) || !list.every(isBinding)) return [...DEFAULT_BINDINGS];
    return list.map((b) => ({ key: b.key, command: b.command.replace(/[\r\n]+/g, " ") }));
  } catch {
    return [...DEFAULT_BINDINGS];
  }
}

/** Saves the bindings; a storage failure is ignored (they still apply for this page). */
export function saveBindings(account: string | null, bindings: readonly Binding[], storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(keybindsKey(account), JSON.stringify({ v: 1, bindings }));
  } catch {
    // Private mode, blocked site data or a full quota: keep the in-memory bindings only.
  }
}
