// Server > Backups (old System tab: the Backups card, then the Backup list with Restore). The old Settings tab's
// Backups card only pointed here, so it is gone.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, cli, cliAs, errText } from "../../lib/api";
import { arrOf, either, isBool, isNum, isStr, lit, opt, optNul, shape, type Guard } from "../../lib/reply";
import { plural, fmtSize, sortTime } from "../../lib/format";
import {
  backupLines, backupShown, encryptLine, keepsFewer, SCHEDULE_FIELDS, scheduleArgs, scheduleLine, scheduleOf,
  isBackupHealth, isStep, openedText, type BackupHealth, type Part, type Step,
} from "../../lib/server-backups";
import { refreshContainer, refreshQueue, refreshStatus, useShared } from "../../lib/store";
import { ask, ActionButton, Button, Card, DataTable, Field, NumberInput, Page, StepList, Sub, TextInput, toast, usePaged, useSort, ZoneNote, type Column, type HelpEntry } from "../../kit";
import { cliWithKey } from "../../lib/backup-key";
import { BackupKeyCard, KeyField, useBackupPublicKey, useKeyMatch } from "./BackupKey";
import { asksWorld, isRestorePairing, WorldChoice, worldPickLine, type RestorePairing, type WorldPick } from "./RestoreWorld";

export const help = {
  backups: {
    guide: "backups",
    what: <>
      <p>A backup is a copy of the player file. That file holds the accounts, the characters, and the game as it stands, such as what lies in each room and what each shop holds. A backup is the only way back after a lost disk or a bad change.</p>
      <p>The world itself (its rooms, monsters and items, as built) is a separate file and is not copied every time. A copy of it is kept beside the backups whenever it changes, and each backup names the world it ran on.</p>
      <p>The game server makes one when it starts, then on a timer. A schedule change applies at once.</p>
      <p>Recent Backups: the newest ones stay, and older ones are deleted.</p>
      <p>Daily Backups: the last backup of each day also stays, for that many days, and days start at midnight UTC.</p>
      <p>Weekly Backups: the same for each week, and weeks start on Monday. 0 turns either one off.</p>
      <p>The default is a backup every 60 minutes, keeping 48. The privacy notice uses these values to tell players how long backups are kept.</p>
      <p><b><i>Back Up Now</i></b> makes a backup at once. <b><i>Check Latest Backup</i></b> opens the newest backup, checks that it is whole, and compares its counts with the live game.</p>
      <p>The backups on this computer are not encrypted at first. If other people can read this computer's disk, tick <b><i>Encrypt the backups kept on this computer</i></b>. Off-site backups are encrypted too, unless you chose plain copies when you set them up. That is the --plain option of the off-site backup script, from the guide's Off-site backups section.</p>
      <p>The tick box saves when you confirm. The backups already here stay plain until the next backup, which encrypts them and removes the plain copies. Turning it off makes new backups plain. The encrypted ones stay readable with the key.</p>
      <p>Once backups are encrypted, the backup key is the only way to read any of them, here or off-site. You keep the key, not the server, unless the Backup Key card says it is still on this computer. That card makes the key and moves it off this computer.</p>
      <p>An encrypted backup is checked when it is made, and the result is saved with it. For an encrypted backup, <b><i>Check Latest Backup</i></b> shows that saved result and makes sure the file has not changed since.</p>
      <p>A backup is late when the newest one is more than twice the backup interval old.</p>
    </>,
    blankTitle: "If Not Set Up",
    blank: <p>With no backup folder, backups are off. The installer sets the folder.</p>,
    trouble: <p>Backups on this computer are lost with it if its disk fails, but an off-site backup copies them to another disk or a cloud folder every day. You set it up once, with one command on this computer, and the guide gives the command for Mac, Linux, and Windows.</p>,
  },
  restore: {
    guide: "restore",
    what: <>
      <p>Every backup on this computer, newest first, in this computer's time. Version is the game version that made it, and older backups say Version unknown.</p>
      <p><b><i>Details</i></b> checks that a backup is whole and shows its account and character counts beside the live game's.</p>
      <p><b><i>Restore…</i></b> puts the game back to the moment of that backup, and everything players did after it is lost.</p>
      <p>Your settings stay as they are now, including rates, email, branding, and how backups are made. The console's records stay too (reports, requests, bans, and timed events), so only the game goes back.</p>
      <p>Moving to a new computer? Start from a backup when you install there. That brings back your settings too.</p>
      <p>First the players are warned, and the game closes after the minutes you pick. The player file as it is now is kept first, as a backup marked Before restore in the list. That backup is never deleted by itself.</p>
      <p>Then the backup goes in and the game starts, still closed, so you can look first. Open it with <b><i>Open the Game</i></b> on this card.</p>
    </>,
    trouble: <p>If the game does not start with the backup, the current player file comes back by itself.</p>,
  },
} satisfies Record<string, HelpEntry>;

