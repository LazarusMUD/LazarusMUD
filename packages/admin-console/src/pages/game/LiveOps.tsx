// Game > Live ops (old Live ops tab): five tabs, one card each (console-long-pages-rest, owner s429): Broadcast (the first;
// Live ops opens on it), Restart, Close the game, Rates, Events.
// EXEMPLAR for the port (SYS-platform-beta/console-react-port): one component per card, help beside it, verbs through
// runLive (lib/actions.ts) so the result shows under the button, every input with a real-looking placeholder.
import { useCallback, useEffect, useRef, useState } from "react";
import { cli, cliAs, errText } from "../../lib/api";
import { arrOf, isNum, isQueued, isStr, opt, parsedAs, shape, type Guard } from "../../lib/reply";
import { runLive } from "../../lib/actions";
import { refreshContainer, refreshStatus } from "../../lib/store";
import { fmtSecs, fmtWhen, plural } from "../../lib/format";
import { zoneNow } from "../../lib/zone";
import { useRestartLeft } from "../../app/Shell";
import { BOOSTS, resultText, evLen } from "../../lib/words";
import {
  clockOf, DAY_NAMES, defaultEventForm, eventSummary, eventWhen, evWhat, LENGTH_UNITS, lastsOf, maintenanceState, noBoosts, overlapNotes, overlapping, payingLine,
  planEvent, planSeries, presetLength, rateArgs, seriesArgs, seriesDays, seriesLine, seriesSummary, validBoost, validEverydayRate, validRate, WEEK_ORDER,
  isEventsResult, isMaintenance, type BoostForm, type EventForm, type EventPreset, type EventSeries, type EventsResult, type LengthUnit, type Maintenance,
} from "../../lib/server-liveops";
import { useLoad } from "../../app/useLoad";
import { ask, ActionButton, Button, Card, Chip, ErrorLine, Field, NumberInput, Page, PageTabs, Select, TextInput, toast, ZoneNote, type HelpEntry, type TabDef } from "../../kit";

export const help = {
  broadcast: {
    guide: "broadcast",
    what: <>
      <p>A broadcast sends one line, up to 400 characters, to every player in the game right now. Use it for a quick warning or a hello.</p>
      <p>Players see it as a plain line of text, and each broadcast is listed under Server › Activity &amp; Logs.</p>
      <p>Three other boxes also send a broadcast, each at its own moment. <b><i>Reason</i></b> on the Restart card goes with the restart. <b><i>Broadcast with the New Rates</i></b> goes once the rates are set. <b><i>Broadcast with the Next Change</i></b> on Game › Game Options goes with the next option you save. This card sends at once.</p>
    </>,
    trouble: <p>Players who have not entered the game yet do not see it, and it cannot be called back, so to reach players who are not online, send a notice from Players › Notices.</p>,
  },
  restart: {
    guide: "restart",
    what: <>
      <p>A restart saves every player and starts the game server again. Use it after an update, or after a setting that needs a restart.</p>
      <p>Players see a notice at once, then at 10, 5, and 1 minute left. When the countdown ends, the game server saves everyone and restarts, which takes about a minute.</p>
      <p><b><i>Restart Now</i></b> restarts at once, with no countdown, and if you typed a reason, players get it as a broadcast first.</p>
      <p>While a countdown runs, the card shows the time left, and <b><i>Cancel the Restart</i></b> calls it off. A countdown to stop the game server, started on Server › Updates, also shows here, with <b><i>Cancel the Stop</i></b>. So does a world reset started on the Danger Zone page, with <b><i>Cancel World Reset</i></b>.</p>
      <p>A monster reset is a different thing from a world reset. You set it with <b><i>Reset Monsters at Next Restart</i></b> on the Danger Zone page, and it removes every monster at the next restart. Cancelling a restart does not call it off: only <b><i>Cancel Monster Reset</i></b> on that page does.</p>
      <p>The watchdog (the small program that restarts the game server if it stops answering) knows the restart is planned, so it does not alert you. If you set up the uptime check (healthchecks.io), it does not email you either, because a restart is too short for it to notice.</p>
    </>,
    trouble: <p>If the game server has not acted on a restart request within 3 minutes, the request is dropped, and Server › Activity &amp; Logs says it did not run. Check that the game server is running, then try again.</p>,
  },
  maintenance: {
    guide: "close-the-game",
    what: <>
      <p>Closing the game saves every player and sends them back to their character list. Nobody can enter the game until you open it again. Players can still sign in, change their account settings, and see their characters.</p>
      <p>The sign-in page and the character list say "The game is down for maintenance." Your text for players shows after it.</p>
      <p>Accounts Allowed In: your own accounts that may still enter, with commas between them.</p>
      <p><b><i>Close the Game</i></b> saves Text for Players and Accounts Allowed In, then closes the game. While the game is closed or closing, <b><i>Save Changes</i></b> saves the boxes again, so you can change the text or the accounts without opening the game.</p>
      <p>With a countdown, players are warned at once, then 10, 5, and 1 minute before. They can still enter during the countdown and are told the time left. Characters on autopilot walk out and quit at the last minute.</p>
      <p>Only one countdown runs at a time. Starting a countdown to close, restart or stop the game replaces any countdown already running. The game stays closed after a restart. A closing countdown that is still running keeps its end time across a restart.</p>
    </>,
    example: <p>Accounts Allowed In: <code>jane, sysop2</code></p>,
  },
  rates: {
    guide: "rates",
    what: <>
      <p>The rates multiply the experience and coins that players earn. ×1 is the normal rate. Raise them for a test weekend or an event.</p>
      <p>Each rate is above 0 and at most 1000. <b><i>Set Rates</i></b> sets them all, from the next kill, and they stay after a restart. <b><i>Reset Experience</i></b> and <b><i>Reset Coins</i></b> each put one rate back to ×1 at once, and <b><i>Reset These</i></b> puts item drops, monster spawns and regeneration back. <b><i>Clear Banner Text</i></b> removes the banner text at once.</p>
      <p><b><i>Item Drops</i></b>, <b><i>Monster Spawns</i></b> and <b><i>Health and Mana Regeneration</i></b> work like an event's boosts, but they apply all the time. Each is above 0 and at most 10. Below 1 slows the game down: drop chances and spawns get rarer and players heal more slowly, but a chance or a gain is never cut to nothing. A running event's boost multiplies them, up to ×10.</p>
      <p>Banner Text shows at the top of every player's screen at once, followed by each rate that is not ×1. If the banner text is empty, there is no banner.</p>
      <p>Players see each rate that is not ×1 on the sign-in page and in the game's top bar.</p>
      <p><b><i>Broadcast with the New Rates</i></b> is sent to every player after the next change you make on this card, such as <b><i>Set Rates</i></b>. Leave it blank to change the rates without a word.</p>
      <p>The sign-in page and the character list always show both rates and the PvP level range, and they update within half a minute.</p>
      <p>Characters keep what they earned at a high rate after you lower it.</p>
    </>,
    example: <>
      <p>Banner Text: <code>Double experience weekend</code></p>
      <p>How rates, events, and the banner fit together. Say the rates are ×2 and a ×3 event starts. Players earn ×6 while the event runs, then ×2 again. The banner shows your banner text if you set one, otherwise the event's name.</p>
    </>,
  },
  events: {
    guide: "events",
    what: <>
      <p>An event changes the game for a set time, and it can raise the experience rate, the coin rate, or any of three boosts.</p>
      <p>Experience and coins multiply the rates on the Rates tab while the event runs. 1 leaves a rate as it is.</p>
      <p><b><i>Item Drops</i></b> raises each item's drop chance on monsters that appear while the event runs. The chance is multiplied, and never goes above 100%. Items that are limited or unique keep their limits.</p>
      <p><b><i>Monster Spawns</i></b> brings monsters back sooner after a kill, and makes them appear more often near players. Unique monsters keep their own timer.</p>
      <p><b><i>Health and Mana Regeneration</i></b> makes players regain health and mana that many times faster. It applies to resting, meditating and the slow gain over time.</p>
      <p>A boost is a number from 1 to 10. 1 changes nothing, and decimals such as 1.5 are fine. A boost multiplies the matching everyday rate set on the Rates tab. The result never goes above ×10.</p>
      <p>The card lists running, planned and recent events. New Event opens the form below the list.</p>
      <p>Players see a notice when it starts, 10 minutes before the end, 1 minute before the end, and when it ends.</p>
      <p>The event name shows as the banner at the top of every player's screen. Banner Text set under Rates shows instead, when there is some.</p>
      <p>An event starts either Now or At a date and time, up to a year ahead. It ends either After a length you type, in minutes, hours or days, or At a date and time. An event lasts from 1 minute to 30 days.</p>
      <p>To repeat an event, set Repeat to Every Week. The event then runs each week on the days you tick, at one start time, for the length under Lasts, until you stop it. Each run must end before the next one starts. For a weekend event, tick Saturday and set Lasts to 2 days.</p>
      <p>A repeating event is one row in the list, with its next run. Edit changes it from the next run on, and a run going on now keeps its rates until it ends. End Now ends only the run going on now, and the series runs again next time. Stop Series removes it, and asks whether to end a run going on now or let it finish.</p>
      <p>Times are in the console's time zone, set on Server › Settings › General, so a date and time you type is a time in that zone. The line under the form shows when the event runs. Players never see these times: their notices only say how long is left.</p>
      <p>Events survive a restart, and two events may overlap: the rates multiply while both run, up to ×1000, and the form shows a note. Boosts multiply the same way, up to ×10.</p>
      <p>A preset saves an event's name, length and rates, and its repeat when it has one. Save as Preset keeps the form as it is. Start from a Preset fills the form from one. Up to 20 presets can be saved. Delete removes one from the Presets list.</p>
    </>,
    example: <p>Rates at ×2 and a ×3 event pay ×6 until the event ends, then ×2 again. An event with Item Drops at ×2 doubles each drop chance while it runs.</p>,
    trouble: <p><b><i>Start Event</i></b> and <b><i>Start Series</i></b> stay grey while the form is not right. The line under the form says why.</p>,
  },
} satisfies Record<string, HelpEntry>;

