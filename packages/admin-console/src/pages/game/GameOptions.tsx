// Game > Game options (old Settings tab, "Game Options" card): the original game's own settings, grouped by topic,
// each with Set Value / Use Default; and the coin sweep (the utility's sweep, now, with the options above). Then the read-only
// World card (SYS-platform-beta/editor-world-card-console): the installed world's anchor rooms and map rule.
import { useEffect, useState } from "react";
import { api, cliAs, errText } from "../../lib/api";
import { arrOf, isNum, isQueued, opt, parsedAs, shape } from "../../lib/reply";
import { isWorldCardReply, worldFacts, worldSourceLine, type WorldCardData } from "../../lib/world-card";
import { runLive, type Say } from "../../lib/actions";
import { plural } from "../../lib/format";
import { applyOption, groupOptions, isGameOption, optionWords, type GameOption } from "../../lib/server-options";
import { choiceWords, keepOptionTitles, resultText } from "../../lib/words";
import { optionRowId } from "../../lib/option-search";
import { WorldsCard } from "./Worlds";
import { Field, ask, ActionButton, Button, Card, ErrorLine, NumberInput, Page, Select, Skeleton, TextInput, toast, type HelpEntry } from "../../kit";

export const help = {
  options: {
    guide: "game-options",
    what: <>
      <p>These are the game's own settings, and they change how the game plays for everyone. Click a topic to open or close it.</p>
      <p>The small line under each option is the game's own description, with its default and the values allowed. A value in amber is not the default.</p>
      <p><b><i>Set Value</i></b> applies a change at once, and it stays after a restart. <b><i>Use Default</i></b> puts back the default value.</p>
      <p>A few options, such as HP at Death, are loaded only when the game server starts. They carry the tag <b><i>Used after a restart</i></b>: <b><i>Set Value</i></b> saves the change at once, and the game uses it from the next restart. Until then the row shows the value still in use.</p>
      <p>A topic's heading counts its options that are not at their default, and names them.</p>
      <p>Some option names need explaining. PvP means players fighting each other. <b><i>PvP Level Difference</i></b> is the largest level gap between two players who may fight, and -1 allows no PvP. <b><i>Extra Levels Before Training</i></b> is the number of levels a character can earn without visiting the trainer. Past that, kills give no more experience until the character trains.</p>
      <p>Players are not told about a change on their own. Type a line in <b><i>Broadcast with the Next Change</i></b> and it goes to every player with the next value you save, and then the box empties.</p>
      <p><b><i>Run the Coin Sweep Now</i></b> deletes coins lying on the floor in every room, but coins that players carry are safe. Three options under Cleanup and Coin Sweep go with it. <b><i>Sweep Coins Up to</i></b> picks the coins it takes. Each choice takes that coin and every cheaper one, so silver takes copper and silver. The choice <i>none</i> takes no coins. The last choice, <i>user defined</i>, takes every coin, runic too. <b><i>Sweep Gang Houses</i></b> sweeps gang houses as well. <b><i>Sweep in Nightly Cleanup</i></b> runs the same sweep every night.</p>
    </>,
  },
  world: {
    guide: "world-card",
    what: <>
      <p>The rooms and maps this world is built around: where new characters start, where characters return after a death, where items left after a death go, where tournament play starts, and which maps players can reach.</p>
      <p>The card only shows them, because the world's author sets them in the world's data and the game server reads them when it starts.</p>
      <p>A world that sets none of them uses the game's default rooms. A row marked as the default room means this world does not set that room, so the game uses its default.</p>
    </>,
    blankTitle: "If Not Set Up",
    blank: <p>The card says so when there is no game data yet. Install the game data first.</p>,
    trouble: <p>A room shown as <b><i>No such room</i></b> is missing from this world. The game server will not start with it. Ask the world's author to fix the world's data.</p>,
  },
} satisfies Record<string, HelpEntry>;

/** Sections the sysop has folded (kept while the page stays loaded). */
const folded = new Set<string>();

