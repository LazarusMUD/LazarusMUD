// Players › Accounts (SYS-platform-beta/console-accounts-master-detail): the account list on the left, the open account on
// the right (Overview / Characters / Sign-ins / Moderation / Delete tabs), then Pending deletions and Locked-out sign-ins. The open account is
// the route (#/players/accounts/<name>). Every verb is the old console's; the confirms that used prompt() are in-page forms.
import { useEffect, useState } from "react";
import { useLoad } from "../../app/useLoad";
import { runLive, type Say } from "../../lib/actions";
import { cli, cliAs, errText } from "../../lib/api";
import { arrOf, either, isBool, isNum, isStr, nul, opt, optNul, parsedAs, shape, type Guard } from "../../lib/reply";
import { go } from "../../app/router";
import { ask, ActionButton, Button, Card, Chip, ConfirmTyped, eg, Field, Grid, Icon, InputField, NumberInput, Page, Select, Skeleton, Sub, TextInput, toast, ZoneNote, type HelpEntry } from "../../kit";
import { fmtDay, fmtTime, plural, sortTime, timeMs } from "../../lib/format";
import { fmtIn } from "../../lib/zone";
import { banDaysError, muteDaysError, cliJsonAs, parseBanDays, queuedText, words } from "../../lib/players-api";
import {
  accountFacts, accountSummary, botNote, charLine, charSaveLine, groupAccounts, groupLogins, headlineChar, hpWords, routeAccount, statusTags, timesByDay,
  isAccountDetail, isAccountRows, type Account, type AccountDetail, type AccountRow, type CharDetail, type IpGroup,
} from "../../lib/players-accounts";
import { onlineByAccount, refreshStatus, useShared } from "../../lib/store";
import { resultText } from "../../lib/words";
import { RowTable, toastSay } from "./parts";
import { TestTools } from "./TestTools";

export const help = {
  accounts: {
    guide: "account-list",
    what: <>
      <p>Every player account on this server. Bots are not listed here; they are on the Bots page.</p>
      <p>Type an account or character name to find one, and the list narrows as you type. Leave the box blank to list them all. <b><i>Reload</i></b> loads the list again, and clicking a row opens it.</p>
      <p>Each row shows how many characters the account has and how many are online, and a green dot means one is online.</p>
      <p>An open account has five tabs:</p>
      <ul>
        <li>Overview lists its facts.</li>
        <li>Characters has one block for each character, with its own tools.</li>
        <li>Sign-ins lists the IP addresses and devices the account signed in from.</li>
        <li>Moderation holds the ban, mute, password, and email tools.</li>
        <li>Delete wipes the characters or erases the account.</li>
      </ul>
      <p>Wiping or deleting asks you to type the name first, and neither can be undone.</p>
    </>,
  },
  detail: {
    guide: "account-detail",
    what: <>
      <p>This shows the account you opened. Once you pick an account from the list, its tabs and buttons show below it. Its name is in the address of this page, so you can bookmark it or use Back.</p>
      <p>The line under the name shows the character that is online, or the one saved last if none is.</p>
      <p><b><i>Disconnect</i></b> drops the player's connection now, and they can sign straight back in. <b><i>Sign Out Everywhere</i></b>, on the Sign-ins tab, also forgets every device they stayed signed in on, so they must type their password again.</p>
      <p>The Characters tab acts on one character at a time. Each character has its own block of buttons, and a button changes only the character in its block.</p>
      <p><b><i>Save Change</i></b> sets level, experience, lives, hit points, or coins. The change applies at once if the character is online, or goes on the saved character if it is offline. Lives can be 1 to 9, the most the game allows, and hit points are capped at the maximum. <b><i>Heal to Full</i></b> also stands a downed character back up, with full hit points. Setting hit points to 0 knocks an online character down, as a blow would, and takes them out of their party.</p>
      <p>A <b><i>Save Change</i></b> or <b><i>Heal to Full</i></b> marks the character as edited, and players can see the mark in two places. A player who looks at the character sees <b><i>Immortal</i></b> after its name, which is the game's word for an edited character. The game's player list and ranking board show <b><i>EDITED</i></b> beside its name. The mark stays until the player starts a new character.</p>
      <p><b><i>Test Tools</i></b> opens five more tools for a character:</p>
      <ul>
        <li>Move puts it in another room.</li>
        <li>Items gives it any item in the game.</li>
        <li>Spells teaches it any spell.</li>
        <li>Stats sets its mana, evil points and six stats, and lists its abilities.</li>
        <li>Monster spawns a monster in a room.</li>
      </ul>
      <p>Giving an item, teaching a spell, or saving stats marks the character as edited, but moving it or spawning a monster does not. Use them on your own test characters.</p>
      <p><b><i>TOPTEN</i></b> is the game's ranking board of the highest-ranked characters, which players see by typing <code>top</code> in the game. <b><i>Hide from TOPTEN</i></b> keeps a character off that board without marking it as edited, so use it for your own test characters.</p>
      <p>You can rename only an offline character, so disconnect it first if it is online.</p>
      <p><b><i>Mute Account</i></b>, on the Moderation tab, stops the player's chat on all their characters but they can still play. When they try to talk, the game tells them when the mute ends. They can still send you requests and reports.</p>
      <p><b><i>Reset Password</i></b>, on the Moderation tab, shows a temporary password once. It signs the player out everywhere, and their recovery code stops working.</p>
      <p>Wiping or deleting asks you to type the name first, and neither can be undone.</p>
    </>,
  },
  deletions: {
    guide: "pending-deletions",
    what: <>
      <p>A player can ask to delete their account. Each request waits here for 7 days, and then the server erases the account and all its characters.</p>
      <p>This list shows who is waiting and when each account goes.</p>
      <p><b><i>Erase Now, for Good</i></b> erases the account at once, without the wait. It cannot be undone.</p>
    </>,
    trouble: <p>If an erase fails, the row says why. The server tries again by itself a few times, then stops. To try again, press <b><i>Erase Now, for Good</i></b>.</p>,
  },
  lockouts: {
    guide: "locked-out-sign-ins",
    what: <>
      <p>The lockout slows down anyone guessing passwords.</p>
      <p>An IP address is locked out after five wrong passwords within 15 minutes. The lock ends 15 minutes after the first of those five wrong passwords.</p>
      <p>An account is locked out after 30 wrong passwords within an hour, from any IP addresses.</p>
      <p>For a newer (IPv6) address, the lockout covers the whole home or office network the address belongs to. That is why its row shows a shortened address ending in ::.</p>
      <p>The player is told how many minutes are left. <b><i>Unlock</i></b> lets them try again now.</p>
      <p>Unlock only a player you trust, because someone may be guessing their password.</p>
    </>,
  },
} satisfies Record<string, HelpEntry>;