const Parts = ({ parts }: { parts: Part[] }) => <>{parts.map((p, i) => (
  <span key={i}>
    {p.bad ? <span className="bad">{p.text}</span> : p.text}
    {p.href && <> <a href={p.href} target="_blank" rel="noopener">{p.link}</a>.</>}
  </span>
))}</>;

function BackupsCard({ onChanged, reloadKey }: { onChanged: () => void; reloadKey: number }) {
  const [h, setH] = useState<BackupHealth | null>(null);
  const [err, setErr] = useState<string>();
  const [vals, setVals] = useState<Record<string, string>>({});
  const [out, setOut] = useState("");
  const [outBad, setOutBad] = useState(false); // a damaged latest backup: the check result shows as an error (owner s606)
  const editing = useRef(false);
  const load = useCallback(async () => {
    try {
      const r = await cliAs(isBackupHealth, "backup", "status");
      setH(r); setErr(undefined);
      if (!editing.current) { const s = scheduleOf(r); setVals({ interval: String(s.intervalMin), keep: String(s.keep), daily: String(s.daily), weekly: String(s.weekly) }); }
    } catch (e) { setH(null); setErr(`Could not read the backup status: ${errText(e)}`); }
  }, []);
  useEffect(() => { void load(); }, [load, reloadKey]);
  const after = () => { void load(); void refreshQueue(); onChanged(); };
  const saveSchedule = async (args: string[], label: string) => {
    try { await cli("backup", "schedule", ...args); toast(label); editing.current = false; } catch (e) { toast(errText(e), true); }
    after(); // Recent sysop actions shows the change (the CLI logs it as done at once)
  };
  const lines = h ? backupLines(h) : null;
  const on = !!h?.configured;
  return (
    <Card loading={!h && !err} title="Backups" help={help.backups} hint="Copies the accounts, characters, and world when the game server starts, then on a timer.">
      {err ? <p className="bad small" role="alert">{err}</p> : <p>{lines ? <Parts parts={lines.main} /> : "…"}</p>}
      {lines && <p className="small" style={{ marginTop: "0.75em" }}><Parts parts={lines.off} /></p>}
      {lines && lines.note && <p className="small muted" style={{ marginTop: "0.75em" }}>{lines.note}</p>}
      <div className="row">
        <ActionButton run={async () => {
          try {
            const r = await cliAs(either(shape({ count: isNum }), isStr), "backup", "now");
            toast(r && typeof r === "object" ? `Backup made. ${plural(r.count, "backup")} kept.` : `Backup: ${r}`);
          } catch (e) { toast(`Could not make a backup. ${errText(e)}`, true); }
          after();
        }}>Back Up Now</ActionButton>
        <ActionButton run={async () => {
          setOut("Checking…"); setOutBad(false);
          try {
            const r = await cliAs(isBackupCheck, "backup", "check");
            const ok = r.integrity === "ok";
            // backup-identity-off-engine: an encrypted one is judged by its check when it was made (the server has no key)
            const how = r.by === "report" ? (ok ? `whole when it was made (${backupShown(r.checkedAt!)}), and unchanged since` : `damaged: ${r.integrity}`) : ok ? "readable and whole" : `damaged, ${r.integrity}`;
            setOut(`${r.file}: ${how}\n`
              + `In the backup: ${plural(r.accounts, "account")} and ${plural(r.players, "character")}.\n`
              + `In the game now: ${plural(r.live.accounts, "account")} and ${plural(r.live.players, "character")}.`);
            setOutBad(!ok);
            if (!ok) toast("The latest backup is damaged. Do not restore it.", true);
          } catch (e) { setOut(""); toast(`Could not check the latest backup. ${errText(e)}`, true); }
        }}>Check Latest Backup</ActionButton>
      </div>
      <Sub>Schedule</Sub>
      {SCHEDULE_FIELDS.map((f) => (
        <Field key={f.word} label={f.label} htmlFor={`bk-${f.word}`} hint={f.hint}>
          <NumberInput id={`bk-${f.word}`} min={f.min} max={f.max} placeholder={f.example} after={f.unit} value={vals[f.word] ?? ""} disabled={!on}
            onFocus={() => { editing.current = true; }} onChange={(e) => setVals((v) => ({ ...v, [f.word]: e.target.value }))} />
        </Field>
      ))}
      <div className="row">
        <Button disabled={!on} onClick={async () => {
          const r = scheduleArgs(vals);
          if ("error" in r) { toast(r.error, true); return; }
          if (keepsFewer(h, vals) && !await ask("Keep fewer backups? The backups this schedule does not keep are deleted at the next backup.", { yes: "Save Schedule", kind: "primary" })) return;
          void saveSchedule(r.args, "Backup schedule saved. It applies now.");
        }}>Save Schedule</Button>
        <Button disabled={!on} onClick={async () => {
          if (!await ask("Go back to the default schedule? The daily and weekly tiers turn off. Backups the new schedule does not keep are deleted at the next backup.", { yes: "Reset to Default", kind: "primary" })) return;
          void saveSchedule(["interval", "default", "keep", "default", "daily", "default", "weekly", "default"], "Backup schedule set back to the default.");
        }}>Reset to Default</Button>
      </div>
      {h && <ul className="small muted plain-list">{scheduleLine(h).map((s) => <li key={s}>{s}</li>)}</ul>}
      <Sub>Backups on This Computer</Sub>
      <div className="row">
        <label><input type="checkbox" checked={!!h?.localEncrypt} disabled={!on} onChange={async (e) => {
          const turnOn = e.target.checked;
          const msg = turnOn
            ? "Encrypt the backups kept on this computer? It starts with the next backup once there is a backup key. After that, the key is the only way to read any backup, so keep it in your password manager."
            : "Stop encrypting the backups kept on this computer? New backups here are not encrypted. The encrypted ones stay, and the key still reads them.";
          if (!await ask(msg, { yes: turnOn ? "Encrypt" : "Stop encrypting" })) return;
          try { await cli("backup", "encrypt", turnOn ? "on" : "off"); toast(turnOn ? "The next backup encrypts the backups here." : "New backups here are not encrypted."); }
          catch (er) { toast(errText(er), true); }
          after();
        }} /> Encrypt the backups kept on this computer</label>
      </div>
      <p className="small muted">{h ? encryptLine(h) : ""}</p>
      {out && <pre className={outBad ? "bad small" : "small"} role={outBad ? "alert" : undefined}>{out}</pre>}
    </Card>
  );
}

