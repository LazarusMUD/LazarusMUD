// Players › Gangs (old Gangs card on the Moderation tab): look a gang up, hide it, fix its member count, move a
// character, or disband it.
import { useEffect, useState } from "react";
import { runLive, type Say } from "../../lib/actions";
import { ActionButton, Actions, Card, ConfirmTyped, Field, NumberInput, Page, Sub, TextInput, type HelpEntry } from "../../kit";
import { plural } from "../../lib/format";
import { arrOf, isBool, isNum, isStr, opt, parsedAs, shape, type Guard } from "../../lib/reply";
import { getShared, refreshStatus, useShared } from "../../lib/store";
import { gangText, nightlyCleanupWords, setCleanupAt } from "../../lib/words";

export const help = {
  gangs: {
    guide: "gangs",
    what: <>
      <p>Players form gangs of characters in the game, and this card fixes a gang record that went wrong. Most servers rarely need it.</p>
      <p>Type the gang's name in Gang Name first, because every button on this card acts on that gang. <b><i>Look Up Gang</i></b> shows its members, leader, and experience.</p>
      <p>The gang top ten is the game's ranking of gangs. <b><i>Hide Gang</i></b> takes a gang off that list, and <b><i>Show Gang Again</i></b> puts it back. They undo each other. Look Up Gang says "Hidden" when it is off the list.</p>
      <p><b><i>Set Member Count</i></b> also acts on the gang named in Gang Name. It changes the member count the game keeps for the gang, to fix a wrong count, and it does not add or remove members.</p>
      <p><b><i>Disband Gang</i></b> is at the bottom of the card, away from the other buttons. It asks you to type the gang's name first. Each member leaves the gang the next time they sign in, and the gang's record is deleted at the nightly cleanup. You cannot undo it.</p>
      <p>Moving one character to another gang is on its own card, Move a Character, with its own boxes.</p>
    </>,
  },
  move: {
    guide: "gangs-move",
    what: <>
      <p>Moves one character into another gang, or out of its gang. This card works on its own, so you do not need to type anything on the Fix a Gang card first.</p>
      <p>Character takes a character name or an account name. An account name moves that account's character that is online now, or its first character if none is online.</p>
    </>,
    example: <p>Character <code>Aria</code>, New Gang <code>none</code> takes Aria out of her gang.</p>,
  },
} satisfies Record<string, HelpEntry>;

/** `gang list`'s JSON. */
export interface GangInfo { gang: string; members: number; leader: string; disbanded?: boolean; hidden?: boolean; exp: number; characters: { name: string; online?: boolean }[] }
const isGangInfo: Guard<GangInfo> = shape({
  gang: isStr, members: isNum, leader: isStr, disbanded: opt(isBool), hidden: opt(isBool), exp: isNum,
  characters: arrOf(shape({ name: isStr, online: opt(isBool) })),
});

/** The look-up result as the card shows it: the gang's facts, then its characters. Other results go through gangText. */
export function gangSummary(result: string): string {
  try {
    const g = parsedAs(result, isGangInfo, "gang list");
    if (!g) return gangText(result) || result;
    return `${g.gang}: ${plural(g.members, "member")}. Leader: ${g.leader}.${g.disbanded ? " Disbanded." : ""}${g.hidden ? " Hidden." : ""} Experience: ${g.exp}.\n`
      + g.characters.map((c) => `  ${c.name}${c.online ? ", online" : ""}`).join("\n");
  } catch {
    return gangText(result) || result;
  }
}

