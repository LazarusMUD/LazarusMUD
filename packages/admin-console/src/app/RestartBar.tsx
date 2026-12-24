// The restart bar (mockup board 1, s423; before: a "Restart needed" card on the Settings pages only). It sits at the bottom
// of every page while a saved setting waits for a restart, names the waiting settings, and runs the one restart for all of
// them (SYS-platform-beta/settings-one-apply-banner, owner s405). The tunnel restarts first (a few seconds, players keep
// playing), then the game server, now or in N minutes; the console last (the page then reloads).
import { useEffect, useState } from "react";
import { api, errText } from "../lib/api";
import { isNum, isStr, opt, shape } from "../lib/reply";
import { fmtTime } from "../lib/format";
import { applyAsks, applyDone, parseMinutes, pendingSummary, restartLabel, SU_ROUTE } from "../lib/server-settings";
import { onEngineRestart, refreshContainer, useShared } from "../lib/store";
import { ask, ActionButton, Button, HelpButton, NumberInput } from "../kit";
import { help } from "../pages/server/settings/PendingBar";
import { loadSettings, useSettings } from "../pages/server/settings/pending";
import { go } from "./router";

export default function RestartBar() {
  const { data } = useSettings();
  const container = useShared((s) => s.container);
  const [min, setMin] = useState("5");
  const [out, setOut] = useState<{ text: string; err: boolean }>({ text: "", err: false });
  // once the game server has restarted, a "restarts in" line is history
  useEffect(() => {
    const off = onEngineRestart(() => setOut((o) => (o.text.includes("The game server restarts in") ? { text: "Restarted. The new settings are in use.", err: false } : o)));
    return () => { off(); };
  }, []);
  const { count, names, first, targets } = pendingSummary(data);
  if (!count) return null;
  const applyAt = container?.pendingStopApply ? container.pendingStopAt : undefined;
  const text = out.text || (applyAt ? `The game server restarts with the new settings at ${fmtTime(applyAt)}.` : "");
  const say = (t: string, err = false) => setOut({ text: t, err });
  const engine = targets.includes("engine");
  const apply = async () => {
    if (!targets.length) { say("Nothing needs a restart."); return; }
    let minutes = 0;
    if (engine) {
      const m = parseMinutes(min);
      if (m === null) { say("Type whole minutes from 0 to 1440.", true); return; }
      minutes = m;
    }
    if (!await ask(applyAsks(targets, minutes), { yes: "Restart" })) return;
    say("Restarting…");
    const done: string[] = [];
    for (const t of targets) {
      const r = await api(shape({ code: isNum, stdout: opt(isStr), stderr: opt(isStr) }), "/api/settings/apply", t === "engine" ? { target: t, minutes } : { target: t })
        .catch((e) => ({ code: 1, stderr: errText(e), stdout: "" }));
      if (r.code !== 0) {
        say(`${done.join(" ")} The restart failed: ${(r.stderr || r.stdout || "").trim()}`.trim(), true);
        void refreshContainer();
        void loadSettings();
        return;
      }
      done.push(applyDone(t, minutes));
    }
    say(done.join(" "));
    if (targets.includes("console")) { setTimeout(() => location.reload(), 8000); return; }
    void refreshContainer();
    void loadSettings();
  };
  return (
    <section className="restart-bar" id="su-pending" aria-label="Restart needed">
      <div className="rb-what">
        <b>{count === 1 ? "1 saved change needs a restart" : `${count} saved changes need a restart`}</b>
        <span className="rb-names">{names}</span>
        {text && <span className={`rb-out${out.err ? " bad" : ""}`} role="status">{text}</span>}
      </div>
      <div className="rb-act">
        {first && <Button onClick={() => go(SU_ROUTE[first] ?? "/server/settings", `su-${first}`)}>Review</Button>}
        {engine && (
          <NumberInput id="su-delay" aria-label="Delay" min={0} max={1440} /* cap: input restart delay, up to a day */ placeholder="5" after="minutes" title="Enter 0 to restart right away." value={min}
            onChange={(e) => setMin(e.target.value)} />
        )}
        <ActionButton kind="primary" run={apply}>{restartLabel(engine ? parseMinutes(min) : 0)}</ActionButton>
        <HelpButton help={help.pending} about="the restart" />
      </div>
    </section>
  );
}
