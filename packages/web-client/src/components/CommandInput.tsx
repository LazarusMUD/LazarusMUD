import { forwardRef, useRef, useState, useEffect, useImperativeHandle, type KeyboardEvent } from "react";
import { countedText, lineCount } from "../chat/lineLimit.js";
import { LineCounter } from "../chat/LineCounter.js";
import { complete, cycle, type Completion } from "./tabComplete.js";

interface CommandInputProps {
  onSubmit: (command: string) => void;
  disabled?: boolean;
  /** Focus on mount (desktop). On a phone that would open the keyboard unasked (§7.4.1 item 4). */
  autoFocus?: boolean;
  /** The hint while empty; the phone's names its swipe-to-move. */
  placeholder?: string;
  /** The character this line types as, with its identity colour (companions.md §4): shown in place of the prompt mark. */
  who?: { name: string; color: string };
  /**
   * Action Mode (v15-bar-action-mode-k4, owner pick Q2 d): the line stays where it is, closed (unfocused) with its hint, until
   * Enter opens it (ActionBars `useBarKeys`); Enter here sends and closes it, Escape closes it without sending.
   */
  actionMode?: boolean;
  /**
   * The names Tab finishes (mudplay-tab-complete-names, `tabComplete.ts` `completionNames`), read at the Tab. Absent: Tab is the
   * browser's. On an empty line Tab stays the browser's (leave the line by keyboard); on a typed one it never leaves it.
   */
  completions?: () => readonly string[];
  /**
   * A line a leaf put on the command line without sending it (vellum-phone-layout, V's `a-shop`: Buy writes `buy <item>`). Each
   * new `n` replaces what was typed and leaves the field unfocused, so a phone's keyboard stays down until the player taps it.
   */
  written?: { line: string; n: number } | null;
  /** A Send button after the field (the Vellum phone's foot, V's drawings): sends the line as Enter does. */
  sendButton?: boolean;
}

export const ACTION_MODE_HINT = "Action Mode: press Enter to type";

export const CommandInput = forwardRef<HTMLInputElement, CommandInputProps>(
  function CommandInput({ onSubmit, disabled, autoFocus = true, placeholder = "Enter a command", who, actionMode = false, completions, written, sendButton }, ref) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [value, setValue] = useState("");
    const [history, setHistory] = useState<string[]>([]);
    const [historyIndex, setHistoryIndex] = useState(-1);
    const [savedInput, setSavedInput] = useState("");
    // The last Tab's fill, while the line still holds it: Tab again moves to the next name (Shift+Tab the one before).
    const lastFill = useRef<Completion | null>(null);
    const caretTo = useRef<number | null>(null);
    useEffect(() => {
      if (caretTo.current === null) return;
      inputRef.current?.setSelectionRange(caretTo.current, caretTo.current);
      caretTo.current = null;
    }, [value]);

    useImperativeHandle(ref, () => inputRef.current!);

    useEffect(() => {
      if (!written) return;
      setValue(written.line);
      setHistoryIndex(-1);
    }, [written]);

    useEffect(() => {
      if (autoFocus && !actionMode) inputRef.current?.focus();
    }, [autoFocus, actionMode]);

    // Turning Action Mode on closes the line, so the bar keys answer at once.
    useEffect(() => {
      if (actionMode) inputRef.current?.blur();
    }, [actionMode]);

    const count = lineCount(countedText(value).length);

    const submit = () => {
      const text = value.trim();
      if (count.over) return; // over the chat limit: kept as typed, the counter says by how much (chat/lineLimit.ts)
      onSubmit(text);
      if (text.length > 0) {
        setHistory((prev) => {
          const filtered = prev.filter((h) => h !== text);
          return [text, ...filtered].slice(0, 100);
        });
      }
      setValue("");
      setHistoryIndex(-1);
      setSavedInput("");
      if (actionMode) inputRef.current?.blur();
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Tab" && completions && value.length > 0 && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const caret = e.currentTarget.selectionStart ?? value.length;
        const last = lastFill.current;
        const next = last && last.value === value && last.caret === caret && last.options.length > 1
          ? cycle(last, e.shiftKey)
          : e.shiftKey ? null : complete(value, caret, completions());
        if (!next) return;
        lastFill.current = next;
        caretTo.current = next.caret;
        setValue(next.value);
        return;
      }
      if (e.key !== "Shift") lastFill.current = null;
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
        return;
      }

      if (e.key === "Escape" && actionMode) {
        e.preventDefault();
        setValue("");
        setHistoryIndex(-1);
        setSavedInput("");
        inputRef.current?.blur();
        return;
      }

      if (e.key === "ArrowUp") {
        if (history.length === 0) return;
        e.preventDefault();
        const newIndex = historyIndex + 1;
        if (newIndex >= history.length) return;
        if (historyIndex === -1) {
          setSavedInput(value);
        }
        setHistoryIndex(newIndex);
        setValue(history[newIndex]);
        return;
      }

      if (e.key === "ArrowDown") {
        if (historyIndex < 0) return;
        e.preventDefault();
        const newIndex = historyIndex - 1;
        if (newIndex < 0) {
          setHistoryIndex(-1);
          setValue(savedInput);
        } else {
          setHistoryIndex(newIndex);
          setValue(history[newIndex]);
        }
        return;
      }
    };

    return (
      <>
        {who ? (
          <span className="p who" aria-hidden="true" style={{ color: who.color }}>{who.name} ›</span>
        ) : (
          <span className="p" aria-hidden="true">›</span>
        )}
        <input
          ref={inputRef}
          type="text"
          aria-label={who ? `Command as ${who.name}` : "Command"}
          value={value}
          onChange={(e) => { setValue(e.target.value); setHistoryIndex(-1); }}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder={disabled ? "Disconnected" : actionMode ? ACTION_MODE_HINT : placeholder}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          enterKeyHint="send"
        />
        <LineCounter count={count} />
        {sendButton && (
          // pointerdown kept from the field: a tap on Send must not hand focus away first (the phone keyboard would close and reopen)
          <button type="button" className="tbtn cmd-send" disabled={disabled || !value.trim() || count.over} onPointerDown={(e) => e.preventDefault()} onClick={submit}>Send</button>
        )}
      </>
    );
  }
);
