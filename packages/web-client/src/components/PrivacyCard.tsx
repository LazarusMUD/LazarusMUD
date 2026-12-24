import { reloadPage } from "../embedded/embedded.js";
import { useEffect, useState, type FormEvent } from "react";
import type { AccountCall } from "../hooks/accountApi.js";
import { BUILD_ID, fetchLiveBuild, isStale } from "../update/version.js";

/** Whether this page's build is the one the server serves: the notice's wording is bundled in the page. */
export type PageCheck = "checking" | "current" | "stale";

/** The privacy notice box: a required tick that links to the notice (new tab, so a half-filled form keeps its state). */
export function PrivacyTick({ checked, onChange, id = "privacy" }: { checked: boolean; onChange: (v: boolean) => void; id?: string }) {
  return (
    <div className="form-field form-check">
      <label htmlFor={id}>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} required /> I have read the{" "}
        <a href="/privacy" target="_blank" rel="noreferrer">privacy notice</a>
      </label>
    </div>
  );
}

/**
 * SYS-platform-beta/privacy-story: shown in place of the character list when the account has not accepted the current notice
 * (`characters.privacyRequired`). Continue sends `acceptPrivacy`, then the page reloads the list.
 *
 * The required version comes from the server, the notice's wording from this page's bundle. A page left open across an
 * update would link the new version's card to the old wording (SYS-platform-beta/privacy-consent-stale-page, v0.1.23), so
 * the card first asks for the build the server serves; on a stale page it asks for a reload and accepts nothing. An
 * unknown live build (no version file, a network error) counts as current, as the update banner does.
 */
export function PrivacyCard({ version, call, onAccepted, page: initial = "checking" }: { version: number; call: AccountCall; onAccepted: () => void; page?: PageCheck }) {
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<PageCheck>(initial);

  useEffect(() => {
    if (initial !== "checking") return;
    let alive = true;
    void fetchLiveBuild().then((live) => {
      if (alive) setPage(isStale(BUILD_ID, live) ? "stale" : "current");
    });
    return () => { alive = false; };
  }, [initial]);

  if (page === "stale") {
    return (
      <div className="lobby-notice" role="region" aria-label="Privacy Notice">
        <p>Read how this server handles your data before you play.</p>
        <p>The game was updated. Reload to read the current notice.</p>
        <div className="lobby-slot-actions">
          <button type="button" className="btn" onClick={reloadPage}>Reload</button>
        </div>
      </div>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ticked || page !== "current") return;
    setBusy(true);
    setError(null);
    const r = await call({ action: "acceptPrivacy", version });
    setBusy(false);
    if (r.ack?.ok) onAccepted();
    else setError(r.error ?? r.ack?.text ?? "Could not save your answer. Try again.");
  }

  return (
    <form className="lobby-notice" onSubmit={(e) => void submit(e)} aria-label="Privacy Notice">
      <p>Read how this server handles your data before you play.</p>
      <PrivacyTick checked={ticked} onChange={setTicked} id="privacy-accept" />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="lobby-slot-actions">
        <button type="submit" className="btn" disabled={!ticked || busy || page !== "current"}>Accept and Continue</button>
      </div>
    </form>
  );
}