function Row({ o, onChange, broadcast }: { o: GameOption; onChange: (result: string) => void; broadcast: string }) {
  const asText = (v: unknown) => (typeof o.default === "boolean" ? (v ? "yes" : "no") : String(v));
  const [raw, setRaw] = useState(asText(o.value));
  useEffect(() => setRaw(asText(o.value)), [o.value]); // eslint-disable-line react-hooks/exhaustive-deps
  const id = `op-in-${o.name}`;
  const change = async (say: Say, value: string) => {
    const result = await applyOption(o, value);
    if (result === null) return;
    onChange(result);
    if (broadcast.trim()) await runLive("Broadcast", ["broadcast", broadcast.trim()], say);
  };
  const changed = o.value !== o.default;
  return (
    <div className="opt" id={optionRowId(o.name)} title={`Original option name: ${o.name}`}>
      <div className="opt-head">
        <label className="opt-title" htmlFor={id}>
          {o.title ?? o.label}
          {o.restartOnly && <> <span className="badge" title="Set Value saves at once. The game uses the new value from the next restart of the game server.">Used after a restart</span></>}
        </label>
        <div className="small muted">
          {`${o.label.replace(/\.$/, "")}. Default: ${optionWords(o, o.default).replace(/\.$/, "")}.${o.range ? ` Allowed: ${o.range[0]} to ${o.range[1]}.` : ""}`}
        </div>
      </div>
      <div className={`opt-val${changed ? " changed" : ""}`} title={changed ? "Not the default" : undefined}>
        {optionWords(o, o.value)}
        {o.inForce !== undefined && <div className="small muted">{`In use until restart: ${optionWords(o, o.inForce)}`}</div>}
      </div>
      <div className="opt-ctl">
        {typeof o.default === "boolean"
          ? <Select id={id} value={raw} onChange={(e) => setRaw(e.target.value)}><option value="yes">Yes</option><option value="no">No</option></Select>
          : Array.isArray(o.choices)
            ? <Select id={id} value={raw} onChange={(e) => setRaw(e.target.value)}>
              {o.choices.map((c, i) => <option key={c} value={String(i + 1)}>{choiceWords(c)}</option>)}
            </Select>
            : typeof o.default === "string"
              ? <TextInput id={id} value={raw} placeholder={o.default} onChange={(e) => setRaw(e.target.value)} />
              : <NumberInput id={id} step={1} min={o.range?.[0]} max={o.range?.[1]} /* cap: engineering the option's own range, from the game options list */ placeholder={String(o.default)} value={raw} onChange={(e) => setRaw(e.target.value)} />}
        <ActionButton run={(say) => change(say, raw.trim())}>Set Value</ActionButton>
        <ActionButton disabled={!changed} run={(say) => change(say, "default")}>Use Default</ActionButton>
      </div>
    </div>
  );
}

/** Titles of the options in a topic that are not at their default: up to 3, then a count of the rest. */
function names(opts: GameOption[]): string {
  const t = opts.filter((o) => o.value !== o.default).map((o) => o.title ?? o.label);
  return t.length > 3 ? `${t.slice(0, 3).join(", ")}, and ${t.length - 3} more` : t.join(", ");
}

