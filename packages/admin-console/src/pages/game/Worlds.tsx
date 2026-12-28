// Game > Game Options › Worlds (SYS-platform-beta/console-make-world-live): every world on the server, and Make Live for the
// others (deploy/world-live.mjs). The steps of the last run show on the card, as a restore's do on the Backup list.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, cli, cliAs, errText } from "../../lib/api";
import { isBool, isStr, opt, shape } from "../../lib/reply";
import { plural } from "../../lib/format";
import { backupShown } from "../../lib/server-backups";
import { refreshContainer, refreshStatus, useDoneSeq } from "../../lib/store";
import { isWorldsView, makeLiveLines, runText, worldLine, type WorldRow, type WorldsView } from "../../lib/worlds";
import { ActionButton, Button, Card, DataTable, ErrorLine, Field, NumberInput, Skeleton, StepList, TextInput, toast, type HelpEntry } from "../../kit";

export const help = {
  worlds: {
    guide: "make-world-live",
    what: <>
      <p>Every world on this server. The live one, the one players are in, is first.</p>
      <p><b><i>Make Live…</i></b> puts another world in place of the live one. Players are warned and the game closes first, a backup of the players is made, and accounts stay. A world made in the editor as a copy of the live world keeps the characters. Any other world starts every character fresh. The confirm box tells you which case applies before you agree. The world that was live stays in the list.</p>
      <p>The game stays closed at the end, so look around, then open it with <b><i>Open the Game</i></b>.</p>
    </>,
    blankTitle: "If Not Set Up",
    blank: <p>The card shows only once the game is installed. A world made in the editor appears here once it exists.</p>,
    trouble: <p>If the card says a world's game data is not on this computer, the world was not made live and nothing changed. That world has never been edited, so the game builds it from its original game data, which is no longer on this server. Put that game data back, or edit and publish the world once in the editor.</p>,
  },
} satisfies Record<string, HelpEntry>;

const isApplied = shape({ ok: isBool, message: isStr });

export function WorldsCard() {
  const [view, setView] = useState<WorldsView | null>(null);
  const [note, setNote] = useState<string>();
  const [pick, setPick] = useState<WorldRow | null>(null);
  const [closed, setClosed] = useState<boolean>(); // after a finished run: is the game still closed (undefined = not known)
  const doneSeq = useDoneSeq(); // the game opened or closed from any card, or back from its restart
  const load = useCallback(async () => {
    try { setView(await api(isWorldsView, "/api/worlds")); setNote(undefined); } catch (e) { setNote(errText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const run = view?.run ?? null;
  const busy = !!(run && run.status === "running" && !run.interrupted);
  const done = run?.status === "done";
  // While a run goes, its steps are read every 2 s; when it ends the list, the game server card and the status follow.
  const busyRef = useRef(false);
  useEffect(() => {
    if (busyRef.current && !busy) { void refreshContainer(); void refreshStatus(); }
    busyRef.current = busy;
    if (!busy) return;
    const t = setInterval(() => void load(), 2000); // cap: source admin/console.ts watchRestore (the restore card's 2 s)
    return () => clearInterval(t);
  }, [busy, load]);
  useEffect(() => {
    if (!done) return setClosed(undefined);
    let current = true;
    void cliAs(shape({ on: opt(isBool) }), "maintenance", "status").then((m) => { if (current) setClosed(!!m.on); }).catch(() => {});
    return () => { current = false; };
  }, [done, run, doneSeq]);

  if (view && !view.configured) return null;
  const bad = !!run && (!!run.interrupted || run.status === "failed");
  const worlds = view?.worlds ?? [];
  return (
    <Card loading={!view && !note} title="Worlds" help={help.worlds} about="the worlds" id="worlds-card" hint="Every world on this server. Make Live puts one in place of the live world.">
      <ErrorLine text={note ?? (view?.error ? `Could not read the worlds: ${view.error}` : undefined)} />
      {!view && !note && <Skeleton />}
      {view && <DataTable rows={worlds} rowKey={(w) => w.id} empty="There are no worlds yet." columns={[
        { key: "name", head: "World", cell: (w) => <>{w.name}{w.live && <div className="small muted">Live now</div>}</> },
        { key: "size", head: "Size", cell: (w) => <span className="small">{worldLine(w)}</span> },
        { key: "act", head: "", cell: (w) => (w.live ? null : <Button kind="danger" disabled={busy} onClick={() => { if (!busy) setPick(w); }}>Make Live…</Button>) },
      ]} />}
      {run && <StepList steps={run.steps} />}
      {run && <p className={bad ? "bad small" : "small"} role={bad ? "alert" : undefined}>{runText(run, busy, backupShown, done && closed === false)}</p>}
      <div className="row">
        {done && closed && (
          <ActionButton kind="primary" confirmYes="Open the Game" confirm="Open the game? Players can enter again." run={async () => {
            // The switch leaves the game closed with its own text; opening puts back the text you had before it.
            try {
              await cli("maintenance", "text", run?.close?.text || "clear");
              await cli("maintenance", "off");
              toast("The game is open.");
              setClosed(false);
              setTimeout(() => void refreshStatus(), 3000);
            } catch (e) { toast(errText(e), true); }
          }}>Open the Game</ActionButton>
        )}
        <Button onClick={() => void load()}>Reload</Button>
      </div>
      {pick && <MakeLiveDialog w={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); void load(); }} />}
    </Card>
  );
}

/** Make Live's confirm: what happens, the players' warning, then the world's name typed. */
function MakeLiveDialog({ w, onClose, onDone }: { w: WorldRow; onClose: () => void; onDone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [min, setMin] = useState("5");
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState("");
  useEffect(() => { ref.current?.showModal?.(); }, []);
  const m = Number(min);
  const ok = typed.trim().replace(/\s+/g, " ").toLowerCase() === w.name.toLowerCase();
  return (
    <dialog ref={ref} className="restore" onClose={onClose}>
      <h2>{`Make ${w.name} the live world?`}</h2>
      {step === 1 ? (
        <div>
          {makeLiveLines(w).map((l) => <p key={l}>{l}</p>)}
          <Field label="Close in" htmlFor="wl-warn" hint="Players are warned, then the game closes after this many minutes. 0 closes it at once."><NumberInput id="wl-warn" min={0} max={1440} /* cap: source deploy/world-live.mjs parseWorldLiveArgs */ placeholder="5" after="minutes" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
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
          <p>{`${m ? `Players are warned, and the game closes in ${plural(m, "minute")}.` : "The game closes now, with no warning."} ${w.characters === "keep" ? "Characters are kept." : "Every character starts fresh."} To confirm, type the world's name: ${w.name}`}</p>
          <div className="row"><TextInput value={typed} autoComplete="off" spellCheck={false} placeholder={w.name} aria-label="The world's name" autoFocus onChange={(e) => setTyped(e.target.value)} /></div>
          <div className="row">
            <Button onClick={onClose}>Cancel</Button>
            <Button kind="danger" disabled={!ok} onClick={async () => {
              if (!ok) return;
              ref.current?.close();
              try {
                const r = await api(isApplied, "/api/worlds/make-live", { id: w.id, minutes: m, characters: w.characters ?? "fresh" });
                toast(r.message, !r.ok);
              } catch (e) { toast(errText(e), true); }
              onDone();
            }}>Make Live</Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