function Broadcast() {
  const [text, setText] = useState("");
  return (
    <Card title="Broadcast" help={help.broadcast} id="broadcast-card"
      hint="Sends one line to every player in the game now.">
      <Field label="Message" htmlFor="bc-text" hint="Sent at once. Up to 400 characters.">
        <div className="actions">
          <TextInput id="bc-text" value={text} maxLength={400} /* cap: input broadcast text length */ placeholder="The game restarts in 10 minutes for an update."
            onChange={(e) => setText(e.target.value)} />
          <ActionButton kind="primary" disabled={!text.trim()}
            run={async (say) => { if ((await runLive("Broadcast", ["broadcast", text.trim()], say)) !== null) setText(""); }}>
            Send Broadcast
          </ActionButton>
        </div>
      </Field>
    </Card>
  );
}

/** Run an admin verb that answers with a queued reply; the raw result, or null after a toast. */
async function queued(label: string, ...args: string[]): Promise<string | null> {
  try {
    const r = await cliAs(isQueued, ...args);
    if (r?.result === null || r?.result === undefined) { toast(`${label}: the game server has not carried out the request yet. Check on Server › Updates that the game server is running.`, true); return null; }
    return r.result;
  } catch (e) {
    toast(`${label}: ${errText(e)}`, true);
    return null;
  }
}

