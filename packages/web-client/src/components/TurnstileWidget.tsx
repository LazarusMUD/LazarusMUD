import { useCallback, useEffect, useRef, useState } from "react";
import { loadTurnstileScript, renderTurnstile, type TurnstileResult, type WidgetHandle } from "../auth/turnstile.js";

interface Props {
  siteKey: string;
  /** Sign-in, recover: with no widget the form sends anyway and the server decides. Sign-up and forgot: refused with Try Again. */
  failOpen: boolean;
  /** A token, `{unavailable}` (fail-open only), or null (expired, reset, or not ready). */
  onResult: (r: TurnstileResult | null) => void;
  /** Bump to throw the used token away and get a fresh one (tokens are single use). */
  resetKey?: number;
}

/** The Turnstile box on a covered form. Theme follows the page; the box is usually empty (managed mode). */
export function TurnstileWidget({ siteKey, failOpen, onResult, resetKey = 0 }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = useRef<WidgetHandle | null>(null);
  const cb = useRef(onResult);
  cb.current = onResult;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    cb.current(null);
    void loadTurnstileScript().then((ok) => {
      if (!live) return;
      const h = ok && ref.current ? renderTurnstile(ref.current, siteKey, (r) => {
        if (r && "unavailable" in r) { setFailed(true); cb.current(failOpen ? r : null); } else cb.current(r);
      }) : null;
      if (!h) { setFailed(true); cb.current(failOpen ? { unavailable: true } : null); return; }
      handle.current = h;
    });
    return () => {
      live = false;
      handle.current?.remove();
      handle.current = null;
    };
  }, [siteKey, failOpen, attempt]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    cb.current(null);
    handle.current?.reset();
  }, [resetKey]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <div className="turnstile-field">
      <div ref={ref} className="turnstile-box" />
      {failed && !failOpen && (
        <p className="form-error" role="alert">
          The Security check is not available right now.{" "}
          <button type="button" className="link-btn" onClick={retry}>Try Again</button>
        </p>
      )}
    </div>
  );
}
