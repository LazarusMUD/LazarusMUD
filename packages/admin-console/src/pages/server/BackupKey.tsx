// Server › Backups › Backup Key (SYS-platform-beta/backup-identity-off-engine, owner pick A, s541): the sysop keeps the key
// that opens the encrypted backups; the server keeps only its public half. The key is made in this browser, shown once,
// confirmed by pasting it back, and only its public half is saved. Test Key is worked out here: nothing is sent.
import { useCallback, useEffect, useRef, useState } from "react";
import { cli, cliAs, errText } from "../../lib/api";
import { arrOf, isNum, isStr, lit, nul, opt, shape, type Guard } from "../../lib/reply";
import { plural } from "../../lib/format";
import { backupShown } from "../../lib/server-backups";
import { cliWithKey, downloadKeyFile, KEY_WORDS, keyMatches, makeKey, oldKeyNeededUntil, publicHalf, type KeyInfo } from "../../lib/backup-key";
import { Button, Card, Field, TextArea, TextInput, toast, type HelpEntry } from "../../kit";

export const keyHelp = {
  guide: "backups",
  what: <>
    <p>Off-site backups are encrypted, unless you chose plain copies when you set them up. That is the --plain option of the off-site backup script, from the guide's Off-site backups section. The backups on this computer are encrypted only if you tick <b><i>Encrypt the backups kept on this computer</i></b> on the Backups card. The backup key is the only thing that opens encrypted backups.</p>
    <p>You keep the key. The server keeps only its public half, which can lock backups but never open them, so someone who copies this server's disk gets no key. If this card says the key is still on this computer, anyone with a copy of the server's data folder can open your backups. Press <b><i>Move the Key Off This Computer</i></b> so that nobody else has it.</p>
    <p>Keep the key in your password manager. Your Mac's Keychain is fine too, because it is not on the server.</p>
    <p><b><i>Make the Backup Key</i></b> makes it in this browser. It shows the key once, then asks you to paste it back, so you know it is saved.</p>
    <p><b><i>Test Key</i></b> checks a key against the backups. The check runs in this browser, and the key is not sent.</p>
    <p>You need the key to restore an encrypted backup, and to open one in Details.</p>
  </>,
  trouble: <p>A lost key cannot be made again, and without it no encrypted backup can be read. Backups that are not encrypted still restore.</p>,
} satisfies HelpEntry;

const isKeyInfo: Guard<KeyInfo> = shape({ state: lit("none", "on-host", "kept"), publicKey: nul(isStr) });
const isRekeyed = shape({ rekeyed: isNum, damaged: opt(arrOf(isStr)) });