export default function Gangs() {
  const [name, setName] = useState("");
  const [size, setSize] = useState("");
  const [acct, setAcct] = useState("");
  const [newGang, setNewGang] = useState("");
  const [out, setOut] = useState("");
  const [gone, setGone] = useState("");
  const status = useShared((s) => s.status);
  // The disband warning names the real cleanup time: learn it from the host facts (SYS-platform-beta/console-cleanup-time-before-overview).
  const cleanupAt = (status?.host as { cleanupAt?: string } | undefined)?.cleanupAt;
  useEffect(() => { if (cleanupAt) setCleanupAt(cleanupAt); }, [cleanupAt]);
  useEffect(() => { if (!getShared().status?.host) void refreshStatus(); }, []);

  const need = (say: Say, n: string) => { if (n) return true; say("Enter a gang name first.", "err"); return false; };
  const gangName = name.trim();
  // Two cards (s427 cold read): every button on Fix a gang acts on its Gang name; Move a character has its own boxes.
  return (
    <Page title="Gangs" hint="Fix a Gang record that went wrong.">
      <Card title="Fix a Gang" help={help.gangs} hint="Type a gang name. Every button on this card acts on that gang.">
        <Field label="Gang Name" htmlFor="gang-name" hint="The gang the buttons below act on.">
          <TextInput id="gang-name" maxLength={19} /* cap: input gang name length */ value={name} placeholder="Wolves" onChange={(e) => { setName(e.target.value); setGone(""); }} />
        </Field>
        <Actions>
          <ActionButton kind="primary" run={async (say) => {
            if (!need(say, gangName)) return;
            const r = await runLive("Gang", ["gang", "list", gangName], say);
            if (r !== null) setOut(gangSummary(r));
          }}>Look Up Gang</ActionButton>
        </Actions>
        {out && <pre className="muted">{out}</pre>}
        <Sub>Gang Top Ten</Sub>
        <p className="small muted">Hide Gang takes the gang off the gang top ten. Show Gang Again puts it back.</p>
        <Actions>
          <ActionButton run={async (say) => { if (need(say, gangName)) await runLive("Hide Gang", ["gang", "hide", gangName], say); }}>Hide Gang</ActionButton>
          <ActionButton run={async (say) => { if (need(say, gangName)) await runLive("Show Gang", ["gang", "show", gangName], say); }}>Show Gang Again</ActionButton>
        </Actions>
        <Sub>Member Count</Sub>
        <Field label="Member Count" htmlFor="gang-size" hint="The number the game keeps for the gang. Fixes a wrong count. It does not add or remove members.">
          <div className="actions">
            <NumberInput id="gang-size" min={1} /* cap: input gang size lower bound: the engine refuses 0 (gangVerbs.ts runGangVerb "member count cannot be 0") */ placeholder="12" after="members" value={size} onChange={(e) => setSize(e.target.value)} />
            <ActionButton run={async (say) => {
              if (!need(say, gangName)) return;
              if (!size.trim()) return say("Enter a member count first, like 12.", "err");
              await runLive("Set Member Count", ["gang", "size", size.trim(), gangName], say);
            }}>Set Member Count</ActionButton>
          </div>
        </Field>
        <Sub>Disband the Gang</Sub>
        <p className="small muted">Ends the gang for good. You type its name to confirm.</p>
        <Actions>
          <ConfirmTyped label="Disband Gang" word={gangName || "the gang name"} disabled={!gangName}
            warning={<p>{`Disband the gang ${gangName}? Each member leaves it the next time they sign in. The game server deletes it at ${nightlyCleanupWords()}. You cannot undo this.`}</p>}
            run={async () => { await runLive("Disband Gang", ["gang", "disband", gangName], (t) => setGone(t)); }} />
        </Actions>
        {gone && <p className="small">{gone}</p>}
      </Card>
      <Card title="Move a Character" help={help.move} hint="Moves one character into another gang, or out of its gang.">
        <Field label="Character" htmlFor="gang-who" hint="A character name, or an account name. An account name moves that account's character that is online now, or its first character if none is online.">
          <TextInput id="gang-who" value={acct} placeholder="Aria" onChange={(e) => setAcct(e.target.value)} />
        </Field>
        <Field label="New Gang" htmlFor="gang-new" hint="Type none to take the character out of its gang.">
          <TextInput id="gang-new" maxLength={20} /* cap: input gang name length */ value={newGang} placeholder="Wolves" onChange={(e) => setNewGang(e.target.value)} />
        </Field>
        <Actions>
          <ActionButton run={async (say) => {
            const who = acct.trim(), g = newGang.trim();
            if (!who || !g) return say("Enter a character and a new gang. Type none as the gang to take the character out of its gang.", "err");
            await runLive("Change Gang", ["set", who, "gang", g], say);
          }}>Move Character</ActionButton>
        </Actions>
      </Card>
    </Page>
  );
}