/** engine platform/backups.ts BackupEntry (`backup list`; build and label are null when not recorded). */
interface BackupRow { name: string; at: string; size: number; build?: string | null; players?: number | null; encrypted?: boolean; label?: string | null; world?: RestorePairing }
/** deploy/restore.mjs newState (restore.json): endedAt and close are null until set. */
interface RestoreRun {
  status: string; interrupted?: boolean; name?: string; when?: string; message: string; endedAt?: string | null; closedText?: string;
  close?: { text?: string } | null; steps: Step[];
}
interface RestoreView { configured?: boolean; run?: RestoreRun | null }
/** engine platform/backups.ts BackupInspect plus `live` (adminCommands.ts `backup inspect`; live and build can be null). */
interface Inspect { name: string; integrity: string; accounts: number; players: number; build?: string | null; schemaVersion: number; supported: number; by?: "opened" | "report"; checkedAt?: string; live?: { accounts: number; players: number } | null }
const isCounts = shape({ accounts: isNum, players: isNum });
const isBackupRow: Guard<BackupRow> = shape({
  name: isStr, at: isStr, size: isNum, build: optNul(isStr), players: optNul(isNum), encrypted: opt(isBool), label: optNul(isStr), world: opt(isRestorePairing),
});
const isRestoreRun: Guard<RestoreRun> = shape({
  status: isStr, interrupted: opt(isBool), name: opt(isStr), when: opt(isStr), message: isStr, endedAt: optNul(isStr), closedText: opt(isStr),
  close: optNul(shape({ text: opt(isStr) })), steps: arrOf(isStep),
});
/** GET /api/restore and the live stream's `restore`. */
const isRestoreView: Guard<RestoreView> = shape({ configured: opt(isBool), run: optNul(isRestoreRun) });
const isInspect: Guard<Inspect> = shape({
  name: isStr, integrity: isStr, accounts: isNum, players: isNum, build: optNul(isStr), schemaVersion: isNum, supported: isNum,
  by: opt(lit("opened", "report")), checkedAt: opt(isStr), live: optNul(isCounts),
});
/** `backup check`. */
const isBackupCheck = shape({ integrity: isStr, file: isStr, accounts: isNum, players: isNum, by: opt(isStr), checkedAt: opt(isStr), live: isCounts });
const isBackupList = shape({ backups: opt(arrOf(isBackupRow)), live: optNul(isCounts) });
const isApplied = shape({ ok: isBool, message: isStr });