export function BackupKeyCard({ reloadKey, onChanged }: { reloadKey: number; onChanged: () => void }) {
  const [info, setInfo] = useState<KeyInfo | null>(null);
  const [err, setErr] = useState<string>();
  const [open, setOpen] = useState<"first" | "move" | "new" | "test" | null>(null);
  const load = useCallback(async () => {
    try { setInfo(await cliAs(isKeyInfo, "backup", "key")); setErr(undefined); } catch (e) { setInfo(null); setErr(errText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load, reloadKey]);
  // Backups off (no backup folder): the Backups card already says so
  if (err && /no backup folder/i.test(err)) return null;
  const done = () => { setOpen(null); void load(); onChanged(); };
  return (
    <Card loading={!info && !err} title="Backup Key" help={keyHelp} hint="The key that opens the encrypted backups. Keep it yourself, off the server.">
      {err && <p className="bad">{`Could not read the backup key: ${err}`}</p>}
      {info?.state === "none" && <>
        <p className="bad">There is no backup key yet, so off-site backups wait until you make it.</p>
        <p className="small muted">The backups on this computer go on as before.</p>
        <div className="row"><Button kind="primary" onClick={() => setOpen("first")}>Make the Backup Key</Button></div>
      </>}
      {info?.state === "on-host" && <>
        <p className="warntext">The backup key is still on this computer.</p>
        <p className="small muted">Anyone with a copy of this computer's data folder can open every backup, so move the key to your password manager.</p>
        <div className="row"><Button kind="primary" onClick={() => setOpen("move")}>Move the Key Off This Computer</Button></div>
      </>}
      {info?.state === "kept" && <>
        <p>You keep the backup key.</p>
        <p className="small muted">{`Its public half is ${info.publicKey}.`}</p>
        <div className="row">
          <Button onClick={() => setOpen("test")}>Test Key</Button>
          <Button onClick={() => setOpen("new")}>Make a New Key</Button>
        </div>
      </>}
      {info && open === "test" && <TestKeyDialog publicKey={info.publicKey} onClose={() => setOpen(null)} />}
      {info && (open === "first" || open === "move" || open === "new") && <MakeKeyDialog mode={open} info={info} onClose={() => setOpen(null)} onDone={done} />}
    </Card>
  );
}

/** A key pasted into a password-style box, checked here as it is typed. */
export function KeyField({ id, label, publicKey, value, onChange, hint }: { id: string; label: string; publicKey: string | null; value: string; onChange: (v: string) => void; hint?: string }) {
  const [verdict, setVerdict] = useState<"match" | "other" | "not-a-key" | null>(null);
  useEffect(() => {
    let live = true;
    if (!value.trim()) { setVerdict(null); return; }
    void keyMatches(value, publicKey).then((v) => { if (live) setVerdict(v); });
    return () => { live = false; };
  }, [value, publicKey]);
  return (
    <Field label={label} htmlFor={id} hint={hint ?? "Paste the key from your password manager. It starts with AGE-SECRET-KEY-."}>
      <TextInput id={id} type="password" autoComplete="off" spellCheck={false} placeholder="AGE-SECRET-KEY-1…" value={value} onChange={(e) => onChange(e.target.value)} />
      {verdict && <p className={`small ${verdict === "match" ? "ok" : "bad"}`}>{KEY_WORDS[verdict]}</p>}
    </Field>
  );
}

/** True once the pasted text is the key with this public half. */
export function useKeyMatch(value: string, publicKey: string | null): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let live = true;
    void keyMatches(value, publicKey).then((v) => { if (live) setOk(v === "match"); });
    return () => { live = false; };
  }, [value, publicKey]);
  return ok;
}

function useModal(): React.RefObject<HTMLDialogElement | null> {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal?.(); }, []);
  return ref;
}

function TestKeyDialog({ publicKey, onClose }: { publicKey: string | null; onClose: () => void }) {
  const ref = useModal();
  const [text, setText] = useState("");
  return (
    <dialog ref={ref} className="restore" onClose={onClose}>
      <h2>Test the Backup Key</h2>
      <p>The check runs in this browser, and the key is not sent.</p>
      <KeyField id="bk-test" label="Backup Key" publicKey={publicKey} value={text} onChange={setText} />
      <div className="row"><Button onClick={() => ref.current?.close()}>Close</Button></div>
    </dialog>
  );
}

type Mode = "first" | "move" | "new";
const TITLES: Record<Mode, string> = { first: "Make the Backup Key", move: "Move the Key Off This Computer", new: "Make a New Backup Key" };

