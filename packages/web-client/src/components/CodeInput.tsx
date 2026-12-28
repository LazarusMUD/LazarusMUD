import { useEffect, useRef, useState, type ClipboardEvent } from "react";

export const CODE_LENGTH = 6;

/** What the field keeps of whatever was typed or pasted: digits only, at most six ("123 456" and "123-456" both work). */
export function cleanCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
}

/** When a code stops working, in plain words ("Code expires in 9 minutes"); null when no time is known. */
export function expiryText(expiresAt: number | null | undefined, now: number): string | null {
  if (typeof expiresAt !== "number") return null;
  const mins = Math.ceil((expiresAt - now) / 60000);
  if (mins <= 0) return "That code has expired. Send a new code.";
  return mins === 1 ? "Code expires in 1 minute" : `Code expires in ${mins} minutes`;
}

interface Props {
  id: string;
  /** When the code stops working (ms since epoch); shown under the box. */
  expiresAt?: number | null;
  /** The wrong-code (or too-many-tries) text shown under the box. */
  error?: string | null;
  disabled?: boolean;
  /** Change it to clear the box and focus it again (after a wrong code, or a new one was sent). */
  resetKey?: number;
  /** Called once, the moment the sixth digit is in. */
  onComplete: (code: string) => void;
  label?: string;
}

/**
 * The 6-digit email code box, shared by the sign-up and sign-in steps and the Account panel (SYS-platform-beta/email-code-signup).
 * One input: numeric keypad on a phone, the mail app's code offer on iOS and Android, paste with spaces or dashes, and it
 * sends itself at the sixth digit. The font is 16 px or more so iOS does not zoom the page.
 */
export function CodeInput({ id, error, disabled, resetKey = 0, expiresAt = null, onComplete, label = "6-Digit Code" }: Props) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const first = useRef(true);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (typeof expiresAt !== "number") return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, [expiresAt]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setValue("");
    ref.current?.focus();
  }, [resetKey]);

  function take(raw: string) {
    const v = cleanCode(raw);
    setValue(v);
    if (v.length === CODE_LENGTH) onComplete(v);
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    // maxLength would cut "123 456" at six characters before it is cleaned: take the paste ourselves.
    const text = e.clipboardData?.getData("text");
    if (typeof text !== "string") return;
    e.preventDefault();
    take(text);
  }

  return (
    <div className="form-field code-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={ref}
        className="code-input"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={CODE_LENGTH}
        value={value}
        disabled={disabled}
        autoFocus
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => take(e.target.value)}
        onPaste={onPaste}
        onKeyDown={(e) => { if (e.key === "Enter" && value.length === CODE_LENGTH && !disabled) { e.preventDefault(); onComplete(value); } }}
      />
      {expiryText(expiresAt, now) && <p className="code-expiry">{expiryText(expiresAt, now)}</p>}
      <button type="button" className="btn code-confirm" disabled={disabled || value.length !== CODE_LENGTH} onClick={() => onComplete(value)}>Confirm</button>
      {error && <p id={`${id}-err`} className="form-error" role="alert">{error}</p>}
    </div>
  );
}