function Restart() {
  const pending = useRestartLeft();
  const [min, setMin] = useState("5");
  const [msg, setMsg] = useState("");
  const say = async (label: string, args: string[], s: Parameters<typeof runLive>[2]) => runLive(label, args, s);
  const withReason = async (s: Parameters<typeof runLive>[2]) => { if (msg.trim()) await say("Broadcast", ["broadcast", msg.trim()], s); };
  return (
    <Card title="Restart" help={help.restart} id="restart-card" hint="Saves every player and restarts the game server after a countdown."
      status={pending ? <Chip tone="warn">{`${pending.reset ? "World Reset" : pending.stop ? "Stop" : "Restart"} in ${fmtSecs(pending.left)}`}</Chip> : undefined}>
      <Field label="Restart in" htmlFor="rs-min" hint="Whole minutes, up to 1440. 0 restarts at once.">
        <NumberInput id="rs-min" min={0} max={1440} /* cap: input restart delay, up to a day */ placeholder="5" after="minutes" value={min} onChange={(e) => setMin(e.target.value)} />
      </Field>
      <Field label="Reason" htmlFor="rs-why" optional hint="Sent to every player as a broadcast when you press Schedule Restart or Restart Now.">
        <TextInput id="rs-why" value={msg} placeholder="Restarting for this week's update." onChange={(e) => setMsg(e.target.value)} />
      </Field>
      <div className="row">
        <ActionButton kind="primary"
          run={async (s) => {
            const m = min.trim();
            if (!/^\d+$/.test(m)) { toast("Enter whole minutes from 0 to 1440.", true); return; }
            await withReason(s);
            await runLive("Restart", ["restart", "in", m], s);
            void refreshStatus();
          }}>Schedule Restart</ActionButton>
        <ActionButton kind="danger" confirmYes="Restart Now" confirm="Restart the game server now, with no countdown? Everyone is saved and disconnected. The game is back in about 1 minute."
          run={async (s) => {
            await withReason(s);
            await runLive("Restart", ["restart", "now"], s);
            setTimeout(() => void refreshContainer(), 3000);
          }}>Restart Now</ActionButton>
      </div>
      {pending && <div className="row">
        <ActionButton run={async (s) => { await runLive(pending.reset ? "Cancel World Reset" : pending.stop ? "Cancel Stop" : "Cancel Restart", ["restart", "cancel"], s); void refreshStatus(); }}>
          {pending.reset ? "Cancel World Reset" : pending.stop ? "Cancel the Stop" : "Cancel the Restart"}
        </ActionButton>
      </div>}
    </Card>
  );
}

function Maintenance() {
  const { data: st, error, reload, first } = useLoad(() => cliAs(isMaintenance, "maintenance", "status"));
  const [text, setText] = useState("");
  const [allow, setAllow] = useState("");
  const [min, setMin] = useState("5");
  const [shown, setShown] = useState<Maintenance>();
  const due = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const paint = useCallback((m: Maintenance) => {
    setShown(m);
    setText(m.text || "");
    setAllow((m.allow || []).join(", "));
  }, []);
  useEffect(() => { if (st) paint(st); }, [st, paint]);
  // A pending close shows its time: look again just after it passes.
  useEffect(() => {
    clearTimeout(due.current);
    if (shown && !shown.on && shown.closeAt) due.current = setTimeout(() => void reload(), Math.max(0, Date.parse(shown.closeAt) - Date.now()) + 3000);
    return () => clearTimeout(due.current);
  }, [shown, reload]);
  const act = async (done: string, verb: string, arg?: string) => {
    try {
      paint(await cliAs(isMaintenance, "maintenance", verb, ...(arg === undefined ? [] : [arg])));
      toast(done);
      setTimeout(() => void refreshStatus(), 3000);
    } catch (e) {
      toast(errText(e), true);
      void reload();
    }
  };
  const closing = !!shown && !shown.on && !!shown.closeAt;
  // One save path per state (s427 cold read): open, Close the Game saves the text and the accounts; closed or closing, Save Changes does.
  const shut = !!shown?.on || closing;
  const saveBoxes = async (quiet = false): Promise<boolean> => {
    try {
      await cli("maintenance", "text", text.trim() || "clear");
      paint(await cliAs(isMaintenance, "maintenance", "allow", allow.trim() || "clear"));
      if (!quiet) toast("Text and accounts saved.");
      return true;
    } catch (e) { toast(errText(e), true); void reload(); return false; }
  };
  const state = shown ? maintenanceState(shown) : null;
  return (
    <Card loading={first} title="Close the Game" help={help.maintenance} about="closing the game" hint="Keeps players out of the game while you work. Close the Game saves the text and the accounts below, then closes the game. While the game is closed, Save Changes saves them."
      status={shown ? <Chip tone={shown.on ? "bad" : closing ? "warn" : "ok"}>{shown.on ? "Now closed" : closing ? "Closing" : "Now open"}</Chip> : undefined}>
      <ErrorLine text={error} />
      {!error && <p className={`small${state?.quiet ? " muted" : ""}`}>{state?.text ?? "Loading…"}</p>}
      <Field label="Text for Players" htmlFor="mt-text" optional hint="Shows after &quot;The game is down for maintenance.&quot;">
        <TextInput id="mt-text" value={text} maxLength={200} /* cap: input maintenance text length */ placeholder="Back at 6 pm" onChange={(e) => setText(e.target.value)} />
      </Field>
      <Field label="Accounts Allowed In" htmlFor="mt-allow" optional hint="Accounts that may still enter while the game is closed. Leave it blank to let nobody in.">
        <TextInput id="mt-allow" value={allow} placeholder="jane, sysop2" onChange={(e) => setAllow(e.target.value)} />
      </Field>
      {!shut && <Field label="Close in" htmlFor="mt-min" hint="Whole minutes, up to 1440. 0 closes the game at once.">
        <NumberInput id="mt-min" min={0} max={1440} /* cap: input restart delay, up to a day */ placeholder="10" after="minutes" value={min} onChange={(e) => setMin(e.target.value)} />
      </Field>}
      <div className="row">
        {shut ? <Button onClick={() => void saveBoxes()}>Save Changes</Button> : <Button kind="danger" onClick={async () => {
          const m = Number(min);
          if (!Number.isInteger(m) || m < 0 || m > 1440) { toast("Enter whole minutes from 0 to 1440.", true); return; }
          const when = m ? `in ${plural(m, "minute")}` : "now";
          if (!await ask(`Close the game ${when}? Every player is saved and sent back to their character list. Nobody can enter until you open it again.`, { yes: "Close the Game" })) return;
          // Close also saves what is typed in the two boxes, so the players' text and the accounts are right from the first moment.
          if (!await saveBoxes(true)) return;
          await act(m ? `The game closes in ${plural(m, "minute")}.` : "The game is closed.", "on", m ? String(m) : undefined);
        }}>Close the Game</Button>}
        <Button kind="primary" disabled={!shown || (!shown.on && !closing)}
          onClick={() => void act(closing ? "The close is cancelled." : "The game is open.", "off")}>{closing ? "Cancel the Close" : "Open the Game"}</Button>
      </div>
    </Card>
  );
}

