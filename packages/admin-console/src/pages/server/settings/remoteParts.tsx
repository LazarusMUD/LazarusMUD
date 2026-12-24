// The Remote access address picker and the domain-change warning (SYS-platform-beta/console-remote-access, owner s416).
import { useState } from "react";
import { Field, TextInput } from "../../../kit";
import type { SettingField, SettingsData } from "../../../lib/server-settings";
import { gameHost, parentDomains, remoteDomainWarning, splitHost, subProblem } from "../../../lib/server-remote";

const valueOf = (data: SettingsData | null, group: string, key: string): string | undefined =>
  data?.groups?.find((g) => g.id === group)?.fields.find((f) => f.key === key)?.value || undefined;

/** The warning for both pages, or null. */
export function useRemoteWarning(data: SettingsData | null): string | null {
  return remoteDomainWarning(valueOf(data, "address", "CLIENT_ORIGIN"), valueOf(data, "server", "ADMIN_CONSOLE_PHONE_HOST"));
}

export function RemoteWarning({ data }: { data: SettingsData | null }) {
  const w = useRemoteWarning(data);
  return w ? <p className="small bad" role="alert">{w}</p> : null;
}

const OTHER = "\u0000other";

/**
 * The console's address as the first part ("console") plus the game's domain from a list. "Another address" types the
 * whole name instead (a domain the game does not use). Without a game domain it is the plain box.
 */
export function HostPicker({ f, value, set, data, sample = "console", prefill = true }: {
  f: SettingField; value: string; set: (v: string) => void; data: SettingsData | null;
  /** The first part a sysop might pick ("console", the builders' card "build"): the examples, and the box's start when prefill. */
  sample?: string; prefill?: boolean;
}) {
  const parents = parentDomains(gameHost(valueOf(data, "address", "CLIENT_ORIGIN")));
  const split = splitHost(value, parents);
  const [other, setOther] = useState(!!value && !split.parent);
  const [sub, setSub] = useState(split.sub || (value || !prefill ? "" : sample));
  const [parent, setParent] = useState(split.parent || parents[0] || "");
  if (!parents.length) return null; // the usual text box
  const problem = other ? null : subProblem(sub, sample);
  const pick = (s: string, p: string) => { setSub(s); setParent(p); set(s ? `${s}.${p}`.toLowerCase() : ""); };
  // a kit Field like every other box, so the label column lines up and the list sits beside the box (s421 layout)
  return (
    <Field label={f.label} htmlFor={`su-f-${f.key}`} optional={f.optional}
      hint={`${other ? `The whole address, such as ${sample}.myothergame.com.` : "A new name you choose, then your domain. Pick Another domain to type the whole address."}${f.hint ? ` ${f.hint}` : ""}`}>
      <span className="affix host-row">
      {other ? (
        <TextInput id={`su-f-${f.key}`} autoComplete="off" spellCheck={false} placeholder={`${sample}.myothergame.com`} value={value}
          onChange={(e) => set(e.target.value)} />
      ) : (
        <span className="host-picker">
          <TextInput id={`su-f-${f.key}`} autoComplete="off" spellCheck={false} placeholder={sample} value={sub}
            aria-invalid={!!problem} onChange={(e) => pick(e.target.value.trim(), parent)} />
        </span>
      )}
      {!other && <span className="host-dot" aria-hidden="true">.</span>}
      <select className="in" aria-label="Domain" value={other ? OTHER : parent}
        onChange={(e) => {
          if (e.target.value === OTHER) { setOther(true); return; }
          setOther(false);
          pick(sub, e.target.value);
        }}>
        {parents.map((p) => <option key={p} value={p}>{p}</option>)}
        <option value={OTHER}>Another Domain…</option>
      </select>
      </span>
      {problem && <span className="small bad">{problem}</span>}
    </Field>
  );
}