// ---- one character of the open account -------------------------------------------------------------------------------

/** Set level, experience, lives, hp or coins of one character, heal it, and show or hide it on TOPTEN. Acts on `c`, the character this block shows. */
function EditCharacter({ c, row, after }: { c: CharDetail; row: AccountRow | undefined; after: () => void }) {
  const [field, setField] = useState("level");
  const [denom, setDenom] = useState("platinum");
  const [value, setValue] = useState("");
  const status = useShared((s) => s.status);
  const hp = hpWords(status?.players.find((p) => p.name === c.name) as { hp?: number; maxHp?: number } | undefined);
  const hidden = !!row?.no_topten;
  return (
    <div className="inline-form col">
      <div className="actions">
        Set
        <Select aria-label={`Field for ${c.name}`} value={field} onChange={(e) => setField(e.target.value)}>
          {([["level", "Level"], ["exp", "Experience"], ["lives", "Lives"], ["hp", "Hit points"], ["coins", "Coins"]] as const).map(([f, t]) => <option key={f} value={f}>{t}</option>)}
        </Select>
        {field === "coins" && (
          <Select aria-label={`Coin type for ${c.name}`} value={denom} onChange={(e) => setDenom(e.target.value)}>
            {["copper", "silver", "gold", "platinum", "runic"].map((x) => <option key={x} value={x}>{x}</option>)}
          </Select>
        )}
        to
        <NumberInput min={field === "lives" ? 1 : 0} max={field === "lives" ? 9 : undefined} /* cap: input amount to set; lives 1 to 9 */ placeholder={field === "lives" ? "9" : "500"} aria-label={`Amount for ${c.name}`} value={value} onChange={(e) => setValue(e.target.value)} />
        <ActionButton kind="primary" label={`Save change to ${c.name}`} run={async (say) => {
          const v = value.trim();
          if (!/^\d+$/.test(v)) return say("Enter a whole number, like 500.", "err");
          if (field === "lives" && (Number(v) < 1 || Number(v) > 9)) return say("Lives can be 1 to 9.", "err");
          await runLive(`Set ${({ level: "Level", exp: "Experience", lives: "Lives", hp: "Hit Points", coins: "Coins" } as Record<string, string>)[field] ?? field}`, ["set", c.name, field, ...(field === "coins" ? [denom] : []), v], say);
          after();
        }}>Save Change</ActionButton>
      </div>
      <div className="actions">
        <span className={hp.downed ? "tag" : "muted"}>{hp.text}</span>
        <ActionButton label={`Heal to Full: ${c.name}`} run={async (say) => { await runLive("Heal", ["set", c.name, "hp", "full"], say); after(); }}>Heal to Full</ActionButton>
        <span className="muted small">{row?.immortal ? "Marked as edited" : "Marks the character as edited"}</span>
      </div>
      <div className="actions">
        TOPTEN board: {hidden ? "hidden" : "listed"}
        <ActionButton label={`${hidden ? "Show on" : "Hide from"} TOPTEN: ${c.name}`} run={async (say) => {
          await runLive(hidden ? "Show on TOPTEN" : "Hide from TOPTEN", ["set", c.name, "topten", hidden ? "show" : "hide"], say);
          after();
        }}>{hidden ? "Show on TOPTEN" : "Hide from TOPTEN"}</ActionButton>
      </div>
      {row?.immortal ? <p className="small">Players see "Immortal" when they look at it, and EDITED on the player list and rankings. The mark stays until the player starts a new character.</p> : null}
    </div>
  );
}