interface RatesResult { expMultiplier: number; cashMultiplier: number; dropMultiplier?: number; spawnMultiplier?: number; regenMultiplier?: number; bannerLabel?: string; notice?: string; saved: string[] }
const isRatesResult: Guard<RatesResult> = shape({
  expMultiplier: isNum, cashMultiplier: isNum, dropMultiplier: opt(isNum), spawnMultiplier: opt(isNum), regenMultiplier: opt(isNum), bannerLabel: opt(isStr), notice: opt(isStr), saved: arrOf(isStr),
});

/** SYS-platform-beta/everyday-rates: the `rates` verb's name for each everyday rate (one row on the card, under the one-screen ceiling). */
const EVERYDAY = [
  { key: "dropMultiplier", arg: "drops", label: "Item Drops", short: "Item Drops" },
  { key: "spawnMultiplier", arg: "spawns", label: "Monster Spawns", short: "Monster Spawns" },
  { key: "regenMultiplier", arg: "regen", label: "Health and Mana Regeneration", short: "Regeneration" },
] as const;

/** Every box on the Rates card that the server also holds, with the `rates` verb's name for it. */
const RATE_ARG = { expMultiplier: "exp", cashMultiplier: "coins", dropMultiplier: "drops", spawnMultiplier: "spawns", regenMultiplier: "regen", bannerLabel: "label", notice: "notice" } as const;
type RateBox = keyof typeof RATE_ARG;
const RATE_BOXES = Object.keys(RATE_ARG) as RateBox[];
const NO_RATES: Record<RateBox, string> = { expMultiplier: "", cashMultiplier: "", dropMultiplier: "", spawnMultiplier: "", regenMultiplier: "", bannerLabel: "", notice: "" };
interface RateBoxes { typed: Record<RateBox, string>; server: Record<RateBox, string> }

/** SYS-platform-beta/rates-card-save-wipes-typing: an answer refills the boxes that were saved and those left alone, never text not set yet. */
function refillRates(o: RateBoxes, got: Partial<Record<RateBox, string>>, refill: readonly RateBox[]): RateBoxes {
  const typed = { ...o.typed };
  for (const b of RATE_BOXES) {
    const v = got[b];
    if (v !== undefined && (refill.includes(b) || typed[b] === o.server[b])) typed[b] = v;
  }
  return { typed, server: { ...o.server, ...got } };
}

function Rates() {
  const [now, setNow] = useState("");
  const [boxes, setBoxes] = useState<RateBoxes>({ typed: NO_RATES, server: NO_RATES });
  const { typed, server } = boxes;
  const type = (box: RateBox, v: string) => setBoxes((o) => ({ ...o, typed: { ...o.typed, [box]: v } }));
  const [msg, setMsg] = useState("");
  /** Show the server's answer. `refill`: the boxes this answer replaces even if typed in; any other box keeps text not set yet. */
  const paint = useCallback((result: string, refill: readonly RateBox[]) => {
    const r = parsedAs(result, isRatesResult, "rates");
    if (!r || typeof r.expMultiplier !== "number") return;
    const src = (k: string) => (r.saved.includes(k) ? "set in this console" : "the default");
    let line = `Experience ×${r.expMultiplier}, ${src("expMultiplier")}. Coins ×${r.cashMultiplier}, ${src("cashMultiplier")}.`;
    const got: Partial<Record<RateBox, string>> = { expMultiplier: String(r.expMultiplier), cashMultiplier: String(r.cashMultiplier) };
    const everyday = EVERYDAY.filter((d) => typeof r[d.key] === "number");
    if (everyday.length) line += ` ${everyday.map((d) => `${d.short} ×${r[d.key]}`).join(", ")}.`;
    for (const d of everyday) got[d.key] = String(r[d.key]);
    if (typeof r.bannerLabel === "string") {
      got.bannerLabel = r.bannerLabel;
      line += r.bannerLabel ? ` Banner Text: ${r.bannerLabel}.` : " No banner text.";
    }
    if (typeof r.notice === "string") {
      got.notice = r.notice;
      line += r.notice ? ` Server Notice: ${r.notice}.` : " No server notice.";
    }
    setBoxes((o) => refillRates(o, got, refill));
    setNow(line);
  }, []);
  const load = useCallback(async () => {
    try {
      const r = await cliAs(isQueued, "rates");
      if (!r || r.result === null) { setNow("The game server is not answering."); return; }
      paint(r.result, RATE_BOXES);
    } catch (e) { setNow(errText(e)); }
  }, [paint]);
  useEffect(() => { void load(); }, [load]);
  /** Send a `rates` change: pairs like ["exp", "2", "coins", "default"]. */
  const apply = async (pairs: string[]) => {
    const result = await queued("Rates", "rates", ...pairs);
    if (result === null) return;
    if (!result.startsWith("{")) { toast(`Could not set the rates. ${resultText("rates", result)}`, true); return; }
    paint(result, RATE_BOXES.filter((b) => pairs.some((p, i) => i % 2 === 0 && p === RATE_ARG[b])));
    const r = parsedAs(result, isRatesResult, "rates");
    if (pairs[0] === "label") toast(r?.bannerLabel ? "Banner text set." : "Banner text cleared.");
    else if (pairs[0] === "notice") toast(r?.notice ? "Server notice set." : "Server notice cleared.");
    else toast(`Rates set: ${resultText("rates", result).replace(/^Now /, "")}.`);
    if (msg.trim()) {
      try { await cli("broadcast", msg.trim(), "--wait"); setMsg(""); } catch (e) { toast(`The change is set, but the broadcast failed. ${errText(e)}`, true); }
    }
  };
  return (
    <Card loading={!now} title="Rates" help={help.rates} hint="Multiplies the experience and coins players earn, item drops, monster spawns and regeneration.">
      <p className="small">{now}</p>
      <Field label="Experience" htmlFor="rt-exp" hint="Experience and coins: above 0, up to 1000. 1 is the normal rate.">
        <div className="actions">
          <NumberInput id="rt-exp" min={0.01} max={1000} /* cap: input rate multiplier bounds */ step="any" placeholder="1.5" before="×" value={typed.expMultiplier} onChange={(e) => type("expMultiplier", e.target.value)} />
          <Button onClick={() => void apply(["exp", "default"])}>Reset Experience</Button>
        </div>
      </Field>
      <Field label="Coins" htmlFor="rt-cash">
        <div className="actions">
          <NumberInput id="rt-cash" min={0.01} max={1000} /* cap: input rate multiplier bounds */ step="any" placeholder="2" before="×" value={typed.cashMultiplier} onChange={(e) => type("cashMultiplier", e.target.value)} />
          <Button onClick={() => void apply(["coins", "default"])}>Reset Coins</Button>
        </div>
      </Field>
      <Field label="Item Drops, Monster Spawns and Regeneration" htmlFor="rt-drops" hint="These apply every day. Each one is above 0 and at most 10, and the normal rate is 1.">
        <div className="actions">
          {EVERYDAY.map((d) => (
            <label key={d.key} className="small">{d.short}{" "}
              <NumberInput id={`rt-${d.arg}`} min={0.01} max={10} /* cap: input rate multiplier bounds */ step="any" placeholder="1" before="×" value={typed[d.key]} onChange={(e) => type(d.key, e.target.value)} />
            </label>
          ))}
          <Button onClick={() => void apply(EVERYDAY.flatMap((d) => [d.arg, "default"]))}>Reset These</Button>
        </div>
      </Field>
      <Field label="Broadcast with the New Rates" htmlFor="rt-msg" optional hint="Sent to every player after the next change on this card. Leave it blank to send nothing.">
        <TextInput id="rt-msg" value={msg} maxLength={400} /* cap: input broadcast text length */ placeholder="Double experience until Sunday night." onChange={(e) => setMsg(e.target.value)} />
      </Field>
      <div className="row">
        <Button kind="primary" onClick={async () => {
          const e = typed.expMultiplier.trim(), c = typed.cashMultiplier.trim();
          if (!validRate(e) || !validRate(c)) { toast("Enter experience and coins as a number above 0, up to 1000.", true); return; }
          const ev = EVERYDAY.map((d) => ({ ...d, v: typed[d.key].trim() }));
          if (ev.some((d) => !validEverydayRate(d.v))) { toast("Enter item drops, monster spawns and regeneration as a number above 0, up to 10.", true); return; }
          const others = ev.map((d) => `${d.label.toLowerCase()} ×${d.v}`).join(", ");
          if (!await ask(`Set experience to ×${e}, coins to ×${c}, ${others} for everyone? Every kill from now on pays the new rates. Drops and spawns change as new monsters appear.`, { yes: "Set Rates", kind: "primary" })) return;
          await apply(["exp", e, "coins", c, ...ev.flatMap((d) => [d.arg, d.v])]);
        }}>Set Rates</Button>
        <Button onClick={() => void load()}>Reload</Button>
      </div>
      <h3>Banner and Notice</h3>
      <Field label="Banner Text" htmlFor="rt-label" optional hint={typed.bannerLabel === server.bannerLabel ? "Shown at the top of every player's screen, with each rate that is not ×1." : "Not set yet. Press Set Banner Text."}>
        <div className="actions">
          <TextInput id="rt-label" value={typed.bannerLabel} maxLength={60} /* cap: input banner text length */ placeholder="Double experience weekend" onChange={(e) => type("bannerLabel", e.target.value)} />
          <Button onClick={() => void apply(["label", typed.bannerLabel.trim()])}>Set Banner Text</Button>
          <Button onClick={() => void apply(["label", "default"])}>Clear Banner Text</Button>
        </div>
      </Field>
      <Field label="Server Notice" htmlFor="rt-notice" optional hint={typed.notice === server.notice ? "A standing message. Shows at sign-in and in the game, beside any event, without rates." : "Not set yet. Press Set Server Notice."}>
        <div className="actions">
          <TextInput id="rt-notice" value={typed.notice} maxLength={60} /* cap: input server notice length */ placeholder="Beta: please report bugs" onChange={(e) => type("notice", e.target.value)} />
          <Button onClick={() => void apply(["notice", typed.notice.trim() || "default"])}>Set Server Notice</Button>
          <Button onClick={() => void apply(["notice", "default"])}>Clear Server Notice</Button>
        </div>
      </Field>
    </Card>
  );
}