function RestoreCard({ reloadKey, onRestored }: { reloadKey: number; onRestored: () => void }) {
  const liveRaw = useShared((s) => s.restore);
  const live = isRestoreView(liveRaw) ? liveRaw : undefined; // a stream value in another shape waits for the next read
  const [view, setView] = useState<RestoreView | null>(null);
  const [rows, setRows] = useState<BackupRow[] | null>(null);
  const [state, setState] = useState("Loading…");
  const [listBad, setListBad] = useState(false); // the list could not be read: an error line, not the muted count
  const [detail, setDetail] = useState<{ b: BackupRow; d?: Inspect; err?: string }>();
  const [out, setOut] = useState("");
  const [canOpen, setCanOpen] = useState(false);
  const [pick, setPick] = useState<BackupRow | null>(null);
  const busyRef = useRef(false);
  const run = view?.run ?? null;
  const busy = !!(run && run.status === "running" && !run.interrupted);

  const loadList = useCallback(async () => {
    try {
      const r = await cliAs(isBackupList, "backup", "list");
      const list = r.backups || []; // newest first (backupEntries)
      setRows(list); setListBad(false);
      setState(list.length ? `${plural(list.length, "backup")}. The live game has ${r.live ? `${plural(r.live.accounts, "account")} and ${plural(r.live.players, "character")}` : "counts it could not read"}.` : "There are no backups yet.");
    } catch (e) { setState(`Could not read the backups: ${errText(e)}`); setListBad(true); }
  }, []);
  const load = useCallback(async () => {
    try { setView(await api(isRestoreView, "/api/restore")); } catch (e) { setOut(errText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load, reloadKey]);
  useEffect(() => { if (live !== undefined) setView(live); }, [live]);
  useEffect(() => { if (view?.configured) void loadList(); }, [view?.configured, loadList, reloadKey]);
  // a finished restore: the list, the backup card and the game server card follow
  useEffect(() => {
    if (busyRef.current && !busy) { void loadList(); onRestored(); void refreshContainer(); }
    busyRef.current = busy;
  }, [busy, loadList, onRestored]);

  // The restore words its backup time on the server's clock (UTC on a VPS); show it in the console's zone, as the list does.
  const at = run && /^players-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(run.name ?? "");
  const local = (t: string) => (run?.when && at ? t.replaceAll(run.when, backupShown(`${at[1]}-${at[2]}-${at[3]}T${at[4]}:${at[5]}:${at[6]}Z`)) : t);
  let text = "";
  const restoreBad = !!run && (!!run.interrupted || run.status === "failed" || run.status === "rolled-back");
  if (run && run.interrupted) text = "The restore stopped partway because its process ended, so the game may be closed or stopped. Check the Game Server card on Server › Updates. The guide's Restoring a backup section has the steps by hand.";
  else if (run && busy) text = "Restoring. The steps show here as they run.";
  // a finished run is the last restore, with when it ended, not a live one
  else if (run) text = `Last restore${run.endedAt ? `, ended ${backupShown(run.endedAt)}` : ""}: ${local(run.message)}`;
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    setCanOpen(false); setOpened(false);
    if (run && run.status === "done") {
      void cliAs(shape({ on: opt(isBool) }), "maintenance", "status").then((m) => { setCanOpen(!!m.on); setOpened(!m.on); }).catch(() => {});
    }
  }, [run]);
  const shown = opened && run ? openedText(text, run.closedText ?? "The game is closed. Check it, then open it.") : text;

  // the backup picked and what the check found: the words are written at render, so a new time zone rewrites them
  const details = async (b: BackupRow, key?: string) => {
    setDetail({ b });
    try { setDetail({ b, d: await (key ? cliWithKey(isInspect, key, "backup", "inspect", b.name, "--key-stdin") : cliAs(isInspect, "backup", "inspect", b.name)) }); }
    catch (e) { setDetail({ b, err: errText(e) }); }
  };
  const detailText = (x: NonNullable<typeof detail>): string => {
    const { b, d } = x;
    if (x.err) return `Could not check the backup. ${x.err}`;
    if (!d) return `Checking the backup from ${backupShown(b.at)}…`;
    const lv = d.live;
    return [
      `Backup from ${backupShown(b.at)}.${b.label ? " Made before a restore." : ""} File ${d.name}.`,
      d.integrity === "ok"
        ? (d.by === "report" ? `It was whole when it was made (${backupShown(d.checkedAt!)}), and the file is unchanged since. Open It with the Key to check it again.` : "It is whole.")
        : `It is damaged: ${d.integrity}. Do not restore it.`,
      `Accounts: ${d.accounts}${lv ? `. The live game has ${lv.accounts}` : ""}.`,
      `Characters: ${d.players}${lv ? `. The live game has ${lv.players}` : ""}.`,
      `Version: ${d.build || "unknown"}.`,
      `Database version: ${d.schemaVersion}. This game runs ${d.supported}.${d.schemaVersion > d.supported ? " It was made by a newer game, so it cannot be restored here." : ""}`,
    ].join("\n");
  };
  const columns: Column<BackupRow>[] = [
          { key: "made", head: "Made", sort: (b) => sortTime(b.at), cell: (b) => <>{backupShown(b.at)}{b.label && <div className="small muted">Before restore</div>}</> },
          { key: "chars", head: "Characters", sort: (b) => b.players ?? null, cell: (b) => b.players ?? (b.encrypted ? "Details shows it" : "Unknown") },
          { key: "size", head: "Size", sort: (b) => b.size, cell: (b) => fmtSize(b.size) },
          { key: "ver", head: "Version", sort: (b) => b.build || null, cell: (b) => b.build || (b.encrypted ? "Details shows it" : "Version unknown") },
          { key: "enc", head: "Encrypted", sort: (b) => (b.encrypted ? 1 : 0), cell: (b) => (b.encrypted ? "Yes" : "No") },
          { key: "act", head: "", cell: (b) => <><Button onClick={() => void details(b)}>Details</Button><Button kind="danger" disabled={busy} onClick={() => { if (!busy) setPick(b); }}>Restore…</Button></> },
        ];
  const sorted = useSort("console.backups.sort", columns, rows ?? []);
  const paged = usePaged(sorted.rows, 10);
  // after every hook: an early return above useSort/usePaged changed the hook count once the restore view loaded (React #310)
  if (!view?.configured) return null;
  return (
    <Card loading={rows === null && state === "Loading…"} title="Backup List" help={help.restore} about="the backup list" id="rb-card" hint="Every backup on this computer, newest first. Restore puts one back.">
      <p className={listBad ? "bad small" : "small muted"} role={listBad ? "alert" : undefined}>{state}</p>
      <ZoneNote />
      <DataTable rows={paged.shown} rowKey={(b) => b.name} empty="There are no backups yet." columns={columns} {...sorted.sortProps} />
      {paged.more}
      {detail && <pre className={detail.err ? "bad small" : "small"} role={detail.err ? "alert" : undefined}>{detailText(detail)}</pre>}
      {detail && detail.b.encrypted && (detail.d?.by === "report" || detail.err) && <OpenWithKey onOpen={(key) => void details(detail.b, key)} />}
      {run && <StepList steps={run.steps} local={local} />}
      <p className={restoreBad ? "bad small" : "small"} role={restoreBad ? "alert" : undefined}>{shown}</p>
      <div className="row">
        {canOpen && (
          <ActionButton kind="primary" confirmYes="Open the Game" confirm="Open the game? Players can enter again." run={async () => {
            // The restore leaves the game closed with its own text; opening puts back the text you had before it.
            try {
              await cli("maintenance", "text", run?.close?.text || "clear");
              await cli("maintenance", "off");
              toast("The game is open.");
              setCanOpen(false);
              void load();
              setTimeout(() => void refreshStatus(), 3000);
            } catch (e) { toast(errText(e), true); }
          }}>Open the Game</ActionButton>
        )}
        <Button onClick={() => { void load(); }}>Reload</Button>
      </div>
      {pick && <RestoreDialog b={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); void load(); }} />}
    </Card>
  );
}