/**
 * A character with its actions. The rename form's draft lives here, so a repaint after an action, or a refused rename,
 * never loses the typed name or closes the form (SYS-platform-beta/admin-rename-form-keep).
 */
function CharRow({ c, row, online, after }: { c: CharDetail; row: AccountRow | undefined; online: boolean; after: () => void }) {
  const [open, setOpen] = useState(false);
  const [given, setGiven] = useState("");
  const [family, setFamily] = useState("");
  const [reply, setReply] = useState("");
  return (
    <div className="charbox charcard">
      <div className="charrow">
        <div className="who">
          <b>{c.name}</b> {online ? <span className="dot" title="Online" /> : <span className="muted small">offline</span>}
          <div className="muted small">{charSaveLine(c, row, fmtTime)}</div>
          <div className="muted small">{charLine(c)}</div>
        </div>
        <ActionButton disabled={!online} label={`Disconnect Character ${c.name}`} run={async (say) => { await runLive("Disconnect", ["kick-char", c.name], say); after(); }}>Disconnect Character</ActionButton>
        <Button onClick={() => setOpen(!open)}>Rename Character</Button>
        <ConfirmTyped label="Wipe Character" word={c.name} warning={<p>Delete the character {c.name} for good. The account stays.</p>}
          run={async () => { await runLive("Wipe Character", ["wipe-char", c.name, "--yes"], toastSay); after(); }} />
      </div>
      {open && (
        <div className="inline-form">
          <TextInput value={given} maxLength={20} /* cap: input character name part length */ placeholder="Aria" aria-label="New given name" onChange={(e) => setGiven(e.target.value)} />
          <TextInput value={family} maxLength={20} /* cap: input character name part length */ placeholder="Stormwind" aria-label="New family name" onChange={(e) => setFamily(e.target.value)} />
          <ActionButton kind="primary" run={async (say: Say) => {
            if (!given.trim()) return say("Rename: enter a new given name.", "err");
            const r = await runLive("Rename", ["rename", c.name, given.trim(), ...(family.trim() ? [family.trim()] : [])], say);
            if (r !== null) setReply(r);
            if (typeof r === "string" && r.startsWith("renamed to ")) { setOpen(false); setGiven(""); setFamily(""); setReply(""); }
            after();
          }}>Save New Name</ActionButton>
          {reply && <span className="small">{reply}</span>}
        </div>
      )}
      <EditCharacter c={c} row={row} after={after} />
      <TestTools full={c.name} online={online} after={after} />
    </div>
  );
}

function Characters({ a, d, after }: { a: Account; d: AccountDetail | null; after: () => void }) {
  const status = useShared((s) => s.status);
  const online = status?.players ?? [];
  if (!d) return <Skeleton />;
  return (
    <>
      {d.characters?.length
        ? d.characters.map((c) => <CharRow key={c.name} c={c} row={a.byChar[c.name]} online={online.some((p) => p.name === c.name)} after={after} />)
        : <p className="muted">No characters.</p>}
    </>
  );
}

// ---- the Overview tab --------------------------------------------------------------------------------------------------

