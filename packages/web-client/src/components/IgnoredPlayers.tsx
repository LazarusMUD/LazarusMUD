import { useEffect, useState } from "react";
import type { IgnoreApi } from "../chat/useIgnore.js";

/** Settings → Ignored Players (SYS-platform-beta/chat-ignore-player): add by name, and the list with Remove. */
export function IgnoredPlayers({ ignore }: { ignore: IgnoreApi }) {
  const { names, error, ready, clearError } = ignore;
  const [name, setName] = useState("");
  // A refusal from a chat line, or from the last time this was open, is not about what is typed here now.
  useEffect(() => clearError, [clearError]);
  return (
    <div className="ign">
      <p className="hint">You won't see what they type. They aren't told.</p>
      <form className="ign-add" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        ignore.add(name.trim());
        setName("");
      }}>
        <input type="text" aria-label="Player's Name" placeholder="Player's name" value={name} disabled={!ready}
          // cap: input a name; the 30 letters personName takes (chat/chatLog.ts)
          maxLength={30}
          autoComplete="off" autoCapitalize="words" spellCheck={false} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="tbtn" disabled={!ready || !name.trim()}>Ignore</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {!ready && <p className="hint">Enter the game to change this list.</p>}
      {names?.length === 0 && <p className="hint">Nobody is ignored.</p>}
      {!!names?.length && (
        <ul className="ign-list" aria-label="Ignored Players">
          {names.map((n) => (
            <li key={n}>
              <span>{n}</span>
              <button type="button" className="tbtn" aria-label={`Remove ${n}`} disabled={!ready} onClick={() => ignore.remove(n)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