function MakeKeyDialog({ mode, info, onClose, onDone }: { mode: Mode; info: KeyInfo; onClose: () => void; onDone: () => void }) {
  const ref = useModal();
  const [step, setStep] = useState<"intro" | "show" | "confirm" | "done">(mode === "first" ? "show" : "intro");
  const [made, setMade] = useState<{ identity: string; publicKey: string; file: string } | null>(null);
  const [oldKey, setOldKey] = useState("");
  const [haveOld, setHaveOld] = useState(false);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const oldOk = useKeyMatch(oldKey, info.publicKey);
  const pastedOk = useKeyMatch(pasted, made?.publicKey ?? null);
  useEffect(() => {
    if (step === "show" && !made) void makeKey().then(setMade).catch((e) => toast(`Could not make a key in this browser. ${errText(e)}`, true));
  }, [step, made]);
  const until = backupShown(oldKeyNeededUntil().toISOString()).replace(/ \d\d:\d\d$/, "");
  const save = async () => {
    if (!made || !pastedOk) return;
    setBusy(true);
    try {
      if (mode === "first") {
        await cli("backup", "key", "set", made.publicKey);
        setResult("The key is saved. Off-site backups start with the next backup.");
      } else {
        const r = mode === "move"
          ? await cliAs(isRekeyed, "backup", "rekey", made.publicKey)
          : await cliWithKey(isRekeyed, oldKey, "backup", "rekey", made.publicKey, "--key-stdin");
        const bad = !r.damaged?.length ? "" : r.damaged.length === 1
          ? " 1 backup could not be moved. Its file changed after the check made when it was saved, which means it is damaged. It may not open with any key, so it was left as it was."
          : ` ${r.damaged.length} backups could not be moved. Their files changed after the check made when they were saved, which means they are damaged. They may not open with any key, so they were left as they were.`;
        setResult(`${plural(r.rekeyed, "encrypted backup")} moved to the new key.${mode === "move" ? " The old key file is deleted from this computer." : ""} `
          + `Keep the old key until ${until}. Off-site copies made before today need it.${bad}`);
      }
      setStep("done");
    } catch (e) { toast(errText(e), true); }
    setBusy(false);
  };
  return (
    <dialog ref={ref} className="restore" onClose={() => { if (step === "done") onDone(); else onClose(); }}>
      <h2>{TITLES[mode]}</h2>
      {step === "intro" && mode === "move" && <div>
        <p>This makes a new key that only you keep. The backups on this computer move to it, and then the old key file is deleted from this computer.</p>
        <p>Off-site copies already made still need the old key for about five weeks. The old key is the file db/keys/backup-age-key.txt in the server's data folder, so copy it to your password manager first if you have not.</p>
        <div className="row"><label><input type="checkbox" checked={haveOld} onChange={(e) => setHaveOld(e.target.checked)} /> I have a copy of the old key, or I do not need the off-site copies made so far</label></div>
        <div className="row">
          <Button onClick={() => ref.current?.close()}>Cancel</Button>
          <Button kind="primary" disabled={!haveOld} onClick={() => setStep("show")}>Continue</Button>
        </div>
      </div>}
      {step === "intro" && mode === "new" && <div>
        <p>This makes a new key. The backups on this computer move to it, using your current key.</p>
        <p>Off-site copies already made still need the current key, for about five weeks.</p>
        <KeyField id="bk-old" label="Your Current Backup Key" publicKey={info.publicKey} value={oldKey} onChange={setOldKey} />
        <div className="row">
          <Button onClick={() => ref.current?.close()}>Cancel</Button>
          <Button kind="primary" disabled={!oldOk} onClick={() => setStep("show")}>Continue</Button>
        </div>
      </div>}
      {step === "show" && <div>
        <p>Save this key in your password manager now. Your Mac's Keychain is fine too, because it is not on the server.</p>
        <p>This is the only time the key is shown, and without it no encrypted backup can be read.</p>
        <TextArea readOnly rows={4} spellCheck={false} placeholder="" aria-label="The New Backup Key" value={made?.file ?? "Making the key…"} />
        <div className="row">
          <Button disabled={!made} onClick={async () => {
            try { await navigator.clipboard.writeText(made!.file); toast("The key is copied."); } catch { toast("Could not copy. Select the text and copy it.", true); }
          }}>Copy</Button>
          <Button disabled={!made} onClick={() => downloadKeyFile(made!.file)}>Download the Key File</Button>
        </div>
        <div className="row">
          <Button onClick={() => ref.current?.close()}>Cancel</Button>
          <Button kind="primary" disabled={!made} onClick={() => setStep("confirm")}>I Have Saved It</Button>
        </div>
      </div>}
      {step === "confirm" && made && <div>
        <p>Paste the key back from where you saved it, to show that it is saved.</p>
        <KeyField id="bk-new" label="The New Backup Key" publicKey={made.publicKey} value={pasted} onChange={setPasted} />
        <p className="small muted">Only the public half is sent to the server.</p>
        <div className="row">
          <Button onClick={() => setStep("show")}>Back</Button>
          <Button kind="primary" disabled={!pastedOk || busy} onClick={() => void save()}>{mode === "first" ? "Save the Key" : "Move the Backups to the New Key"}</Button>
        </div>
      </div>}
      {step === "done" && <div>
        <p>{result}</p>
        <div className="row"><Button kind="primary" onClick={() => ref.current?.close()}>Done</Button></div>
      </div>}
    </dialog>
  );
}

/** Is this the key that opens these backups? For the restore and Details (the public half is read once). */
export function useBackupPublicKey(): { publicKey: string | null; state: KeyInfo["state"] | null } {
  const [v, setV] = useState<{ publicKey: string | null; state: KeyInfo["state"] | null }>({ publicKey: null, state: null });
  useEffect(() => { void cliAs(isKeyInfo, "backup", "key").then((k) => setV({ publicKey: k.publicKey, state: k.state })).catch(() => {}); }, []);
  return v;
}

export { publicHalf };