function OptionsCard() {
  const [options, setOptions] = useState<GameOption[] | null>(null);
  const [note, setNote] = useState<string>();
  const [msg, setMsg] = useState("");
  const [, bump] = useState(0);
  const paint = (result: string) => {
    const r = parsedAs(result, shape({ options: opt(arrOf(isGameOption)) }), "options");
    if (!r || !r.options) return;
    keepOptionTitles(r.options);
    setOptions(r.options);
    setNote(undefined);
  };
  const load = async () => {
    try {
      const r = await cliAs(isQueued, "options");
      if (!r || r.result === null) { setNote("The game server is not answering."); return; }
      paint(r.result);
    } catch (e) { setNote(errText(e)); }
  };
  useEffect(() => { void load(); }, []);
  const sweep = async () => {
    if (!await ask("Sweep the coins off the floor of every room now, as the coin sweep options say? The swept coins are deleted for good.", { yes: "Run the Coin Sweep" })) return;
    let result: string | null | undefined;
    try {
      result = (await cliAs(isQueued, "world", "coin-sweep"))?.result;
    } catch (e) { toast(`Could not run the coin sweep. ${errText(e)}`, true); return; }
    if (result === null || result === undefined) { toast("Coin sweep: the game server has not carried out the request yet. Check on Server › Updates that the game server is running.", true); return; }
    if (!result.startsWith("{")) { toast(`Could not run the coin sweep. ${resultText("coin-sweep", result)}`, true); return; }
    const t = parsedAs(result, shape({ rooms: isNum, coins: shape({ copper: isNum, silver: isNum, gold: isNum, platinum: isNum, runic: isNum }) }), "world coin-sweep");
    if (!t) { toast(`Could not run the coin sweep. ${resultText("coin-sweep", result)}`, true); return; }
    const c = t.coins;
    toast(`Coins swept from ${plural(t.rooms, "room")}. Took ${c.copper} copper, ${c.silver} silver, ${c.gold} gold, ${c.platinum} platinum, and ${c.runic} runic.`);
  };
  return (
    <Card title="Game Options" help={help.options} hint="Changes how the game plays for everyone.">
      <Field label="Broadcast with the Next Change" htmlFor="go-msg" optional hint="Sent to every player with the next value you save, then cleared.">
        <TextInput id="go-msg" value={msg} maxLength={400} /* cap: input broadcast text length */ placeholder="Game options changed today. Ask a sysop for details." onChange={(e) => setMsg(e.target.value)} />
      </Field>
      <div>
        <ErrorLine text={note} />
        {!options && !note && <Skeleton />}
        {options && groupOptions(options).map(([g, opts]) => {
          const changed = opts.filter((o) => o.value !== o.default).length;
          return (
            <details key={g} className="opt-group" open={!folded.has(g)}
              onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) folded.delete(g); else folded.add(g); bump((n) => n + 1); }}>
              <summary>{g}{changed > 0 && <> <span className="badge">{`${changed} not at default: ${names(opts)}`}</span></>}</summary>
              {opts.map((o) => <Row key={o.name} o={o} broadcast={msg} onChange={(r) => { paint(r); setMsg(""); }} />)}
            </details>
          );
        })}
      </div>
      <p className="small muted">The coin sweep follows the options under Cleanup and Coin Sweep.</p>
      <div className="row">
        <Button onClick={() => void load()}>Reload</Button>
        <Button onClick={() => void sweep()}>Run the Coin Sweep Now</Button>
      </div>
    </Card>
  );
}

function WorldCard() {
  const [card, setCard] = useState<WorldCardData | { configured: false } | null>(null);
  const [note, setNote] = useState<string>();
  const load = async () => {
    try { setCard(await api(isWorldCardReply, "/api/world")); setNote(undefined); } catch (e) { setNote(errText(e)); }
  };
  useEffect(() => { void load(); }, []);
  return (
    <Card title="World" help={help.world} hint="The rooms and maps this world is built around. Read only.">
      <ErrorLine text={note} />
      {!card && !note && <Skeleton />}
      {card && !card.configured && <p className="muted">There is no game data yet, so there is no world to show.</p>}
      {card?.configured && card.error && <ErrorLine text={`The world's data has a mistake, and the game server will not start with it. ${card.error}`} />}
      {card?.configured && !card.error && <>
        <dl className="facts">
          {worldFacts(card).map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd className={f.warn ? "warntext" : undefined}>{f.value}{f.note && <div className="small muted">{f.note}</div>}</dd>
            </div>
          ))}
        </dl>
        <p className="small muted">{worldSourceLine(card)}</p>
      </>}
      <div className="row"><Button onClick={() => void load()}>Reload</Button></div>
    </Card>
  );
}

export default function GameOptions() {
  return (
    <Page title="Game Options" hint="The game's own settings, the coin sweep, the world's rooms, and the worlds on this server.">
      <OptionsCard />
      <WorldCard />
      <WorldsCard />
    </Page>
  );
}