/** Details › Open It with the Key: the backup opened with the sysop's key (in the CLI's own process, never stored). */
function OpenWithKey({ onOpen }: { onOpen: (key: string) => void }) {
  const { publicKey } = useBackupPublicKey();
  const [key, setKey] = useState("");
  const ok = useKeyMatch(key, publicKey);
  return (
    <div>
      <KeyField id="rb-open-key" label="Open It with the Key" publicKey={publicKey} value={key} onChange={setKey} hint="Paste the backup key to open this backup and check it again." />
      <div className="row"><Button disabled={!ok} onClick={() => { onOpen(key); setKey(""); }}>Open It with the Key</Button></div>
    </div>
  );
}

function RestoreDialog({ b, onClose, onDone }: { b: BackupRow; onClose: () => void; onDone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [min, setMin] = useState("5");
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState("");
  const [key, setKey] = useState("");
  const [world, setWorld] = useState<WorldPick>("keep");
  const when = backupShown(b.at);
  useEffect(() => { ref.current?.showModal?.(); }, []);
  const m = Number(min);
  // backup-identity-off-engine: an encrypted backup needs the sysop's key, unless this host still has its old key file
  const { publicKey, state } = useBackupPublicKey();
  const needsKey = !!b.encrypted && state !== "on-host";
  const keyOk = useKeyMatch(key, publicKey);
  const ok = typed.trim().replace(/\s+/g, " ").toLowerCase() === when.toLowerCase() && (!needsKey || keyOk);
  return (
    <dialog ref={ref} className="restore" onClose={onClose}>
      <h2>{`Restore the backup from ${when}?`}</h2>
      {step === 1 ? (
        <div>
          {typeof b.players === "number" && <p>{`In the backup: ${plural(b.players, "character")}.`}</p>}
          <p>Every player is saved and disconnected, and the game goes back to the moment of this backup. Everything after it is lost.</p>
          <p>Your settings and the console's records stay as they are now, and only the game goes back.</p>
          <p>The current player file is kept first, as a backup in this list.</p>
          <p>The game stays closed at the end, so you can check it.</p>
          <WorldChoice w={b.world} pick={world} onPick={setWorld} />
          <Field label="Close in" htmlFor="rs-warn" hint="Players are warned, then the game closes after this many minutes. 0 closes it at once."><NumberInput id="rs-warn" min={0} max={1440} /* cap: input restart delay, up to a day */ placeholder="5" after="minutes" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
          <div className="row">
            <Button onClick={onClose}>Cancel</Button>
            <Button kind="danger" onClick={() => {
              if (!Number.isInteger(m) || m < 0 || m > 1440) { toast("Enter whole minutes from 0 to 1440.", true); return; }
              setStep(2);
            }}>Continue</Button>
          </div>
        </div>
      ) : (
        <div>
          {asksWorld(b.world) && <p>{worldPickLine(b.world, world)}</p>}
          <p>{`${m ? `Players are warned, and the game closes in ${plural(m, "minute")}.` : "The game closes now, with no warning."} To confirm, type the backup's time: ${when}`}</p>
          <div className="row"><TextInput value={typed} autoComplete="off" spellCheck={false} placeholder={when} aria-label="The backup's time" autoFocus onChange={(e) => setTyped(e.target.value)} /></div>
          {needsKey && <KeyField id="rs-key" label="Backup Key" publicKey={publicKey} value={key} onChange={setKey} hint="This backup is encrypted. Paste the backup key from your password manager. It is used for this restore only and not kept." />}
          <div className="row">
            <Button onClick={onClose}>Cancel</Button>
            <Button kind="danger" disabled={!ok} onClick={async () => {
              if (!ok) return;
              ref.current?.close();
              try {
                const r = await api(isApplied, "/api/restore/apply", { name: b.name, minutes: m, ...(needsKey ? { key } : {}), ...(asksWorld(b.world) ? { world } : {}) });
                toast(r.message, !r.ok);
              } catch (e) { toast(errText(e), true); }
              onDone();
            }}>Restore</Button>
          </div>
        </div>
      )}
    </dialog>
  );
}

export default function Backups() {
  const [key, setKey] = useState(0);
  return (
    <Page title="Backups" hint="Copies of the player file, and how to put one back.">
      <BackupsCard reloadKey={key} onChanged={() => setKey((k) => k + 1)} />
      <BackupKeyCard reloadKey={key} onChanged={() => setKey((k) => k + 1)} />
      <RestoreCard reloadKey={key} onRestored={() => setKey((k) => k + 1)} />
    </Page>
  );
}
