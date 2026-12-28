/** A recovery code, shown once. The player must say they wrote it down before going on. */
export function RecoveryCodeNotice({ code, onAck, ackLabel = "I Have Written It Down" }: { code: string; onAck: () => void; ackLabel?: string }) {
  return (
    <div className="recovery-notice" role="alertdialog" aria-modal="true" aria-label="Recovery Code">
      <div className="recovery-card">
        <h2>Your Recovery Code</h2>
        <p className="recovery-code" aria-label="Recovery Code">{code}</p>
        <p>Write it down now: it is shown only once. It resets your password if you forget it.</p>
        <button type="button" className="btn" onClick={onAck} autoFocus>
          {ackLabel}
        </button>
      </div>
    </div>
  );
}