function Overview({ a, d }: { a: Account; d: AccountDetail | null }) {
  return (
    <dl className="facts">
      {accountFacts(a, d, fmtTime).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

// ---- the Sign-ins tab: one row per IP address, with "Ban IP Address", then the remembered devices ----------------------

const dayOf = (iso: string) => fmtDay(iso);
const clockOf = (iso: string) => fmtIn(timeMs(iso), { hour: "numeric", minute: "2-digit" });

/** The count, then each day's times (two days shown, the rest behind "More Days"). */
function SignInTimes({ g }: { g: IpGroup }) {
  const days = timesByDay(g.times, dayOf, clockOf);
  const line = ([day, times]: [string, string[]]) => <div key={day} className="small">{day} · {times.join(", ")}</div>;
  return (
    <>
      <b>{g.count}</b>
      {days.slice(0, 2).map(line)}
      {days.length > 2 && (
        <details className="small"><summary>{plural(days.length - 2, "More Day")}</summary>{days.slice(2).map(line)}</details>
      )}
    </>
  );
}

function SignIns({ name, d, on, after, reloadDetail }: { name: string; d: AccountDetail; on: boolean; after: () => Promise<void> | void; reloadDetail: () => void }) {
  const groups = groupLogins(d.logins);
  const [pick, setPick] = useState<IpGroup | null>(null);
  const [days, setDays] = useState("");
  const [why, setWhy] = useState("");
  const [show, setShow] = useState(false);
  // s306 (audit gap 16): the console sends the sign-in's id, never the full address.
  const ban = async (say: Say) => {
    if (!pick || pick.lastId === undefined) return;
    const n = parseBanDays(days);
    if (n === false) return say(banDaysError(), "err");
    const reason = why.trim();
    const r = await runLive(`Ban ${pick.ip}`, ["ban-ip", "--login", String(pick.lastId), ...(n ? ["--days", String(n)] : []),
      ...(show && reason ? ["--show-reason"] : []), ...words(reason)], say);
    if (r !== null) { setPick(null); setDays(""); setWhy(""); setShow(false); }
    void after();
  };
  return (
    <>
      <ZoneNote />
      <RowTable<IpGroup>
        sortKey="console.accounts.signins.sort"
        columns={[
          { key: "ip", head: "IP Address", sort: (g) => g.ip, cell: (g) => g.ip },
          { key: "dev", head: "Device", wrap: true, sort: (g) => g.devices.join(", "), cell: (g) => g.devices.join(", ") },
          { key: "n", head: "Sign-ins", wrap: true, sort: (g) => g.count, cell: (g) => <SignInTimes g={g} /> },
          { key: "span", head: "First → Last", wrap: true, sort: (g) => sortTime(g.last), cell: (g) => (g.first === g.last ? fmtTime(g.last) : `${fmtTime(g.first)} → ${fmtTime(g.last)}`) },
          { key: "also", head: "Also Used by", wrap: true, sort: (g) => g.sharedWith.join(", ") || null, cell: (g) => (g.sharedWith.length ? g.sharedWith.join(", ") : "") },
          { key: "ban", head: "", label: "Ban", cell: (g) => (g.lastId !== undefined && g.ip !== "?" ? <Button onClick={() => setPick(g)}>Ban IP Address</Button> : "") },
        ]}
        rows={groups}
        rowKey={(g) => g.ip}
        empty="No sign-ins in the last 7 days."
      />
      <p className="muted small">The last 7 days, one row for each IP address.</p>
      {pick && (
        <div className="confirmbox">
          <p>Ban the IP address {pick.ip}? Sign-ins from it are turned away. Anyone on it now is signed out. Accounts that signed in from it in the last 7 days: {[d.account, ...pick.sharedWith].join(", ")}.</p>
          <Field label="Days" optional hint="The number of days the ban lasts, up to 3650 (10 years). Leave it blank to ban until you lift the ban." htmlFor="ipban-days">
            <NumberInput id="ipban-days" min={1} max={3650} /* cap: input ban length, up to 10 years */ placeholder="30" after="days" value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
          <InputField label="Reason" optional value={why} placeholder="Spamming trade chat" onChange={(e) => setWhy(e.target.value)} />
          <label className="small chk"><input type="checkbox" checked={show} disabled={!why.trim()} onChange={(e) => setShow(e.target.checked)} /> Show the reason to anyone turned away</label>
          <div className="actions">
            <ActionButton kind="danger" run={ban}>Ban IP Address</ActionButton>
            <Button onClick={() => setPick(null)}>Cancel</Button>
          </div>
        </div>
      )}

      <Sub>Devices</Sub>
      {/* audit gap 7: the remembered devices, as the player's Account panel lists them */}
      {d.device_list?.length ? (
        <ul className="small">
          {d.device_list.map((v, i) => <li key={i}>{v.label} · signed in {fmtTime(v.created_at)} · last used {fmtTime(v.last_used_at)}</li>)}
        </ul>
      ) : <p className="muted small">No device stays signed in.</p>}
      <div className="actions">
        {/* audit gaps 7 + 9: the revoke also disconnects anyone online; one line, no doubled prefix */}
        <ActionButton run={async (say) => {
          if (!await ask(`Sign ${name} out of every device? Anyone online is disconnected and told that you signed them out.`, { yes: "Sign Out Everywhere" })) return;
          try {
            const r = await cliAs(shape({ revoked: opt(isNum) }), "sessions", "revoke", name);
            say(`Signed out on ${plural(r.revoked ?? 0, "device")}.${on ? " They were disconnected." : ""}`, "ok");
            await after();
            reloadDetail(); // the device list is now empty
          } catch (e) { say(errText(e), "err"); }
        }}>Sign Out Everywhere</ActionButton>
      </div>
    </>
  );
}

// ---- the Moderation tab: ban, password, email ----------------------------------------------------------------------------

interface TempPassword { account: string; password: string; expiresAt: string; revoked: number; recoveryCodeVoided?: boolean }
const isTempPassword: Guard<TempPassword> = shape({ account: isStr, password: isStr, expiresAt: isStr, revoked: isNum, recoveryCodeVoided: opt(isBool) });

/** Mute and Unmute (SYS-platform-beta/chat-mute-account): the ban's fields, but only the player's chat stops. */
function Mute({ a, after }: { a: Account; after: () => Promise<void> | void }) {
  const name = a.account_name;
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("");
  const [show, setShow] = useState(false);
  const m = a.mute;
  return (
    <>
      <Sub>Mute</Sub>
      {m
        ? <div className="actions">
          <span>{m.until ? `Muted until ${fmtTime(m.until)}` : "Muted"}{m.reason ? ` · reason: ${m.reason}` : ""}</span>
          <ActionButton run={async (say) => { await runLive("Unmute Account", ["unmute", name], say); void after(); }}>Unmute Account</ActionButton>
        </div>
        : <div className="actions">
          <InputField label="Mute Reason" optional value={reason} placeholder="Insults in gossip" onChange={(e) => setReason(e.target.value)} />
          <Field label="Mute Days" optional hint="The number of days the mute lasts, up to 3650 (10 years). Leave it blank to mute until you lift the mute." htmlFor={`mute-days-${name}`}>
            <NumberInput id={`mute-days-${name}`} min={1} max={3650} /* cap: input mute length, up to 10 years */ placeholder="3" after="days"
              value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
          <label className="small chk"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show the mute reason to the player</label>
          <ActionButton kind="danger" run={async (say) => {
            const n = parseBanDays(days);
            if (n === false) return say(muteDaysError(), "err");
            if (!await ask(`Mute ${name} ${n ? `for ${plural(n, "day")}` : "until you lift it"}? They can still play, but nobody sees what they type.`, { yes: "Mute Account" })) return;
            await runLive("Mute", ["mute", name, ...(n ? ["--days", String(n)] : []), ...(show ? ["--show-reason"] : []), ...words(reason)], say);
            void after();
          }}>Mute Account</ActionButton>
        </div>}
    </>
  );
}

function Moderation({ a, d, after }: { a: Account; d: AccountDetail | null; after: () => Promise<void> | void }) {
  const name = a.account_name;
  const [secret, setSecret] = useState<TempPassword | null>(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("");
  const [show, setShow] = useState(false);
  useEffect(() => { setSecret(null); }, [name]);
  return (
    <>
      <Sub>Ban</Sub>
      {a.banned_at
        ? <div className="actions">
          <span>{statusTags(a, fmtTime)[0]?.text}{a.ban_reason ? ` · reason: ${a.ban_reason}` : ""}</span>
          <ActionButton run={async (say) => { await runLive("Unban Account", ["unban", name], say); void after(); }}>Unban Account</ActionButton>
        </div>
        : <div className="actions">
          <InputField label="Reason" optional value={reason} placeholder="Spamming trade chat" onChange={(e) => setReason(e.target.value)} />
          <Field label="Days" optional hint="The number of days the ban lasts, up to 3650 (10 years). Leave it blank to ban until you lift the ban." htmlFor={`ban-days-${name}`}>
            <NumberInput id={`ban-days-${name}`} min={1} max={3650} /* cap: input ban length, up to 10 years */ placeholder="30" after="days"
              value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
          <label className="small chk"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show the reason to the player</label>
          <ActionButton kind="danger" run={async (say) => {
            const n = parseBanDays(days);
            if (n === false) return say(banDaysError(), "err");
            if (!await ask(`Ban ${name} ${n ? `for ${plural(n, "day")}` : "until you lift it"}? If they are online, the game server disconnects them and signs them out.`, { yes: "Ban Account" })) return;
            await runLive("Ban", ["ban", name, ...(n ? ["--days", String(n)] : []), ...(show ? ["--show-reason"] : []), ...words(reason)], say);
            void after();
          }}>Ban Account</ActionButton>
        </div>}

      <Mute a={a} after={after} />

      <Sub>Password</Sub>
      <div className="actions">
        <ActionButton run={async (say) => {
          if (!await ask(`Reset the password of ${name}? Their sign-ins end and their recovery code stops working. You must give them the temporary password yourself.`, { yes: "Reset Password" })) return;
          try { setSecret(await cliAs(isTempPassword, "password", "reset", name)); } catch (e) { say(errText(e), "err"); }
        }}>Reset Password</ActionButton>
      </div>
      {secret && (
        <>
          <p>Temporary password for <b>{secret.account}</b>: <span className="secret">{secret.password}</span><span className="muted">  The console shows it once.</span></p>
          <p className="muted small">
            It works until {fmtTime(secret.expiresAt)}. It only lets them sign in and choose a new password.{" "}
            {secret.recoveryCodeVoided ? "Their recovery code no longer works, but they can make a new one in their account settings. " : ""}
            Tell them the password yourself, because the game server does not mail it. Signed out on {plural(secret.revoked, "device")}.
          </p>
        </>
      )}

      {d && (
        <>
          <Sub>Email</Sub>
          <div className="actions">
            {d.email ? <span>{d.email} · {d.email_verified ? "confirmed" : "not confirmed"}</span> : <span className="muted">No email address.</span>}
            {d.email && (
              <ActionButton run={async (say) => {
                if (!await ask(`Remove the email address ${d.email} from ${name}? They get no more links or notices until they add one again.`, { yes: "Remove Email Address" })) return;
                try { await cli("mail", "remove", name); say(`Email address removed from ${name}.`, "ok"); } catch (e) { say(errText(e), "err"); }
                void after();
              }}>Remove Email Address</ActionButton>
            )}
          </div>
          <p className="muted small">Only the player can add or change an address, and they confirm it with a code the game server mails them.</p>
        </>
      )}
    </>
  );
}

// ---- the Delete tab ----------------------------------------------------------------------------------------------------------

function DeleteTab({ a, after, onGone }: { a: Account; after: () => Promise<void> | void; onGone: () => void }) {
  const name = a.account_name;
  return (
    <>
      <Sub>Wipe Characters</Sub>
      <p className="small">Removes every character. The account stays, and the player can make new characters.</p>
      <div className="actions">
        {a.chars.length > 0
          ? <ConfirmTyped label="Wipe Characters" word={name}
            warning={<p>Delete every character of {name}: {a.chars.join(", ")}. The account stays, and the player can make new characters.</p>}
            run={async () => { await runLive("Wipe", ["wipe", name], toastSay); void after(); }} />
          : <span className="muted small">This account has no characters.</span>}
      </div>
      <Sub>Delete Account</Sub>
      <p className="small">Erases the account and its characters at once, without the 7-day wait of a deletion the player asks for.</p>
      <div className="actions">
        <ConfirmTyped label="Delete Account" word={name}
          warning={<p>Erase the account {name}, with its characters, sign-ins, bug reports, player requests, and email address. When Email is on and the player confirmed an email address, they get one last mail saying so. GitHub issues the player filed are closed, and their title and text are replaced with a note that the account was erased. You cannot undo this.</p>}
          run={async () => { await runLive("Delete Account", ["delete-account", name, "--yes"], toastSay); onGone(); void after(); }} />
      </div>
    </>
  );
}

// ---- the open account ---------------------------------------------------------------------------------------------------

type Tab = "overview" | "characters" | "sign-ins" | "moderation" | "delete";
const TABS: { id: Tab; title: string }[] = [
  { id: "overview", title: "Overview" }, { id: "characters", title: "Characters" }, { id: "sign-ins", title: "Sign-ins" },
  { id: "moderation", title: "Moderation" }, { id: "delete", title: "Delete" },
];

function AccountDetailPanel({ a, d, after, reloadDetail, onGone }: {
  a: Account; d: AccountDetail | null; after: () => Promise<void>; reloadDetail: () => void; onGone: () => void;
}) {
  const status = useShared((s) => s.status);
  const name = a.account_name;
  const [tab, setTab] = useState<Tab>("overview");
  useEffect(() => { setTab("overview"); }, [name]);
  const on = onlineByAccount(status).has(name.toLowerCase());
  const count = d?.characters?.length ?? a.chars.length;
  const head = headlineChar(a, d, (n) => (status?.players ?? []).some((p) => p.name === n));
  const hasEmail = d ? !!d.email : !!a.email_masked;
  const confirmed = !!(d ? d.email_verified : a.email_verified);
  return (
    <Card className="md-detail" id="account-detail-card" help={help.detail}
      about={`account ${name}`}
      title={<><span className="avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>{name}</>}
      status={<>
        {on && <Chip tone="ok">Online</Chip>}
        {hasEmail && <Chip tone={confirmed ? "ok" : "warn"} title={confirmed ? "The player confirmed the email address" : "The player has not confirmed the email address"}>{confirmed ? <>Email <Icon name="check" size={12} /></> : "Email not confirmed"}</Chip>}
        {statusTags(a, fmtTime).map((t) => <span key={t.text} className="tag" title={t.title}>{t.text}</span>)}
      </>}>
      <div className="md-back"><Button onClick={() => go("/players/accounts")}>Back to the List</Button></div>
      <div className="acct-head">
        <span className="muted">{head ? `${head.name} · ${charLine(head)}` : count ? "" : "No characters"}</span>
        <ActionButton disabled={!on} run={async (say) => { await runLive("Disconnect", ["kick", name], say); void after(); }}>Disconnect</ActionButton>
      </div>
      <div className="tabs" role="tablist" aria-label={`${name}`}>
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : undefined} onClick={() => setTab(t.id)}>
            {t.title}{t.id === "characters" ? ` (${count})` : ""}
          </button>
        ))}
      </div>
      <div className="tabbody" role="tabpanel">
        {tab === "overview" && <Overview a={a} d={d} />}
        {tab === "characters" && <Characters a={a} d={d} after={() => void after()} />}
        {tab === "sign-ins" && (d ? <SignIns name={name} d={d} on={on} after={after} reloadDetail={reloadDetail} /> : <Skeleton />)}
        {tab === "moderation" && <Moderation a={a} d={d} after={after} />}
        {tab === "delete" && <DeleteTab a={a} after={after} onGone={onGone} />}
      </div>
    </Card>
  );
}

// ---- the list and the open account, side by side ----------------------------------------------------------------------------

function AccountsPane({ sub }: { sub?: string }) {
  const selected = routeAccount(sub);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const status = useShared((s) => s.status);
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 250); return () => clearTimeout(t); }, [q]);

  const list = useLoad(async () => groupAccounts(await cliAs(isAccountRows, "accounts", "list", ...(query ? [query] : []))), [query]);
  const accounts = list.data ?? [];
  // The list leaves bots out. A search that finds nothing may still name a bot: say so instead of the generic no-match line
  const botHit = useLoad(async () => {
    if (!query || (list.data ?? []).length > 0) return null;
    try {
      const d = await cliAs(either(isAccountDetail, isStr), "accounts", "show", query);
      // A bot's account name, or its character's (console-bot-character-search): the note names what was searched for.
      return d && typeof d === "object" && d.is_bot ? { q: query, name: d.character ?? d.account } : null;
    } catch { return null; }
  }, [query, list.data]);
  // The open account loads on its own, so a deep link works even when the search hides it from the list.
  const detail = useLoad(async () => {
    if (!selected) return null;
    const [d, rows] = await Promise.all([cliAs(either(isAccountDetail, isStr), "accounts", "show", selected), cliAs(isAccountRows, "accounts", "list", selected)]);
    return { name: selected, d: d && typeof d === "object" ? d : null, a: groupAccounts(rows).find((x) => x.account_name === selected) ?? null };
  }, [selected]);
  const cur = detail.data && detail.data.name === selected ? detail.data : null;
  const a = accounts.find((x) => x.account_name === selected) ?? cur?.a ?? null;
  const d = cur?.d && cur.d.account === selected ? cur.d : null;
  const after = async () => { await Promise.all([list.reload(), detail.reload()]); void refreshStatus(); };
  const onlineCount = (x: Account) => (status?.players ?? []).filter((p) => p.account?.toLowerCase() === x.account_name.toLowerCase()).length;

  return (
    <div className={`md${selected ? " has-sel" : ""}`}>
      <Card className="md-list" loading={list.first} title="Accounts" help={help.accounts} hint="Every player account on this server, in a list that narrows as you type.">
        <div className="pickrow">
          <input type="search" className="in grow" placeholder={eg("jane")} aria-label="Account or character name" autoComplete="off"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <Button onClick={() => { void list.reload(); void refreshStatus(); }}>Reload</Button>
        </div>
        <p className="muted small">{plural(accounts.length, "account")}</p>
        {list.error && <p className="bad small" role="alert">{list.error}</p>}
        <ul className="md-rows" aria-label="Accounts">
          {accounts.length === 0 && (botHit.data && botHit.data.q === query
            ? <li className="muted">{botNote(botHit.data.name)} <a href="#/players/bots" onClick={(e) => { e.preventDefault(); go("/players/bots"); }}>Open the Bots tab</a>.</li>
            : <li className="muted">{list.loading ? "Loading…" : "No accounts match."}</li>)}
          {accounts.map((x) => {
            const n = onlineCount(x);
            const on = x.account_name === selected;
            return (
              <li key={x.account_name}>
                <a href={`#/players/accounts/${encodeURIComponent(x.account_name)}`} className={on ? "on" : undefined} aria-current={on ? "true" : undefined}
                  onClick={(e) => { e.preventDefault(); go(`/players/accounts/${encodeURIComponent(x.account_name)}`); }}>
                  <span className="md-name">{x.account_name}{n > 0 && <span className="dot" title="Online" />}</span>
                  <span className="muted small">{accountSummary(x.chars.length, n)}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </Card>
      {selected && a && <AccountDetailPanel key={selected} a={a} d={d} after={after} reloadDetail={() => void detail.reload()} onGone={() => go("/players/accounts")} />}
      {selected && !a && (
        <Card className="md-detail" title={selected} help={help.detail}>
          <div className="md-back"><Button onClick={() => go("/players/accounts")}>Back to the List</Button></div>
          {detail.loading ? <Skeleton lines={2} /> : cur?.d?.is_bot
            ? <p className="muted">{botNote(selected)} <a href="#/players/bots" onClick={(e) => { e.preventDefault(); go("/players/bots"); }}>Open the Bots tab</a>.</p>
            : <p className="muted">There is no account named {selected}.</p>}
        </Card>
      )}
      {!selected && (
        <Card className="md-detail md-empty" title="Account Details" help={help.detail}>
          <p className="muted">Pick an account in the list to see its characters, sign-ins, and tools.</p>
        </Card>
      )}
    </div>
  );
}

// ---- Pending deletions -----------------------------------------------------------------------------------------------------

interface Deletion { account: string; deletingAt: string; eraseFailures?: number; gaveUp?: boolean; eraseError?: string }
const isDeletion: Guard<Deletion> = shape({ account: isStr, deletingAt: isStr, eraseFailures: opt(isNum), gaveUp: opt(isBool), eraseError: opt(isStr) });

function Deletions() {
  const rows = useLoad(async () => { const l = await cliJsonAs(arrOf(isDeletion), "deletions", "list", "--json"); return Array.isArray(l) ? l : []; });
  const result = (r: unknown) => (r && typeof r === "object" ? (r as { result?: string }).result : String(r));
  return (
    <Card loading={rows.first} title="Pending Deletions" help={help.deletions} hint="Accounts that players asked to delete, and the day each is erased.">
      <div className="actions"><Button onClick={() => void rows.reload()}>Reload</Button></div>
      {rows.error && <p className="bad small" role="alert">{rows.error}</p>}
      <RowTable<Deletion>
        sortKey="console.accounts.deletions.sort"
        columns={[
          { key: "acct", head: "Account", sort: (d) => d.account, cell: (d) => d.account },
          { key: "on", head: "Erases on", sort: (d) => sortTime(d.deletingAt), cell: (d) => <>{fmtTime(d.deletingAt)}{d.eraseFailures ? (
            <div className="bad">Erasing failed after {plural(d.eraseFailures, "try", "tries")}.{d.gaveUp ? <> The game server stopped trying. To try again, press <b><i>Erase Now, for Good</i></b>.</> : ""} {d.eraseError || "See Server › Activity & Logs."}</div>
          ) : null}</> },
          { key: "act", head: "", label: "Actions", cell: (d) => (
            <div className="actions">
              <ActionButton label={`Cancel Deletion of ${d.account}`} confirmYes="Cancel Deletion" confirm={`Cancel the deletion of ${d.account}? They keep their account and characters, and are told by email if Email is on and they confirmed an email address.`}
                run={async (say) => {
                  try { say(resultText("cancel-deletion", result(await cli("deletions", "cancel", d.account, "--json"))), "ok"); } catch (e) { say(errText(e), "err"); }
                  void rows.reload();
                }}>Cancel Deletion</ActionButton>
              <ConfirmTyped label="Erase Now, for Good" rowLabel={`Erase Now, for Good: ${d.account}`} word={d.account} warning={<p>This erases {d.account} and every character now. You cannot undo this.</p>}
                run={async () => {
                  try { const r = await cli("deletions", "erase", d.account, "--yes", "--json"); toast(r && typeof r === "object" ? queuedText(r, "erase-account") : String(r)); } catch (e) { toast(errText(e), true); }
                  void rows.reload();
                }} />
            </div>
          ) },
        ]}
        rows={rows.data ?? []}
        rowKey={(d) => d.account}
        empty="None pending."
      />
    </Card>
  );
}

// ---- Locked-out sign-ins ------------------------------------------------------------------------------------------------------

/** net/server/admin.ts lockoutList(). */
interface Lockout { id: string; kind: string; ip: string | null; account: string | null; until: string }
const isLockout: Guard<Lockout> = shape({ id: isStr, kind: isStr, ip: nul(isStr), account: nul(isStr), until: isStr });

function Lockouts() {
  const rows = useLoad(async () => {
    const r = await cliAs(either(shape({ result: optNul(isStr) }), isStr), "lockouts", "list", "--json");
    if (!r || typeof r !== "object" || r.result === null || r.result === undefined) return null; // the game server is not running
    return parsedAs(r.result, arrOf(isLockout), "lockouts list") ?? [];
  });
  return (
    <Card loading={rows.first} title="Locked-out Sign-ins" help={help.lockouts} hint="Sign-ins blocked after too many wrong passwords.">
      <div className="actions"><Button onClick={() => void rows.reload()}>Reload</Button></div>
      {rows.error && <p className="bad small" role="alert">{rows.error}</p>}
      <RowTable<Lockout>
        sortKey="console.accounts.lockouts.sort"
        columns={[
          { key: "why", head: "Reason", wrap: true, sort: (l) => l.kind, cell: (l) => l.kind },
          { key: "ip", head: "IP Address", sort: (l) => l.ip ?? null, cell: (l) => l.ip ?? "" },
          { key: "acct", head: "Account", sort: (l) => l.account ?? null, cell: (l) => l.account ?? "" },
          { key: "until", head: "Until", sort: (l) => sortTime(l.until), cell: (l) => fmtTime(l.until) },
          { key: "act", head: "", label: "Unlock", cell: (l) => (
            <ActionButton label={`Unlock ${[l.account, l.ip].filter(Boolean).join(" at ")}`} run={async (say) => {
              try {
                const c = await cliAs(either(shape({ result: optNul(isStr) }), isStr), "lockouts", "clear", String(l.id), "--json");
                say(resultText("clear-lockout", c && typeof c === "object" ? c.result : String(c)), "ok");
              } catch (e) { say(errText(e), "err"); }
              void rows.reload();
            }}>Unlock</ActionButton>
          ) },
        ]}
        rows={rows.data ?? []}
        rowKey={(l) => l.id}
        empty={rows.data === null ? "The game server is not running." : "Nobody is locked out."}
      />
    </Card>
  );
}

export default function Accounts({ sub }: { sub?: string }) {
  return (
    <Page wide title="Accounts" hint="Find an account, open it, and look after its characters, sign-ins, and email.">
      <AccountsPane sub={sub} />
      <div className={`md-extra${sub ? " has-sel" : ""}`}>
        <Grid>
          <Deletions />
          <Lockouts />
        </Grid>
      </div>
    </Page>
  );
}
