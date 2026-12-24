import { useCallback, useEffect, useRef, useState } from "react";
import { shareSave, useSharedSave } from "../storage/storeSync.js";
import { findBinding, keybindsKey, loadBindings, resolveCommand, saveBindings, type Binding } from "./bindings.js";
import { comboFromEvent, isPlainCombo, numpadTypes } from "./keys.js";

/** The account's bindings, loaded on sign-in and saved on every change (as the skin is). */
export function useBindings(account: string | null): [Binding[], (next: Binding[]) => void] {
  const [held, setHeld] = useState(() => ({ account, bindings: loadBindings(account) }));
  const bindings = held.account === account ? held.bindings : loadBindings(account);
  if (held.account !== account) setHeld({ account, bindings });
  // Another mounted character's view changed the account's bindings (companions.md §8 step 5).
  const origin = useSharedSave<Binding[]>(account ? keybindsKey(account) : null, (next) => setHeld({ account, bindings: next }));

  const update = useCallback(
    (next: Binding[]) => {
      saveBindings(account, next);
      setHeld({ account, bindings: next });
      shareSave(account ? keybindsKey(account) : null, next, origin);
    },
    [account, origin],
  );
  return [bindings, update];
}

/** A text field other than the command line has the keys (e.g. a form): bindings stand aside. */
function typingElsewhere(isCommandLine: (el: Element) => boolean): boolean {
  const el = document.activeElement;
  if (!el || isCommandLine(el) || el.classList.contains("xterm-helper-textarea")) return false;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ||
    (el as HTMLElement).isContentEditable;
}

/**
 * Sends a bound key's command line. Numpad keys act only while NumLock is off; with it on they type
 * digits, as they always have. A Mac has no NumLock, so there they always act (`numpadTypes`). `target` is read at the press, so `{target}` follows the room.
 */
export function useKeybinds(
  bindings: readonly Binding[],
  onCommand: (command: string) => void,
  enabled: boolean,
  target: () => string | null,
  isCommandLine: (el: Element) => boolean,
  /** Plain-key bindings (Action Mode only, v15-bar-action-mode-k4) fire only while this says so: the mode is on, the line closed. */
  plainKeys: () => boolean = () => false,
) {
  const live = useRef({ bindings, onCommand, target, isCommandLine, plainKeys });
  live.current = { bindings, onCommand, target, isCommandLine, plainKeys };

  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(e: KeyboardEvent) {
      const { bindings, onCommand, target, isCommandLine, plainKeys } = live.current;
      // A key pressed inside an open dialog is the dialog's (the map overlay pans on the arrows).
      if (e.target instanceof Element && e.target.closest('[aria-modal="true"]')) return;
      const combo = comboFromEvent(e);
      if (numpadTypes(combo, e.getModifierState("NumLock"))) return;
      const binding = findBinding(bindings, combo);
      if (!binding || typingElsewhere(isCommandLine)) return;
      if (isPlainCombo(combo) && (e.isComposing || !plainKeys())) return;
      e.preventDefault();
      e.stopPropagation();
      onCommand(resolveCommand(binding.command, target()));
    }

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [enabled]);
}