const evStamp = fmtWhen;
const BOOST_LABEL = { dropMultiplier: "Item Drops", spawnMultiplier: "Monster Spawns", regenMultiplier: "Health and Mana Regeneration" } as const;
const BOOST_HINT = {
  dropMultiplier: "Raises each item's drop chance on monsters that appear while the event runs. 1 changes nothing, 10 is the most.",
  spawnMultiplier: "Monsters come back sooner after a kill and appear more often near players. 1 changes nothing, 10 is the most.",
  regenMultiplier: "Players regain health and mana this many times faster. 1 changes nothing, 10 is the most.",
} as const;

function Events() {
  const [res, setRes] = useState<EventsResult | null>(null);
  const [note, setNote] = useState<string>();
  const [warn, setWarn] = useState(false);
  const [name, setName] = useState("");
  const [exp, setExp] = useState("2");
  const [cash, setCash] = useState("1");
  const [boosts, setBoosts] = useState<BoostForm>(noBoosts);
  const [pick, setPick] = useState("");
  const [form, setForm] = useState<EventForm>(defaultEventForm);
  const [clock, setClock] = useState(() => Date.now());
  // Owner s430 (option F): the tab opens on the list; New Event opens the form below it.
  const [open, setOpen] = useState(false);
  // SYS-platform-beta/console-events-recurring: the series the form is changing (Edit), or null for a new event.
  const [editing, setEditing] = useState<EventSeries | null>(null);
  const set = (p: Partial<EventForm>) => setForm((f) => ({ ...f, ...p }));
  useEffect(() => { const t = setInterval(() => setClock(Date.now()), 15000); return () => clearInterval(t); }, []);
  const load = useCallback(async () => {
    try {
      const r = await cliAs(isQueued, "events", "list");
      if (!r || r.result === null) { setRes(null); setWarn(false); setNote("The game server is not answering."); return; }
      const j = parsedAs(r.result, isEventsResult, "events list");
      if (j && Array.isArray(j.events)) { setRes(j); setNote(undefined); }
    } catch (e) { setRes(null); setWarn(true); setNote(errText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const send = async (verb: string, ...rest: string[]): Promise<boolean> => {
    const result = await queued("Events", "events", verb, ...rest);
    if (result === null) return false;
    if (!result.startsWith("{")) { toast(`The event did not change. ${resultText("events", result)}`, true); return false; }
    const j = parsedAs(result, isEventsResult, "events");
    if (j && Array.isArray(j.events)) { setRes(j); setNote(undefined); }
    return true;
  };
  const end = async (e: EventsResult["events"][number], running: boolean) => {
    const q = running ? `End "${e.name}" now? Players get the notice that it is over.` : `Cancel "${e.name}"? It will not start.`;
    if (!await ask(q, { yes: running ? "End event" : "Cancel event" })) return;
    if (await send("end", String(e.id))) toast(running ? "Event ended." : "Event cancelled.");
  };
  /** The rates and boosts as typed, checked; the words the server takes, or null after a toast. */
  const readRates = (): string[] | null => {
    const e = exp.trim(), c = cash.trim();
    if (!e || !c) { toast("Enter both rates. Use 1 for a rate the event does not change.", true); return null; }
    const b = { ...boosts };
    for (const x of BOOSTS) {
      b[x.key] = b[x.key].trim() || "1";
      if (!validBoost(b[x.key])) { toast(`Item Drops, Monster Spawns and Regeneration must each be from 1 to 10. Check ${x.words}.`, true); return null; }
    }
    return rateArgs(e, c, b);
  };
  const closeForm = () => { setName(""); setBoosts(noBoosts()); setPick(""); setEditing(null); setForm(defaultEventForm()); setOpen(false); };
  /** Pick 2A: a weekly series from the same form; an edit changes it from the next run on (pick 4A). */
  const startSeries = async (n: string, rates: string[]) => {
    const p = planSeries(form, Date.now());
    if (!p.ok) { toast(p.refusal, true); return; }
    const args = seriesArgs(n, p, rates);
    if (editing) {
      const runningNote = editing.run?.state === "running" ? " The run going on now keeps its rates until it ends." : "";
      if (!await ask(`Save changes to "${editing.name}"? They apply from the next run.${runningNote} ${seriesSummary(p)} Times are in ${zoneNow()}.`, { yes: "Save Changes", kind: "primary" })) return;
      if (await send("series-edit", String(editing.id), ...args)) { toast("Repeating event saved."); closeForm(); }
      return;
    }
    if (!await ask(`Start the repeating event "${n}"? ${seriesSummary(p)} Times are in ${zoneNow()}. Players are told when each run starts.`, { yes: "Start Series", kind: "primary" })) return;
    if (await send("series-start", ...args)) { toast("Repeating event saved."); closeForm(); }
  };
  const start = async () => {
    const n = name.trim();
    const w = planEvent(form, Date.now());
    if (!n) { toast("Give the event a name.", true); return; }
    const rates = readRates();
    if (!rates) return;
    if (form.repeat === "weekly") { await startSeries(n, rates); return; }
    if (!w.ok) { toast(w.refusal, true); return; }
    const args = ["start", n, String(w.minutes), ...rates];
    if (w.startIso) args.push("at", w.startIso);
    const when = form.start === "at" ? `at ${fmtWhen(w.startMs)}` : "now";
    const minutes = w.minutes;
    if (!await ask(`Start "${n}" ${when} for ${evLen(minutes * 60000)}? ${eventSummary(w, form.start === "now")} Times are in ${zoneNow()}. Players are told when it starts.`, { yes: "Start Event", kind: "primary" })) return;
    const [verb, ...rest] = args;
    if (await send(verb!, ...rest)) { toast("Event saved."); closeForm(); }
  };
  const editSeries = (x: EventSeries) => {
    setEditing(x);
    setName(x.name);
    setExp(String(x.expMultiplier ?? 1));
    setCash(String(x.cashMultiplier ?? 1));
    setBoosts({ dropMultiplier: String(x.dropMultiplier ?? 1), spawnMultiplier: String(x.spawnMultiplier ?? 1), regenMultiplier: String(x.regenMultiplier ?? 1) });
    setForm({ ...defaultEventForm(), repeat: "weekly", days: x.days, time: clockOf(x.startMinute), ...lastsOf(x.minutes) });
    setPick("");
    setOpen(true);
  };
  /** Pick 4A: Stop Series removes it; a run that is on now is asked about (end it now, or let it finish). */
  const stopSeries = async (x: EventSeries) => {
    if (!await ask(`Stop "${x.name}"? It will not run again.`, { yes: "Stop Series" })) return;
    let how = "finish";
    if (x.run?.state === "running") {
      how = await ask(`"${x.name}" is running now. End It Now, or let it finish? Players get the notice that it is over when it ends.`, { title: "End the run going on now?", yes: "End It Now", no: "Let it finish" }) ? "end" : "finish";
    }
    if (await send("series-stop", String(x.id), how)) { toast(how === "end" ? "Series stopped and its run ended." : "Series stopped."); if (editing?.id === x.id) closeForm(); }
  };
  const endRun = async (x: EventSeries) => {
    if (!x.run) return;
    if (!await ask(`End this run of "${x.name}" now? Players get the notice that it is over. The series runs again next time.`, { yes: "End Run" })) return;
    if (await send("end", String(x.run.id))) toast("Run ended.");
  };
  const savePreset = async () => {
    const n = name.trim();
    if (!n) { toast("Give the event a name.", true); return; }
    const rates = readRates();
    if (!rates) return;
    if (form.repeat === "weekly") {
      // A preset keeps its repeat (pick 2A): the days and start time go with it.
      const p = planSeries(form, Date.now());
      if (!p.ok) { toast(p.refusal, true); return; }
      const [, mins, ...rest] = seriesArgs(n, p, rates);
      if (await send("preset-save", n, mins!, ...rest)) toast("Preset saved.");
      return;
    }
    const w = planEvent(form, Date.now());
    if (!w.ok) { toast(w.refusal, true); return; }
    if (await send("preset-save", n, String(w.minutes), ...rates)) toast("Preset saved.");
  };
  const fromPreset = (id: string) => {
    setPick(id);
    const p = (res?.presets ?? []).find((x) => String(x.id) === id);
    if (!p) return;
    setName(p.name);
    setExp(String(p.expMultiplier ?? 1));
    setCash(String(p.cashMultiplier ?? 1));
    setBoosts({ dropMultiplier: String(p.dropMultiplier ?? 1), spawnMultiplier: String(p.spawnMultiplier ?? 1), regenMultiplier: String(p.regenMultiplier ?? 1) });
    const days = p.repeatDays === undefined ? [] : [0, 1, 2, 3, 4, 5, 6].filter((d) => p.repeatDays! & (1 << d));
    set({ end: "after", ...lastsOf(p.minutes), ...(p.startMinute === undefined ? { repeat: editing ? "weekly" : "none" } : { repeat: "weekly", days, time: clockOf(p.startMinute) }) });
  };
  const dropPreset = async (p: EventPreset) => {
    if (!await ask(`Delete the preset "${p.name}"? Events already planned are not changed.`, { yes: "Delete Preset" })) return;
    if (await send("preset-delete", String(p.id))) { toast("Preset deleted."); if (pick === String(p.id)) setPick(""); }
  };
  const nowMs = res?.now ?? Date.now();
  // Pick 3A: a series' run shows on its series row, not as an event of its own; ended runs go under Recent Events.
  const live = (res?.events ?? []).filter((e) => e.state !== "ended" && e.seriesId == null);
  const series = res?.series ?? [];
  const weekly = form.repeat === "weekly";
  const splan = planSeries(form, clock);
  const done = (res?.events ?? []).filter((e) => e.state === "ended");
  const paying = res ? payingLine(res) : null;
  const plan = planEvent(form, clock);
  const hits = plan.ok ? overlapping(res?.events ?? [], plan) : [];
  const notes = overlapNotes(hits, Number(exp) || 1, Number(cash) || 1, {
    dropMultiplier: Number(boosts.dropMultiplier) || 1, spawnMultiplier: Number(boosts.spawnMultiplier) || 1, regenMultiplier: Number(boosts.regenMultiplier) || 1,
  });
  const presets = res?.presets ?? [];
  const lastsInput = (label: string) => (
    <>
      <NumberInput aria-label={label} min={1} /* cap: input event length lower bound */ step="any" placeholder="1" style={{ width: "6em" }} value={form.lasts} onChange={(e) => set({ lasts: e.target.value })} />
      <Select aria-label={`${label} unit`} value={form.unit} onChange={(e) => set({ unit: e.target.value as LengthUnit })}>
        {LENGTH_UNITS.map((u) => <option key={u.unit} value={u.unit}>{u.label}</option>)}
      </Select>
    </>
  );
  return (
    <Card loading={res === null && !note} title="Events" help={help.events} hint="Raises experience, coins, drops, spawns or regeneration for a limited time." id="ev-card">
      <div className="ev-list">
        {note && <p className={warn ? "warntext" : "muted"}>{note}</p>}
        {res && !live.length && !series.length && !done.length && <p className="muted">There are no events. Press New Event to plan one.</p>}
        {res && !live.length && !series.length && done.length > 0 && <p className="muted">No event is running or planned.</p>}
        {paying && <p className="small">{paying}</p>}
        {live.map((e) => {
          const running = e.state === "running";
          return (
            <div className="row ev-row" key={e.id}>
              <div className="ev-main">
                <div><b>{e.name}</b> <span className={running ? "tag" : "muted"}>{running ? "Running" : "Upcoming"}</span></div>
                <div className="small">{evWhat(e) || "No change"}</div>
                <div className="muted small">{`${evStamp(e.startAt)} to ${evStamp(e.endAt)}. ${eventWhen(e, nowMs)}.`}</div>
              </div>
              <Button kind="danger" onClick={() => void end(e, running)}>{running ? "End Now" : "Cancel"}</Button>
            </div>
          );
        })}
        {series.map((x) => {
          const running = x.run?.state === "running";
          return (
            <div className="row ev-row" key={`s${x.id}`} data-testid="ev-series">
              <div className="ev-main">
                <div><b>{x.name}</b> {running && <span className="tag">Running</span>} <span className="muted">Repeats</span></div>
                <div className="small">{evWhat(x) || "No change"}</div>
                <div className="muted small">{seriesLine(x, nowMs)}</div>
              </div>
              <div className="row">
                <Button onClick={() => editSeries(x)}>Edit</Button>
                {running && <Button kind="danger" onClick={() => void endRun(x)}>End Now</Button>}
                <Button kind="danger" onClick={() => void stopSeries(x)}>Stop Series</Button>
              </div>
            </div>
          );
        })}
        {done.length > 0 && <h3 className="muted small">Recent Events</h3>}
        {done.map((e) => (
          <div className="muted small ev-done" key={e.id}>{`${e.name}: ${evWhat(e) || "no change"}. ${evStamp(e.startAt)} to ${evStamp(e.endAt)}.`}</div>
        ))}
        {(live.length > 0 || series.length > 0 || done.length > 0) && <ZoneNote />}
        {presets.length > 0 && <h3 className="muted small">Presets</h3>}
        {presets.map((p) => (
          <div className="row ev-row" key={p.id} data-testid="ev-preset">
            <div className="ev-main">
              <div><b>{p.name}</b></div>
              <div className="small">{evWhat(p) || "No change"}</div>
              <div className="muted small">{p.repeatDays !== undefined && p.startMinute !== undefined
                ? `Every ${seriesDays([0, 1, 2, 3, 4, 5, 6].filter((d) => p.repeatDays! & (1 << d)))}, ${clockOf(p.startMinute)} for ${presetLength(p.minutes)}.`
                : `Lasts ${presetLength(p.minutes)}.`}</div>
            </div>
            <Button kind="danger" aria-label={`Delete Preset ${p.name}`} onClick={() => void dropPreset(p)}>Delete</Button>
          </div>
        ))}
      </div>
      {open ? (
        <div className="ev-form" id="ev-form">
          <h3>{editing ? `Change "${editing.name}"` : "New Event"}</h3>
        {presets.length > 0 && !editing && (
          <Field label="Start from a Preset" htmlFor="ev-preset" hint="Fills the name, the rates and the length. You can still change them.">
            <Select id="ev-preset" value={pick} onChange={(e) => fromPreset(e.target.value)}>
              <option value="">Choose a Preset</option>
              {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Event Name" htmlFor="ev-name" hint="Shows as the banner while the event runs. Banner Text on the Rates tab shows instead, if set.">
          <TextInput id="ev-name" value={name} maxLength={60} /* cap: input event name length */ placeholder="Double experience weekend" onChange={(e) => setName(e.target.value)} />
        </Field>
        <h4 className="ev-sub">What the Event Changes</h4>
        <Field label="Event Experience" htmlFor="ev-exp" hint="Multiplies the rate on the Rates tab while the event runs. 1 leaves it as it is.">
          <NumberInput id="ev-exp" min={0.01} max={1000} /* cap: input rate multiplier bounds */ step="any" placeholder="2" before="×" value={exp} onChange={(e) => setExp(e.target.value)} />
        </Field>
        <Field label="Event Coins" htmlFor="ev-cash" hint="Multiplies the rate on the Rates tab while the event runs. 1 leaves it as it is.">
          <NumberInput id="ev-cash" min={0.01} max={1000} /* cap: input rate multiplier bounds */ step="any" placeholder="1" before="×" value={cash} onChange={(e) => setCash(e.target.value)} />
        </Field>
        {BOOSTS.map((b) => (
          <Field key={b.key} label={BOOST_LABEL[b.key]} htmlFor={`ev-${b.key}`} hint={BOOST_HINT[b.key]}>
            <NumberInput id={`ev-${b.key}`} min={1} max={10} /* cap: input rate multiplier bounds */ step="any" placeholder="1" before="×" value={boosts[b.key]}
              onChange={(e) => setBoosts((x) => ({ ...x, [b.key]: e.target.value }))} />
          </Field>
        ))}
        <h4 className="ev-sub">When</h4>
        <Field label="Repeat" htmlFor="ev-repeat" hint={weekly ? "Runs every week on the days you tick, until you stop it." : undefined}>
          <Select id="ev-repeat" value={form.repeat} disabled={!!editing} onChange={(e) => set({ repeat: e.target.value as EventForm["repeat"] })}>
            <option value="none">Does Not Repeat</option>
            <option value="weekly">Every Week</option>
          </Select>
        </Field>
        {weekly ? (
          <>
            <Field label="On">
              <div className="row" role="group" aria-label="Days">
                {WEEK_ORDER.map((d) => (
                  <label key={d}><input type="checkbox" checked={form.days.includes(d)}
                    onChange={(e) => set({ days: e.target.checked ? [...form.days, d] : form.days.filter((x) => x !== d) })} /> {DAY_NAMES[d]!.slice(0, 3)}</label>
                ))}
              </div>
            </Field>
            <Field label="Start" htmlFor="ev-time" hint="A time of day in the console's time zone.">
              <input id="ev-time" type="time" className="in" style={{ width: "auto" }} value={form.time} onChange={(e) => set({ time: e.target.value })} />
            </Field>
            <Field label="Lasts" hint="The length of each run, up to 30 days. For a weekend event, tick Saturday and set Lasts to 2 days.">
              <div className="row">{lastsInput("Lasts")}</div>
            </Field>
            <ZoneNote lead="Times are in" />
            <p className={splan.ok ? "small" : "warntext"} data-testid="ev-summary">{splan.ok ? seriesSummary(splan) : splan.refusal}</p>
          </>
        ) : (<>
        <Field label="Start" hint={form.start === "at" ? "A date and time in the console's time zone, up to a year ahead." : undefined}>
          <div className="row" role="radiogroup" aria-label="Start">
          <label><input type="radio" name="ev-start" checked={form.start === "now"} onChange={() => set({ start: "now" })} /> Now</label>
          <label><input type="radio" name="ev-start" checked={form.start === "at"} onChange={() => set({ start: "at" })} /> At</label>
          {form.start === "at" && <input type="datetime-local" className="in" style={{ width: "auto" }} aria-label="Start date and time" value={form.startAt}
            onChange={(e) => set({ startAt: e.target.value })} />}
          </div>
        </Field>
        <Field label="End" hint={form.end === "at" ? "A date and time in the console's time zone. An event lasts 1 minute to 30 days." : "How long the event runs, from its start."}>
          <div className="row" role="radiogroup" aria-label="End">
          <label><input type="radio" name="ev-end" checked={form.end === "after"} onChange={() => set({ end: "after" })} /> After</label>
          <label><input type="radio" name="ev-end" checked={form.end === "at"} onChange={() => set({ end: "at" })} /> At</label>
          {form.end === "after"
            ? lastsInput("Length")
            : <input type="datetime-local" className="in" style={{ width: "auto" }} aria-label="End date and time" value={form.endAt}
                onChange={(e) => set({ endAt: e.target.value })} />}
          </div>
        </Field>
        {(form.start === "at" || form.end === "at") && <ZoneNote lead="Dates and times are in" />}
        <p className={plan.ok ? "small" : "warntext"} data-testid="ev-summary">{plan.ok ? eventSummary(plan, form.start === "now") : plan.refusal}</p>
        {notes.map((t) => <p className="small" key={t} data-testid="ev-overlap">{t}</p>)}
        </>)}
        <div className="row">
          <ActionButton kind="primary" run={start} disabled={weekly ? !splan.ok : !plan.ok}>{editing ? "Save Changes" : weekly ? "Start Series" : "Start Event"}</ActionButton>
          {!editing && <ActionButton run={savePreset} disabled={weekly ? !splan.ok : !plan.ok}>Save as Preset</ActionButton>}
          <Button onClick={closeForm}>Cancel</Button>
        </div>
        </div>
      ) : (
        <div className="row">
          <Button kind="primary" onClick={() => setOpen(true)}>New Event</Button>
          <Button onClick={() => void load()}>Reload</Button>
        </div>
      )}
    </Card>
  );
}

/** Live ops' tabs; the slug is the route under /game/live-ops. */
export const LIVE_OPS_TABS: TabDef[] = [
  { slug: "broadcast", title: "Broadcast" },
  { slug: "restart", title: "Restart" },
  { slug: "close", title: "Close the Game" },
  { slug: "rates", title: "Rates" },
  { slug: "events", title: "Events" },
];

export default function LiveOps({ sub }: { sub?: string }) {
  useEffect(() => { void refreshStatus(); }, []);
  return (
    <Page title="Live Ops" hint="Talk to players, restart or close the game, and change the rates.">
      <PageTabs base="/game/live-ops" tabs={LIVE_OPS_TABS} sub={sub} label="Live Ops">
        {(tab) => tab === "restart" ? <Restart /> : tab === "close" ? <Maintenance /> : tab === "rates" ? <Rates /> : tab === "events" ? <Events /> : <Broadcast />}
      </PageTabs>
    </Page>
  );
}
